import React, { useEffect, useRef, useState } from 'react';
import { Bot, Send, ShieldAlert, Zap } from 'lucide-react';
import type { ChatMessageRecord, InlineButton, TelegramStatus, UserRecord } from '../types';
import { formatTimeInTz } from '../utils/format';

interface BotChatPanelProps {
  user: UserRecord;
  messages: ChatMessageRecord[];
  mainKeyboard: string[][] | null;
  telegramStatus: TelegramStatus;
  aiConfigured: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onRequestAiSuggest: () => Promise<void>;
  onCallback: (callbackData: string) => Promise<void>;
  busy: boolean;
}

const QUICK_PROMPTS = [
  '/start',
  '/automate',
  '-45000 tushlik',
  'Bugun taksiga 35 ming sarfladim',
  'Bu oy nimalarga ko‘p pul ketdi?',
  'Ertaga 10:00 da elektr to‘lovi',
];

export function BotChatPanel({
  user,
  messages,
  mainKeyboard,
  telegramStatus,
  aiConfigured,
  onSendMessage,
  onRequestAiSuggest,
  onCallback,
  busy,
}: BotChatPanelProps) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, user.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setInput('');
    await onSendMessage(trimmed);
  };

  const isAutomated = user.automation_enabled === 1;

  return (
    <section
      id="bot-chat-panel"
      className="flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden h-[680px]"
    >
      {/* Bot Chat Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900 truncate">
              {telegramStatus.bot_username ? `@${telegramStatus.bot_username}` : 'FinTask UzBot'}
            </h2>
            <span className="text-xs text-slate-400">·</span>
            <span className={`text-xs font-medium ${isAutomated ? 'text-emerald-700' : 'text-amber-700'}`}>
              {isAutomated ? 'Faol' : 'Bloklangan'}
            </span>
            <span className="text-xs text-slate-400">·</span>
            <span className="text-xs text-slate-600 truncate">
              {aiConfigured ? 'AI boshqaruvi yoqilgan' : 'AI kaliti kutilmoqda'}
            </span>
          </div>
          <p className="text-xs text-slate-500 truncate mt-0.5">
            {user.full_name || user.username || `ID ${user.telegram_id}`} · {user.currency} · {user.timezone}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAutomated && (
            <button
              type="button"
              disabled={busy}
              onClick={onRequestAiSuggest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Bot className="w-3.5 h-3.5" />
              AI Taklif
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onSendMessage(isAutomated ? '/start' : '/automate')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isAutomated ? '/start' : '/automate'}
          </button>
        </div>
      </div>

      {/* Mandatory /automate warning strip when blocked */}
      {!isAutomated && (
        <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-amber-900 min-w-0">
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="truncate">
              Majburiy qoida: /automate bosilmaguncha amallar va AI suhbat to‘xtatiladi.
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSendMessage('/automate')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            /automate
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50/50">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <p className="text-sm font-medium text-slate-700">Suhbat hali boshlanmagan</p>
            <p className="text-xs text-slate-500 mt-1 max-w-xs">
              Botni sinab ko‘rish uchun quyidagi /start buyrug‘ini yuboring.
            </p>
            <button
              type="button"
              onClick={() => onSendMessage('/start')}
              className="mt-3 px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer"
            >
              /start yuborish
            </button>
          </div>
        ) : (
          messages.map((msg) => {
            let inlineRows: InlineButton[][] = [];
            if (msg.inline_buttons) {
              try {
                inlineRows = JSON.parse(msg.inline_buttons) as InlineButton[][];
              } catch {
                inlineRows = [];
              }
            }
            const isUser = msg.sender === 'user';

            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isUser
                      ? 'bg-teal-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-800'
                  }`}
                >
                  <div>{msg.text}</div>

                  {!isUser && msg.suggestion_text && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 text-xs text-teal-800 leading-relaxed">
                      {msg.suggestion_text}
                    </div>
                  )}

                  <div
                    className={`text-[11px] font-mono tabular-nums mt-1 text-right ${
                      isUser ? 'text-teal-100' : 'text-slate-400'
                    }`}
                  >
                    {formatTimeInTz(msg.created_at, user.timezone)}
                  </div>
                </div>

                {!isUser && inlineRows.length > 0 && (
                  <div className="mt-1.5 flex flex-col gap-1 max-w-[90%]">
                    {inlineRows.map((row, rIdx) => (
                      <div key={rIdx} className="flex flex-wrap gap-1">
                        {row.map((btn) => (
                          <button
                            key={btn.callback_data + btn.text}
                            type="button"
                            disabled={busy}
                            onClick={() => onCallback(btn.callback_data)}
                            className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {btn.text}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}

        {busy && (
          <div className="flex items-start">
            <div className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-500">
              AI javob tayyorlamoqda...
            </div>
          </div>
        )}
      </div>

      {/* Quick Test Commands Bar */}
      <div className="px-4 py-2 border-t border-slate-200 bg-white flex items-center gap-1.5 overflow-x-auto">
        {QUICK_PROMPTS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={busy}
            onClick={() => onSendMessage(cmd)}
            className="px-2.5 py-1 text-xs font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* ReplyKeyboard (Only shown when automation_enabled === 1) */}
      {isAutomated && mainKeyboard && (
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 grid grid-cols-2 gap-1.5">
          {mainKeyboard.flat().map((label) => (
            <button
              key={label}
              type="button"
              disabled={busy}
              onClick={() => onSendMessage(label)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 hover:bg-slate-100 transition-colors text-center truncate cursor-pointer disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Text Input */}
      <form onSubmit={handleSubmit} className="px-4 py-3 border-t border-slate-200 bg-white flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            isAutomated
              ? 'Erkin yozing: "Bugun taksiga 35 ming ketdi" yoki /taklif'
              : 'Avval /automate buyrug‘ini kiriting...'
          }
          className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Yuborish"
          className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
