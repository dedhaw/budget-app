import React, { useMemo, useState, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Receipt,
  Calendar,
  TrendingDown,
  PiggyBank,
} from 'lucide-react';
import {
  createSpendEntry,
  defaultDateForYearMonth,
  getSpendSummary,
  MONTH_SHORT_LABELS,
} from '../utils/spendTracker.js';

function formatMoneyWithCents(value) {
  return (Number(value) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatMoney(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

export default function SpendTrackerPage({
  plans,
  sortedPlans,
  activePlanId,
  onSelectPlan,
  spendEntries,
  onAddSpendEntry,
  onDeleteSpendEntry,
}) {
  const currentPlan = plans[activePlanId] || sortedPlans[0];
  const selectedYear = String(currentPlan?.year || new Date().getFullYear());

  const [selectedMonth, setSelectedMonth] = useState(
    () => new Date().getMonth() + 1
  );
  const [categoryScope, setCategoryScope] = useState('monthly'); // 'monthly' | 'yearly'

  // Expense form state
  const [date, setDate] = useState(() =>
    defaultDateForYearMonth(selectedYear, new Date().getMonth() + 1)
  );
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');

  // Keep form date synced when user switches year or month
  useEffect(() => {
    setDate(defaultDateForYearMonth(selectedYear, selectedMonth));
  }, [selectedYear, selectedMonth]);

  const summary = useMemo(
    () => getSpendSummary(spendEntries, currentPlan, selectedMonth),
    [spendEntries, currentPlan, selectedMonth]
  );

  const categoryOptions = useMemo(() => {
    const names = summary.byCategory.map((c) => c.name);
    if (!names.some((n) => n.toLowerCase() === 'other')) {
      names.push('Other');
    }
    return names;
  }, [summary.byCategory]);

  // Default selected category to first available option
  useEffect(() => {
    if (!category && categoryOptions.length > 0) {
      setCategory(categoryOptions[0]);
    }
  }, [category, categoryOptions]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const numericAmount = parseFloat(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return;

    const entry = createSpendEntry({
      year: selectedYear,
      month: selectedMonth,
      date,
      description: description.trim() || category || 'Expense',
      category: category || 'Other',
      amount: numericAmount,
    });
    onAddSpendEntry(entry);
    setDescription('');
    setAmount('');
  };

  const handlePrevMonth = () => {
    setSelectedMonth((m) => (m <= 1 ? 12 : m - 1));
  };

  const handleNextMonth = () => {
    setSelectedMonth((m) => (m >= 12 ? 1 : m + 1));
  };

  const yearlyProgressWidth = Math.min(100, Math.max(0, summary.yearlyPercentUsed));
  const isOverYearly = summary.yearlyRemaining < 0;
  const isOverMonthly = summary.monthlyRemaining < 0;

  return (
    <div className="space-y-6">
      {/* Year & Month Controls */}
      <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>Year:</span>
          </div>
          <div className="inline-flex flex-wrap items-center gap-1.5">
            {sortedPlans.map((p) => {
              const isActive = p.id === currentPlan?.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPlan(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  {p.year}
                </button>
              );
            })}
          </div>
        </div>

        <div className="inline-flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label="Previous month"
            className="p-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 transition cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="min-w-[140px] text-center text-sm font-bold text-slate-900">
            {summary.monthLabel} {selectedYear}
          </div>
          <button
            type="button"
            onClick={handleNextMonth}
            aria-label="Next month"
            className="p-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 transition cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Top Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80">
          <div className="text-xs font-medium text-slate-500">
            Spent in {summary.monthLabel}
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            ${formatMoneyWithCents(summary.monthlySpent)}
          </div>
          <div
            className={`text-xs font-medium mt-1.5 ${
              isOverMonthly ? 'text-red-600' : 'text-slate-500'
            }`}
          >
            {summary.monthlyBudget > 0 ? (
              <>
                {summary.monthlyPercentUsed.toFixed(0)}% of $
                {formatMoney(summary.monthlyBudget)}/mo •{' '}
                {isOverMonthly
                  ? `$${formatMoneyWithCents(Math.abs(summary.monthlyRemaining))} over`
                  : `$${formatMoneyWithCents(summary.monthlyRemaining)} left`}
              </>
            ) : (
              'No monthly spend budget set'
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80">
          <div className="text-xs font-medium text-slate-500">
            Spent in {selectedYear} (YTD)
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            ${formatMoneyWithCents(summary.yearlySpent)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {summary.yearlyPercentUsed.toFixed(1)}% of yearly budget •{' '}
            {summary.yearEntries.length}{' '}
            {summary.yearEntries.length === 1 ? 'entry' : 'entries'}
          </div>
        </div>

        <div
          className={`rounded-2xl p-5 shadow-xs border ${
            isOverYearly
              ? 'bg-red-50/80 border-red-200'
              : 'bg-emerald-50/80 border-emerald-200'
          }`}
        >
          <div
            className={`text-xs font-semibold ${
              isOverYearly ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {isOverYearly ? 'Over Yearly Budget' : 'Left in Yearly Budget'}
          </div>
          <div
            className={`text-2xl font-bold mt-1 ${
              isOverYearly ? 'text-red-700' : 'text-emerald-800'
            }`}
          >
            {isOverYearly ? '-' : ''}$
            {formatMoneyWithCents(Math.abs(summary.yearlyRemaining))}
          </div>
          <div
            className={`text-xs mt-1.5 ${
              isOverYearly ? 'text-red-600' : 'text-emerald-700/90'
            }`}
          >
            {summary.monthsLeftAfterCurrent > 0 && !isOverYearly ? (
              <>
                ~${formatMoney(summary.avgMonthlyLeftForRestOfYear)}/mo for{' '}
                {summary.monthsLeftAfterCurrent} remaining{' '}
                {summary.monthsLeftAfterCurrent === 1 ? 'month' : 'months'}
              </>
            ) : (
              <>
                {Math.max(0, 100 - summary.yearlyPercentUsed).toFixed(1)}% of{' '}
                {selectedYear} budget remaining
              </>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80">
          <div className="text-xs font-medium text-slate-500">
            {selectedYear} Spend Budget
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            ${formatMoney(summary.yearlyBudget)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            Salary ${formatMoney(summary.yearlySalaryBudget)}
            {summary.yearlyBonusBudget > 0
              ? ` + Bonus $${formatMoney(summary.yearlyBonusBudget)}`
              : ''}{' '}
            (excl. savings)
          </div>
        </div>
      </div>

      {/* Yearly Budget Progress Bar + 12-Month Strip */}
      <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <span className="text-slate-700 inline-flex items-center gap-1.5">
              <PiggyBank className="w-4 h-4 text-blue-600" />
              {selectedYear} Yearly Budget Usage
            </span>
            <span className={isOverYearly ? 'text-red-600' : 'text-slate-600'}>
              ${formatMoneyWithCents(summary.yearlySpent)} spent / $
              {formatMoney(summary.yearlyBudget)} budget (
              {summary.yearlyPercentUsed.toFixed(1)}%)
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                isOverYearly
                  ? 'bg-red-500'
                  : summary.yearlyPercentUsed >= 85
                  ? 'bg-amber-500'
                  : 'bg-blue-600'
              }`}
              style={{ width: `${yearlyProgressWidth}%` }}
            />
          </div>
        </div>

        {/* 12-Month Grid */}
        <div>
          <div className="text-xs font-semibold text-slate-500 mb-2">
            Monthly Spend Overview ({selectedYear}) — click a month to view or log expenses
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {summary.byMonth.map((m) => {
              const isSelected = m.month === selectedMonth;
              const over = m.budget > 0 && m.spent > m.budget;
              return (
                <button
                  key={m.month}
                  type="button"
                  onClick={() => setSelectedMonth(m.month)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/40'
                      : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-bold ${
                        isSelected ? 'text-blue-700' : 'text-slate-700'
                      }`}
                    >
                      {MONTH_SHORT_LABELS[m.month - 1]}
                    </span>
                    {m.count > 0 && (
                      <span className="text-[10px] font-semibold text-slate-400">
                        {m.count}
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-sm font-bold mt-1 ${
                      over
                        ? 'text-red-600'
                        : m.spent > 0
                        ? 'text-slate-900'
                        : 'text-slate-400'
                    }`}
                  >
                    ${formatMoney(m.spent)}
                  </div>
                  {m.budget > 0 && (
                    <div className="text-[10px] text-slate-500 truncate">
                      of ${formatMoney(m.budget)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Log Expense Form */}
      <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
            <Receipt className="w-4 h-4 text-blue-600" />
            Log Expense for {summary.monthLabel} {selectedYear}
          </h2>
        </div>

        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
        >
          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              required
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Description
            </label>
            <input
              type="text"
              placeholder="e.g. Trader Joe's, Rent"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            >
              {categoryOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Amount ($)
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              required
            />
          </div>

          <div className="sm:col-span-1">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs transition cursor-pointer"
              title="Add expense"
            >
              <Plus className="w-4 h-4" />
              <span className="sm:hidden">Add</span>
            </button>
          </div>
        </form>
      </div>

      {/* Two-Column Detail: Month Expenses & Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Monthly Expense Log */}
        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">
              {summary.monthLabel} {selectedYear} Expenses
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              ${formatMoneyWithCents(summary.monthlySpent)} total
            </span>
          </div>

          {summary.monthEntries.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">
              No expenses logged for {summary.monthLabel} {selectedYear} yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {summary.monthEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {entry.description}
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                      <span>{entry.date}</span>
                      <span>•</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                        {entry.category}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-sm font-bold text-slate-900">
                      ${formatMoneyWithCents(entry.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteSpendEntry(entry.id)}
                      aria-label={`Delete ${entry.description}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Category Breakdown */}
        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-blue-600" />
              Category Spend vs Budget
            </h2>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setCategoryScope('monthly')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  categoryScope === 'monthly'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {summary.monthLabel}
              </button>
              <button
                type="button"
                onClick={() => setCategoryScope('yearly')}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  categoryScope === 'yearly'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {selectedYear}
              </button>
            </div>
          </div>

          {summary.byCategory.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">
              No expense categories found in this year&apos;s budget.
            </div>
          ) : (
            <div className="space-y-3">
              {summary.byCategory.map((cat) => {
                const spent =
                  categoryScope === 'monthly' ? cat.monthlySpent : cat.yearlySpent;
                const budget =
                  categoryScope === 'monthly'
                    ? cat.monthlyBudget
                    : cat.yearlyBudget;
                const pct = budget > 0 ? (spent / budget) * 100 : spent > 0 ? 100 : 0;
                const over = budget > 0 && spent > budget;
                const remaining = budget - spent;
                return (
                  <div key={cat.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-slate-800 inline-flex items-center gap-2 truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="truncate">{cat.name}</span>
                      </span>
                      <span className="shrink-0 font-semibold text-slate-700">
                        ${formatMoneyWithCents(spent)}
                        {budget > 0 && (
                          <span className="text-slate-400 font-normal">
                            {' '}
                            / ${formatMoney(budget)}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, Math.max(0, pct))}%`,
                          backgroundColor: over ? '#ef4444' : cat.color,
                        }}
                      />
                    </div>
                    {budget > 0 && (
                      <div
                        className={`text-[11px] ${
                          over ? 'text-red-600 font-medium' : 'text-slate-500'
                        }`}
                      >
                        {over
                          ? `$${formatMoneyWithCents(Math.abs(remaining))} over budget`
                          : `$${formatMoneyWithCents(remaining)} remaining`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
