import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  bootstrapAdminAccount,
  getAdminAuthStatus,
  issueAdminToken,
  requireAdminAuth,
  verifyAdminLogin,
} from './server/adminAuth.ts';
import { isAiConfigured } from './server/aiAssistant.ts';
import {
  EXPENSE_CATEGORIES,
  formatReportText,
  INCOME_CATEGORIES,
  MAIN_REPLY_KEYBOARD,
  processCallbackQuery,
  processIncomingMessage,
} from './server/botEngine.ts';
import {
  appendChatMessage,
  ensureInitialDemoWorkspace,
  exportFullDatabaseBackup,
  getBotConfig,
  getGlobalStats,
  getLatestBusinessConnectionIdForUser,
  getReportSummary,
  getSessionState,
  getTaskById,
  getUserById,
  insertAutomationLog,
  insertTask,
  insertTransaction,
  listAdminUserSummaries,
  listAllAutomationLogs,
  listAllChatFeed,
  listAutomationLogs,
  listBusinessConnections,
  listChatMessages,
  listConversationThreads,
  listTasks,
  listTransactions,
  listUsers,
  notifyWorkspaceUpdate,
  setAutomationEnabled,
  setBotConfig,
  setSessionState,
  subscribeWorkspaceUpdates,
  undoTransaction,
  updateUserSettings,
  updateTaskStatus,
  upsertTelegramUser,
} from './server/db.ts';
import { runSchedulerTick, startScheduler } from './server/scheduler.ts';
import {
  clearAdminTelegramToken,
  getTelegramStatus,
  handleTelegramUpdate,
  saveAndConnectTelegramToken,
  sendBotReplyToTelegram,
  startTelegramBridge,
} from './server/telegramBridge.ts';
import {
  isValidTimeHHMM,
  isValidTimezone,
  parseUzbekTaskInput,
  SUPPORTED_CURRENCIES,
  SUPPORTED_TIMEZONES,
} from './server/timeUtils.ts';
import type { ReportPeriod, TaskStatus, TxType } from './server/types.ts';

const PORT = 3000;
const app = express();
app.use(express.json({ limit: '1mb' }));

// Ensure initial demo workspace exists
ensureInitialDemoWorkspace();

function resolveActiveUser(req: express.Request) {
  const rawId = req.query.userId ?? (req.body as Record<string, unknown> | undefined)?.userId;
  if (rawId !== undefined && rawId !== null && rawId !== '') {
    const idNum = Number(rawId);
    if (Number.isInteger(idNum) && idNum > 0) {
      const found = getUserById(idNum);
      if (found) return found;
    }
  }
  const all = listUsers();
  return all[0] ?? ensureInitialDemoWorkspace();
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, telegram: getTelegramStatus(), aiConfigured: isAiConfigured() });
});

// Live SSE stream for instant Telegram -> Web updates
app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);

  const unsubscribe = subscribeWorkspaceUpdates((evt) => {
    res.write(`data: ${JSON.stringify(evt)}\n\n`);
  });

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

