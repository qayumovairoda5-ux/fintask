import {
  generateProactiveSuggestion,
  manageBotConversationWithAI,
} from './aiAssistant.ts';
import {
  appendChatMessage,
  getQuickAction,
  getReportSummary,
  getSessionState,
  getTaskById,
  insertAutomationLog,
  insertTask,
  insertTransaction,
  listChatMessages,
  listTasks,
  saveQuickAction,
  setAutomationEnabled,
  setSessionState,
  undoTransaction,
  updateTaskStatus,
  updateUserSettings,
  upsertTelegramUser,
} from './db.ts';
import {
  formatUtcInTimezone,
  getZonedParts,
  isValidTimeHHMM,
  isValidTimezone,
  parseUzbekTaskInput,
  SUPPORTED_CURRENCIES,
  SUPPORTED_TIMEZONES,
  zonedWallClockToUtc,
} from './timeUtils.ts';
import type { DbUser, InlineButton, ReportPeriod, TxType } from './types.ts';

export const EXPENSE_CATEGORIES = [
  'Oziq-ovqat',
  'Transport',
  'Kommunal',
  'Uy-joy / Ijara',
  'Sog‘liq',
  'Ta’lim',
  'Aloqa / Internet',
  'Kiyim-kechak',
  'Boshqa',
] as const;

export const INCOME_CATEGORIES = [
  'Maosh',
  'Frilans',
  'Biznes / Savdo',
  'Bonus / Sovg‘a',
  'Boshqa',
] as const;

export const MAIN_REPLY_KEYBOARD: string[][] = [
  ['➕ Kirim / Chiqim', '📋 Vazifalar'],
  ['📊 Hisobot', '🤖 AI Taklif'],
  ['⚡ Avtomatlashtirish', '⚙️ Sozlamalar'],
  ['❓ Yordam'],
];

export interface BotReply {
  text: string;
  inline_buttons?: InlineButton[][];
  reply_keyboard?: string[][] | null;
  remove_keyboard?: boolean;
  suggestion_text?: string | null;
}

export function formatAmount(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('uz-UZ', {
    maximumFractionDigits: 2,
  }).format(amount);
  return `${formatted} ${currency}`;
}

