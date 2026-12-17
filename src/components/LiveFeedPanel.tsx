import React, { useMemo, useState } from 'react';
import { MessageSquare, Search } from 'lucide-react';
import type { ChatFeedItem, ConversationThread, UserRecord } from '../types';
import { formatDateTimeInTz } from '../utils/format';

interface LiveFeedPanelProps {
  feed: ChatFeedItem[];
  threads: ConversationThread[];
  users: UserRecord[];
  activeUserId: number;
  timezone: string;
  onSelectUser: (userId: number) => void;
  onOpenConversations: (userId?: number) => void;
}

export function LiveFeedPanel({
  feed,
  threads,
  users,
  activeUserId,
  timezone,
  onSelectUser,
  onOpenConversations,
}: LiveFeedPanelProps) {
  const [search, setSearch] = useState('');
  const [senderFilter, setSenderFilter] = useState<'all' | 'user' | 'bot'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feed.filter((item) => {
      if (senderFilter !== 'all' && item.sender !== senderFilter) return false;
      if (!q) return true;
      const name = (item.user_full_name || '').toLowerCase();
      const uname = (item.user_username || '').toLowerCase();
      const txt = item.text.toLowerCase();
      return name.includes(q) || uname.includes(q) || txt.includes(q);
    });
  }, [feed, search, senderFilter]);

  const realThreads = useMemo(() => threads.filter((t) => !t.is_demo), [threads]);

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Telegram akkaunt va botga yozgan barcha suhbatlar
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Sizga yozgan barcha kontaktlar va AI/bot javoblari real vaqtda · {threads.length} ta suhbat ({users.length} ta
            foydalanuvchi)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ism, @username yoki matn..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600 w-52"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: 'Barchasi' },
                { id: 'user', label: 'Yozganlar' },
                { id: 'bot', label: 'Javoblar' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSenderFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  senderFilter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onOpenConversations(realThreads[0]?.user_id)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Barcha chatlar
          </button>
        </div>
      </div>

      {/* Quick strip of Telegram contacts who wrote */}
      {threads.length > 0 && (
        <div className="px-5 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">Kontaktlar:</span>
          {threads.map((t) => {
            const label = t.full_name || t.username || `ID ${t.telegram_id}`;
            return (
              <button
                key={t.user_id}
                type="button"
                onClick={() => onOpenConversations(t.user_id)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-teal-600 text-left transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="text-xs font-semibold text-slate-900">{label}</span>
                <span className="text-xs text-slate-500 ml-1.5 font-mono tabular-nums">
                  {t.last_channel === 'business' ? 'TG Akkaunt · ' : ''}
                  {t.message_count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <MessageSquare className="w-5 h-5 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-700">Suhbat yozuvlari topilmadi</p>
          <p className="text-xs text-slate-500 mt-1">
            Telegram akkauntingizga yoki botga xabar kelganda barcha suhbatlar shu yerda paydo bo‘ladi.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
          {filtered.map((item) => {
            const displayName = item.user_full_name || item.user_username || `Foydalanuvchi #${item.telegram_id}`;
            const isSelected = item.user_id === activeUserId;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectUser(item.user_id);
                  onOpenConversations(item.user_id);
                }}
                className={`w-full text-left px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors cursor-pointer ${
                  isSelected ? 'bg-teal-50/40 hover:bg-teal-50/70' : 'hover:bg-slate-50/80'
                }`}
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900">{displayName}</span>
                    {item.user_username && (
                      <span className="font-mono text-slate-500">@{item.user_username}</span>
                    )}
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span
                      className={`font-medium ${
                        item.sender === 'user' ? 'text-teal-700' : 'text-slate-600'
                      }`}
                    >
                      {item.sender === 'user'
                        ? item.channel === 'business'
                          ? 'Telegram akkauntga yozdi'
                          : 'Foydalanuvchi xabari'
                        : item.sender_name || (item.channel === 'business' ? 'AI Menejer javobi' : 'FinTask AI javobi')}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-slate-400 tabular-nums">ID {item.telegram_id}</span>
                  </div>

                  <p className="text-sm text-slate-800 whitespace-pre-wrap break-words line-clamp-3">
                    {item.text}
                  </p>

                  {item.suggestion_text && (
                    <p className="text-xs text-teal-800 truncate">{item.suggestion_text}</p>
                  )}
                </div>

                <div className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                  {formatDateTimeInTz(item.created_at, timezone)}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