// Workspace snapshot connected to the bot DB
app.get('/api/workspace', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    const periodParam = String(req.query.period || 'this_month') as ReportPeriod;
    const validPeriods: ReportPeriod[] = ['today', '7d', 'this_month', 'last_month'];
    const period = validPeriods.includes(periodParam) ? periodParam : 'this_month';

    const users = listUsers();
    const transactions = listTransactions(user.id, true, 120);
    const tasks = listTasks(user.id, 100);
    const logs = listAutomationLogs(user.id, 50);
    const messages = listChatMessages(user.id, 60);
    const allConversations = listAllChatFeed(100);
    const reportToday = getReportSummary(user.id, 'today', user.timezone);
    const report7d = getReportSummary(user.id, '7d', user.timezone);
    const reportPeriod = getReportSummary(user.id, period, user.timezone);
    const session = getSessionState(user.id);

    res.json({
      user,
      users,
      globalStats: getGlobalStats(),
      telegramStatus: getTelegramStatus(),
      aiConfigured: isAiConfigured(),
      businessConnections: listBusinessConnections(),
      businessAutoReplyEnabled: getBotConfig('business_auto_reply_enabled') !== 'false',
      businessAiPrompt: getBotConfig('business_ai_prompt') || '',
      session,
      transactions,
      tasks,
      logs,
      messages,
      allConversations,
      threads: listConversationThreads(),
      reports: {
        today: reportToday,
        week: report7d,
        selected: reportPeriod,
      },
      categories: {
        income: INCOME_CATEGORIES,
        expense: EXPENSE_CATEGORIES,
      },
      currencies: SUPPORTED_CURRENCIES,
      timezones: SUPPORTED_TIMEZONES,
      mainKeyboard: user.automation_enabled === 1 ? MAIN_REPLY_KEYBOARD : null,
    });
  } catch (err) {
    console.error('[FinTask] /api/workspace error:', err);
    res.status(500).json({ error: 'Ma’lumotlarni yuklashda xatolik yuz berdi.' });
  }
});

// Multi-user live conversation feed
app.get('/api/conversations/feed', (_req, res) => {
  try {
    res.json({ feed: listAllChatFeed(120) });
  } catch (err) {
    console.error('[FinTask] /api/conversations/feed error:', err);
    res.status(500).json({ error: 'Suhbatlar oqimini olishda xatolik.' });
  }
});

// All Telegram account & bot conversation threads grouped by contact
app.get('/api/conversations/threads', (_req, res) => {
  try {
    res.json({ threads: listConversationThreads() });
  } catch (err) {
    console.error('[FinTask] /api/conversations/threads error:', err);
    res.status(500).json({ error: 'Suhbatlar ro‘yxatini olishda xatolik.' });
  }
});

app.get('/api/conversations/threads/:userId', (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const targetUser = getUserById(userId);
    if (!targetUser) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    res.json({
      user: targetUser,
      messages: listChatMessages(userId, 200),
      businessConnectionId: getLatestBusinessConnectionIdForUser(userId),
    });
  } catch (err) {
    console.error('[FinTask] GET /api/conversations/threads/:userId error:', err);
    res.status(500).json({ error: 'Suhbat tarixini yuklashda xatolik.' });
  }
});

app.post('/api/conversations/threads/:userId/reply', async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const targetUser = getUserById(userId);
    if (!targetUser) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Javob matnini kiriting.' });
      return;
    }
    if (text.length > 2000) {
      res.status(400).json({ error: 'Javob matni juda uzun.' });
      return;
    }

    const isDemo = targetUser.telegram_id === 100001 || targetUser.telegram_id === 100002 || targetUser.telegram_id < 1_000_000;
    const msgs = listChatMessages(userId, 30);
    const hadBusiness = msgs.some((m) => m.channel === 'business');
    const businessConnectionId = getLatestBusinessConnectionIdForUser(userId);

    if (hadBusiness && !businessConnectionId) {
      res.status(400).json({
        error:
          'Telegram Business ulanishi hozir o‘chirilgan. Javob yuborish uchun Telegramda Settings → Telegram Business → Chatbots orqali botni yoqing.',
      });
      return;
    }

    let delivered = false;
    if (!isDemo) {
      delivered = await sendBotReplyToTelegram(
        targetUser.telegram_id,
        { text },
        hadBusiness ? businessConnectionId ?? undefined : undefined,
      );
      if (!delivered) {
        res.status(502).json({
          error: getTelegramStatus().last_error || 'Telegram orqali xabar yuborib bo‘lmadi.',
        });
        return;
      }
    }

    const saved = appendChatMessage({
      user_id: targetUser.id,
      sender: 'bot',
      text,
      channel: hadBusiness ? 'business' : isDemo ? 'web' : 'bot',
      business_connection_id: hadBusiness ? businessConnectionId : null,
      sender_name: 'Siz (Web Panel)',
    });

    insertAutomationLog(
      targetUser.id,
      hadBusiness ? 'business_manual_reply' : 'manual_reply',
      'success',
      `Web paneldan ${targetUser.full_name || targetUser.username || targetUser.telegram_id} ga javob yuborildi.`,
    );

    res.status(201).json({ ok: true, delivered, message: saved });
  } catch (err) {
    console.error('[FinTask] POST /api/conversations/threads/:userId/reply error:', err);
    res.status(500).json({ error: 'Javob yuborishda xatolik.' });
  }
});

