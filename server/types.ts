export type TxType = 'income' | 'expense';
export type TaskStatus = 'pending' | 'done' | 'snoozed' | 'cancelled';
export type LogStatus = 'success' | 'skipped' | 'failed';
export type ReportPeriod = 'today' | '7d' | 'this_month' | 'last_month';

export interface DbUser {
  id: number;
  telegram_id: number;
  username: string | null;
  full_name: string | null;
  language: string;
  currency: string;
  timezone: string;
  automation_enabled: number; // 0 | 1 in SQLite
  automation_activated_at: string | null;
  daily_report_enabled: number; // 0 | 1 in SQLite
  daily_report_time: string;
  last_daily_report_date?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbTransaction {
  id: number;
  user_id: number;
  tx_type: TxType;
  amount: number;
  category: string;
  note: string | null;
  is_undone: number; // 0 | 1
  created_at: string;
}

export interface DbTask {
  id: number;
  user_id: number;
  title: string;
  remind_at: string;
  status: TaskStatus;
  reminded_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbAutomationLog {
  id: number;
  user_id: number;
  event_type: string;
  status: LogStatus;
  message: string | null;
  created_at: string;
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

export type ChatChannel = 'business' | 'bot' | 'web';

export interface DbChatMessage {
  id: number;
  user_id: number;
  sender: 'user' | 'bot';
  text: string;
  inline_buttons: string | null; // JSON string of InlineButton[][]
  reply_keyboard: string | null; // JSON string of string[][] | null
  suggestion_text?: string | null;
  channel?: ChatChannel;
  business_connection_id?: string | null;
  sender_name?: string | null;
  created_at: string;
}

export interface ChatFeedItem extends DbChatMessage {
  user_full_name: string | null;
  user_username: string | null;
  telegram_id: number;
  automation_enabled: number;
}

export interface ConversationThread {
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
  can_reply_business: boolean;
  is_demo: boolean;
}

export interface ReportSummary {
  period: ReportPeriod;
  period_label: string;
  total_income: number;
  total_expense: number;
  net_balance: number;
  tx_count: number;
  top_categories: Array<{
    category: string;
    amount: number;
    percentage: number;
  }>;
}

export interface BotSessionState {
  step:
    | 'idle'
    | 'tx_type'
    | 'tx_amount'
    | 'tx_category'
    | 'tx_note'
    | 'task_input'
    | 'settings_report_time';
  tx_type?: TxType;
  amount?: number;
  category?: string;
}

export interface AdminUserSummary extends DbUser {
  tx_count: number;
  task_count: number;
  msg_count: number;
  net_balance: number;
}
