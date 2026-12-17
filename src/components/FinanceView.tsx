import React, { useMemo, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { TransactionRecord, TxType, UserRecord } from '../types';
import { formatDateTimeInTz, formatMoney } from '../utils/format';

interface FinanceViewProps {
  user: UserRecord;
  transactions: TransactionRecord[];
  categories: { income: string[]; expense: string[] };
  onCreateQuick: (text: string) => Promise<void>;
  onCreateStructured: (payload: {
    tx_type: TxType;
    amount: number;
    category: string;
    note: string;
  }) => Promise<void>;
  onUndo: (txId: number) => Promise<void>;
  busy: boolean;
}

export function FinanceView({
  user,
  transactions,
  categories,
  onCreateQuick,
  onCreateStructured,
  onUndo,
  busy,
}: FinanceViewProps) {
  const [quickText, setQuickText] = useState('');
  const [txType, setTxType] = useState<TxType>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>(categories.expense[0] || 'Oziq-ovqat');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<'all' | 'income' | 'expense' | 'undone'>('all');
  const [search, setSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const isAutomated = user.automation_enabled === 1;
  const activeCategories = txType === 'income' ? categories.income : categories.expense;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (filter === 'income' && (tx.tx_type !== 'income' || tx.is_undone === 1)) return false;
      if (filter === 'expense' && (tx.tx_type !== 'expense' || tx.is_undone === 1)) return false;
      if (filter === 'undone' && tx.is_undone !== 1) return false;
      if (q) {
        const hay = `${tx.category} ${tx.note || ''} ${tx.amount}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, filter, search]);

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!quickText.trim()) return;
    try {
      await onCreateQuick(quickText.trim());
      setQuickText('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    }
  };

  const handleStructuredSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setFormError('Summa 0 dan katta musbat son bo‘lishi kerak.');
      return;
    }
    try {
      await onCreateStructured({
        tx_type: txType,
        amount: num,
        category,
        note: note.trim(),
      });
      setAmount('');
      setNote('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Saqlashda xatolik.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Entry Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-base font-semibold text-slate-900">Tezkor matn orqali kiritish</h2>
          <p className="text-xs text-slate-500 mt-1">
            Botdagi kabi tezkor formatdan foydalaning: <span className="font-mono text-slate-700">-45000 tushlik</span>{' '}
            yoki <span className="font-mono text-slate-700">+3500000 oylik</span>
          </p>

          <form onSubmit={handleQuickSubmit} className="mt-4 flex gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="-45000 tushlik"
              disabled={!isAutomated || busy}
              className="flex-1 min-w-0 px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!isAutomated || busy || !quickText.trim()}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Saqlash
            </button>
          </form>

          {!isAutomated && (
            <p className="mt-3 text-xs text-amber-700">
              Yozuv kiritish uchun avval botda /automate buyrug‘ini faollashtiring.
            </p>
          )}
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900">Bosqichma-bosqich kiritish</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setTxType('expense');
                  setCategory(categories.expense[0] || 'Oziq-ovqat');
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  txType === 'expense' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Chiqim (-)
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('income');
                  setCategory(categories.income[0] || 'Maosh');
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  txType === 'income' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Kirim (+)
              </button>
            </div>
          </div>

          <form onSubmit={handleStructuredSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Summa ({user.currency})
              </label>
              <input
                type="number"
                step="any"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="50000"
                disabled={!isAutomated || busy}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Kategoriya</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={!isAutomated || busy}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:opacity-60"
              >
                {activeCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Izoh (ixtiyoriy)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Masalan: Tushlik"
                  maxLength={255}
                  disabled={!isAutomated || busy}
                  className="flex-1 min-w-0 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!isAutomated || busy}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  Qo‘shish
                </button>
              </div>
            </div>
          </form>

          {formError && <p className="mt-2 text-xs text-red-600">{formError}</p>}
        </section>
      </div>

      {/* Transactions Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Kirim va chiqimlar tarixi</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bekor qilingan yozuvlar audit uchun saqlanadi, lekin hisobotlarga qo‘shilmaydi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Qidirish..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-600 w-44"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Barchasi' },
                  { id: 'income', label: 'Kirim' },
                  { id: 'expense', label: 'Chiqim' },
                  { id: 'undone', label: 'Bekor qilingan' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">Yozuvlar topilmadi</p>
            <p className="text-xs text-slate-500 mt-1">
              Yuqoridagi tezkor shakl yoki Telegram bot orqali birinchi kirim/chiqimni kiriting.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-5">Sana va vaqt</th>
                  <th className="py-2.5 px-4">Turi</th>
                  <th className="py-2.5 px-4">Kategoriya</th>
                  <th className="py-2.5 px-4">Izoh</th>
                  <th className="py-2.5 px-4 text-right">Summa</th>
                  <th className="py-2.5 px-5 text-right">Amal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((tx) => {
                  const undone = tx.is_undone === 1;
                  return (
                    <tr key={tx.id} className={`hover:bg-slate-50/80 transition-colors ${undone ? 'opacity-55' : ''}`}>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTimeInTz(tx.created_at, user.timezone)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                        <span className={tx.tx_type === 'income' ? 'text-emerald-700' : 'text-rose-700'}>
                          {tx.tx_type === 'income' ? 'Kirim' : 'Chiqim'}
                        </span>
                        {undone && <span className="text-slate-400"> · Bekor qilingan</span>}
                      </td>
                      <td className="py-3 px-4 text-slate-800 whitespace-nowrap">{tx.category}</td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">{tx.note || '—'}</td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                          undone
                            ? 'line-through text-slate-400'
                            : tx.tx_type === 'income'
                              ? 'text-emerald-700'
                              : 'text-slate-900'
                        }`}
                      >
                        {tx.tx_type === 'income' ? '+' : '-'}
                        {formatMoney(tx.amount, user.currency)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {!undone ? (
                          <button
                            type="button"
                            disabled={!isAutomated || busy}
                            onClick={() => onUndo(tx.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Bekor qilish
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Auditda saqlangan</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
