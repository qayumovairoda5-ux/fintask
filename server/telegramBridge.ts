import { generateBusinessAutoReply } from './aiAssistant.ts';
import { processCallbackQuery, processIncomingMessage } from './botEngine.ts';
import type { BotReply } from './botEngine.ts';
import {
  appendChatMessage,
  deleteBotConfig,
  getBotConfig,
  getBusinessConnection,
  getUserByTelegramId,
  insertAutomationLog,
  listBusinessConnections,
  listChatMessages,
  setBotConfig,
  upsertBusinessConnection,
  upsertTelegramUser,
  type DbBusinessConnection,
} from './db.ts';

export interface TelegramStatus {
  configured: boolean;
  connected: boolean;
  bot_username: string | null;
  bot_name: string | null;
  mode: 'polling' | 'standby';
  last_error: string | null;
  source: 'admin_panel' | 'env_secret' | 'none';
  updates_received: number;
  last_update_at: string | null;
  business_connections_count: number;
}

const status: TelegramStatus = {
  configured: false,
  connected: false,
  bot_username: null,
  bot_name: null,
  mode: 'standby',
  last_error: null,
  source: 'none',
  updates_received: 0,
  last_update_at: null,
  business_connections_count: 0,
};

let pollingActive = false;
let pollLoopRunning = false;
let updateOffset = 0;

export function sanitizeTelegramToken(raw?: string | null): string | null {
  if (!raw) return null;
  let tok = raw.trim();
  // Remove accidental surrounding quotes
  tok = tok.replace(/^["'`]+|["'`]+$/g, '').trim();
  // Remove full Telegram API URL prefix if pasted
  tok = tok.replace(/^https?:\/\/api\.telegram\.org\/bot/i, '');
  // Remove accidental leading "bot" prefix (e.g. bot123456:ABC...)
  if (/^bot\d+:/i.test(tok)) {
    tok = tok.slice(3);
  }
  // Remove any trailing path segment (e.g. /getMe)
  tok = tok.split('/')[0].trim();
  return tok.length > 0 ? tok : null;
}

export function isValidTelegramTokenFormat(tok: string | null | undefined): tok is string {
  return Boolean(tok && /^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(tok));
}

function resolveTokenWithSource(): { token: string | null; source: 'admin_panel' | 'env_secret' | 'none' } {
  const dbTok = sanitizeTelegramToken(getBotConfig('telegram_bot_token'));
  if (dbTok) {
    return { token: dbTok, source: 'admin_panel' };
  }
  const envTok = sanitizeTelegramToken(process.env.TELEGRAM_BOT_TOKEN);
  if (envTok) {
    return { token: envTok, source: 'env_secret' };
  }
  return { token: null, source: 'none' };
}

function getToken(): string | null {
  return resolveTokenWithSource().token;
}

export function getTelegramStatus(): TelegramStatus {
  const resolved = resolveTokenWithSource();
  const businessCount = listBusinessConnections().filter((c) => c.is_enabled === 1).length;
  return {
    ...status,
    configured: Boolean(resolved.token),
    source: resolved.source,
    business_connections_count: businessCount,
  };
}

async function callTelegramApi(
  method: string,
  payload?: Record<string, unknown>,
  explicitToken?: string,
): Promise<unknown> {
  const token = explicitToken ?? getToken();
  if (!token) return null;

  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });

  const data = (await res.json()) as {
    ok?: boolean;
    result?: unknown;
    description?: string;
    error_code?: number;
  };
  if (!data.ok) {
    const err = new Error(data.description || `Telegram API error ${res.status}`);
    (err as Error & { code?: number }).code = data.error_code ?? res.status;
    throw err;
  }
  return data.result;
}

function formatFriendlyTelegramError(rawMsg: string): string {
  if (/not found/i.test(rawMsg)) {
    return 'Token topilmadi (Not Found). @BotFather bergan tokenni (123456789:AAH... ko‘rinishida, "bot" so‘zisiz va qo‘shtirnoqsiz) tekshiring.';
  }
  if (/unauthorized/i.test(rawMsg)) {
    return 'Token yaroqsiz yoki bekor qilingan (Unauthorized). @BotFather dan yangi token oling.';
  }
  if (/conflict/i.test(rawMsg)) {
    return 'Boshqa webhook yoki polling jarayoni bilan to‘qnashuv (409 Conflict).';
  }
  if (/BUSINESS_CONNECTION_INVALID/i.test(rawMsg)) {
    return 'Telegram Business ulanishi faol emas yoki bekor qilingan.';
  }
  if (/BUSINESS_PEER_INVALID/i.test(rawMsg)) {
    return 'Telegram Business sozlamalarida botga ushbu chatga javob yozish ruxsati berilmagan.';
  }
  return rawMsg;
}

