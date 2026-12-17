import React, { useCallback, useEffect, useState } from 'react';
import { Download, Lock, LogOut, Pause, Play, RefreshCw, Shield, X } from 'lucide-react';
import type {
  AdminUserSummary,
  AutomationLogRecord,
  ChatFeedItem,
  TelegramStatus,
} from '../types';
import { formatDateTimeInTz, formatMoney } from '../utils/format';

interface AdminModalProps {
  open: boolean;
  onClose: () => void;
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onJumpToUser: (userId: number) => void;
}

interface AdminAuthStatus {
  envManaged: boolean;
  needsBootstrap: boolean;
}

interface AdminOverviewData {
  adminUser: string;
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
  users: AdminUserSummary[];
  logs: AutomationLogRecord[];
  conversations: ChatFeedItem[];
}

export function AdminModal({
  open,
  onClose,
  adminToken,
  onSetAdminToken,
  onJumpToUser,
}: AdminModalProps) {
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [tab, setTab] = useState<'users' | 'chats' | 'logs'>('users');
  const [logFilter, setLogFilter] = useState<'all' | 'failed' | 'skipped' | 'success'>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [tgTokenInput, setTgTokenInput] = useState('');
  const [tgError, setTgError] = useState<string | null>(null);
  const [tgBusy, setTgBusy] = useState(false);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/status');
      if (res.ok) {
        setAuthStatus((await res.json()) as AdminAuthStatus);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchOverview = useCallback(
    async (token: string) => {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSetAdminToken(null);
        setOverview(null);
        return;
      }
      if (!res.ok) throw new Error('Admin ma’lumotlarini yuklab bo‘lmadi.');
      setOverview((await res.json()) as AdminOverviewData);
    },
    [onSetAdminToken],
  );

  useEffect(() => {
    if (!open) return;
    void fetchAuthStatus();
    if (adminToken) {
      void fetchOverview(adminToken).catch((err) => {
        setAuthError(err instanceof Error ? err.message : 'Xatolik');
      });
    }
  }, [open, adminToken, fetchAuthStatus, fetchOverview]);

  if (!open) return null;

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (password !== confirmPassword) {
      setAuthError('Parollar bir xil emas.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const body = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !body.token) {
        throw new Error(body.error || 'Admin hisobi yaratilmadi.');
      }
      onSetAdminToken(body.token);
      setPassword('');
      setConfirmPassword('');
      await fetchAuthStatus();
      await fetchOverview(body.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const body = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !body.token) {
        throw new Error(body.error || 'Login yoki parol noto‘g‘ri.');
      }
      onSetAdminToken(body.token);
      setPassword('');
      await fetchOverview(body.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Kirishda xatolik.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleToggleUserAutomation = async (userId: number, nextEnabled: boolean) => {
    if (!adminToken) return;
    setActionNotice(null);
    const res = await fetch(`/api/admin/users/${userId}/automation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    if (res.ok) {
      setActionNotice(`Foydalanuvchi #${userId} holati yangilandi.`);
      await fetchOverview(adminToken);
    }
  };

  const handleRunScheduler = async () => {
    if (!adminToken) return;
    setActionNotice(null);
    const res = await fetch('/api/admin/scheduler/tick', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      const body = (await res.json()) as { tick?: { reminders_sent: number; daily_reports_sent: number } };
      setActionNotice(
        `Scheduler tekshirildi: ${body.tick?.reminders_sent ?? 0} ta eslatma, ${
          body.tick?.daily_reports_sent ?? 0
        } ta kunlik hisobot yuborildi.`,
      );
      await fetchOverview(adminToken);
    }
  };

  const handleDownloadBackup = async () => {
    if (!adminToken) return;
    const res = await fetch('/api/admin/backup', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fintask-uzbot-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveTelegramToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !tgTokenInput.trim()) return;
    setTgBusy(true);
    setTgError(null);
    setActionNotice(null);
    try {
      const res = await fetch('/api/admin/telegram/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ token: tgTokenInput.trim() }),
      });
      const body = (await res.json()) as { error?: string; telegramStatus?: TelegramStatus };
      if (!res.ok) {
        throw new Error(body.error || 'Token ulanmadi.');
      }
      setTgTokenInput('');
      setActionNotice(
        `Telegram bot muvaffaqiyatli ulandi: @${body.telegramStatus?.bot_username || 'bot'}`,
      );
      await fetchOverview(adminToken);
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setTgBusy(false);
    }
  };

  const handleReconnectTelegram = async () => {
    if (!adminToken) return;
    setTgBusy(true);
    setTgError(null);
    setActionNotice(null);
    try {
      const res = await fetch('/api/telegram/reconnect', { method: 'POST' });
      const body = (await res.json()) as { telegramStatus?: TelegramStatus };
      if (body.telegramStatus?.connected) {
        setActionNotice(`Telegram bot ulandi: @${body.telegramStatus.bot_username || 'bot'}`);
      } else if (body.telegramStatus?.last_error) {
        setTgError(body.telegramStatus.last_error);
      }
      await fetchOverview(adminToken);
    } finally {
      setTgBusy(false);
    }
  };

  const filteredLogs =
    overview?.logs.filter((l) => (logFilter === 'all' ? true : l.status === logFilter)) ?? [];

  const filteredChats =
    overview?.conversations.filter((c) => {
      const q = chatSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        (c.user_full_name || '').toLowerCase().includes(q) ||
        (c.user_username || '').toLowerCase().includes(q) ||
        c.text.toLowerCase().includes(q)
      );
    }) ?? [];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Panel"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-teal-700" />
            <h2 className="text-base font-semibold text-slate-900 font-display">
              FinTask UzBot — Administrator Paneli
            </h2>
            {overview && (
              <span className="text-xs text-slate-500">· {overview.adminUser}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {adminToken && (
              <button
                type="button"
                onClick={() => {
                  onSetAdminToken(null);
                  setOverview(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Chiqish
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Yopish"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {!adminToken || !overview ? (
          <div className="p-8 flex items-center justify-center">
            <div className="w-full max-w-sm space-y-5">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-slate-900">
                  <Lock className="w-4 h-4 text-teal-700" />
                  <h3 className="text-base font-semibold">
                    {authStatus?.needsBootstrap
                      ? 'Admin hisobini sozlash (Birinchi kirish)'
                      : 'Admin panelga kirish'}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {authStatus?.needsBootstrap
                    ? 'Hali admin login va paroli o‘rnatilmagan. Tizimni boshqarish uchun birinchi administrator hisobini yarating.'
                    : 'Tizim holati, foydalanuvchilar, barcha suhbatlar va xatolik loglarini ko‘rish uchun login va parolni kiriting.'}
                </p>
              </div>

              {authError && (
                <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {authError}
                </div>
              )}

              {authStatus?.needsBootstrap ? (
                <form onSubmit={handleBootstrap} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Admin logini</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Parol (kamida 6 belgi)</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Parolni tasdiqlang</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-2.5 px-4 text-sm font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {authBusy ? 'Saqlanmoqda...' : 'Admin hisobini yaratish va kirish'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Login</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Parol</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-2.5 px-4 text-sm font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {authBusy ? 'Tekshirilmoqda...' : 'Kirish'}
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* System Health & KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-white">
              <div className="p-4">
                <p className="text-xs text-slate-500">Foydalanuvchilar</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {overview.globalStats.total_users}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Faol /automate: {overview.globalStats.automated_users}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Tranzaksiyalar va vazifalar</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {overview.globalStats.active_transactions}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kutilayotgan vazifa: {overview.globalStats.pending_tasks}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Jami suhbat xabarlari</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {overview.globalStats.total_messages}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  AI dvigatel: {overview.aiConfigured ? 'Ulangan' : 'Sozlanmagan'}
                </p>
              </div>
              <div className="p-4">
                <p className="text-xs text-slate-500">Telegram va xatoliklar</p>
                <p
                  className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                    overview.globalStats.failed_logs > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {overview.globalStats.failed_logs} ta xato
                </p>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {overview.telegramStatus.connected && overview.telegramStatus.bot_username
                    ? `@${overview.telegramStatus.bot_username}`
                    : 'Polling kutish holatida'}
                </p>
              </div>
            </div>

            {/* Admin Actions + Sub-tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'users', label: `Foydalanuvchilar (${overview.users.length})` },
                    { id: 'chats', label: `Suhbatlar (${overview.conversations.length})` },
                    { id: 'logs', label: `Loglar (${overview.logs.length})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRunScheduler}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Scheduler tekshiruvi
                </button>
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Backup yuklab olish
                </button>
              </div>
            </div>

            {actionNotice && (
              <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {actionNotice}
              </div>
            )}

            {/* Telegram Connection & Token Control */}
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Telegram Bot ulanishi</h3>
                  <p className="text-xs text-slate-500">
                    Holat:{' '}
                    <span className={overview.telegramStatus.connected ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                      {overview.telegramStatus.connected
                        ? `Jonli ulangan (@${overview.telegramStatus.bot_username})`
                        : overview.telegramStatus.configured
                          ? 'Ulanish xatosi'
                          : 'Token kiritilmagan'}
                    </span>
                    {' · '}
                    Qabul qilingan xabarlar: {overview.telegramStatus.updates_received ?? 0} ta
                  </p>
                </div>
                <button
                  type="button"
                  disabled={tgBusy}
                  onClick={handleReconnectTelegram}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                >
                  Qayta ulash
                </button>
              </div>

              {(tgError || overview.telegramStatus.last_error) && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {tgError || overview.telegramStatus.last_error}
                </div>
              )}

              <form onSubmit={handleSaveTelegramToken} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  value={tgTokenInput}
                  onChange={(e) => setTgTokenInput(e.target.value)}
                  placeholder="@BotFather tokenini kiriting (123456789:AAH...)"
                  className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
                <button
                  type="submit"
                  disabled={tgBusy || !tgTokenInput.trim()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {tgBusy ? 'Tekshirilmoqda...' : 'Tokenni ulash'}
                </button>
              </form>
            </div>

            {/* Tab 1: Users */}
            {tab === 'users' && (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                      <th className="py-2.5 px-4">Foydalanuvchi</th>
                      <th className="py-2.5 px-3">Telegram ID</th>
                      <th className="py-2.5 px-3">Holat</th>
                      <th className="py-2.5 px-3 text-right">Balans</th>
                      <th className="py-2.5 px-3 text-right">Yozuv / Xabar</th>
                      <th className="py-2.5 px-4 text-right">Boshqaruv</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.users.map((u) => {
                      const active = u.automation_enabled === 1;
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900">
                              {u.full_name || u.username || `Foydalanuvchi #${u.id}`}
                            </p>
                            <p className="text-slate-500 font-mono">
                              {u.username ? `@${u.username}` : 'usernamesiz'} · {u.currency}
                            </p>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-slate-600">{u.telegram_id}</td>
                          <td className="py-3 px-3">
                            <span className={active ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                              {active ? 'Faol (/automate)' : 'Bloklangan'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900">
                            {formatMoney(u.net_balance, u.currency)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                            {u.tx_count} / {u.msg_count}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleUserAutomation(u.id, !active)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                              {active ? 'Pause' : 'Yoqish'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onJumpToUser(u.id);
                                onClose();
                              }}
                              className="px-2.5 py-1 rounded-md bg-teal-700 text-white hover:bg-teal-800 cursor-pointer"
                            >
                              Ko‘rish
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Tab 2: Global Conversations */}
            {tab === 'chats' && (
              <div className="space-y-3">
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Foydalanuvchi nomi yoki xabar bo‘yicha qidirish..."
                  className="w-full sm:w-80 px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
                />
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {filteredChats.map((c) => (
                    <div key={c.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {c.user_full_name || c.user_username || `ID ${c.telegram_id}`}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className={c.sender === 'user' ? 'text-teal-700 font-medium' : 'text-slate-600'}>
                            {c.sender === 'user' ? 'Foydalanuvchi' : 'AI Bot'}
                          </span>
                        </div>
                        <p className="text-slate-800 whitespace-pre-wrap break-words">{c.text}</p>
                        {c.suggestion_text && <p className="text-teal-800">{c.suggestion_text}</p>}
                      </div>
                      <span className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                        {formatDateTimeInTz(c.created_at, 'Asia/Tashkent')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tab 3: Logs */}
            {tab === 'logs' && (
              <div className="space-y-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                  {(
                    [
                      { id: 'all', label: 'Barchasi' },
                      { id: 'failed', label: 'Xatoliklar' },
                      { id: 'skipped', label: 'Bloklangan' },
                      { id: 'success', label: 'Muvaffaqiyatli' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setLogFilter(f.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        logFilter === f.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                        <th className="py-2.5 px-4">Vaqt</th>
                        <th className="py-2.5 px-3">Foydalanuvchi</th>
                        <th className="py-2.5 px-3">Hodisa</th>
                        <th className="py-2.5 px-3">Holat</th>
                        <th className="py-2.5 px-4">Tafsilot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatDateTimeInTz(log.created_at, 'Asia/Tashkent')}
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">
                            {log.user_full_name || log.user_username || `#${log.user_id}`}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                            {log.event_type}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                log.status === 'success'
                                  ? 'text-emerald-700'
                                  : log.status === 'skipped'
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {log.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">{log.message || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