// Create a fresh un-automated test user to verify /start -> /automate flow
app.post('/api/users/test', async (req, res) => {
  try {
    const body = req.body as { full_name?: string; username?: string };
    const fullName =
      typeof body.full_name === 'string' && body.full_name.trim()
        ? body.full_name.trim().slice(0, 120)
        : `Yangi foydalanuvchi #${Math.floor(100 + Math.random() * 899)}`;
    const randomTgId = Math.floor(200000 + Math.random() * 799999);
    const username =
      typeof body.username === 'string' && body.username.trim()
        ? body.username.trim().slice(0, 60)
        : `user_${randomTgId}`;

    const { user } = upsertTelegramUser({
      telegram_id: randomTgId,
      username,
      full_name: fullName,
    });

    const result = await processIncomingMessage({
      telegram_id: user.telegram_id,
      username: user.username,
      full_name: user.full_name,
      text: '/start',
      recordInChat: true,
    });

    res.status(201).json({ user: result.user, replies: result.replies });
  } catch (err) {
    console.error('[FinTask] /api/users/test error:', err);
    res.status(500).json({ error: 'Yangi test foydalanuvchi yaratishda xatolik.' });
  }
});

// Bot chat message endpoint (shares exact AI-managed engine with Telegram)
app.post('/api/bot/message', async (req, res) => {
  try {
    const user = resolveActiveUser(req);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Xabar matni bo‘sh bo‘lmasligi kerak.' });
      return;
    }
    if (text.length > 500) {
      res.status(400).json({ error: 'Xabar matni juda uzun.' });
      return;
    }

    const result = await processIncomingMessage({
      telegram_id: user.telegram_id,
      username: user.username,
      full_name: user.full_name,
      text,
      recordInChat: true,
    });

    res.json({ user: result.user, replies: result.replies });
  } catch (err) {
    console.error('[FinTask] /api/bot/message error:', err);
    res.status(500).json({ error: 'Bot xabarini qayta ishlashda xatolik.' });
  }
});

// Trigger AI proactive suggestion in chat
app.post('/api/bot/ai-suggest', async (req, res) => {
  try {
    const user = resolveActiveUser(req);
    const result = await processIncomingMessage({
      telegram_id: user.telegram_id,
      username: user.username,
      full_name: user.full_name,
      text: '🤖 AI Taklif',
      recordInChat: true,
    });
    res.json({ user: result.user, replies: result.replies });
  } catch (err) {
    console.error('[FinTask] /api/bot/ai-suggest error:', err);
    res.status(500).json({ error: 'AI taklifini olishda xatolik.' });
  }
});

// Bot inline callback endpoint
app.post('/api/bot/callback', async (req, res) => {
  try {
    const user = resolveActiveUser(req);
    const callbackData = typeof req.body?.callback_data === 'string' ? req.body.callback_data.trim() : '';
    if (!callbackData) {
      res.status(400).json({ error: 'Callback ma’lumoti topilmadi.' });
      return;
    }

    const result = await processCallbackQuery({
      telegram_id: user.telegram_id,
      username: user.username,
      full_name: user.full_name,
      callback_data: callbackData,
      recordInChat: true,
    });

    res.json(result);
  } catch (err) {
    console.error('[FinTask] /api/bot/callback error:', err);
    res.status(500).json({ error: 'Tugma amalini bajarishda xatolik.' });
  }
});