export async function sendBotReplyToTelegram(
  chatId: number,
  reply: BotReply,
  businessConnectionId?: string,
): Promise<boolean> {
  const token = getToken();
  if (!token) return false;

  let fullText =
    reply.suggestion_text && !reply.text.includes(reply.suggestion_text)
      ? `${reply.text}\n\n${reply.suggestion_text}`
      : reply.text;

  if (fullText.length > 4090) {
    fullText = `${fullText.slice(0, 4087)}...`;
  }

  const body: Record<string, unknown> = {
    chat_id: chatId,
    text: fullText,
  };

  if (businessConnectionId) {
    body.business_connection_id = businessConnectionId;
  }

  const validInline = (reply.inline_buttons ?? [])
    .map((row) =>
      row.filter(
        (btn) =>
          typeof btn.text === 'string' &&
          btn.text.trim().length > 0 &&
          typeof btn.callback_data === 'string' &&
          Buffer.byteLength(btn.callback_data, 'utf8') <= 64,
      ),
    )
    .filter((row) => row.length > 0);

  if (validInline.length > 0) {
    body.reply_markup = { inline_keyboard: validInline };
  } else if (!businessConnectionId && reply.remove_keyboard) {
    body.reply_markup = { remove_keyboard: true };
  } else if (!businessConnectionId && reply.reply_keyboard && reply.reply_keyboard.length > 0) {
    body.reply_markup = {
      keyboard: reply.reply_keyboard.map((row) => row.map((text) => ({ text }))),
      resize_keyboard: true,
    };
  }

  try {
    await callTelegramApi('sendMessage', body, token);
    return true;
  } catch (err) {
    const code = (err as Error & { code?: number }).code;
    if (code === 403) {
      status.last_error = 'Foydalanuvchi botni bloklagan yoki javob ruxsati yo‘q (403)';
      return false;
    }
    const raw = err instanceof Error ? err.message : 'Telegram xabar yuborishda xatolik';
    status.last_error = formatFriendlyTelegramError(raw);
    console.error('[FinTask] sendMessage error:', raw);
    return false;
  }
}

interface RawBusinessConnection {
  id?: string;
  user?: { id: number; username?: string; first_name?: string; last_name?: string };
  user_chat_id?: number;
  can_reply?: boolean;
  rights?: { can_reply?: boolean };
  is_enabled?: boolean;
}

function saveRawBusinessConnection(bc: RawBusinessConnection): DbBusinessConnection | null {
  if (!bc.id || !bc.user?.id) return null;
  const ownerName =
    [bc.user.first_name, bc.user.last_name].filter(Boolean).join(' ').trim() || bc.user.username || null;
  upsertTelegramUser({
    telegram_id: bc.user.id,
    username: bc.user.username ?? null,
    full_name: ownerName,
  });

  const canReply =
    typeof bc.rights?.can_reply === 'boolean'
      ? bc.rights.can_reply
      : typeof bc.can_reply === 'boolean'
        ? bc.can_reply
        : true;

  return upsertBusinessConnection({
    id: bc.id,
    user_telegram_id: bc.user.id,
    user_chat_id: bc.user_chat_id ?? bc.user.id,
    can_reply: canReply,
    is_enabled: Boolean(bc.is_enabled),
  });
}

async function resolveBusinessConnection(businessConnectionId: string): Promise<DbBusinessConnection | undefined> {
  const cached = getBusinessConnection(businessConnectionId);
  if (cached) return cached;

  try {
    const remote = (await callTelegramApi('getBusinessConnection', {
      business_connection_id: businessConnectionId,
    })) as RawBusinessConnection | null;
    if (remote) {
      return saveRawBusinessConnection(remote) ?? undefined;
    }
  } catch (err) {
    console.warn(
      '[FinTask] getBusinessConnection lookup failed:',
      err instanceof Error ? err.message : String(err),
    );
  }
  return undefined;
}