function inferCategory(txType: TxType, note: string | null): string {
  if (!note) return 'Boshqa';
  const lower = note.toLowerCase();
  if (txType === 'income') {
    if (/(oylik|maosh|avans|ish haqi)/i.test(lower)) return 'Maosh';
    if (/(frilans|loyiha|zakaz|buyurtma)/i.test(lower)) return 'Frilans';
    if (/(savdo|biznes|do['‘’`]?kon|tushum)/i.test(lower)) return 'Biznes / Savdo';
    if (/(bonus|sovg['‘’`]?a|mukofot|stipendiya)/i.test(lower)) return 'Bonus / Sovg‘a';
    return 'Boshqa';
  }
  if (/(tushlik|nonushta|kechki|ovqat|oziq|choy|kofe|bozor|non)/i.test(lower)) return 'Oziq-ovqat';
  if (/(taksi|yandex|metro|avtobus|benzin|yo['‘’`]?l|transport)/i.test(lower)) return 'Transport';
  if (/(elektr|svet|gaz|suv|kommunal|chiqindi)/i.test(lower)) return 'Kommunal';
  if (/(ijara|kvartira|uy|joy)/i.test(lower)) return 'Uy-joy / Ijara';
  if (/(dori|shifokor|klinika|sog['‘’`]?liq|tish)/i.test(lower)) return 'Sog‘liq';
  if (/(kurs|kitob|ta['‘’`]?lim|universitet|o['‘’`]?qish)/i.test(lower)) return 'Ta’lim';
  if (/(internet|wifi|tarif|telefon|aloqa|beeline|ucell|uzmobile)/i.test(lower)) return 'Aloqa / Internet';
  if (/(kiyim|oyoq|krossovka|ko['‘’`]?ylak|kurtka)/i.test(lower)) return 'Kiyim-kechak';
  return 'Boshqa';
}

export function formatReportText(user: DbUser, period: ReportPeriod): string {
  const report = getReportSummary(user.id, period, user.timezone);
  const lines = [
    `📊 Hisobot — ${report.period_label}`,
    '',
    `➕ Jami kirim: ${formatAmount(report.total_income, user.currency)}`,
    `➖ Jami chiqim: ${formatAmount(report.total_expense, user.currency)}`,
    `💰 Sof qoldiq: ${formatAmount(report.net_balance, user.currency)}`,
    `🧾 Faol yozuvlar: ${report.tx_count} ta`,
  ];

  if (report.top_categories.length > 0) {
    lines.push('', '🏷 Eng ko‘p xarajat qilingan TOP-3 kategoriya:');
    report.top_categories.forEach((cat, idx) => {
      lines.push(`${idx + 1}. ${cat.category} — ${formatAmount(cat.amount, user.currency)} (${cat.percentage}%)`);
    });
  } else {
    lines.push('', 'Ushbu davr uchun xarajat yozuvlari hali mavjud emas.');
  }
  return lines.join('\n');
}

function parsePositiveNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/,/g, '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 1_000_000_000_000) return null;
  return Math.round(num * 100) / 100;
}

function buildBlockedReply(): BotReply {
  return {
    text:
      '🔒 Bot funksiyalari hozircha faollashtirilmagan.\n\n' +
      'Kirim/chiqim yozish, AI suhbati, vazifa eslatmalari va hisobotlardan foydalanish uchun avval /automate buyrug‘ini bosing.',
    inline_buttons: [[{ text: '⚡ /automate ni faollashtirish', callback_data: 'automate_enable' }]],
    remove_keyboard: true,
    reply_keyboard: null,
  };
}

function buildHelpText(): string {
  return [
    '❓ FinTask UzBot — Yordam',
    '',
    'Tezkor kirim/chiqim:',
    '• -45000 tushlik (chiqim)',
    '• +3500000 oylik (kirim)',
    '• Yoki erkin matnda: "Bugun taksiga 35 ming sarfladim"',
    '',
    'Vazifa va eslatma:',
    '• Ertaga 10:00 da elektr to‘lovi',
    '• Bugun 18:30 hisobot yuborish',
    '• 30 daqiqadan keyin qo‘ng‘iroq qilish',
    '',
    'AI boshqaruvi va takliflar:',
    '• Istalgan moliyaviy savol bering yoki 🤖 AI Taklif tugmasini bosing',
    '',
    'Asosiy buyruqlar:',
    '• /start — Profilni boshlash',
    '• /automate — Avtomatlashtirishni yoqish',
    '• /taklif — AI tahlil va taklif olish',
  ].join('\n');
}

function buildAiActionButtons(userId: number, actions: Array<{ label: string; command: string }>): InlineButton[][] {
  if (!actions || actions.length === 0) return [];
  const row: InlineButton[] = [];
  for (const act of actions.slice(0, 2)) {
    const actionId = saveQuickAction(userId, act.command);
    row.push({
      text: act.label.slice(0, 40),
      callback_data: `ai_act:${actionId}`,
    });
  }
  return row.length > 0 ? [row] : [];
}

function fallbackTomorrowMorning(timeZone: string): Date {
  const now = new Date();
  const local = getZonedParts(now, timeZone);
  const tomorrow = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  return zonedWallClockToUtc(
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    9,
    0,
    timeZone,
  );
}

export async function processIncomingMessage(params: {
  telegram_id: number;
  username?: string | null;
  full_name?: string | null;
  text: string;
  recordInChat?: boolean;
}): Promise<{ user: DbUser; replies: BotReply[] }> {
  const { user, isNew } = upsertTelegramUser({
    telegram_id: params.telegram_id,
    username: params.username,
    full_name: params.full_name,
  });

  const rawText = params.text.trim();
  const recordChat = params.recordInChat !== false;

  if (recordChat && rawText) {
    appendChatMessage({
      user_id: user.id,
      sender: 'user',
      text: rawText,
    });
  }

  const replies: BotReply[] = [];
  const lower = rawText.toLowerCase();

  // 1. /start — always allowed
  if (lower === '/start' || lower.startsWith('/start ')) {
    setSessionState(user.id, { step: 'idle' });
    const name = user.full_name || user.username || 'foydalanuvchi';
    if (user.automation_enabled === 1) {
      replies.push({
        text:
          `Assalomu alaykum, ${name}!\n\n` +
          `FinTask UzBot sizning shaxsiy moliya va vazifa eslatmalaringizni AI yordamida boshqarishga tayyor.\n` +
          `Avtomatlashtirish allaqachon faol. Quyidagi menyudan foydalaning:`,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
    } else {
      replies.push({
        text:
          `Assalomu alaykum, ${name}! FinTask UzBot ga xush kelibsiz.\n\n` +
          `Bot imkoniyatlari:\n` +
          `• Daromad va xarajatlarni tezkor (-45000 tushlik) yoki erkin matnda kiritish\n` +
          `• AI suhbat boshqaruvi va shaxsiy moliyaviy takliflar\n` +
          `• Vazifalar belgilash va vaqtida avtomatik eslatma olish\n` +
          `• Kunlik, haftalik va oylik hisobotlar (TOP-3 xarajat kategoriyalari bilan)\n\n` +
          (isNew ? `Hisobingiz yaratildi (${user.currency}, ${user.timezone}).\n` : '') +
          `Davom etish va barcha funksiyalarni ochish uchun /automate buyrug‘ini bosing.`,
        inline_buttons: [[{ text: '⚡ /automate ni yoqish', callback_data: 'automate_enable' }]],
        remove_keyboard: true,
        reply_keyboard: null,
      });
    }
    return persistBotReplies(user, replies, recordChat);
  }

  // 2. /automate — always allowed
  if (lower === '/automate' || lower.startsWith('/automate ')) {
    setSessionState(user.id, { step: 'idle' });
    const updatedUser = setAutomationEnabled(
      user.id,
      true,
      'enabled',
      'Avtomatlashtirish faollashtirildi (/automate). Asosiy menyu va eslatmalar ishga tushdi.',
    );
    replies.push({
      text:
        '⚡ Avtomatlashtirish muvaffaqiyatli faollashtirildi!\n\n' +
        'Endi kirim/chiqim yozish, AI suhbat va takliflar, vazifa eslatmalari hamda kunlik hisobotlar to‘liq ishlaydi.\n' +
        'Tezkor misol: -45000 tushlik yoki "Bugun taksiga 30 ming sarfladim"',
      suggestion_text:
        '💡 Taklif: Birinchi xarajatingizni kiriting yoki 🤖 AI Taklif tugmasini bosib oylik tahlil oling.',
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(updatedUser, replies, recordChat);
  }

  // 3. Mandatory Middleware: automation_check
  if (user.automation_enabled !== 1) {
    insertAutomationLog(
      user.id,
      'blocked_middleware',
      'skipped',
      `Foydalanuvchi /automate yoqmasdan amal bajarishga urindi: "${rawText.slice(0, 60)}"`,
    );
    replies.push(buildBlockedReply());
    return persistBotReplies(user, replies, recordChat);
  }

  // From here on, automation_enabled === 1
  const session = getSessionState(user.id);

  // Cancel any active FSM step
  if (rawText === '❌ Bekor qilish' || lower === '/cancel') {
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text: 'Amal bekor qilindi. Asosiy menyudasiz.',
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  // Handle Main Menu Buttons first (resets active FSM cleanly)
  if (rawText === '➕ Kirim / Chiqim') {
    setSessionState(user.id, { step: 'tx_type' });
    replies.push({
      text: 'Yozuv turini tanlang:',
      inline_buttons: [
        [
          { text: '➕ Kirim', callback_data: 'fsm_tx_type:income' },
          { text: '➖ Chiqim', callback_data: 'fsm_tx_type:expense' },
        ],
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '📋 Vazifalar') {
    setSessionState(user.id, { step: 'task_input' });
    const tasks = listTasks(user.id, 10).filter((t) => t.status === 'pending' || t.status === 'snoozed');
    const lines = ['📋 Vazifalar va eslatmalar', ''];
    if (tasks.length === 0) {
      lines.push('Hozircha faol vazifalar yo‘q.');
    } else {
      tasks.slice(0, 5).forEach((t, idx) => {
        const when = formatUtcInTimezone(t.remind_at, user.timezone);
        lines.push(`${idx + 1}. ${t.title} — ${when}`);
      });
    }
    lines.push(
      '',
      'Yangi vazifa qo‘shish uchun matn va vaqtni yozing:',
      'Masalan: Ertaga 10:00 da elektr to‘lovi',
    );
    const taskButtons: InlineButton[][] = tasks.slice(0, 3).map((t) => [
      { text: `✅ #${t.id}`, callback_data: `task_done:${t.id}` },
      { text: `⏰ +1s #${t.id}`, callback_data: `task_snooze:${t.id}` },
      { text: `🗑 #${t.id}`, callback_data: `task_cancel:${t.id}` },
    ]);
    replies.push({
      text: lines.join('\n'),
      inline_buttons: taskButtons.length > 0 ? taskButtons : undefined,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '📊 Hisobot') {
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text: formatReportText(user, 'today'),
      inline_buttons: [
        [
          { text: 'Bugun', callback_data: 'report:today' },
          { text: 'Oxirgi 7 kun', callback_data: 'report:7d' },
        ],
        [
          { text: 'Joriy oy', callback_data: 'report:this_month' },
          { text: 'O‘tgan oy', callback_data: 'report:last_month' },
        ],
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '🤖 AI Taklif' || lower === '/taklif') {
    setSessionState(user.id, { step: 'idle' });
    try {
      const monthReport = getReportSummary(user.id, 'this_month', user.timezone);
      const todayReport = getReportSummary(user.id, 'today', user.timezone);
      const activeTasks = listTasks(user.id, 10).filter((t) => t.status === 'pending' || t.status === 'snoozed');
      const suggestion = await generateProactiveSuggestion({
        user,
        monthReport,
        todayReport,
        activeTasks,
      });
      const aiButtons = buildAiActionButtons(user.id, suggestion.suggested_actions);
      replies.push({
        text: `🤖 AI Moliyaviy Tahlil va Taklif\n\n${suggestion.suggestion_text}`,
        suggestion_text: suggestion.suggestion_text,
        inline_buttons: aiButtons.length > 0 ? aiButtons : undefined,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI xizmatida xatolik yuz berdi.';
      insertAutomationLog(user.id, 'ai_suggestion_error', 'failed', msg);
      replies.push({
        text: `⚠️ AI taklif olishda xatolik: ${msg}`,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
    }
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '⚡ Avtomatlashtirish') {
    setSessionState(user.id, { step: 'idle' });
    const actDate = user.automation_activated_at
      ? formatUtcInTimezone(user.automation_activated_at, user.timezone)
      : '—';
    replies.push({
      text:
        `⚡ Avtomatlashtirish holati: Faol\n` +
        `Faollashtirilgan: ${actDate}\n` +
        `Kunlik hisobot: ${user.daily_report_enabled === 1 ? `Yoqilgan (${user.daily_report_time})` : 'O‘chirilgan'}\n\n` +
        `Agar vaqtincha to‘xtatmoqchi bo‘lsangiz, Pause tugmasini bosing.`,
      inline_buttons: [[{ text: '⏸ Pause (To‘xtatish)', callback_data: 'automate_pause' }]],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '⚙️ Sozlamalar') {
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text:
        `⚙️ Joriy sozlamalar:\n` +
        `• Valyuta: ${user.currency}\n` +
        `• Vaqt zonasi: ${user.timezone}\n` +
        `• Kunlik hisobot: ${user.daily_report_enabled === 1 ? 'Yoqilgan' : 'O‘chirilgan'} (${user.daily_report_time})`,
      inline_buttons: [
        [
          { text: 'UZS', callback_data: 'set_curr:UZS' },
          { text: 'USD', callback_data: 'set_curr:USD' },
          { text: 'RUB', callback_data: 'set_curr:RUB' },
          { text: 'EUR', callback_data: 'set_curr:EUR' },
        ],
        [
          { text: 'Asia/Tashkent', callback_data: 'set_tz:Asia/Tashkent' },
          { text: 'UTC', callback_data: 'set_tz:UTC' },
        ],
        [
          { text: '20:00', callback_data: 'set_rtime:20:00' },
          { text: '21:00', callback_data: 'set_rtime:21:00' },
          { text: '22:00', callback_data: 'set_rtime:22:00' },
          { text: 'Qo‘lda HH:MM', callback_data: 'set_rtime_custom' },
        ],
        [
          {
            text: user.daily_report_enabled === 1 ? '🔕 Kunlik hisobotni o‘chirish' : '🔔 Kunlik hisobotni yoqish',
            callback_data: 'toggle_daily_report',
          },
          { text: '⏸ Pause', callback_data: 'automate_pause' },
        ],
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (rawText === '❓ Yordam' || lower === '/help') {
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text: buildHelpText(),
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  // Handle FSM States
  if (session.step === 'tx_amount' && session.tx_type) {
    const amount = parsePositiveNumber(rawText);
    if (amount === null) {
      replies.push({
        text: '⚠️ Noto‘g‘ri summa kiritildi. Iltimos, 0 dan katta musbat son kiriting (masalan: 45000).',
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }
    setSessionState(user.id, { step: 'tx_category', tx_type: session.tx_type, amount });
    const cats = session.tx_type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const catButtons: InlineButton[][] = [];
    for (let i = 0; i < cats.length; i += 2) {
      const row: InlineButton[] = [{ text: cats[i], callback_data: `fsm_cat:${cats[i]}` }];
      if (cats[i + 1]) row.push({ text: cats[i + 1], callback_data: `fsm_cat:${cats[i + 1]}` });
      catButtons.push(row);
    }
    replies.push({
      text: `Summa: ${formatAmount(amount, user.currency)}\nKategoriyani tanlang:`,
      inline_buttons: catButtons,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (session.step === 'tx_note' && session.tx_type && session.amount && session.category) {
    const note = rawText === 'O‘tkazib yuborish' ? null : rawText.slice(0, 255);
    const tx = insertTransaction({
      user_id: user.id,
      tx_type: session.tx_type,
      amount: session.amount,
      category: session.category,
      note,
    });
    setSessionState(user.id, { step: 'idle' });
    const label = tx.tx_type === 'income' ? '➕ Kirim' : '➖ Chiqim';
    replies.push({
      text:
        `✅ ${label} saqlandi!\n` +
        `Summa: ${formatAmount(tx.amount, user.currency)}\n` +
        `Kategoriya: ${tx.category}` +
        (tx.note ? `\nIzoh: ${tx.note}` : ''),
      inline_buttons: [[{ text: '↩️ Bekor qilish', callback_data: `undo_tx:${tx.id}` }]],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (session.step === 'settings_report_time') {
    if (!isValidTimeHHMM(rawText)) {
      replies.push({
        text: '⚠️ Vaqt formati noto‘g‘ri. HH:MM ko‘rinishida kiriting (masalan: 20:30).',
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }
    const updatedUser = updateUserSettings(user.id, { daily_report_time: rawText.trim() });
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text: `✅ Kunlik hisobot vaqti ${updatedUser.daily_report_time} ga o‘zgartirildi.`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(updatedUser, replies, recordChat);
  }

  // Quick Transaction format: -45000 tushlik OR +3500000 oylik
  const quickMatch = rawText.match(/^([+-])\s*([^\s]+)(?:\s+(.*))?$/);
  if (quickMatch) {
    const sign = quickMatch[1];
    const numRaw = quickMatch[2];
    const noteRaw = quickMatch[3]?.trim() || null;
    const amount = parsePositiveNumber(numRaw);
    if (amount === null) {
      replies.push({
        text: '⚠️ Summa noto‘g‘ri kiritildi. Masalan: -45000 tushlik yoki +3500000 oylik.',
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }
    const txType: TxType = sign === '+' ? 'income' : 'expense';
    const category = inferCategory(txType, noteRaw);
    const tx = insertTransaction({
      user_id: user.id,
      tx_type: txType,
      amount,
      category,
      note: noteRaw ? noteRaw.slice(0, 255) : null,
    });
    setSessionState(user.id, { step: 'idle' });
    const label = txType === 'income' ? '➕ Kirim' : '➖ Chiqim';

    let suggestionText: string | null = null;
    let extraButtons: InlineButton[][] = [];
    try {
      const monthReport = getReportSummary(user.id, 'this_month', user.timezone);
      const todayReport = getReportSummary(user.id, 'today', user.timezone);
      const activeTasks = listTasks(user.id, 10).filter((t) => t.status === 'pending' || t.status === 'snoozed');
      const aiSug = await generateProactiveSuggestion({
        user,
        monthReport,
        todayReport,
        activeTasks,
        recentEvent: `${label} ${formatAmount(tx.amount, user.currency)} (${tx.category}${tx.note ? ` - ${tx.note}` : ''})`,
      });
      suggestionText = aiSug.suggestion_text;
      extraButtons = buildAiActionButtons(user.id, aiSug.suggested_actions);
    } catch {
      // Quick transaction still succeeds cleanly even if AI suggestion fails
    }

    replies.push({
      text:
        `✅ ${label} saqlandi!\n` +
        `Summa: ${formatAmount(tx.amount, user.currency)}\n` +
        `Kategoriya: ${tx.category}` +
        (tx.note ? `\nIzoh: ${tx.note}` : ''),
      suggestion_text: suggestionText,
      inline_buttons: [
        [{ text: '↩️ Bekor qilish', callback_data: `undo_tx:${tx.id}` }],
        ...extraButtons,
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  // Direct Uzbek Task Pattern match (deterministic fast path)
  const parsedTask = parseUzbekTaskInput(rawText, user.timezone);
  if (parsedTask) {
    const task = insertTask({
      user_id: user.id,
      title: parsedTask.title,
      remind_at: parsedTask.remindAtUtc.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
    setSessionState(user.id, { step: 'idle' });
    const formattedLocal = formatUtcInTimezone(task.remind_at, user.timezone);
    replies.push({
      text:
        `📌 Vazifa rejalashtirildi!\n` +
        `Vazifa: ${task.title}\n` +
        `Eslatma vaqti: ${formattedLocal} (${user.timezone})`,
      inline_buttons: [
        [
          { text: '✅ Bajarildi', callback_data: `task_done:${task.id}` },
          { text: '⏰ 1 soatga surish', callback_data: `task_snooze:${task.id}` },
          { text: '🗑 O‘chirish', callback_data: `task_cancel:${task.id}` },
        ],
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  // AI Conversation Manager (handles natural language transactions, tasks, reports, financial Q&A & proactive suggestions)
  try {
    const recentMessages = listChatMessages(user.id, 10);
    const monthReport = getReportSummary(user.id, 'this_month', user.timezone);
    const todayReport = getReportSummary(user.id, 'today', user.timezone);
    const activeTasks = listTasks(user.id, 10).filter((t) => t.status === 'pending' || t.status === 'snoozed');

    const aiDecision = await manageBotConversationWithAI({
      user,
      userMessage: rawText,
      recentMessages,
      monthReport,
      todayReport,
      activeTasks,
    });

    const aiActionRows = buildAiActionButtons(user.id, aiDecision.suggested_actions);

    if (
      aiDecision.intent === 'record_transaction' &&
      typeof aiDecision.amount === 'number' &&
      Number.isFinite(aiDecision.amount) &&
      aiDecision.amount > 0 &&
      aiDecision.amount <= 1_000_000_000_000
    ) {
      const txType: TxType = aiDecision.tx_type === 'income' ? 'income' : 'expense';
      const allowed: readonly string[] = txType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
      const category =
        aiDecision.category && allowed.includes(aiDecision.category)
          ? aiDecision.category
          : inferCategory(txType, aiDecision.note ?? rawText);
      const tx = insertTransaction({
        user_id: user.id,
        tx_type: txType,
        amount: Math.round(aiDecision.amount * 100) / 100,
        category,
        note: (aiDecision.note || rawText).slice(0, 255),
      });
      setSessionState(user.id, { step: 'idle' });
      const label = txType === 'income' ? '➕ Kirim' : '➖ Chiqim';
      replies.push({
        text:
          `${aiDecision.reply_text}\n\n` +
          `✅ ${label} saqlandi: ${formatAmount(tx.amount, user.currency)} (${tx.category})`,
        suggestion_text: aiDecision.suggestion_text,
        inline_buttons: [
          [{ text: '↩️ Bekor qilish', callback_data: `undo_tx:${tx.id}` }],
          ...aiActionRows,
        ],
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }

    if (aiDecision.intent === 'create_task' && aiDecision.task_title?.trim()) {
      const title = aiDecision.task_title.trim().slice(0, 255);
      const whenExpr = aiDecision.task_when_uz ? `${aiDecision.task_when_uz} ${title}` : '';
      const parsedFromAi = whenExpr ? parseUzbekTaskInput(whenExpr, user.timezone) : null;
      const remindAtUtc = parsedFromAi ? parsedFromAi.remindAtUtc : fallbackTomorrowMorning(user.timezone);

      const task = insertTask({
        user_id: user.id,
        title,
        remind_at: remindAtUtc.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      });
      setSessionState(user.id, { step: 'idle' });
      const formattedLocal = formatUtcInTimezone(task.remind_at, user.timezone);
      replies.push({
        text:
          `${aiDecision.reply_text}\n\n` +
          `📌 Vazifa: ${task.title}\n🕒 Eslatma: ${formattedLocal} (${user.timezone})`,
        suggestion_text: aiDecision.suggestion_text,
        inline_buttons: [
          [
            { text: '✅ Bajarildi', callback_data: `task_done:${task.id}` },
            { text: '⏰ 1 soatga surish', callback_data: `task_snooze:${task.id}` },
            { text: '🗑 O‘chirish', callback_data: `task_cancel:${task.id}` },
          ],
          ...aiActionRows,
        ],
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }

    if (aiDecision.intent === 'show_report') {
      const period: ReportPeriod = aiDecision.report_period || 'this_month';
      setSessionState(user.id, { step: 'idle' });
      replies.push({
        text: `${aiDecision.reply_text}\n\n${formatReportText(user, period)}`,
        suggestion_text: aiDecision.suggestion_text,
        inline_buttons: [
          [
            { text: 'Bugun', callback_data: 'report:today' },
            { text: 'Oxirgi 7 kun', callback_data: 'report:7d' },
          ],
          [
            { text: 'Joriy oy', callback_data: 'report:this_month' },
            { text: 'O‘tgan oy', callback_data: 'report:last_month' },
          ],
          ...aiActionRows,
        ],
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }

    // Standard AI conversational reply + proactive suggestion
    setSessionState(user.id, { step: 'idle' });
    replies.push({
      text: aiDecision.reply_text,
      suggestion_text: aiDecision.suggestion_text,
      inline_buttons: aiActionRows.length > 0 ? aiActionRows : undefined,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'AI bilan bog‘lanishda xatolik.';
    insertAutomationLog(user.id, 'ai_chat_error', 'failed', errMsg);
    replies.push({
      text:
        `⚠️ AI suhbat boshqaruvchisidan javob olib bo‘lmadi: ${errMsg}\n\n` +
        `Tezkor buyruqlardan foydalanishingiz mumkin:\n` +
        `• -45000 tushlik\n• +3500000 oylik\n• Ertaga 10:00 da elektr to‘lovi`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }
}

export async function processCallbackQuery(params: {
  telegram_id: number;
  username?: string | null;
  full_name?: string | null;
  callback_data: string;
  recordInChat?: boolean;
}): Promise<{ user: DbUser; replies: BotReply[]; alertText?: string }> {
  const { user } = upsertTelegramUser({
    telegram_id: params.telegram_id,
    username: params.username,
    full_name: params.full_name,
  });

  const data = params.callback_data.trim();
  const recordChat = params.recordInChat !== false;
  const replies: BotReply[] = [];

  if (data === 'automate_enable') {
    const updatedUser = setAutomationEnabled(
      user.id,
      true,
      'enabled',
      'Avtomatlashtirish inline tugma orqali faollashtirildi.',
    );
    setSessionState(updatedUser.id, { step: 'idle' });
    replies.push({
      text: '⚡ Avtomatlashtirish faollashtirildi! Endi asosiy menyudan foydalanishingiz mumkin.',
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return { ...persistBotReplies(updatedUser, replies, recordChat), alertText: 'Avtomatlashtirish yoqildi' };
  }

  // Mandatory middleware check for all other callbacks
  if (user.automation_enabled !== 1) {
    insertAutomationLog(
      user.id,
      'blocked_callback',
      'skipped',
      `Bloklangan inline tugma: ${data}`,
    );
    replies.push(buildBlockedReply());
    return { ...persistBotReplies(user, replies, recordChat), alertText: 'Avval /automate ni bosing' };
  }

  // Handle AI suggested action button click
  if (data.startsWith('ai_act:')) {
    const actionId = Number(data.slice('ai_act:'.length));
    const command = Number.isInteger(actionId) ? getQuickAction(actionId, user.id) : null;
    if (!command) {
      replies.push({ text: 'Taklif muddati tugagan. Yangi xabar yuboring.', reply_keyboard: MAIN_REPLY_KEYBOARD });
      return persistBotReplies(user, replies, recordChat);
    }
    const res = await processIncomingMessage({
      telegram_id: user.telegram_id,
      username: user.username,
      full_name: user.full_name,
      text: command,
      recordInChat: recordChat,
    });
    return { ...res, alertText: 'Bajarildi' };
  }

  if (data === 'automate_pause') {
    const updatedUser = setAutomationEnabled(
      user.id,
      false,
      'paused',
      'Avtomatlashtirish foydalanuvchi tomonidan vaqtincha to‘xtatildi (Pause).',
    );
    setSessionState(updatedUser.id, { step: 'idle' });
    replies.push({
      text:
        '⏸ Avtomatlashtirish vaqtincha to‘xtatildi.\n\n' +
        'Avtomatik eslatmalar va kunlik hisobotlar to‘xtadi. Qayta yoqish uchun /automate buyrug‘ini bosing.',
      inline_buttons: [[{ text: '⚡ Qayta yoqish (/automate)', callback_data: 'automate_enable' }]],
      remove_keyboard: true,
      reply_keyboard: null,
    });
    return { ...persistBotReplies(updatedUser, replies, recordChat), alertText: 'Pause qilindi' };
  }

  if (data.startsWith('fsm_tx_type:')) {
    const txType = data.split(':')[1] === 'income' ? 'income' : 'expense';
    setSessionState(user.id, { step: 'tx_amount', tx_type: txType });
    replies.push({
      text: `${txType === 'income' ? '➕ Kirim' : '➖ Chiqim'} summasini kiriting (${user.currency} da, masalan: 50000):`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (data.startsWith('fsm_cat:')) {
    const category = data.slice('fsm_cat:'.length);
    const session = getSessionState(user.id);
    if (!session.tx_type || !session.amount) {
      setSessionState(user.id, { step: 'idle' });
      replies.push({
        text: 'Sessiya yakunlangan. Qaytadan ➕ Kirim / Chiqim ni bosing.',
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(user, replies, recordChat);
    }
    setSessionState(user.id, {
      step: 'tx_note',
      tx_type: session.tx_type,
      amount: session.amount,
      category,
    });
    replies.push({
      text: `Kategoriya: ${category}\nIzoh kiriting yoki o‘tkazib yuboring:`,
      inline_buttons: [[{ text: 'O‘tkazib yuborish', callback_data: 'fsm_skip_note' }]],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (data === 'fsm_skip_note') {
    const session = getSessionState(user.id);
    if (!session.tx_type || !session.amount || !session.category) {
      setSessionState(user.id, { step: 'idle' });
      replies.push({ text: 'Sessiya yakunlangan.', reply_keyboard: MAIN_REPLY_KEYBOARD });
      return persistBotReplies(user, replies, recordChat);
    }
    const tx = insertTransaction({
      user_id: user.id,
      tx_type: session.tx_type,
      amount: session.amount,
      category: session.category,
      note: null,
    });
    setSessionState(user.id, { step: 'idle' });
    const label = tx.tx_type === 'income' ? '➕ Kirim' : '➖ Chiqim';
    replies.push({
      text:
        `✅ ${label} saqlandi!\n` +
        `Summa: ${formatAmount(tx.amount, user.currency)}\n` +
        `Kategoriya: ${tx.category}`,
      inline_buttons: [[{ text: '↩️ Bekor qilish', callback_data: `undo_tx:${tx.id}` }]],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (data.startsWith('undo_tx:')) {
    const txId = Number(data.split(':')[1]);
    const undone = undoTransaction(user.id, Number.isFinite(txId) ? txId : undefined);
    if (!undone) {
      replies.push({
        text: 'ℹ️ Ushbu yozuv allaqachon bekor qilingan yoki topilmadi.',
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return { ...persistBotReplies(user, replies, recordChat), alertText: 'Allaqachon bekor qilingan' };
    }
    insertAutomationLog(
      user.id,
      'transaction_undone',
      'success',
      `Yozuv #${undone.id} (${formatAmount(undone.amount, user.currency)}) bekor qilindi.`,
    );
    replies.push({
      text: `↩️ Yozuv #${undone.id} (${formatAmount(undone.amount, user.currency)} — ${undone.category}) bekor qilindi. Hisobotlarga qo‘shilmaydi.`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return { ...persistBotReplies(user, replies, recordChat), alertText: 'Yozuv bekor qilindi' };
  }

  if (data.startsWith('task_done:')) {
    const taskId = Number(data.split(':')[1]);
    const updated = updateTaskStatus(user.id, taskId, 'done');
    if (!updated) {
      replies.push({ text: 'Vazifa topilmadi.', reply_keyboard: MAIN_REPLY_KEYBOARD });
      return persistBotReplies(user, replies, recordChat);
    }
    replies.push({
      text: `✅ Vazifa bajarildi deb belgilandi: "${updated.title}"`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return { ...persistBotReplies(user, replies, recordChat), alertText: 'Bajarildi' };
  }

  if (data.startsWith('task_snooze:')) {
    const taskId = Number(data.split(':')[1]);
    const existing = getTaskById(user.id, taskId);
    if (!existing) {
      replies.push({ text: 'Vazifa topilmadi.', reply_keyboard: MAIN_REPLY_KEYBOARD });
      return persistBotReplies(user, replies, recordChat);
    }
    const baseMs = Math.max(Date.now(), new Date(existing.remind_at).getTime());
    const nextIso = new Date(baseMs + 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const updated = updateTaskStatus(user.id, taskId, 'snoozed', nextIso)!;
    replies.push({
      text: `⏰ Vazifa 1 soatga surildi: "${updated.title}"\nYangi vaqt: ${formatUtcInTimezone(updated.remind_at, user.timezone)}`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return { ...persistBotReplies(user, replies, recordChat), alertText: '1 soatga surildi' };
  }

  if (data.startsWith('task_cancel:')) {
    const taskId = Number(data.split(':')[1]);
    const updated = updateTaskStatus(user.id, taskId, 'cancelled');
    if (!updated) {
      replies.push({ text: 'Vazifa topilmadi.', reply_keyboard: MAIN_REPLY_KEYBOARD });
      return persistBotReplies(user, replies, recordChat);
    }
    replies.push({
      text: `🗑 Vazifa o‘chirildi: "${updated.title}"`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return { ...persistBotReplies(user, replies, recordChat), alertText: 'O‘chirildi' };
  }

  if (data.startsWith('report:')) {
    const periodRaw = data.split(':')[1] as ReportPeriod;
    const valid: ReportPeriod[] = ['today', '7d', 'this_month', 'last_month'];
    const period = valid.includes(periodRaw) ? periodRaw : 'today';
    replies.push({
      text: formatReportText(user, period),
      inline_buttons: [
        [
          { text: 'Bugun', callback_data: 'report:today' },
          { text: 'Oxirgi 7 kun', callback_data: 'report:7d' },
        ],
        [
          { text: 'Joriy oy', callback_data: 'report:this_month' },
          { text: 'O‘tgan oy', callback_data: 'report:last_month' },
        ],
      ],
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (data.startsWith('set_curr:')) {
    const curr = data.split(':')[1];
    if ((SUPPORTED_CURRENCIES as readonly string[]).includes(curr)) {
      const updatedUser = updateUserSettings(user.id, { currency: curr });
      replies.push({
        text: `✅ Asosiy valyuta ${updatedUser.currency} ga o‘zgartirildi.`,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(updatedUser, replies, recordChat);
    }
  }

  if (data.startsWith('set_tz:')) {
    const tz = data.slice('set_tz:'.length);
    if ((SUPPORTED_TIMEZONES as readonly string[]).includes(tz) && isValidTimezone(tz)) {
      const updatedUser = updateUserSettings(user.id, { timezone: tz });
      replies.push({
        text: `✅ Vaqt zonasi ${updatedUser.timezone} ga o‘zgartirildi.`,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(updatedUser, replies, recordChat);
    }
  }

  if (data.startsWith('set_rtime:')) {
    const rtime = data.slice('set_rtime:'.length);
    if (isValidTimeHHMM(rtime)) {
      const updatedUser = updateUserSettings(user.id, { daily_report_time: rtime });
      replies.push({
        text: `✅ Kunlik hisobot vaqti ${updatedUser.daily_report_time} ga o‘zgartirildi.`,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });
      return persistBotReplies(updatedUser, replies, recordChat);
    }
  }

  if (data === 'set_rtime_custom') {
    setSessionState(user.id, { step: 'settings_report_time' });
    replies.push({
      text: 'Kunlik hisobot vaqtini HH:MM formatida kiriting (masalan: 20:30):',
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(user, replies, recordChat);
  }

  if (data === 'toggle_daily_report') {
    const updatedUser = updateUserSettings(user.id, {
      daily_report_enabled: user.daily_report_enabled !== 1,
    });
    replies.push({
      text: `🔔 Kunlik avtomatik hisobot ${updatedUser.daily_report_enabled === 1 ? 'yoqildi' : 'o‘chirildi'}.`,
      reply_keyboard: MAIN_REPLY_KEYBOARD,
    });
    return persistBotReplies(updatedUser, replies, recordChat);
  }

  replies.push({ text: 'Tugma amalga oshirildi.', reply_keyboard: MAIN_REPLY_KEYBOARD });
  return persistBotReplies(user, replies, recordChat);
}

function persistBotReplies(
  user: DbUser,
  replies: BotReply[],
  recordChat: boolean,
): { user: DbUser; replies: BotReply[] } {
  if (recordChat) {
    for (const r of replies) {
      appendChatMessage({
        user_id: user.id,
        sender: 'bot',
        text: r.text,
        inline_buttons: r.inline_buttons ?? null,
        reply_keyboard: r.reply_keyboard ?? null,
        suggestion_text: r.suggestion_text ?? null,
      });
    }
  }
  return { user, replies };
}