// Direct Web App transaction creation (enforces mandatory automation_enabled rule!)
app.post('/api/transactions', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    if (user.automation_enabled !== 1) {
      res.status(403).json({
        error: 'Avtomatlashtirish faollashtirilmagan. Avval botda /automate buyrug‘ini bosing.',
        requiresAutomation: true,
      });
      return;
    }

    const body = req.body as {
      tx_type?: TxType;
      amount?: number;
      category?: string;
      note?: string;
    };

    const txType: TxType = body.tx_type === 'income' ? 'income' : 'expense';
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) {
      res.status(400).json({ error: 'Summa 0 dan katta to‘g‘ri raqam bo‘lishi shart.' });
      return;
    }

    const allowedCats: readonly string[] = txType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const category =
      typeof body.category === 'string' && allowedCats.includes(body.category) ? body.category : 'Boshqa';
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 255) : null;

    const tx = insertTransaction({
      user_id: user.id,
      tx_type: txType,
      amount: Math.round(amount * 100) / 100,
      category,
      note,
    });

    res.status(201).json({ transaction: tx });
  } catch (err) {
    console.error('[FinTask] POST /api/transactions error:', err);
    res.status(500).json({ error: 'Tranzaksiyani saqlashda xatolik.' });
  }
});

// Undo transaction (audit-preserving soft undo)
app.post('/api/transactions/:id/undo', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    if (user.automation_enabled !== 1) {
      res.status(403).json({ error: 'Avval /automate ni faollashtiring.' });
      return;
    }

    const txId = Number(req.params.id);
    if (!Number.isInteger(txId) || txId <= 0) {
      res.status(400).json({ error: 'Noto‘g‘ri yozuv identifikatori.' });
      return;
    }

    const undone = undoTransaction(user.id, txId);
    if (!undone) {
      res.status(404).json({ error: 'Yozuv topilmadi yoki allaqachon bekor qilingan.' });
      return;
    }

    insertAutomationLog(
      user.id,
      'transaction_undone',
      'success',
      `Web ilovadan yozuv #${undone.id} bekor qilindi.`,
    );
    res.json({ transaction: undone });
  } catch (err) {
    console.error('[FinTask] POST /api/transactions/:id/undo error:', err);
    res.status(500).json({ error: 'Yozuvni bekor qilishda xatolik.' });
  }
});

// Create task from Web App (supports natural Uzbek string OR explicit ISO remind_at)
app.post('/api/tasks', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    if (user.automation_enabled !== 1) {
      res.status(403).json({
        error: 'Avtomatlashtirish faollashtirilmagan. Avval /automate ni yoqing.',
        requiresAutomation: true,
      });
      return;
    }

    const body = req.body as {
      naturalInput?: string;
      title?: string;
      remind_at?: string;
    };

    let title = '';
    let remindAtIso = '';

    if (typeof body.naturalInput === 'string' && body.naturalInput.trim()) {
      const parsed = parseUzbekTaskInput(body.naturalInput, user.timezone);
      if (!parsed) {
        res.status(400).json({
          error: 'Vazifa va vaqtni tushunib bo‘lmadi. Masalan: "Ertaga 10:00 da elektr to‘lovi".',
        });
        return;
      }
      title = parsed.title;
      remindAtIso = parsed.remindAtUtc.toISOString().replace(/\.\d{3}Z$/, 'Z');
    } else {
      title = typeof body.title === 'string' ? body.title.trim().slice(0, 255) : '';
      const dt = body.remind_at ? new Date(body.remind_at) : null;
      if (!title || !dt || Number.isNaN(dt.getTime())) {
        res.status(400).json({ error: 'Vazifa matni va to‘g‘ri eslatma vaqtini kiriting.' });
        return;
      }
      remindAtIso = dt.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    const task = insertTask({
      user_id: user.id,
      title,
      remind_at: remindAtIso,
    });

    res.status(201).json({ task });
  } catch (err) {
    console.error('[FinTask] POST /api/tasks error:', err);
    res.status(500).json({ error: 'Vazifani saqlashda xatolik.' });
  }
});

