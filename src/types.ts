export type TxType = 'income' | 'expense';
export type TaskStatus = 'pending' | 'done' | 'snoozed' | 'cancelled';
export type ReportPeriod = 'today' | '7d' | 'this_month' | 'last_month';

export interface UserRecord {
  id: number;
  telegram_id: number;
  username: string | null;
  full_name: string | null;
  language: string;
  currency: string;
  timezone: string;
  automation_enabled: number;
  automation_activated_at: string | null;
  daily_report_enabled: number;
  daily_report_time: string;
  created_at: string;
  updated_at: string;
}

export interface TransactionRecord {
  id: number;
  user_id: number;
  tx_type: TxType;
  amount: number;
  category: string;
  note: string | null;
  is_undone: number;
  created_at: string;
}

export interface TaskRecord {
  id: number;
  user_id: number;
  title: string;
  remind_at: string;
  status: TaskStatus;
  reminded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AutomationLogRecord {
  id: number;
  user_id: number;
  event_type: string;
  status: 'success' | 'skipped' | 'failed';
  message: string | null;
  created_at: string;
  user_full_name?: string | null;
  user_username?: string | null;
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

export type ChatChannel = 'business' | 'bot' | 'web';

export interface ChatMessageRecord {
  id: number;
  user_id: number;
  sender: 'user' | 'bot';
  text: string;
  inline_buttons: string | null;
  reply_keyboard: string | null;
  suggestion_text?: string | null;
  channel?: ChatChannel;
  business_connection_id?: string | null;
  sender_name?: string | null;
  created_at: string;
}

export interface ChatFeedItem extends ChatMessageRecord {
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

export interface TelegramStatus {
  configured: boolean;
  connected: boolean;
  bot_username: string | null;
  bot_name: string | null;
  mode: 'polling' | 'standby';
  last_error: string | null;
  source?: 'admin_panel' | 'env_secret' | 'none';
  updates_received?: number;
  last_update_at?: string | null;
  business_connections_count?: number;
}

export interface BusinessConnectionRecord {
  id: string;
  user_telegram_id: number;
  user_chat_id: number;
  can_reply: number;
  is_enabled: number;
  updated_at: string;
}

export interface AdminUserSummary extends UserRecord {
  tx_count: number;
  task_count: number;
  msg_count: number;
  net_balance: number;
}

export interface WorkspaceData {
  user: UserRecord;
  users: UserRecord[];
  globalStats: {
    total_users: number;
    automated_users: number;
    active_transactions: number;
    pending_tasks: number;
    done_tasks: number;
    total_logs: number;
    total_messages: number;
    failed_logs: number;
  };
  telegramStatus: TelegramStatus;
  aiConfigured: boolean;
  businessConnections: BusinessConnectionRecord[];
  businessAutoReplyEnabled: boolean;
  businessAiPrompt: string;
  session: { step: string; tx_type?: TxType; amount?: number; category?: string };
  transactions: TransactionRecord[];
  tasks: TaskRecord[];
  logs: AutomationLogRecord[];
  messages: ChatMessageRecord[];
  allConversations: ChatFeedItem[];
  threads: ConversationThread[];
  reports: {
    today: ReportSummary;
    week: ReportSummary;
    selected: ReportSummary;
  };
  categories: {
    income: string[];
    expense: string[];
  };
  currencies: string[];
  timezones: string[];
  mainKeyboard: string[][] | null;
}
