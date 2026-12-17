import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getPeriodBoundsUtc } from './timeUtils.ts';
import type {
  AdminUserSummary,
  BotSessionState,
  ChatChannel,
  ChatFeedItem,
  ConversationThread,
  DbAutomationLog,
  DbChatMessage,
  DbTask,
  DbTransaction,
  DbUser,
  InlineButton,
  LogStatus,
  ReportPeriod,
  ReportSummary,
  TaskStatus,
  TxType,
} from './types.ts';

const BASE_DIR = process.cwd();

function resolveSafeDbPath(): string {
  const configured = process.env.DATABASE_PATH?.trim() || './data/fintask.db';
  const resolved = path.resolve(BASE_DIR, configured);
  if (!resolved.startsWith(BASE_DIR + path.sep)) {
    return path.resolve(BASE_DIR, 'data', 'fintask.db');
  }
  return resolved;
}

const dbPath = resolveSafeDbPath();
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER NOT NULL UNIQUE,
    username TEXT,
    full_name TEXT,
    language TEXT NOT NULL DEFAULT 'uz_lat',
    currency TEXT NOT NULL DEFAULT 'UZS',
    timezone TEXT NOT NULL DEFAULT 'Asia/Tashkent',
    automation_enabled INTEGER NOT NULL DEFAULT 0,
    automation_activated_at TEXT,
    daily_report_enabled INTEGER NOT NULL DEFAULT 1,
    daily_report_time TEXT NOT NULL DEFAULT '21:00',
    last_daily_report_date TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('income', 'expense')),
    amount REAL NOT NULL CHECK (amount > 0),
    category TEXT NOT NULL,
    note TEXT,
    is_undone INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    remind_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'done', 'snoozed', 'cancelled')),
    reminded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS automation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('success', 'skipped', 'failed')),
    message TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS bot_sessions (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL DEFAULT '{"step":"idle"}',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sender TEXT NOT NULL CHECK (sender IN ('user', 'bot')),
    text TEXT NOT NULL,
    inline_buttons TEXT,
    reply_keyboard TEXT,
    suggestion_text TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS admin_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS bot_quick_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    command TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS bot_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS business_connections (
    id TEXT PRIMARY KEY,
    user_telegram_id INTEGER NOT NULL,
    user_chat_id INTEGER NOT NULL,
    can_reply INTEGER NOT NULL DEFAULT 1,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_users_telegram_id ON users(telegram_id);
  CREATE INDEX IF NOT EXISTS idx_users_automation ON users(automation_enabled);
  CREATE INDEX IF NOT EXISTS idx_tx_user_created ON transactions(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_tx_user_active ON transactions(user_id, is_undone);
  CREATE INDEX IF NOT EXISTS idx_tasks_user_remind ON tasks(user_id, remind_at, status);
  CREATE INDEX IF NOT EXISTS idx_logs_user_created ON automation_logs(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_chat_user_created ON chat_messages(user_id, id DESC);
`);

// Safe migrations if chat_messages pre-existed without newer columns
const chatCols = db.prepare('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>;
if (!chatCols.some((c) => c.name === 'suggestion_text')) {
  db.exec('ALTER TABLE chat_messages ADD COLUMN suggestion_text TEXT;');
}
if (!chatCols.some((c) => c.name === 'channel')) {
  db.exec("ALTER TABLE chat_messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'bot';");
  db.exec(`
    UPDATE chat_messages
    SET channel = 'business'
    WHERE user_id IN (
      SELECT DISTINCT user_id FROM automation_logs WHERE event_type LIKE 'business_%'
    );
  `);
}
if (!chatCols.some((c) => c.name === 'business_connection_id')) {
  db.exec('ALTER TABLE chat_messages ADD COLUMN business_connection_id TEXT;');
}
if (!chatCols.some((c) => c.name === 'sender_name')) {
  db.exec('ALTER TABLE chat_messages ADD COLUMN sender_name TEXT;');
}

// Live SSE event listeners
type WorkspaceListener = (event: { type: string; userId?: number; timestamp: string }) => void;
const listeners = new Set<WorkspaceListener>();

export function subscribeWorkspaceUpdates(fn: WorkspaceListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifyWorkspaceUpdate(type: string, userId?: number): void {
  const payload = { type, userId, timestamp: nowIso() };
  for (const fn of listeners) {
    try {
      fn(payload);
    } catch {
      // ignore closed listener
    }
  }
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function getUserById(id: number): DbUser | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUser | undefined;
}

export function getUserByTelegramId(telegramId: number): DbUser | undefined {
  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId) as DbUser | undefined;
}

export function listUsers(): DbUser[] {
  return db.prepare('SELECT * FROM users ORDER BY id ASC').all() as unknown as DbUser[];
}

export function upsertTelegramUser(params: {
  telegram_id: number;
  username?: string | null;
  full_name?: string | null;
}): { user: DbUser; isNew: boolean } {
  const existing = getUserByTelegramId(params.telegram_id);
  if (existing) {
    const ts = nowIso();
    db.prepare(
      'UPDATE users SET username = COALESCE(?, username), full_name = COALESCE(?, full_name), updated_at = ? WHERE id = ?',
    ).run(params.username ?? null, params.full_name ?? null, ts, existing.id);
    return { user: getUserById(existing.id)!, isNew: false };
  }

  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO users (telegram_id, username, full_name, language, currency, timezone, automation_enabled, daily_report_enabled, daily_report_time, created_at, updated_at)
       VALUES (?, ?, ?, 'uz_lat', 'UZS', 'Asia/Tashkent', 0, 1, '21:00', ?, ?)`,
    )
    .run(params.telegram_id, params.username ?? null, params.full_name ?? null, ts, ts);

  const created = getUserById(Number(info.lastInsertRowid))!;
  notifyWorkspaceUpdate('user_created', created.id);
  return { user: created, isNew: true };
}

export function setAutomationEnabled(userId: number, enabled: boolean, eventType: string, message: string): DbUser {
  const user = getUserById(userId);
  if (!user) throw new Error('Foydalanuvchi topilmadi');
  const ts = nowIso();
  const activatedAt = enabled && !user.automation_activated_at ? ts : user.automation_activated_at;

  db.prepare(
    'UPDATE users SET automation_enabled = ?, automation_activated_at = ?, updated_at = ? WHERE id = ?',
  ).run(enabled ? 1 : 0, activatedAt, ts, userId);

  insertAutomationLog(userId, eventType, 'success', message);
  notifyWorkspaceUpdate('automation_updated', userId);
  return getUserById(userId)!;
}

export function updateUserSettings(
  userId: number,
  updates: {
    currency?: string;
    timezone?: string;
    daily_report_enabled?: boolean;
    daily_report_time?: string;
  },
): DbUser {
  const user = getUserById(userId);
  if (!user) throw new Error('Foydalanuvchi topilmadi');

  const ts = nowIso();
  const nextCurrency = updates.currency ?? user.currency;
  const nextTimezone = updates.timezone ?? user.timezone;
  const nextDailyEnabled =
    updates.daily_report_enabled !== undefined ? (updates.daily_report_enabled ? 1 : 0) : user.daily_report_enabled;
  const nextDailyTime = updates.daily_report_time ?? user.daily_report_time;

  db.prepare(
    `UPDATE users
     SET currency = ?, timezone = ?, daily_report_enabled = ?, daily_report_time = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nextCurrency, nextTimezone, nextDailyEnabled, nextDailyTime, ts, userId);

  notifyWorkspaceUpdate('settings_updated', userId);
  return getUserById(userId)!;
}

export function markDailyReportSent(userId: number, localDateStr: string): void {
  db.prepare('UPDATE users SET last_daily_report_date = ?, updated_at = ? WHERE id = ?').run(
    localDateStr,
    nowIso(),
    userId,
  );
}

export function insertTransaction(params: {
  user_id: number;
  tx_type: TxType;
  amount: number;
  category: string;
  note?: string | null;
  created_at?: string;
}): DbTransaction {
  const ts = params.created_at ?? nowIso();
  const info = db
    .prepare(
      `INSERT INTO transactions (user_id, tx_type, amount, category, note, is_undone, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
    )
    .run(params.user_id, params.tx_type, params.amount, params.category, params.note ?? null, ts);
  notifyWorkspaceUpdate('transaction_created', params.user_id);
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as DbTransaction;
}

export function undoTransaction(userId: number, txId?: number): DbTransaction | null {
  let target: DbTransaction | undefined;
  if (txId !== undefined) {
    target = db
      .prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ? AND is_undone = 0')
      .get(txId, userId) as DbTransaction | undefined;
  } else {
    target = db
      .prepare('SELECT * FROM transactions WHERE user_id = ? AND is_undone = 0 ORDER BY id DESC LIMIT 1')
      .get(userId) as DbTransaction | undefined;
  }
  if (!target) return null;

  db.prepare('UPDATE transactions SET is_undone = 1 WHERE id = ? AND user_id = ?').run(target.id, userId);
  notifyWorkspaceUpdate('transaction_undone', userId);
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(target.id) as unknown as DbTransaction;
}

export function listTransactions(userId: number, includeUndone = true, limit = 100): DbTransaction[] {
  if (includeUndone) {
    return db
      .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(userId, limit) as unknown as DbTransaction[];
  }
  return db
    .prepare('SELECT * FROM transactions WHERE user_id = ? AND is_undone = 0 ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(userId, limit) as unknown as DbTransaction[];
}

export function insertTask(params: {
  user_id: number;
  title: string;
  remind_at: string;
}): DbTask {
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO tasks (user_id, title, remind_at, status, reminded_at, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', NULL, ?, ?)`,
    )
    .run(params.user_id, params.title, params.remind_at, ts, ts);
  notifyWorkspaceUpdate('task_created', params.user_id);
  return db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as DbTask;
}

export function listTasks(userId: number, limit = 100): DbTask[] {
  return db
    .prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY remind_at ASC, id DESC LIMIT ?')
    .all(userId, limit) as unknown as DbTask[];
}

export function getTaskById(userId: number, taskId: number): DbTask | undefined {
  return db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(taskId, userId) as DbTask | undefined;
}

export function updateTaskStatus(
  userId: number,
  taskId: number,
  status: TaskStatus,
  newRemindAt?: string,
): DbTask | null {
  const task = getTaskById(userId, taskId);
  if (!task) return null;
  const ts = nowIso();
  const remindAt = newRemindAt ?? task.remind_at;
  const remindedAt = status === 'snoozed' ? null : task.reminded_at ?? null;
  db.prepare(
    'UPDATE tasks SET status = ?, remind_at = ?, reminded_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).run(status, remindAt, remindedAt, ts, taskId, userId);
  notifyWorkspaceUpdate('task_updated', userId);
  return getTaskById(userId, taskId)!;
}

export function markTaskReminded(taskId: number): void {
  db.prepare('UPDATE tasks SET reminded_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), taskId);
}

export function findDueTasks(nowUtcIso: string): Array<DbTask & { telegram_id: number; automation_enabled: number; timezone: string }> {
  return db
    .prepare(
      `SELECT t.*, u.telegram_id, u.automation_enabled, u.timezone
       FROM tasks t
       JOIN users u ON u.id = t.user_id
       WHERE t.status IN ('pending', 'snoozed')
         AND t.remind_at <= ?
         AND (t.reminded_at IS NULL OR t.reminded_at < t.remind_at)`,
    )
    .all(nowUtcIso) as unknown as Array<
    DbTask & { telegram_id: number; automation_enabled: number; timezone: string }
  >;
}

export function insertAutomationLog(
  userId: number,
  eventType: string,
  status: LogStatus,
  message: string | null,
): DbAutomationLog {
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO automation_logs (user_id, event_type, status, message, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(userId, eventType, status, message, ts);
  return db.prepare('SELECT * FROM automation_logs WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as DbAutomationLog;
}

export function listAutomationLogs(userId: number, limit = 50): DbAutomationLog[] {
  return db
    .prepare('SELECT * FROM automation_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit) as unknown as DbAutomationLog[];
}

export function listAllAutomationLogs(limit = 120): Array<DbAutomationLog & { user_full_name: string | null; user_username: string | null }> {
  return db
    .prepare(
      `SELECT l.*, u.full_name AS user_full_name, u.username AS user_username
       FROM automation_logs l
       JOIN users u ON u.id = l.user_id
       ORDER BY l.id DESC
       LIMIT ?`,
    )
    .all(limit) as unknown as Array<DbAutomationLog & { user_full_name: string | null; user_username: string | null }>;
}

export function getSessionState(userId: number): BotSessionState {
  const row = db.prepare('SELECT state_json FROM bot_sessions WHERE user_id = ?').get(userId) as
    | { state_json: string }
    | undefined;
  if (!row) return { step: 'idle' };
  try {
    return JSON.parse(row.state_json) as BotSessionState;
  } catch {
    return { step: 'idle' };
  }
}

export function setSessionState(userId: number, state: BotSessionState): void {
  const ts = nowIso();
  db.prepare(
    `INSERT INTO bot_sessions (user_id, state_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
  ).run(userId, JSON.stringify(state), ts);
}

export function saveQuickAction(userId: number, command: string): number {
  const info = db
    .prepare('INSERT INTO bot_quick_actions (user_id, command, created_at) VALUES (?, ?, ?)')
    .run(userId, command.slice(0, 300), nowIso());
  return Number(info.lastInsertRowid);
}

export function getQuickAction(actionId: number, userId: number): string | null {
  const row = db
    .prepare('SELECT command FROM bot_quick_actions WHERE id = ? AND user_id = ?')
    .get(actionId, userId) as { command: string } | undefined;
  return row?.command ?? null;
}

export function appendChatMessage(params: {
  user_id: number;
  sender: 'user' | 'bot';
  text: string;
  inline_buttons?: InlineButton[][] | null;
  reply_keyboard?: string[][] | null;
  suggestion_text?: string | null;
  channel?: ChatChannel;
  business_connection_id?: string | null;
  sender_name?: string | null;
}): DbChatMessage {
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO chat_messages (
         user_id, sender, text, inline_buttons, reply_keyboard, suggestion_text,
         channel, business_connection_id, sender_name, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.user_id,
      params.sender,
      params.text,
      params.inline_buttons ? JSON.stringify(params.inline_buttons) : null,
      params.reply_keyboard ? JSON.stringify(params.reply_keyboard) : null,
      params.suggestion_text ?? null,
      params.channel ?? 'bot',
      params.business_connection_id ?? null,
      params.sender_name ?? null,
      ts,
    );
  notifyWorkspaceUpdate('chat_message', params.user_id);
  return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as DbChatMessage;
}

export function listChatMessages(userId: number, limit = 60): DbChatMessage[] {
  const rows = db
    .prepare('SELECT * FROM chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit) as unknown as DbChatMessage[];
  return rows.reverse();
}

export function listAllChatFeed(limit = 100): ChatFeedItem[] {
  return db
    .prepare(
      `SELECT m.*,
              u.full_name AS user_full_name,
              u.username AS user_username,
              u.telegram_id AS telegram_id,
              u.automation_enabled AS automation_enabled
       FROM chat_messages m
       JOIN users u ON u.id = m.user_id
       ORDER BY m.id DESC
       LIMIT ?`,
    )
    .all(limit) as unknown as ChatFeedItem[];
}

export function getLatestBusinessConnectionIdForUser(userId: number): string | null {
  const msgConn = db
    .prepare(
      `SELECT business_connection_id
       FROM chat_messages
       WHERE user_id = ? AND business_connection_id IS NOT NULL AND business_connection_id != ''
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get(userId) as { business_connection_id: string } | undefined;

  if (msgConn?.business_connection_id) {
    const active = getBusinessConnection(msgConn.business_connection_id);
    if (active && active.is_enabled === 1 && active.can_reply === 1) {
      return active.id;
    }
  }

  const anyActive = db
    .prepare(
      `SELECT id FROM business_connections
       WHERE is_enabled = 1 AND can_reply = 1
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
    .get() as { id: string } | undefined;

  return anyActive?.id ?? null;
}

export function listConversationThreads(): ConversationThread[] {
  const activeConnections = db
    .prepare('SELECT id FROM business_connections WHERE is_enabled = 1 AND can_reply = 1 ORDER BY updated_at DESC')
    .all() as Array<{ id: string }>;
  const activeConnIds = new Set(activeConnections.map((c) => c.id));
  const defaultActiveConnId = activeConnections[0]?.id ?? null;

  const rows = db
    .prepare(
      `SELECT u.id AS user_id,
              u.telegram_id,
              u.username,
              u.full_name,
              u.automation_enabled,
              stats.message_count,
              m.id AS last_message_id,
              m.text AS last_message_text,
              m.sender AS last_message_sender,
              m.sender_name AS last_sender_name,
              m.channel AS last_channel,
              m.created_at AS last_message_at,
              (
                SELECT cm.business_connection_id
                FROM chat_messages cm
                WHERE cm.user_id = u.id AND cm.business_connection_id IS NOT NULL AND cm.business_connection_id != ''
                ORDER BY cm.id DESC
                LIMIT 1
              ) AS business_connection_id
       FROM users u
       JOIN (
         SELECT user_id, COUNT(*) AS message_count, MAX(id) AS max_id
         FROM chat_messages
         GROUP BY user_id
       ) stats ON stats.user_id = u.id
       JOIN chat_messages m ON m.id = stats.max_id
       ORDER BY
         CASE WHEN u.telegram_id IN (100001, 100002) THEN 1 ELSE 0 END ASC,
         m.id DESC`,
    )
    .all() as Array<{
    user_id: number;
    telegram_id: number;
    username: string | null;
    full_name: string | null;
    automation_enabled: number;
    message_count: number;
    last_message_id: number;
    last_message_text: string;
    last_message_sender: 'user' | 'bot';
    last_sender_name: string | null;
    last_channel: ChatChannel;
    last_message_at: string;
    business_connection_id: string | null;
  }>;

  return rows.map((r) => {
    const isDemo = r.telegram_id === 100001 || r.telegram_id === 100002;
    const resolvedConnId =
      r.business_connection_id && activeConnIds.has(r.business_connection_id)
        ? r.business_connection_id
        : r.last_channel === 'business'
          ? defaultActiveConnId
          : null;
    return {
      ...r,
      last_channel: r.last_channel || 'bot',
      business_connection_id: resolvedConnId,
      can_reply_business: Boolean(resolvedConnId),
      is_demo: isDemo,
    };
  });
}

export function getReportSummary(userId: number, period: ReportPeriod, timeZone: string): ReportSummary {
  const { startUtc, endUtc, label } = getPeriodBoundsUtc(period, timeZone);

  const totals = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN tx_type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
         COALESCE(SUM(CASE WHEN tx_type = 'expense' THEN amount ELSE 0 END), 0) AS total_expense,
         COUNT(*) AS tx_count
       FROM transactions
       WHERE user_id = ? AND is_undone = 0 AND created_at >= ? AND created_at < ?`,
    )
    .get(userId, startUtc, endUtc) as { total_income: number; total_expense: number; tx_count: number };

  const catRows = db
    .prepare(
      `SELECT category, SUM(amount) AS total
       FROM transactions
       WHERE user_id = ? AND is_undone = 0 AND tx_type = 'expense' AND created_at >= ? AND created_at < ?
       GROUP BY category
       ORDER BY total DESC
       LIMIT 3`,
    )
    .all(userId, startUtc, endUtc) as Array<{ category: string; total: number }>;

  const totalExpense = Number(totals.total_expense || 0);
  const totalIncome = Number(totals.total_income || 0);

  const topCategories = catRows.map((r) => ({
    category: r.category,
    amount: Number(r.total),
    percentage: totalExpense > 0 ? Math.round((Number(r.total) / totalExpense) * 1000) / 10 : 0,
  }));

  return {
    period,
    period_label: label,
    total_income: totalIncome,
    total_expense: totalExpense,
    net_balance: totalIncome - totalExpense,
    tx_count: Number(totals.tx_count || 0),
    top_categories: topCategories,
  };
}

export function getGlobalStats(): {
  total_users: number;
  automated_users: number;
  active_transactions: number;
  pending_tasks: number;
  done_tasks: number;
  total_logs: number;
  total_messages: number;
  failed_logs: number;
} {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM users) AS total_users,
         (SELECT COUNT(*) FROM users WHERE automation_enabled = 1) AS automated_users,
         (SELECT COUNT(*) FROM transactions WHERE is_undone = 0) AS active_transactions,
         (SELECT COUNT(*) FROM tasks WHERE status IN ('pending', 'snoozed')) AS pending_tasks,
         (SELECT COUNT(*) FROM tasks WHERE status = 'done') AS done_tasks,
         (SELECT COUNT(*) FROM automation_logs) AS total_logs,
         (SELECT COUNT(*) FROM chat_messages) AS total_messages,
         (SELECT COUNT(*) FROM automation_logs WHERE status = 'failed') AS failed_logs`,
    )
    .get() as {
    total_users: number;
    automated_users: number;
    active_transactions: number;
    pending_tasks: number;
    done_tasks: number;
    total_logs: number;
    total_messages: number;
    failed_logs: number;
  };
  return row;
}

export function listAdminUserSummaries(): AdminUserSummary[] {
  return db
    .prepare(
      `SELECT u.*,
              (SELECT COUNT(*) FROM transactions t WHERE t.user_id = u.id AND t.is_undone = 0) AS tx_count,
              (SELECT COUNT(*) FROM tasks k WHERE k.user_id = u.id) AS task_count,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.user_id = u.id) AS msg_count,
              (
                COALESCE((SELECT SUM(amount) FROM transactions t WHERE t.user_id = u.id AND t.is_undone = 0 AND t.tx_type = 'income'), 0) -
                COALESCE((SELECT SUM(amount) FROM transactions t WHERE t.user_id = u.id AND t.is_undone = 0 AND t.tx_type = 'expense'), 0)
              ) AS net_balance
       FROM users u
       ORDER BY u.id ASC`,
    )
    .all() as unknown as AdminUserSummary[];
}

export function getAdminCredentials(): { username: string; password_hash: string; salt: string } | undefined {
  return db
    .prepare('SELECT username, password_hash, salt FROM admin_credentials WHERE id = 1')
    .get() as { username: string; password_hash: string; salt: string } | undefined;
}

export function claimAdminCredentials(username: string, passwordHash: string, salt: string): boolean {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO admin_credentials (id, username, password_hash, salt, created_at)
       VALUES (1, ?, ?, ?, ?)`,
    )
    .run(username, passwordHash, salt, nowIso());
  return Number(info.changes) === 1;
}

export function getBotConfig(key: string): string | null {
  const row = db.prepare('SELECT value FROM bot_config WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setBotConfig(key: string, value: string): void {
  db.prepare(
    `INSERT INTO bot_config (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, nowIso());
}

export function deleteBotConfig(key: string): void {
  db.prepare('DELETE FROM bot_config WHERE key = ?').run(key);
}

export interface DbBusinessConnection {
  id: string;
  user_telegram_id: number;
  user_chat_id: number;
  can_reply: number;
  is_enabled: number;
  updated_at: string;
}

export function upsertBusinessConnection(params: {
  id: string;
  user_telegram_id: number;
  user_chat_id: number;
  can_reply: boolean;
  is_enabled: boolean;
}): DbBusinessConnection {
  const ts = nowIso();
  db.prepare(
    `INSERT INTO business_connections (id, user_telegram_id, user_chat_id, can_reply, is_enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       user_telegram_id = excluded.user_telegram_id,
       user_chat_id = excluded.user_chat_id,
       can_reply = excluded.can_reply,
       is_enabled = excluded.is_enabled,
       updated_at = excluded.updated_at`,
  ).run(
    params.id,
    params.user_telegram_id,
    params.user_chat_id,
    params.can_reply ? 1 : 0,
    params.is_enabled ? 1 : 0,
    ts,
  );
  notifyWorkspaceUpdate('business_connection');
  return getBusinessConnection(params.id)!;
}

export function getBusinessConnection(id: string): DbBusinessConnection | undefined {
  return db.prepare('SELECT * FROM business_connections WHERE id = ?').get(id) as
    | DbBusinessConnection
    | undefined;
}

export function listBusinessConnections(): DbBusinessConnection[] {
  return db.prepare('SELECT * FROM business_connections ORDER BY updated_at DESC').all() as unknown as DbBusinessConnection[];
}

export function exportFullDatabaseBackup(): Record<string, unknown> {
  return {
    exported_at: nowIso(),
    users: db.prepare('SELECT * FROM users ORDER BY id ASC').all(),
    transactions: db.prepare('SELECT * FROM transactions ORDER BY id ASC').all(),
    tasks: db.prepare('SELECT * FROM tasks ORDER BY id ASC').all(),
    automation_logs: db.prepare('SELECT * FROM automation_logs ORDER BY id ASC').all(),
    chat_messages: db.prepare('SELECT * FROM chat_messages ORDER BY id ASC').all(),
  };
}

export function ensureInitialDemoWorkspace(): DbUser {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const hoursAhead = (h: number) => new Date(now + h * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

  if (countRow.cnt === 0) {
    const { user } = upsertTelegramUser({
      telegram_id: 100001,
      username: 'azizbek_uz',
      full_name: 'Azizbek Karimov',
    });

    setAutomationEnabled(
      user.id,
      true,
      'enabled',
      'Avtomatlashtirish faollashtirildi (/automate). Asosiy menyu va eslatmalar ishga tushdi.',
    );

    insertTransaction({
      user_id: user.id,
      tx_type: 'income',
      amount: 4500000,
      category: 'Maosh',
      note: 'Oylik maosh',
      created_at: hoursAgo(96),
    });
    insertTransaction({
      user_id: user.id,
      tx_type: 'income',
      amount: 1200000,
      category: 'Frilans',
      note: 'Telegram bot dizayni',
      created_at: hoursAgo(28),
    });
    insertTransaction({
      user_id: user.id,
      tx_type: 'expense',
      amount: 48000,
      category: 'Oziq-ovqat',
      note: 'Tushlik va choy',
      created_at: hoursAgo(2),
    });
    insertTransaction({
      user_id: user.id,
      tx_type: 'expense',
      amount: 185000,
      category: 'Kommunal',
      note: 'Elektr energiyasi to‘lovi',
      created_at: hoursAgo(20),
    });
    insertTransaction({
      user_id: user.id,
      tx_type: 'expense',
      amount: 95000,
      category: 'Transport',
      note: 'Yandex Go va metro',
      created_at: hoursAgo(5),
    });
    insertTransaction({
      user_id: user.id,
      tx_type: 'expense',
      amount: 240000,
      category: 'Aloqa / Internet',
      note: 'Optik internet oylik tarifi',
      created_at: hoursAgo(48),
    });

    insertTask({
      user_id: user.id,
      title: 'Elektr to‘lovini tekshirish va chekni saqlash',
      remind_at: hoursAhead(3),
    });
    insertTask({
      user_id: user.id,
      title: 'Mijozga oylik hisobotni yuborish',
      remind_at: hoursAhead(18),
    });
    const doneTask = insertTask({
      user_id: user.id,
      title: 'Internet tarifini yangilash',
      remind_at: hoursAgo(12),
    });
    updateTaskStatus(user.id, doneTask.id, 'done');

    appendChatMessage({
      user_id: user.id,
      sender: 'user',
      text: '-48000 Tushlik va choy',
    });
    appendChatMessage({
      user_id: user.id,
      sender: 'bot',
      text:
        '✅ ➖ Chiqim saqlandi!\nSumma: 48 000 UZS\nKategoriya: Oziq-ovqat\nIzoh: Tushlik va choy',
      suggestion_text:
        '💡 AI Taklif: Joriy oyda jami xarajatlaringiz daromadingizning 10% idan kam. Qolgan mablag‘ning bir qismini zaxiraga ajratish uchun eslatma qo‘yishni xohlaysizmi?',
      reply_keyboard: [
        ['➕ Kirim / Chiqim', '📋 Vazifalar'],
        ['📊 Hisobot', '🤖 AI Taklif'],
        ['⚙️ Sozlamalar', '❓ Yordam'],
      ],
    });
  }

  // Ensure a second sample Telegram user exists on initial boot so the multi-user live feed immediately displays multiple named conversations
  const secondUser = getUserByTelegramId(100002);
  if (!secondUser && (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt === 1) {
    const { user: malika } = upsertTelegramUser({
      telegram_id: 100002,
      username: 'malika_dev',
      full_name: 'Malika Toshmatova',
    });
    setAutomationEnabled(malika.id, true, 'enabled', 'Avtomatlashtirish faollashtirildi (/automate).');
    insertTransaction({
      user_id: malika.id,
      tx_type: 'income',
      amount: 2800000,
      category: 'Frilans',
      note: 'UI/UX loyiha to‘lovi',
      created_at: hoursAgo(14),
    });
    insertTransaction({
      user_id: malika.id,
      tx_type: 'expense',
      amount: 65000,
      category: 'Transport',
      note: 'Aeroportga taksi',
      created_at: hoursAgo(3),
    });
    insertTask({
      user_id: malika.id,
      title: 'Dizayn shartnomasini imzolash',
      remind_at: hoursAhead(5),
    });
    appendChatMessage({
      user_id: malika.id,
      sender: 'user',
      text: 'Bugun aeroportga taksiga 65 ming sarfladim',
    });
    appendChatMessage({
      user_id: malika.id,
      sender: 'bot',
      text: '✅ ➖ Chiqim saqlandi: 65 000 UZS (Transport — Aeroportga taksi).',
      suggestion_text:
        '💡 AI Taklif: Bugun soat 21:00 da kunlik moliyaviy xulosangiz tayyor bo‘ladi. "Dizayn shartnomasini imzolash" vazifangizni ham tekshirib qo‘ying.',
      reply_keyboard: [
        ['➕ Kirim / Chiqim', '📋 Vazifalar'],
        ['📊 Hisobot', '🤖 AI Taklif'],
        ['⚙️ Sozlamalar', '❓ Yordam'],
      ],
    });
  }

  return (db.prepare('SELECT * FROM users ORDER BY id ASC LIMIT 1').get() as unknown as DbUser)!;
}
