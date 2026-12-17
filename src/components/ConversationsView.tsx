import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Search, Send } from 'lucide-react';
import type {
  BusinessConnectionRecord,
  ChatMessageRecord,
  ConversationThread,
  TelegramStatus,
} from '../types';
import { formatDateTimeInTz } from '../utils/format';

interface ConversationsViewProps {
  threads: ConversationThread[];
  selectedThreadUserId: number | null;
  onSelectThread: (userId: number) => void;
  timezone: string;
  telegramStatus: TelegramStatus;
  businessConnections: BusinessConnectionRecord[];
  onWorkspaceRefresh: () => Promise<void>;
  refreshNonce: number;
}

export function ConversationsView({
  threads,
  selectedThreadUserId,
  onSelectThread,
  timezone,
  telegramStatus,
  businessConnections,
  onWorkspaceRefresh,
  refreshNonce,
}: ConversationsViewProps) {
  const [filter, setFilter] = useState<'all' | 'business' | 'bot'>('all');
  const [search, setSearch] = useState('');
  const [threadMessages, setThreadMessages] = useState<ChatMessageRecord[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter((t) => {
      if (filter === 'business' && t.last_channel !== 'business') return false;
      if (filter === 'bot' && t.last_channel === 'business') return false;
      if (!q) return true;
      return (
        (t.full_name || '').toLowerCase().includes(q) ||
        (t.username || '').toLowerCase().includes(q) ||
        t.last_message_text.toLowerCase().includes(q) ||
        String(t.telegram_id).includes(q)
      );
    });
  }, [threads, filter, search]);

  const activeThread = useMemo(() => {
    if (selectedThreadUserId) {
      const exact = threads.find((t) => t.user_id === selectedThreadUserId);
      if (exact) return exact;
    }
    return filteredThreads[0] ?? threads[0] ?? null;
  }, [threads, filteredThreads, selectedThreadUserId]);

  const activeUserId = activeThread?.user_id ?? null;

  const loadThreadMessages = useCallback(async (uid: number) => {
    setLoadingThread(true);
    try {
      const res = await fetch(`/api/conversations/threads/${uid}`);
      if (!res.ok) return;
      const body = (await res.json()) as { messages?: ChatMessageRecord[] };
      if (Array.isArray(body.messages)) {
        setThreadMessages(body.messages);
      }
    } finally {
      setLoadingThread(false);
    }
  }, []);

  useEffect(() => {
    if (!activeUserId) {
      setThreadMessages([]);
      return;
    }
    void loadThreadMessages(activeUserId);
  }, [activeUserId, refreshNonce, loadThreadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length]);

  const hasEnabledBusinessConn = businessConnections.some((c) => c.is_enabled === 1);

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyText.trim() || sendingReply) return;
    setSendingReply(true);
    setReplyError(null);
    try {
      const res = await fetch(`/api/conversations/threads/${activeThread.user_id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: replyText.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(body.error || 'Javob yuborilmadi.');
      }
      setReplyText('');
      await Promise.all([loadThreadMessages(activeThread.user_id), onWorkspaceRefresh()]);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="space-y-4">
      {!hasEnabledBusinessConn && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            <strong className="font-semibold">Telegram Business ulanishi o‘chirilgan:</strong> Akkauntingizga yozilgan
            barcha yangi suhbatlar shu yerga tushishi uchun Telegramda{' '}
            <span className="font-mono">Settings → Telegram Business → Chatbots</span> bo‘limidan{' '}
            <span className="font-mono">@{telegramStatus.bot_username || 'Fintask_bot'}</span> ni yoqilgan holatda
            saqlang.
          </span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[620px]">
        {/* Left pane: All Telegram Contacts / Threads */}
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-base font-semibold text-slate-900">Barcha Telegram suhbatlari</h1>
              <span className="text-xs font-mono tabular-nums text-slate-500">{threads.length} ta chat</span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Ism, @username yoki matn..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Barchasi' },
                  { id: 'business', label: 'Telegram Akkaunt' },
                  { id: 'bot', label: 'Bot va Web' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`flex-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    filter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[520px]">
            {filteredThreads.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Tanlangan bo‘limda suhbatlar topilmadi.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const selected = activeThread?.user_id === t.user_id;
                const displayName = t.full_name || t.username || `ID ${t.telegram_id}`;
                return (
                  <button
                    key={t.user_id}
                    type="button"
                    onClick={() => onSelectThread(t.user_id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer space-y-1 ${
                      selected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">{displayName}</span>
                      <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                        {formatDateTimeInTz(t.last_message_at, timezone)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      {t.username && <span className="font-mono truncate">@{t.username}</span>}
                      {t.username && <span aria-hidden="true">·</span>}
                      <span
                        className={
                          t.last_channel === 'business'
                            ? 'text-teal-700 font-medium'
                            : t.is_demo
                              ? 'text-slate-400'
                              : 'text-slate-600'
                        }
                      >
                        {t.last_channel === 'business'
                          ? 'Telegram Akkaunt'
                          : t.is_demo
                            ? 'Demo'
                            : 'Bot chat'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{t.message_count} xabar</span>
                    </div>

                    <p className="text-xs text-slate-600 truncate">
                      {t.last_message_sender === 'bot' ? `${t.last_sender_name || 'Javob'}: ` : ''}
                      {t.last_message_text}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right pane: Selected Contact's Complete Conversation Thread */}
        <section className="lg:col-span-8 flex flex-col bg-slate-50/40">
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <MessageSquare className="w-6 h-6 text-slate-400 mb-2" />
              <p className="text-sm font-medium text-slate-700">Suhbat tanlanmagan</p>
              <p className="text-xs text-slate-500 mt-1">
                Chap tarafdan istalgan foydalanuvchini tanlab, to‘liq suhbat tarixini ko‘ring.
              </p>
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {activeThread.full_name || activeThread.username || `ID ${activeThread.telegram_id}`}
                  </h2>
                  <p className="text-xs text-slate-500 font-mono">
                    {activeThread.username ? `@${activeThread.username} · ` : ''}
                    ID {activeThread.telegram_id} ·{' '}
                    {activeThread.last_channel === 'business'
                      ? 'Telegram Akkaunt (Business)'
                      : activeThread.is_demo
                        ? 'Demo hisob'
                        : 'Telegram Bot'}
                  </p>
                </div>

                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {threadMessages.length} ta xabar
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-3 max-h-[470px]">
                {loadingThread && threadMessages.length === 0 ? (
                  <p className="text-xs text-slate-500">Suhbat yuklanmoqda...</p>
                ) : threadMessages.length === 0 ? (
                  <p className="text-xs text-slate-500">Xabarlar topilmadi.</p>
                ) : (
                  threadMessages.map((msg) => {
                    const isIncoming = msg.sender === 'user';
                    const senderLabel =
                      msg.sender_name ||
                      (isIncoming
                        ? activeThread.full_name || activeThread.username || 'Foydalanuvchi'
                        : msg.channel === 'business'
                          ? 'AI Menejer'
                          : 'FinTask Bot');

                    return (
                      <div key={msg.id} className={`flex flex-col ${isIncoming ? 'items-start' : 'items-end'}`}>
                        <div className="flex items-center gap-2 text-xs text-slate-400 mb-1 px-1">
                          <span className="font-medium text-slate-600">{senderLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDateTimeInTz(msg.created_at, timezone)}
                          </span>
                        </div>

                        <div
                          className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                            isIncoming
                              ? 'bg-white border border-slate-200 text-slate-900'
                              : 'bg-slate-900 text-white'
                          }`}
                        >
                          {msg.text}
                        </div>

                        {msg.suggestion_text && (
                          <div className="mt-1 max-w-[85%] px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900">
                            {msg.suggestion_text}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <div className="p-4 bg-white border-t border-slate-200 space-y-2">
                {replyError && (
                  <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                    {replyError}
                  </div>
                )}

                <form onSubmit={handleSendReply} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    disabled={sendingReply}
                    placeholder={`${activeThread.full_name || 'Foydalanuvchi'} ga Telegram orqali javob yozing...`}
                    className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingReply ? 'Yuborilmoqda...' : 'Yuborish'}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