// Update task status (done / snoozed +1h / cancelled)
app.patch('/api/tasks/:id', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    if (user.automation_enabled !== 1) {
      res.status(403).json({ error: 'Avval /automate ni faollashtiring.' });
      return;
    }

    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      res.status(400).json({ error: 'Noto‘g‘ri vazifa ID.' });
      return;
    }

    const action = String((req.body as { action?: string })?.action || '');
    const existing = getTaskById(user.id, taskId);
    if (!existing) {
      res.status(404).json({ error: 'Vazifa topilmadi.' });
      return;
    }

    let status: TaskStatus = 'done';
    let newRemindAt: string | undefined;
    if (action === 'done') {
      status = 'done';
    } else if (action === 'snooze') {
      status = 'snoozed';
      const baseMs = Math.max(Date.now(), new Date(existing.remind_at).getTime());
      newRemindAt = new Date(baseMs + 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    } else if (action === 'cancel') {
      status = 'cancelled';
    } else {
      res.status(400).json({ error: 'Noto‘g‘ri vazifa amali.' });
      return;
    }

    const updated = updateTaskStatus(user.id, taskId, status, newRemindAt);
    res.json({ task: updated });
  } catch (err) {
    console.error('[FinTask] PATCH /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Vazifani yangilashda xatolik.' });
  }
});

// Automation toggle & user settings
app.patch('/api/settings', (req, res) => {
  try {
    const user = resolveActiveUser(req);
    const body = req.body as {
      automation_enabled?: boolean;
      currency?: string;
      timezone?: string;
      daily_report_enabled?: boolean;
      daily_report_time?: string;
    };

    let currentUser = user;

    if (typeof body.automation_enabled === 'boolean') {
      currentUser = setAutomationEnabled(
        user.id,
        body.automation_enabled,
        body.automation_enabled ? 'enabled' : 'paused',
        body.automation_enabled
          ? 'Avtomatlashtirish web panel orqali yoqildi (/automate).'
          : 'Avtomatlashtirish web panel orqali to‘xtatildi (Pause).',
      );
      setSessionState(user.id, { step: 'idle' });
      appendChatMessage({
        user_id: user.id,
        sender: 'bot',
        text: body.automation_enabled
          ? '⚡ Avtomatlashtirish web panel orqali faollashtirildi! Asosiy menyu ochildi.'
          : '⏸ Avtomatlashtirish vaqtincha to‘xtatildi. Qayta yoqish uchun /automate buyrug‘ini bosing.',
        reply_keyboard: body.automation_enabled ? MAIN_REPLY_KEYBOARD : null,
        inline_buttons: body.automation_enabled
          ? null
          : [[{ text: '⚡ Qayta yoqish (/automate)', callback_data: 'automate_enable' }]],
      });
    }

    if (body.currency !== undefined) {
      if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(body.currency)) {
        res.status(400).json({ error: 'Qo‘llab-quvvatlanmaydigan valyuta.' });
        return;
      }
    }

    if (body.timezone !== undefined) {
      if (!isValidTimezone(body.timezone)) {
        res.status(400).json({ error: 'Noto‘g‘ri vaqt zonasi.' });
        return;
      }
    }

    if (body.daily_report_time !== undefined) {
      if (!isValidTimeHHMM(body.daily_report_time)) {
        res.status(400).json({ error: 'Kunlik hisobot vaqti HH:MM formatida bo‘lishi kerak.' });
        return;
      }
    }

    currentUser = updateUserSettings(currentUser.id, {
      currency: body.currency,
      timezone: body.timezone,
      daily_report_enabled: body.daily_report_enabled,
      daily_report_time: body.daily_report_time,
    });

    res.json({ user: currentUser });
  } catch (err) {
    console.error('[FinTask] PATCH /api/settings error:', err);
    res.status(500).json({ error: 'Sozlamalarni saqlashda xatolik.' });
  }
});

