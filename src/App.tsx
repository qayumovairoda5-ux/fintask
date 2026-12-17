import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Clock, RotateCcw, Trash2, UserPlus } from 'lucide-react';
import { AdminModal } from './components/AdminModal';
import { BotChatPanel } from './components/BotChatPanel';
import { ConversationsView } from './components/ConversationsView';
import { FinanceView } from './components/FinanceView';
import { LiveFeedPanel } from './components/LiveFeedPanel';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import type { ReportPeriod, TxType, WorkspaceData } from './types';
import { formatDateTimeInTz, formatMoney, taskStatusLabel } from './utils/format';

type NavTab = 'overview' | 'conversations' | 'finance' | 'tasks' | 'reports' | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'overview', label: 'Umumiy ko‘rinish' },
  { id: 'conversations', label: 'Suhbatlar' },
  { id: 'finance', label: 'Moliya' },
  { id: 'tasks', label: 'Vazifalar' },
  { id: 'reports', label: 'Hisobotlar' },
  { id: 'settings', label: 'Sozlamalar' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [selectedThreadUserId, setSelectedThreadUserId] = useState<number | null>(null);
  const [streamNonce, setStreamNonce] = useState(0);
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('this_month');
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Ctrl+Shift Admin Panel state (token kept strictly in React memory)
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const ctrlShiftArmedRef = useRef(false);

  const loadWorkspace = useCallback(
    async (userIdOverride?: number | null, periodOverride?: ReportPeriod) => {
      const uid = userIdOverride !== undefined ? userIdOverride : selectedUserId;
      const period = periodOverride ?? reportPeriod;
      const params = new URLSearchParams();
      if (uid) params.set('userId', String(uid));
      params.set('period', period);

      const res = await fetch(`/api/workspace?${params.toString()}`);
      if (!res.ok) {
        throw new Error('Serverdan ma’lumot olishda xatolik yuz berdi.');
      }
      const json = (await res.json()) as WorkspaceData;
      setData(json);
      if (!uid && json.user?.id) {
        setSelectedUserId(json.user.id);
      }
    },
    [selectedUserId, reportPeriod],
  );

  // Global Ctrl+Shift shortcut to toggle Admin Panel without hijacking DevTools/browser shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        ctrlShiftArmedRef.current = false;
        setAdminOpen(false);
        return;
      }

      if (e.ctrlKey && e.shiftKey && (e.key === 'Control' || e.key === 'Shift')) {
        ctrlShiftArmedRef.current = true;
        return;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        ctrlShiftArmedRef.current = false;
        setAdminOpen((prev) => !prev);
        return;
      }

      // Disarm if user pressed another combo like Ctrl+Shift+I or Ctrl+Shift+R
      if (e.key !== 'Control' && e.key !== 'Shift') {
        ctrlShiftArmedRef.current = false;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.key === 'Control' || e.key === 'Shift') && ctrlShiftArmedRef.current) {
        ctrlShiftArmedRef.current = false;
        setAdminOpen((prev) => !prev);
      }
    };

    const onBlur = () => {
      ctrlShiftArmedRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Initial load + Live SSE stream + fallback polling
  useEffect(() => {
    let active = true;
    loadWorkspace()
      .catch((err) => {
        if (active) setErrorBanner(err instanceof Error ? err.message : 'Yuklashda xatolik.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const es = new EventSource('/api/stream');
    es.onmessage = (evt) => {
      if (!active) return;
      try {
        const parsed = JSON.parse(evt.data) as { type?: string };
        if (parsed.type && parsed.type !== 'connected') {
          setStreamNonce((n) => n + 1);
          void loadWorkspace().catch(() => {});
        }
      } catch {
        // ignore heartbeat parse
      }
    };

    const interval = setInterval(() => {
      void loadWorkspace().catch(() => {});
    }, 12_000);

    return () => {
      active = false;
      es.close();
      clearInterval(interval);
    };
  }, [loadWorkspace]);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErrorBanner(null);
    try {
      await fn();
      await loadWorkspace();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Amalni bajarishda xatolik.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendMessage = async (text: string) => {
    await runAction(async () => {
      const res = await fetch('/api/bot/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, text }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Xabar yuborilmadi.');
      }
    });
  };

  const handleRequestAiSuggest = async () => {
    await runAction(async () => {
      const res = await fetch('/api/bot/ai-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'AI taklif olinmadi.');
      }
    });
  };

  const handleCallback = async (callbackData: string) => {
    await runAction(async () => {
      const res = await fetch('/api/bot/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, callback_data: callbackData }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Tugma amali bajarilmadi.');
      }
    });
  };

  const handleCreateStructuredTx = async (payload: {
    tx_type: TxType;
    amount: number;
    category: string;
    note: string;
  }) => {
    await runAction(async () => {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, ...payload }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Tranzaksiya saqlanmadi.');
      }
    });
  };

  const handleUndoTx = async (txId: number) => {
    await runAction(async () => {
      const res = await fetch(`/api/transactions/${txId}/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Bekor qilib bo‘lmadi.');
      }
    });
  };

  const handleCreateNaturalTask = async (naturalInput: string) => {
    await runAction(async () => {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, naturalInput }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Vazifa saqlanmadi.');
      }
    });
  };

  const handleCreateExactTask = async (title: string, remindAtIso: string) => {
    await runAction(async () => {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, title, remind_at: remindAtIso }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Vazifa saqlanmadi.');
      }
    });
  };

  const handleTaskAction = async (taskId: number, action: 'done' | 'snooze' | 'cancel') => {
    await runAction(async () => {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, action }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Vazifa yangilanmadi.');
      }
    });
  };

  const handleUpdateSettings = async (payload: {
    automation_enabled?: boolean;
    currency?: string;
    timezone?: string;
    daily_report_enabled?: boolean;
    daily_report_time?: string;
  }) => {
    await runAction(async () => {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id, ...payload }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Sozlamalar saqlanmadi.');
      }
    });
  };

  const handleUpdateBusinessSettings = async (payload: { enabled?: boolean; prompt?: string }) => {
    await runAction(async () => {
      const res = await fetch('/api/business/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Business sozlamalari saqlanmadi.');
      }
    });
  };

  const handleTriggerDailyReport = async () => {
    await runAction(async () => {
      const res = await fetch('/api/scheduler/trigger-daily', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: data?.user.id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Kunlik hisobot yuborilmadi.');
      }
    });
  };

  const handleCreateTestUser = async () => {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/users/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error('Yangi foydalanuvchi yaratilmadi.');
      const json = (await res.json()) as { user: { id: number } };
      setSelectedUserId(json.user.id);
      setActiveTab('overview');
      await loadWorkspace(json.user.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Xatolik.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenBotFocus = () => {
    setActiveTab('overview');
    setTimeout(() => {
      document.getElementById('bot-chat-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="h-5 w-40 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
          <div className="h-4 w-3/4 bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6">
        <div className="max-w-md bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
          <h1 className="text-base font-semibold text-slate-900">Ulanishda xatolik</h1>
          <p className="text-sm text-slate-600">{errorBanner || 'Server javob bermadi.'}</p>
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 cursor-pointer"
          >
            Qayta urinish
          </button>
        </div>
      </div>
    );
  }

  const { user, users, globalStats, telegramStatus, aiConfigured, transactions, tasks, reports } = data;
  const isAutomated = user.automation_enabled === 1;
  const activeTasks = tasks.filter((t) => t.status === 'pending' || t.status === 'snoozed');
  const recentActiveTx = transactions.slice(0, 5);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar: strict 3-zone contract separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            FinTask UzBot
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-teal-700 text-slate-900'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleOpenBotFocus}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Telegram Bot
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === item.id ? 'text-teal-700 font-semibold' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-6 space-y-6">
        {/* Account & Bot Connection Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <label htmlFor="user-select" className="font-medium text-slate-700 whitespace-nowrap">
              Faol hisob:
            </label>
            <select
              id="user-select"
              value={user.id}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setSelectedUserId(nextId);
                void loadWorkspace(nextId);
              }}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 font-medium focus:outline-none focus:border-teal-600"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name || u.username || `ID ${u.telegram_id}`} (
                  {u.automation_enabled === 1 ? 'Faol' : 'Bloklangan'})
                </option>
              ))}
            </select>

            <span aria-hidden="true">·</span>
            <span>
              Bot:{' '}
              {telegramStatus.connected && telegramStatus.bot_username ? (
                <strong className="font-medium text-emerald-700">
                  @{telegramStatus.bot_username} (Jonli)
                </strong>
              ) : telegramStatus.configured ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="font-medium text-red-700 underline hover:text-red-800 cursor-pointer"
                >
                  Token xatosi ({telegramStatus.last_error?.split('.')[0] || 'Tekshiring'})
                </button>
              ) : (
                <strong className="font-medium text-slate-800">Web + SQLite sinxron</strong>
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              AI suhbat:{' '}
              <strong className="font-medium text-slate-800">
                {aiConfigured ? 'Faol (Takliflar bilan)' : 'Kalit sozlanmagan'}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={handleCreateTestUser}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Yangi foydalanuvchi (/start)
            </button>
          </div>
        </div>

        {errorBanner && (
          <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {errorBanner}
          </div>
        )}

        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Concise Bot Capabilities Div + Live Statistics */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 space-y-2">
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-display text-balance">
                    Shaxsiy moliya, vazifalar va AI suhbat boshqaruvi Telegram boti
                  </h1>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Ushbu web ilova bevosita Telegram bot ma’lumotlar bazasiga ulangan. Barcha foydalanuvchilarning
                    suhbatlari, AI takliflari, kirim-chiqimlar va eslatmalar real vaqt rejimida shu yerda ko‘rinadi.
                  </p>
                </div>

                {/* Concise "Bot nimalar qila olishi" div */}
                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-6">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">01. Majburiy /automate himoyasi</h2>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      /start dan so‘ng barcha funksiyalar /automate bosilgach ochiladi; Pause va Resume bilan
                      istalgan payt to‘xtatiladi.
                    </p>
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">02. AI suhbat va aqlli takliflar</h2>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Bot suhbatni AI orqali boshqaradi: erkin o‘zbekcha xabarlarni tushunadi va xarajatlaringizga
                      mos amaliy takliflar beradi.
                    </p>
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">03. Tezkor moliya va vazifalar</h2>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      <span className="font-mono text-slate-800">-45000 tushlik</span>,{' '}
                      <span className="font-mono text-slate-800">Ertaga 10:00 da elektr to‘lovi</span> hamda 1
                      tugmada bekor qilish (Undo).
                    </p>
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">04. Hisobotlar va kunlik xulosa</h2>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Bugun, 7 kun, joriy/o‘tgan oy bo‘yicha sof qoldiq, TOP-3 xarajat kategoriyasi va soat 21:00 da
                      avtomatik hisobot.
                    </p>
                  </div>
                </div>
              </div>

              {/* Live Statistics Row */}
              <div className="pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <div className="pb-4 sm:pb-0 sm:pr-5">
                  <p className="text-xs text-slate-500">Joriy oy kirimi</p>
                  <p className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                    +{formatMoney(reports.selected.total_income, user.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    Bugun: +{formatMoney(reports.today.total_income, user.currency)}
                  </p>
                </div>

                <div className="py-4 sm:py-0 sm:px-5">
                  <p className="text-xs text-slate-500">Joriy oy chiqimi</p>
                  <p className="text-xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
                    -{formatMoney(reports.selected.total_expense, user.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    Bugun: -{formatMoney(reports.today.total_expense, user.currency)}
                  </p>
                </div>

                <div className="py-4 sm:py-0 sm:px-5">
                  <p className="text-xs text-slate-500">Sof qoldiq (Kirim − Chiqim)</p>
                  <p
                    className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                      reports.selected.net_balance >= 0 ? 'text-slate-900' : 'text-red-700'
                    }`}
                  >
                    {formatMoney(reports.selected.net_balance, user.currency)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {reports.selected.tx_count} ta faol yozuv · {activeTasks.length} ta vazifa
                  </p>
                </div>

                <div className="pt-4 sm:pt-0 sm:pl-5">
                  <p className="text-xs text-slate-500">Umumiy bot statistikasi</p>
                  <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                    {globalStats.total_users} foydalanuvchi
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {globalStats.total_messages} xabar · {globalStats.automated_users} ta faol /automate
                  </p>
                </div>
              </div>
            </div>

            {/* 2-Column Interactive Workspace: Left Analytics & Lists / Right Connected AI Bot Chat */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 flex flex-col gap-6">
                {/* TOP-3 Categories */}
                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Eng ko‘p xarajat qilingan TOP-3 kategoriya
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">Joriy oy kesimida</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('reports')}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Batafsil hisobot
                    </button>
                  </div>

                  {reports.selected.top_categories.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Ushbu oy uchun hali xarajat yozuvlari kiritilmagan.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {reports.selected.top_categories.map((cat, idx) => (
                        <div key={cat.category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800">
                              0{idx + 1}. {cat.category}
                            </span>
                            <span className="font-mono tabular-nums text-slate-900">
                              {formatMoney(cat.amount, user.currency)} ({cat.percentage}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-teal-700 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(5, cat.percentage))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Recent Transactions */}
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
                    <h2 className="text-base font-semibold text-slate-900">So‘nggi kirim va chiqimlar</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('finance')}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Barchasini ko‘rish
                    </button>
                  </div>

                  {recentActiveTx.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-slate-500">
                      Hozircha moliyaviy yozuvlar yo‘q. O‘ng tarafdagi bot chatida{' '}
                      <span className="font-mono text-slate-800">-45000 tushlik</span> deb yozib ko‘ring.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {recentActiveTx.map((tx) => {
                        const undone = tx.is_undone === 1;
                        return (
                          <div
                            key={tx.id}
                            className={`px-5 py-3 flex items-center justify-between gap-3 ${
                              undone ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {tx.category}
                                {tx.note ? ` · ${tx.note}` : ''}
                              </p>
                              <p className="text-xs text-slate-500 font-mono tabular-nums">
                                {formatDateTimeInTz(tx.created_at, user.timezone)}
                                {undone ? ' · Bekor qilingan' : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <span
                                className={`text-sm font-mono tabular-nums font-medium ${
                                  undone
                                    ? 'line-through text-slate-400'
                                    : tx.tx_type === 'income'
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                }`}
                              >
                                {tx.tx_type === 'income' ? '+' : '-'}
                                {formatMoney(tx.amount, user.currency)}
                              </span>
                              {!undone && (
                                <button
                                  type="button"
                                  disabled={!isAutomated || busy}
                                  onClick={() => handleUndoTx(tx.id)}
                                  title="Bekor qilish (Undo)"
                                  className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Upcoming Tasks */}
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
                    <h2 className="text-base font-semibold text-slate-900">Vazifalar va eslatmalar</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('tasks')}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Boshqarish
                    </button>
                  </div>

                  {tasks.length === 0 ? (
                    <div className="px-5 py-8 text-center text-xs text-slate-500">
                      Vazifalar yo‘q. Botga <span className="font-mono">Ertaga 10:00 da elektr to‘lovi</span> deb yozing.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {tasks.slice(0, 4).map((task) => {
                        const active = task.status === 'pending' || task.status === 'snoozed';
                        return (
                          <div key={task.id} className="px-5 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p
                                className={`text-sm font-medium truncate ${
                                  active ? 'text-slate-900' : 'line-through text-slate-400'
                                }`}
                              >
                                {task.title}
                              </p>
                              <p className="text-xs text-slate-500 font-mono tabular-nums">
                                {formatDateTimeInTz(task.remind_at, user.timezone)} · {taskStatusLabel(task.status)}
                              </p>
                            </div>
                            {active && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={!isAutomated || busy}
                                  onClick={() => handleTaskAction(task.id, 'done')}
                                  title="Bajarildi"
                                  className="p-1.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer disabled:opacity-40"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!isAutomated || busy}
                                  onClick={() => handleTaskAction(task.id, 'snooze')}
                                  title="1 soatga surish"
                                  className="p-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 cursor-pointer disabled:opacity-40"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!isAutomated || busy}
                                  onClick={() => handleTaskAction(task.id, 'cancel')}
                                  title="O‘chirish"
                                  className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-red-700 cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column: Live AI Telegram Bot Chat */}
              <div className="lg:col-span-5">
                <BotChatPanel
                  user={user}
                  messages={data.messages}
                  mainKeyboard={data.mainKeyboard}
                  telegramStatus={telegramStatus}
                  aiConfigured={aiConfigured}
                  onSendMessage={handleSendMessage}
                  onRequestAiSuggest={handleRequestAiSuggest}
                  onCallback={handleCallback}
                  busy={busy}
                />
              </div>
            </div>

            {/* Live Multi-User Conversations Stream (with User Names) */}
            <LiveFeedPanel
              feed={data.allConversations}
              threads={data.threads}
              users={users}
              activeUserId={user.id}
              timezone={user.timezone}
              onSelectUser={(uid) => {
                setSelectedUserId(uid);
                void loadWorkspace(uid);
              }}
              onOpenConversations={(uid) => {
                if (uid) setSelectedThreadUserId(uid);
                setActiveTab('conversations');
              }}
            />
          </div>
        )}

        {activeTab === 'conversations' && (
          <ConversationsView
            threads={data.threads}
            selectedThreadUserId={selectedThreadUserId}
            onSelectThread={(uid) => setSelectedThreadUserId(uid)}
            timezone={user.timezone}
            telegramStatus={telegramStatus}
            businessConnections={data.businessConnections}
            onWorkspaceRefresh={async () => {
              await loadWorkspace();
            }}
            refreshNonce={streamNonce}
          />
        )}

        {activeTab === 'finance' && (
          <FinanceView
            user={user}
            transactions={transactions}
            categories={data.categories}
            onCreateQuick={handleSendMessage}
            onCreateStructured={handleCreateStructuredTx}
            onUndo={handleUndoTx}
            busy={busy}
          />
        )}

        {activeTab === 'tasks' && (
          <TasksView
            user={user}
            tasks={tasks}
            onCreateNaturalTask={handleCreateNaturalTask}
            onCreateExactTask={handleCreateExactTask}
            onTaskAction={handleTaskAction}
            busy={busy}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsView
            user={user}
            period={reportPeriod}
            onChangePeriod={(p) => {
              setReportPeriod(p);
              void loadWorkspace(user.id, p);
            }}
            report={reports.selected}
            onTriggerDailyReport={handleTriggerDailyReport}
            busy={busy}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            user={user}
            currencies={data.currencies}
            timezones={data.timezones}
            logs={data.logs}
            telegramStatus={telegramStatus}
            businessConnections={data.businessConnections}
            businessAutoReplyEnabled={data.businessAutoReplyEnabled}
            businessAiPrompt={data.businessAiPrompt}
            onUpdateSettings={handleUpdateSettings}
            onUpdateBusinessSettings={handleUpdateBusinessSettings}
            busy={busy}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-[1360px] mx-auto px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
          <span>FinTask UzBot · Shaxsiy moliya va vazifalar Telegram boti</span>
          <span>Admin panelga kirish: Ctrl + Shift</span>
        </div>
      </footer>

      <AdminModal
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        adminToken={adminToken}
        onSetAdminToken={setAdminToken}
        onJumpToUser={(uid) => {
          setSelectedUserId(uid);
          setActiveTab('overview');
          void loadWorkspace(uid);
        }}
      />
    </div>
  );
}
