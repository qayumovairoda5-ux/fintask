import React, { useMemo, useState } from 'react';
import { Check, Clock, Trash2 } from 'lucide-react';
import type { TaskRecord, UserRecord } from '../types';
import { formatDateTimeInTz, taskStatusLabel } from '../utils/format';

interface TasksViewProps {
  user: UserRecord;
  tasks: TaskRecord[];
  onCreateNaturalTask: (naturalInput: string) => Promise<void>;
  onCreateExactTask: (title: string, remindAtIso: string) => Promise<void>;
  onTaskAction: (taskId: number, action: 'done' | 'snooze' | 'cancel') => Promise<void>;
  busy: boolean;
}

export function TasksView({
  user,
  tasks,
  onCreateNaturalTask,
  onCreateExactTask,
  onTaskAction,
  busy,
}: TasksViewProps) {
  const [naturalText, setNaturalText] = useState('');
  const [title, setTitle] = useState('');
  const [dateTimeLocal, setDateTimeLocal] = useState('');
  const [filter, setFilter] = useState<'active' | 'done' | 'all'>('active');
  const [error, setError] = useState<string | null>(null);

  const isAutomated = user.automation_enabled === 1;

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === 'active') return t.status === 'pending' || t.status === 'snoozed';
      if (filter === 'done') return t.status === 'done';
      return true;
    });
  }, [tasks, filter]);

  const handleNaturalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!naturalText.trim()) return;
    try {
      await onCreateNaturalTask(naturalText.trim());
      setNaturalText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vazifa qo‘shishda xatolik.');
    }
  };

  const handleExactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim() || !dateTimeLocal) {
      setError('Vazifa matni va eslatma vaqtini kiriting.');
      return;
    }
    try {
      const iso = new Date(dateTimeLocal).toISOString();
      await onCreateExactTask(title.trim(), iso);
      setTitle('');
      setDateTimeLocal('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vazifa qo‘shishda xatolik.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-base font-semibold text-slate-900">Matn orqali vazifa belgilash</h2>
          <p className="text-xs text-slate-500 mt-1">
            Bot foydalanuvchi vaqt zonasiga ({user.timezone}) ko‘ra UTC ga o‘tkazib saqlaydi:
            <span className="font-mono text-slate-700 block mt-1">
              Ertaga 10:00 da elektr to‘lovi · 30 daqiqadan keyin qo‘ng‘iroq
            </span>
          </p>

          <form onSubmit={handleNaturalSubmit} className="mt-4 flex gap-2">
            <input
              type="text"
              value={naturalText}
              onChange={(e) => setNaturalText(e.target.value)}
              placeholder="Ertaga 10:00 da elektr to‘lovi"
              disabled={!isAutomated || busy}
              className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!isAutomated || busy || !naturalText.trim()}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Rejalashtirish
            </button>
          </form>
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-base font-semibold text-slate-900">Aniq vaqt bilan qo‘shish</h2>
          <p className="text-xs text-slate-500 mt-1">
            Belgilangan vaqt kelganda avtomatik eslatma Telegram chatiga va shu panelga yuboriladi.
          </p>

          <form onSubmit={handleExactSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Vazifa nomi"
              maxLength={255}
              disabled={!isAutomated || busy}
              className="sm:col-span-6 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600 disabled:opacity-60"
            />
            <input
              type="datetime-local"
              value={dateTimeLocal}
              onChange={(e) => setDateTimeLocal(e.target.value)}
              disabled={!isAutomated || busy}
              className="sm:col-span-4 px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!isAutomated || busy}
              className="sm:col-span-2 px-3 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              Qo‘shish
            </button>
          </form>
        </section>
      </div>

      {error && (
        <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">{error}</div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Vazifalar ro‘yxati</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Har bir eslatma uchun Bajarildi, 1 soatga surish yoki O‘chirish amallari mavjud.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'active', label: 'Faol' },
                { id: 'done', label: 'Bajarilgan' },
                { id: 'all', label: 'Barchasi' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">Vazifalar topilmadi</p>
            <p className="text-xs text-slate-500 mt-1">
              Yangi eslatma qo‘shish uchun yuqoridagi maydonlardan foydalaning.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((task) => {
              const active = task.status === 'pending' || task.status === 'snoozed';
              return (
                <div
                  key={task.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium ${
                        task.status === 'done' || task.status === 'cancelled'
                          ? 'line-through text-slate-400'
                          : 'text-slate-900'
                      }`}
                    >
                      {task.title}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      <span className="font-mono tabular-nums">
                        {formatDateTimeInTz(task.remind_at, user.timezone)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          task.status === 'done'
                            ? 'text-emerald-700 font-medium'
                            : task.status === 'snoozed'
                              ? 'text-amber-700 font-medium'
                              : task.status === 'cancelled'
                                ? 'text-slate-400'
                                : 'text-slate-700 font-medium'
                        }
                      >
                        {taskStatusLabel(task.status)}
                      </span>
                    </div>
                  </div>

                  {active && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!isAutomated || busy}
                        onClick={() => onTaskAction(task.id, 'done')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Bajarildi
                      </button>
                      <button
                        type="button"
                        disabled={!isAutomated || busy}
                        onClick={() => onTaskAction(task.id, 'snooze')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        1 soatga surish
                      </button>
                      <button
                        type="button"
                        disabled={!isAutomated || busy}
                        onClick={() => onTaskAction(task.id, 'cancel')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        O‘chirish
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
  );
}