// Telegram Business / Manager AI auto-reply settings
app.patch('/api/business/settings', (req, res) => {
  try {
    const body = req.body as {
      enabled?: boolean;
      prompt?: string;
    };

    if (typeof body.enabled === 'boolean') {
      setBotConfig('business_auto_reply_enabled', body.enabled ? 'true' : 'false');
    }
    if (typeof body.prompt === 'string') {
      setBotConfig('business_ai_prompt', body.prompt.trim().slice(0, 2000));
    }
    notifyWorkspaceUpdate('business_settings');

    res.json({
      businessAutoReplyEnabled: getBotConfig('business_auto_reply_enabled') !== 'false',
      businessAiPrompt: getBotConfig('business_ai_prompt') || '',
      businessConnections: listBusinessConnections(),
    });
  } catch (err) {
    console.error('[FinTask] PATCH /api/business/settings error:', err);
    res.status(500).json({ error: 'Business avto-javob sozlamalarini saqlashda xatolik.' });
  }
});

// Trigger daily summary or due reminder check immediately (for instant verification)
app.post('/api/scheduler/trigger-daily', async (req, res) => {
  try {
    const user = resolveActiveUser(req);
    if (user.automation_enabled !== 1) {
      res.status(403).json({ error: 'Avtomatlashtirish faol emas. Kunlik hisobot yuborilmadi.' });
      return;
    }

    const tick = await runSchedulerTick(user.id);
    const reportText = `🌙 Kunlik xulosa (Qo‘lda tekshiruv)\n\n${formatReportText(user, 'today')}`;
    appendChatMessage({
      user_id: user.id,
      sender: 'bot',
      text: reportText,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });

    if (user.telegram_id !== 100001 && user.telegram_id !== 100002) {
      await sendBotReplyToTelegram(user.telegram_id, {
        text: reportText,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
    }

    insertAutomationLog(
      user.id,
      'daily_report_sent',
      'success',
      `Kunlik xulosa bot chatiga va hisobga yuborildi.`,
    );

    res.json({ ok: true, tick });
  } catch (err) {
    console.error('[FinTask] POST /api/scheduler/trigger-daily error:', err);
    res.status(500).json({ error: 'Hisobot yuborishda xatolik.' });
  }
});

// ========================
// Admin Auth & Console APIs (Ctrl+Shift Admin Panel)
// ========================

app.get('/api/admin/status', (_req, res) => {
  res.json(getAdminAuthStatus());
});

app.post('/api/admin/bootstrap', (req, res) => {
  const { username, password } = (req.body || {}) as { username?: string; password?: string };
  if (typeof username !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Login va parolni kiriting.' });
    return;
  }
  const result = bootstrapAdminAccount(username, password);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  const token = issueAdminToken(username.trim());
  res.status(201).json({ token, username: username.trim() });
});

app.post('/api/admin/login', (req, res) => {
  const { username, password } = (req.body || {}) as { username?: string; password?: string };
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    res.status(400).json({ error: 'Login va parolni kiriting.' });
    return;
  }
  const ok = verifyAdminLogin(username, password);
  if (!ok) {
    res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
    return;
  }
  const token = issueAdminToken(username.trim());
  res.json({ token, username: username.trim() });
});

app.get('/api/admin/overview', requireAdminAuth, (req, res) => {
  try {
    const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
    res.json({
      adminUser,
      globalStats: getGlobalStats(),
      telegramStatus: getTelegramStatus(),
      aiConfigured: isAiConfigured(),
      users: listAdminUserSummaries(),
      logs: listAllAutomationLogs(120),
      conversations: listAllChatFeed(150),
    });
  } catch (err) {
    console.error('[FinTask] /api/admin/overview error:', err);
    res.status(500).json({ error: 'Admin ma’lumotlarini olishda xatolik.' });
  }
});

app.post('/api/admin/users/:id/automation', requireAdminAuth, (req, res) => {
  try {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const enabled = Boolean((req.body as { enabled?: boolean })?.enabled);
    const updated = setAutomationEnabled(
      userId,
      enabled,
      enabled ? 'admin_enabled' : 'admin_paused',
      enabled
        ? 'Admin panel orqali avtomatlashtirish yoqildi.'
        : 'Admin panel orqali avtomatlashtirish to‘xtatildi.',
    );
    res.json({ user: updated });
  } catch (err) {
    console.error('[FinTask] /api/admin/users/:id/automation error:', err);
    res.status(500).json({ error: 'Foydalanuvchi holatini yangilashda xatolik.' });
  }
});

app.post('/api/admin/scheduler/tick', requireAdminAuth, async (_req, res) => {
  try {
    const tick = await runSchedulerTick();
    res.json({ ok: true, tick });
  } catch (err) {
    console.error('[FinTask] /api/admin/scheduler/tick error:', err);
    res.status(500).json({ error: 'Scheduler ishga tushirishda xatolik.' });
  }
});

app.get('/api/admin/backup', requireAdminAuth, (_req, res) => {
  try {
    const backup = exportFullDatabaseBackup();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fintask-uzbot-backup.json"');
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    console.error('[FinTask] /api/admin/backup error:', err);
    res.status(500).json({ error: 'Zaxira nusxani yaratishda xatolik.' });
  }
});

// Reconnect Telegram polling (using configured Secrets or Admin token)
app.post('/api/telegram/reconnect', async (_req, res) => {
  try {
    const status = await startTelegramBridge();
    res.json({ telegramStatus: status });
  } catch (err) {
    console.error('[FinTask] /api/telegram/reconnect error:', err);
    res.status(500).json({ error: 'Telegram botni qayta ulashda xatolik.' });
  }
});

// Admin-protected Telegram bot token configuration (stored server-side only)
app.post('/api/admin/telegram/token', requireAdminAuth, async (req, res) => {
  try {
    const rawToken = typeof (req.body as { token?: string })?.token === 'string'
      ? (req.body as { token: string }).token
      : '';
    const result = await saveAndConnectTelegramToken(rawToken);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Token ulanmadi.', telegramStatus: result.status });
      return;
    }
    res.json({ ok: true, telegramStatus: result.status });
  } catch (err) {
    console.error('[FinTask] POST /api/admin/telegram/token error:', err);
    res.status(500).json({ error: 'Telegram tokenini saqlashda xatolik.' });
  }
});

