import React from 'react';
import { Send } from 'lucide-react';
import type { ReportPeriod, ReportSummary, UserRecord } from '../types';
import { formatMoney } from '../utils/format';

interface ReportsViewProps {
  user: UserRecord;
  period: ReportPeriod;
  onChangePeriod: (period: ReportPeriod) => void;
  report: ReportSummary;
  onTriggerDailyReport: () => Promise<void>;
  busy: boolean;
}

const PERIOD_OPTIONS: Array<{ id: ReportPeriod; label: string }> = [
  { id: 'today', label: 'Bugun' },
  { id: '7d', label: 'Oxirgi 7 kun' },
  { id: 'this_month', label: 'Joriy oy' },
  { id: 'last_month', label: 'O‘tgan oy' },
];

export function ReportsView({
  user,
  period,
  onChangePeriod,
  report,
  onTriggerDailyReport,
  busy,
}: ReportsViewProps) {
  const isAutomated = user.automation_enabled === 1;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Moliyaviy hisobot — {report.period_label}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bekor qilingan yozuvlar hisobotdan chiqarilgan · Vaqt zonasi: {user.timezone}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangePeriod(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    period === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!isAutomated || busy}
              onClick={onTriggerDailyReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Kunlik xulosani botga yuborish
            </button>
          </div>
        </div>

        {/* Summary Metrics Row */}
        <div className="grid grid-cols-1 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 py-5">
          <div className="pb-4 sm:pb-0 sm:pr-5">
            <p className="text-xs text-slate-500">Jami kirim</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
              +{formatMoney(report.total_income, user.currency)}
            </p>
          </div>
          <div className="py-4 sm:py-0 sm:px-5">
            <p className="text-xs text-slate-500">Jami chiqim</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
              -{formatMoney(report.total_expense, user.currency)}
            </p>
          </div>
          <div className="py-4 sm:py-0 sm:px-5">
            <p className="text-xs text-slate-500">Sof qoldiq (Kirim − Chiqim)</p>
            <p
              className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                report.net_balance >= 0 ? 'text-slate-900' : 'text-red-700'
              }`}
            >
              {formatMoney(report.net_balance, user.currency)}
            </p>
          </div>
          <div className="pt-4 sm:pt-0 sm:pl-5">
            <p className="text-xs text-slate-500">Faol tranzaksiyalar</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {report.tx_count} ta
            </p>
          </div>
        </div>

        {/* Top-3 Categories */}
        <div className="pt-5 border-t border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Eng ko‘p xarajat qilingan TOP-3 kategoriya
          </h3>

          {report.top_categories.length === 0 ? (
            <p className="text-xs text-slate-500 mt-3">
              Tanlangan davr uchun xarajat yozuvlari topilmadi.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              {report.top_categories.map((cat, idx) => (
                <div key={cat.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-800">
                      0{idx + 1}. {cat.category}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {formatMoney(cat.amount, user.currency)}{' '}
                      <span className="text-xs text-slate-500">({cat.percentage}%)</span>
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, cat.percentage))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