export async function handleTelegramUpdate(update: Record<string, unknown>): Promise<void> {
  status.updates_received += 1;
  status.last_update_at = new Date().toISOString();

  // 1. Telegram Business connection status update (Telegram Manager / Chatbots)
  if (update.business_connection && typeof update.business_connection === 'object') {
    const bc = update.business_connection as RawBusinessConnection;
    const saved = saveRawBusinessConnection(bc);
    if (saved) {
      const owner = getUserByTelegramId(saved.user_telegram_id);
      if (owner) {
        insertAutomationLog(
          owner.id,
          'business_connection',
          saved.is_enabled === 1 ? 'success' : 'skipped',
          saved.is_enabled === 1
            ? `Telegram Business ulandi (javob ruxsati: ${saved.can_reply === 1 ? 'bor' : 'yo‘q'}).`
            : 'Telegram Business ulanishi o‘chirildi.',
        );
      }
    }
    return;
  }

  // 2. Telegram Business incoming message (someone writing to the connected user's Telegram account)
  if (update.business_message && typeof update.business_message === 'object') {
    const bMsg = update.business_message as {
      business_connection_id?: string;
      text?: string;
      caption?: string;
      chat?: { id: number; username?: string; first_name?: string; last_name?: string };
      from?: { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };
      sender_business_bot?: { id: number };
    };

    if (!bMsg.from?.id || !bMsg.business_connection_id) return;
    if (bMsg.from.is_bot || bMsg.sender_business_bot) return;

    const conn = await resolveBusinessConnection(bMsg.business_connection_id);
    const chatId = bMsg.chat?.id ?? bMsg.from.id;
    const incomingText = (bMsg.text || bMsg.caption || '').trim() || '[Media / ovozli / fayl xabari]';
    const ownerUser = conn ? getUserByTelegramId(conn.user_telegram_id) : undefined;
    const ownerName = ownerUser?.full_name || ownerUser?.username || 'Hisob egasi';

    // If the account owner manually replied in Telegram, log it under the recipient's thread without auto-replying
    const isOwnerOutgoing = conn ? bMsg.from.id === conn.user_telegram_id : bMsg.from.id !== chatId;
    if (isOwnerOutgoing) {
      if (bMsg.chat?.id && (!conn || bMsg.chat.id !== conn.user_telegram_id)) {
        const recipientName =
          [bMsg.chat.first_name, bMsg.chat.last_name].filter(Boolean).join(' ').trim() ||
          bMsg.chat.username ||
          `Foydalanuvchi #${bMsg.chat.id}`;
        const { user: recipientUser } = upsertTelegramUser({
          telegram_id: bMsg.chat.id,
          username: bMsg.chat.username ?? null,
          full_name: recipientName,
        });
        appendChatMessage({
          user_id: recipientUser.id,
          sender: 'bot',
          text: incomingText,
          channel: 'business',
          business_connection_id: bMsg.business_connection_id,
          sender_name: `${ownerName} (Siz)`,
        });
      }
      return;
    }

    const senderFullName =
      [bMsg.from.first_name, bMsg.from.last_name].filter(Boolean).join(' ').trim() ||
      bMsg.from.username ||
      `Foydalanuvchi #${bMsg.from.id}`;

    const { user: senderUser } = upsertTelegramUser({
      telegram_id: bMsg.from.id,
      username: bMsg.from.username ?? null,
      full_name: senderFullName,
    });

    const recentMessages = listChatMessages(senderUser.id, 12);

    appendChatMessage({
      user_id: senderUser.id,
      sender: 'user',
      text: incomingText,
      channel: 'business',
      business_connection_id: bMsg.business_connection_id,
      sender_name: senderFullName,
    });

    const autoReplyEnabled = getBotConfig('business_auto_reply_enabled') !== 'false';
    if (!autoReplyEnabled) {
      insertAutomationLog(
        senderUser.id,
        'business_reply_skipped',
        'skipped',
        `${senderFullName} xabari saqlandi, lekin Business avto-javob o‘chirilgan.`,
      );
      return;
    }

    if (conn && conn.is_enabled !== 1) {
      insertAutomationLog(
        senderUser.id,
        'business_reply_skipped',
        'skipped',
        'Telegram Business ulanishi faol emas.',
      );
      return;
    }

    if (conn && conn.can_reply !== 1) {
      const warnMsg =
        'Telegram Business sozlamalarida botga "Reply to messages" ruxsati berilmagan. Telegram -> Settings -> Telegram Business -> Chatbots bo‘limidan yoqing.';
      status.last_error = warnMsg;
      insertAutomationLog(senderUser.id, 'business_reply_skipped', 'failed', warnMsg);
      return;
    }

    try {
      await callTelegramApi('sendChatAction', {
        chat_id: chatId,
        action: 'typing',
        business_connection_id: bMsg.business_connection_id,
      });
    } catch {
      // ignore non-fatal typing status failure
    }

    const customPrompt = getBotConfig('business_ai_prompt');

    try {
      const aiReply = await generateBusinessAutoReply({
        ownerName,
        senderName: senderFullName,
        senderUsername: bMsg.from.username ?? null,
        incomingMessage: incomingText,
        recentMessages,
        customPrompt,
      });

      const sent = await sendBotReplyToTelegram(
        chatId,
        { text: aiReply.reply_text },
        bMsg.business_connection_id,
      );

      if (sent) {
        appendChatMessage({
          user_id: senderUser.id,
          sender: 'bot',
          text: aiReply.reply_text,
          suggestion_text: aiReply.owner_suggestion || null,
          channel: 'business',
          business_connection_id: bMsg.business_connection_id,
          sender_name: 'AI Menejer',
        });
        insertAutomationLog(
          senderUser.id,
          'business_auto_reply',
          'success',
          `${senderFullName} ga avtomatik AI javob yuborildi.`,
        );
        status.last_error = null;
      } else {
        insertAutomationLog(
          senderUser.id,
          'business_auto_reply',
          'failed',
          status.last_error || `${senderFullName} ga Telegram Business javob yuborilmadi.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI javob yaratishda xatolik';
      status.last_error = msg;
      insertAutomationLog(senderUser.id, 'business_auto_reply', 'failed', msg);
    }
    return;
  }

  // Ignore edited business messages so minor typo fixes do not send duplicate replies
  if (update.edited_business_message) {
    return;
  }

  // 3. Direct bot chat messages
  const message = (update.message ?? update.edited_message) as
    | {
        text?: string;
        caption?: string;
        chat?: { id: number };
        from?: { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };
      }
    | undefined;

  if (message && message.from?.id && !message.from.is_bot) {
    const chatId = message.chat?.id ?? message.from.id;
    const fullName = [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').trim() || null;
    const msgText = (message.text || message.caption || '').trim();

    if (!msgText) {
      await sendBotReplyToTelegram(chatId, {
        text: 'Iltimos, matn ko‘rinishida xabar yuboring (masalan: /automate, -45000 tushlik yoki Ertaga 10:00 da uchrashuv).',
      });
      return;
    }

    const result = await processIncomingMessage({
      telegram_id: message.from.id,
      username: message.from.username ?? null,
      full_name: fullName,
      text: msgText,
      recordInChat: true,
    });

    for (const reply of result.replies) {
      await sendBotReplyToTelegram(chatId, reply);
    }
    return;
  }

  // 4. Inline callback queries
  const callbackQuery = update.callback_query as
    | {
        id: string;
        data?: string;
        from?: { id: number; username?: string; first_name?: string; last_name?: string };
        message?: { chat?: { id: number }; business_connection_id?: string };
      }
    | undefined;

  if (callbackQuery?.data && callbackQuery.from?.id) {
    const fullName =
      [callbackQuery.from.first_name, callbackQuery.from.last_name].filter(Boolean).join(' ').trim() || null;
    const result = await processCallbackQuery({
      telegram_id: callbackQuery.from.id,
      username: callbackQuery.from.username ?? null,
      full_name: fullName,
      callback_data: callbackQuery.data,
      recordInChat: true,
    });

    try {
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackQuery.id,
        text: result.alertText,
      });
    } catch {
      // Ignore expired callback query answer failures
    }

    const chatId = callbackQuery.message?.chat?.id ?? callbackQuery.from.id;
    const bcId = callbackQuery.message?.business_connection_id;
    for (const reply of result.replies) {
      await sendBotReplyToTelegram(chatId, reply, bcId);
    }
  }
}

async function pollLoop(): Promise<void> {
  if (pollLoopRunning) return;
  pollLoopRunning = true;

  try {
    while (pollingActive) {
      const token = getToken();
      if (!token) {
        pollingActive = false;
        status.connected = false;
        status.mode = 'standby';
        return;
      }
      try {
        const updates = (await callTelegramApi(
          'getUpdates',
          {
            offset: updateOffset,
            timeout: 20,
            allowed_updates: [
              'message',
              'edited_message',
              'callback_query',
              'business_connection',
              'business_message',
              'edited_business_message',
            ],
          },
          token,
        )) as Array<Record<string, unknown>> | null;

        if (Array.isArray(updates)) {
          for (const u of updates) {
            const uid = Number(u.update_id);
            if (Number.isFinite(uid) && uid >= updateOffset) {
              updateOffset = uid + 1;
            }
            try {
              await handleTelegramUpdate(u);
            } catch (err) {
              console.error('[FinTask] Update handler error:', err);
            }
          }
        }
        status.connected = true;
        status.mode = 'polling';
        status.last_error = null;
      } catch (err) {
        const code = (err as Error & { code?: number }).code;
        const raw = err instanceof Error ? err.message : 'Polling xatoligi';
        if (code === 409) {
          // Clear stale webhook automatically and continue polling
          try {
            await callTelegramApi('deleteWebhook', { drop_pending_updates: false }, token);
          } catch {
            // ignore
          }
        }
        status.last_error = formatFriendlyTelegramError(raw);
        if (code === 401 || code === 404) {
          status.connected = false;
          status.mode = 'standby';
          pollingActive = false;
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  } finally {
    pollLoopRunning = false;
  }
}

export async function startTelegramBridge(): Promise<TelegramStatus> {
  const resolved = resolveTokenWithSource();
  status.source = resolved.source;

  if (!resolved.token) {
    pollingActive = false;
    status.configured = false;
    status.connected = false;
    status.bot_username = null;
    status.bot_name = null;
    status.mode = 'standby';
    status.last_error = null;
    return getTelegramStatus();
  }

  status.configured = true;
  if (!isValidTelegramTokenFormat(resolved.token)) {
    pollingActive = false;
    status.connected = false;
    status.bot_username = null;
    status.bot_name = null;
    status.mode = 'standby';
    status.last_error =
      'Token formati noto‘g‘ri. @BotFather bergan token 123456789:AAH... ko‘rinishida bo‘lishi kerak.';
    return getTelegramStatus();
  }

  try {
    const me = (await callTelegramApi('getMe', undefined, resolved.token)) as {
      username?: string;
      first_name?: string;
    };
    // Always delete any previous webhook so long-polling receives updates cleanly without 409 conflicts
    try {
      await callTelegramApi('deleteWebhook', { drop_pending_updates: false }, resolved.token);
    } catch {
      // ignore non-fatal deleteWebhook errors
    }

    status.bot_username = me?.username ?? null;
    status.bot_name = me?.first_name ?? null;
    status.connected = true;
    status.mode = 'polling';
    status.last_error = null;

    if (!pollingActive) {
      pollingActive = true;
    }
    if (!pollLoopRunning) {
      void pollLoop();
    }
    console.log(`[FinTask] Telegram bot connected as @${status.bot_username || 'unknown'} (polling active)`);
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Bot tokenini tekshirib bo‘lmadi';
    pollingActive = false;
    status.connected = false;
    status.bot_username = null;
    status.bot_name = null;
    status.mode = 'standby';
    status.last_error = formatFriendlyTelegramError(raw);
    console.warn('[FinTask] Telegram bridge standby:', raw);
  }
  return getTelegramStatus();
}

export async function saveAndConnectTelegramToken(rawToken: string): Promise<{
  ok: boolean;
  status: TelegramStatus;
  error?: string;
}> {
  const sanitized = sanitizeTelegramToken(rawToken);
  if (!isValidTelegramTokenFormat(sanitized)) {
    return {
      ok: false,
      status: getTelegramStatus(),
      error: 'Token formati noto‘g‘ri. @BotFather bergan token 123456789:AAH... ko‘rinishida bo‘lishi kerak.',
    };
  }

  try {
    await callTelegramApi('getMe', undefined, sanitized);
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Token tekshiruvdan o‘tmadi';
    return {
      ok: false,
      status: getTelegramStatus(),
      error: formatFriendlyTelegramError(raw),
    };
  }

  // Stop existing loop cleanly before switching tokens
  pollingActive = false;
  updateOffset = 0;
  setBotConfig('telegram_bot_token', sanitized);
  const nextStatus = await startTelegramBridge();
  return { ok: nextStatus.connected, status: nextStatus, error: nextStatus.last_error ?? undefined };
}

export async function clearAdminTelegramToken(): Promise<TelegramStatus> {
  pollingActive = false;
  updateOffset = 0;
  deleteBotConfig('telegram_bot_token');
  return startTelegramBridge();
}

export function logTelegramDispatchError(userId: number, message: string): void {
  insertAutomationLog(userId, 'telegram_dispatch', 'failed', message);
}