app.delete('/api/admin/telegram/token', requireAdminAuth, async (_req, res) => {
  try {
    const status = await clearAdminTelegramToken();
    res.json({ ok: true, telegramStatus: status });
  } catch (err) {
    console.error('[FinTask] DELETE /api/admin/telegram/token error:', err);
    res.status(500).json({ error: 'Tokenni tozalashda xatolik.' });
  }
});

// Real Telegram webhook endpoint
app.post('/api/telegram/webhook', async (req, res) => {
  try {
    if (req.body && typeof req.body === 'object') {
      await handleTelegramUpdate(req.body as Record<string, unknown>);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[FinTask] Webhook error:', err);
    res.status(200).json({ ok: true });
  }
});

// Expose Python aiogram v3 files safely for inspection/deployment
app.get('/api/python-bot-files', (_req, res) => {
  try {
    const botRoot = path.resolve(process.cwd(), 'fintask_bot');
    if (!fs.existsSync(botRoot)) {
      res.json({ files: [] });
      return;
    }
    const collected: Array<{ path: string; content: string }> = [];
    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (!full.startsWith(botRoot + path.sep)) continue;
        if (entry.isDirectory()) {
          if (entry.name === '__pycache__' || entry.name === '.venv') continue;
          walk(full);
        } else {
          const rel = path.relative(botRoot, full).replace(/\\/g, '/');
          collected.push({
            path: `fintask_bot/${rel}`,
            content: fs.readFileSync(full, 'utf8'),
          });
        }
      }
    };
    walk(botRoot);
    res.json({ files: collected });
  } catch (err) {
    console.error('[FinTask] /api/python-bot-files error:', err);
    res.status(500).json({ error: 'Python fayllarini o‘qishda xatolik.' });
  }
});

async function bootstrap(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FinTask UzBot server listening on http://0.0.0.0:${PORT}`);
    startScheduler();
    void startTelegramBridge();
  });
}

void bootstrap();
