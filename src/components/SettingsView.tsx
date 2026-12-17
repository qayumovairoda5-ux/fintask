import React, { useEffect, useState } from 'react';
import { Check, Copy, Pause, Play } from 'lucide-react';
import type { AutomationLogRecord, BusinessConnectionRecord, TelegramStatus, UserRecord } from '../types';
import { formatDateTimeInTz } from '../utils/format';

interface SettingsViewProps {
  user: UserRecord;
  currencies: string[];
  timezones: string[];
  logs: AutomationLogRecord[];
  telegramStatus: TelegramStatus;
  businessConnections: BusinessConnectionRecord[];
  businessAutoReplyEnabled: boolean;
  businessAiPrompt: string;
  onUpdateSettings: (payload: {
    automation_enabled?: boolean;
    currency?: string;
    timezone?: string;
    daily_report_enabled?: boolean;
    daily_report_time?: string;
  }) => Promise<void>;
  onUpdateBusinessSettings: (payload: { enabled?: boolean; prompt?: string }) => Promise<void>;
  busy: boolean;
}

interface PythonBotFile {
  path: string;
  content: string;
}

export function SettingsView({
  user,
  currencies,
  timezones,
  logs,
  telegramStatus,
  businessConnections,
  businessAutoReplyEnabled,
  businessAiPrompt,
  onUpdateSettings,
  onUpdateBusinessSettings,
  busy,
}: SettingsViewProps) {
  const [customTime, setCustomTime] = useState(user.daily_report_time);
  const [bizPrompt, setBizPrompt] = useState(businessAiPrompt);
  const [bizSavedNotice, setBizSavedNotice] = useState(false);
  const [pyFiles, setPyFiles] = useState<PythonBotFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);

  useEffect(() => {
    setCustomTime(user.daily_report_time);
  }, [user.daily_report_time]);

  useEffect(() => {
    setBizPrompt(businessAiPrompt);
  }, [businessAiPrompt]);

  useEffect(() => {
    fetch('/api/python-bot-files')
      .then((r) => r.json())
      .then((data: { files?: PythonBotFile[] }) => {
        if (Array.isArray(data.files) && data.files.length > 0) {
          setPyFiles(data.files);
          setSelectedFile(data.files[0].path);
        }
      })
      .catch(() => {});
  }, []);

  const isAutomated = user.automation_enabled === 1;
  const activePyFile = pyFiles.find((f) => f.path === selectedFile) ?? pyFiles[0];

  const handleSaveCustomTime = async (e: React.FormEvent) => {
    e.preventDefault();
    setTimeError(null);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(customTime.trim())) {
      setTimeError('Vaqt HH:MM formatida bo‘lishi kerak (masalan: 21:00).');
      return;
    }
    await onUpdateSettings({ daily_report_time: customTime.trim() });
  };

  const handleCopy = async (path: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedPath(path);
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Profile & Preferences */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Foydalanuvchi va avtomatlashtirish sozlamalari</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Valyuta, vaqt zonasi va kunlik hisobot vaqti bevosita Telegram bot bilan sinxronlanadi.
              </p>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => onUpdateSettings({ automation_enabled: !isAutomated })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                isAutomated
                  ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'bg-teal-700 text-white hover:bg-teal-800'
              }`}
            >
              {isAutomated ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isAutomated ? 'Pause (To‘xtatish)' : 'Resume (/automate)'}
            </button>
          </div>

          {/* Currency */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-2">Asosiy valyuta</label>
            <div className="flex flex-wrap gap-2">
              {currencies.map((curr) => (
                <button
                  key={curr}
                  type="button"
                  disabled={busy}
                  onClick={() => onUpdateSettings({ currency: curr })}
                  className={`px-3.5 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer ${
                    user.currency === curr
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {curr}
                </button>
              ))}
            </div>
          </div>

          {/* Timezone */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-2">Vaqt zonasi</label>
            <select
              value={user.timezone}
              disabled={busy}
              onChange={(e) => onUpdateSettings({ timezone: e.target.value })}
              className="w-full sm:w-72 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600"
            >
              {timezones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          {/* Daily Report */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-900">Kunlik avtomatik hisobot</p>
                <p className="text-xs text-slate-500">
                  Avtomatlashtirish faol bo‘lganda har kuni belgilangan vaqtda kunlik xulosa yuboriladi.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onUpdateSettings({ daily_report_enabled: user.daily_report_enabled !== 1 })}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  user.daily_report_enabled === 1
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {user.daily_report_enabled === 1 ? 'Yoqilgan' : 'O‘chirilgan'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {['20:00', '21:00', '22:00'].map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={busy}
                  onClick={() => onUpdateSettings({ daily_report_time: t })}
                  className={`px-3 py-1.5 text-xs font-mono rounded-lg border transition-colors cursor-pointer ${
                    user.daily_report_time === t
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {t}
                </button>
              ))}

              <form onSubmit={handleSaveCustomTime} className="flex items-center gap-1.5 ml-auto">
                <input
                  type="text"
                  value={customTime}
                  onChange={(e) => setCustomTime(e.target.value)}
                  placeholder="HH:MM"
                  maxLength={5}
                  className="w-20 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Saqlash
                </button>
              </form>
            </div>
            {timeError && <p className="text-xs text-red-600">{timeError}</p>}
          </div>
        </section>

        {/* Telegram Connection Card */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Telegram Bot ulanishi</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Web ilova va Telegram bot bitta SQLite ma’lumotlar bazasiga ulangan.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await fetch('/api/telegram/reconnect', { method: 'POST' });
                window.location.reload();
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Qayta ulash
            </button>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Ulanish holati</span>
              <span
                className={`font-medium ${
                  telegramStatus.connected
                    ? 'text-emerald-700'
                    : telegramStatus.configured
                      ? 'text-red-700'
                      : 'text-slate-700'
                }`}
              >
                {telegramStatus.connected
                  ? 'Jonli ulangan (Polling)'
                  : telegramStatus.configured
                    ? 'Token xatosi (Ulanmadi)'
                    : 'Mahalliy interaktiv rejim'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Bot username</span>
              <span className="font-mono text-slate-900">
                {telegramStatus.bot_username
                  ? `@${telegramStatus.bot_username}`
                  : telegramStatus.configured
                    ? 'Tekshirib bo‘lmadi'
                    : 'Token kiritilmagan'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Qabul qilingan xabarlar</span>
              <span className="font-mono tabular-nums text-slate-700">
                {telegramStatus.updates_received ?? 0} ta
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Telegram Business (Manager)</span>
              <span className="font-mono tabular-nums text-slate-700">
                {telegramStatus.business_connections_count ?? businessConnections.filter((c) => c.is_enabled === 1).length}{' '}
                ta faol ulanish
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Webhook endpoint</span>
              <span className="font-mono text-slate-700">/api/telegram/webhook</span>
            </div>
          </div>

          {telegramStatus.last_error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
              <span className="font-semibold">Xatolik sababi:</span> {telegramStatus.last_error}
            </div>
          )}

          <div className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
            <p className="font-medium text-slate-800">Telegram Manager (Business) va shaxsiy botni ulash:</p>
            <p>
              1. Shaxsiy bot uchun: <span className="font-mono text-slate-900">/start</span> va{' '}
              <span className="font-mono text-slate-900">/automate</span> yuboring.
            </p>
            <p>
              2. Odamlar sizga yozganda avtomatik AI javob berishi uchun: Telegram →{' '}
              <span className="font-medium text-slate-800">Settings → Telegram Business → Chatbots</span> bo‘limida{' '}
              <span className="font-mono text-slate-900">
                @{telegramStatus.bot_username || 'Fintask_bot'}
              </span>{' '}
              ni ulang va <span className="font-medium text-slate-800">Reply to messages</span> ruxsatini yoqing.
            </p>
          </div>
        </section>
      </div>

      {/* Telegram Business / Manager Auto-Reply Instructions */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Telegram Manager (Business) — Avtomatik AI javob sozlamalari
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Telegram Business orqali sizga yozgan odamlarga AI menejer qanday javob qaytarishini boshqaring.
            </p>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => onUpdateBusinessSettings({ enabled: !businessAutoReplyEnabled })}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              businessAutoReplyEnabled
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {businessAutoReplyEnabled ? 'Avto-javob yoqilgan' : 'Avto-javob o‘chirilgan'}
          </button>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBizSavedNotice(false);
            await onUpdateBusinessSettings({ prompt: bizPrompt });
            setBizSavedNotice(true);
            setTimeout(() => setBizSavedNotice(false), 2500);
          }}
          className="space-y-3"
        >
          <div>
            <label htmlFor="business-ai-prompt" className="block text-xs font-medium text-slate-700 mb-1.5">
              AI menejer uchun ko‘rsatma (ixtiyoriy — biznesingiz, xizmatlar, ish vaqti yoki ohang haqida)
            </label>
            <textarea
              id="business-ai-prompt"
              rows={3}
              value={bizPrompt}
              onChange={(e) => setBizPrompt(e.target.value)}
              placeholder="Masalan: Men veb va Telegram bot dasturchisiman. Mijozlar narx yoki muddat so‘rasa, xushmuomala javob berib, loyiha tafsilotlarini so‘rab ol..."
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {bizSavedNotice
                ? 'Ko‘rsatma saqlandi — keyingi keladigan xabarlarda qo‘llaniladi.'
                : 'O‘zingiz javob yozganingizda bot aralashmaydi, faqat boshqa odamlar yozganda javob beradi.'}
            </span>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              Ko‘rsatmani saqlash
            </button>
          </div>
        </form>
      </section>

      {/* Automation Logs */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Avtomatlashtirish jurnali (automation_logs)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            /automate faollashtirish, middleware bloklashlari, eslatmalar va kunlik hisobotlar tarixi.
          </p>
        </div>

        {logs.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500">Hozircha log yozuvlari yo‘q.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5">Vaqt</th>
                  <th className="py-2.5 px-4">Hodisa</th>
                  <th className="py-2.5 px-4">Holat</th>
                  <th className="py-2.5 px-5">Tafsilot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {logs.slice(0, 20).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTimeInTz(log.created_at, user.timezone)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">{log.event_type}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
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
                    <td className="py-2.5 px-5 text-slate-600">{log.message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Python aiogram v3 Code Explorer */}
      {pyFiles.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Python aiogram v3 Bot Loyihasi (fintask_bot/)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Spetsifikatsiyaning 6-bo‘limiga muvofiq VPS serverda Docker/systemd orqali ishga tushirish uchun tayyor
                kod.
              </p>
            </div>
            {activePyFile && (
              <button
                type="button"
                onClick={() => handleCopy(activePyFile.path, activePyFile.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                {copiedPath === activePyFile.path ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Nusxalandi
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Nusxa olish
                  </>
                )}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 max-h-80 overflow-y-auto divide-y divide-slate-100">
              {pyFiles.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedFile(file.path)}
                  className={`w-full text-left px-4 py-2.5 text-xs font-mono transition-colors cursor-pointer ${
                    activePyFile?.path === file.path
                      ? 'bg-teal-50 text-teal-900 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {file.path}
                </button>
              ))}
            </div>
            <div className="lg:col-span-8 bg-slate-900 text-slate-100 p-4 max-h-80 overflow-auto">
              <pre className="text-xs font-mono leading-relaxed whitespace-pre">
                <code>{activePyFile?.content || ''}</code>
              </pre>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
