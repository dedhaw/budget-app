// Spend Tracker helpers.
//
// Tracks actual monthly expenses and compares them against the selected year's
// planned non-savings spending budget (salary + bonus expense categories).
// Entries are stored alongside year plans and accounts in data/budget-data.json
// under the top-level `spendEntries` key and in localStorage.

import { isSavedCategory, periodLength, sortPeriods } from './periods.js';

export const SPEND_ENTRIES_STORAGE_KEY = 'wa_budget_spend_entries_v1';

export const MONTH_SHORT_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export const MONTH_FULL_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

let idCounter = 0;

export function generateSpendEntryId() {
  idCounter += 1;
  return `spend-${Date.now()}-${idCounter}`;
}

export function roundCents(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function clampMonth(month) {
  const m = Math.floor(Number(month) || 1);
  return Math.min(12, Math.max(1, m));
}

export function defaultDateForYearMonth(year, month) {
  const y = String(year || new Date().getFullYear());
  const m = String(clampMonth(month)).padStart(2, '0');
  const now = new Date();
  const isSameYearMonth =
    String(now.getFullYear()) === y && now.getMonth() + 1 === clampMonth(month);
  const day = isSameYearMonth ? String(now.getDate()).padStart(2, '0') : '01';
  return `${y}-${m}-${day}`;
}

export function parseDateYearMonth(dateStr, fallbackYear, fallbackMonth) {
  if (typeof dateStr === 'string') {
    const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      return {
        year: match[1],
        month: clampMonth(Number(match[2])),
        date: `${match[1]}-${match[2]}-${match[3]}`,
      };
    }
  }
  const year = String(fallbackYear || new Date().getFullYear());
  const month = clampMonth(fallbackMonth || new Date().getMonth() + 1);
  return {
    year,
    month,
    date: defaultDateForYearMonth(year, month),
  };
}

export function createSpendEntry({
  id,
  year,
  month,
  date,
  description,
  category,
  amount,
  createdAt,
} = {}) {
  const parsed = parseDateYearMonth(date, year, month);
  return {
    id: id || generateSpendEntryId(),
    year: String(year || parsed.year),
    month: clampMonth(month || parsed.month),
    date: parsed.date,
    description: String(description || '').trim() || 'Expense',
    category: String(category || '').trim() || 'Other',
    amount: Math.max(0, roundCents(amount)),
    createdAt: createdAt || Date.now(),
  };
}

export function normalizeSpendEntries(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(Boolean)
    .map((entry) =>
      createSpendEntry({
        id: entry.id,
        year: entry.year,
        month: entry.month,
        date: entry.date,
        description: entry.description,
        category: entry.category,
        amount: entry.amount,
        createdAt: entry.createdAt,
      })
    );
}

/**
 * Computes the planned yearly non-savings spend budget for a year plan:
 * - Salary non-savings categories across all periods (monthlyAmount * period months)
 * - Bonus non-savings categories (yearlyAmount)
 */
export function getYearlySpendBudget(plan) {
  const periods = sortPeriods(plan?.periods || []);
  const salaryBudget = roundCents(
    periods.reduce((sum, p) => {
      const months = periodLength(p);
      const nonSavingsMonthly = (p.categories || [])
        .filter((c) => !isSavedCategory(c))
        .reduce((s, c) => s + (Number(c.monthlyAmount) || 0), 0);
      return sum + nonSavingsMonthly * months;
    }, 0)
  );

  const bonusBudget = roundCents(
    (plan?.bonusCategories || [])
      .filter((c) => !isSavedCategory(c))
      .reduce((sum, c) => sum + (Number(c.yearlyAmount) || 0), 0)
  );

  return {
    salaryBudget,
    bonusBudget,
    total: roundCents(salaryBudget + bonusBudget),
  };
}

/**
 * Returns the planned monthly non-savings salary spend budget for a given month (1..12).
 */
export function getMonthlySpendBudget(plan, month) {
  const targetMonth = clampMonth(month);
  const periods = sortPeriods(plan?.periods || []);
  const matching = periods.find(
    (p) => targetMonth >= (p.startMonth || 1) && targetMonth <= (p.endMonth || 12)
  );
  if (!matching) return 0;
  return roundCents(
    (matching.categories || [])
      .filter((c) => !isSavedCategory(c))
      .reduce((sum, c) => sum + (Number(c.monthlyAmount) || 0), 0)
  );
}

/**
 * Returns unique non-savings budget categories for a year plan with both
 * selected-month and full-year budgeted amounts.
 */
export function getSpendBudgetCategories(plan, month) {
  const targetMonth = clampMonth(month);
  const periods = sortPeriods(plan?.periods || []);
  const map = new Map();

  for (const p of periods) {
    const months = periodLength(p);
    const coversTargetMonth =
      targetMonth >= (p.startMonth || 1) && targetMonth <= (p.endMonth || 12);
    for (const c of p.categories || []) {
      if (isSavedCategory(c)) continue;
      const name = String(c.name || '').trim() || 'Other';
      const key = name.toLowerCase();
      const monthlyAmount = Number(c.monthlyAmount) || 0;
      if (!map.has(key)) {
        map.set(key, {
          key,
          name,
          color: c.color || '#64748b',
          monthlyBudget: 0,
          yearlyBudget: 0,
        });
      }
      const item = map.get(key);
      if (coversTargetMonth) {
        item.monthlyBudget = roundCents(item.monthlyBudget + monthlyAmount);
      }
      item.yearlyBudget = roundCents(item.yearlyBudget + monthlyAmount * months);
    }
  }

  for (const c of plan?.bonusCategories || []) {
    if (isSavedCategory(c)) continue;
    const name = String(c.name || '').trim() || 'Other';
    const key = name.toLowerCase();
    const yearlyAmount = Number(c.yearlyAmount) || 0;
    if (!map.has(key)) {
      map.set(key, {
        key,
        name,
        color: c.color || '#ec4899',
        monthlyBudget: 0,
        yearlyBudget: 0,
      });
    }
    const item = map.get(key);
    item.yearlyBudget = roundCents(item.yearlyBudget + yearlyAmount);
  }

  return Array.from(map.values());
}

export function getEntriesForYear(entries, year) {
  const targetYear = String(year);
  if (!Array.isArray(entries)) return [];
  return entries.filter((e) => String(e?.year) === targetYear);
}

export function getEntriesForMonth(entries, year, month) {
  const targetYear = String(year);
  const targetMonth = clampMonth(month);
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((e) => String(e?.year) === targetYear && clampMonth(e?.month) === targetMonth)
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
}

export function getMonthlySpendTotal(entries, year, month) {
  return roundCents(
    getEntriesForMonth(entries, year, month).reduce(
      (sum, e) => sum + (Number(e?.amount) || 0),
      0
    )
  );
}

export function getYearlySpendTotal(entries, year) {
  return roundCents(
    getEntriesForYear(entries, year).reduce(
      (sum, e) => sum + (Number(e?.amount) || 0),
      0
    )
  );
}

/**
 * Computes a complete spend-tracking summary for a given year plan and month (1..12).
 */
export function getSpendSummary(entries, plan, month) {
  const year = String(plan?.year || new Date().getFullYear());
  const targetMonth = clampMonth(month);

  const yearEntries = getEntriesForYear(entries, year);
  const monthEntries = getEntriesForMonth(entries, year, targetMonth);

  const {
    salaryBudget: yearlySalaryBudget,
    bonusBudget: yearlyBonusBudget,
    total: yearlyBudget,
  } = getYearlySpendBudget(plan);

  const monthlyBudget = getMonthlySpendBudget(plan, targetMonth);
  const monthlySpent = roundCents(
    monthEntries.reduce((sum, e) => sum + (Number(e?.amount) || 0), 0)
  );
  const yearlySpent = roundCents(
    yearEntries.reduce((sum, e) => sum + (Number(e?.amount) || 0), 0)
  );

  const monthlyRemaining = roundCents(monthlyBudget - monthlySpent);
  const yearlyRemaining = roundCents(yearlyBudget - yearlySpent);

  const monthlyPercentUsed =
    monthlyBudget > 0 ? Math.min(999, (monthlySpent / monthlyBudget) * 100) : 0;
  const yearlyPercentUsed =
    yearlyBudget > 0 ? Math.min(999, (yearlySpent / yearlyBudget) * 100) : 0;

  const byMonth = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const mEntries = yearEntries.filter((e) => clampMonth(e?.month) === m);
    const spent = roundCents(
      mEntries.reduce((sum, e) => sum + (Number(e?.amount) || 0), 0)
    );
    const budget = getMonthlySpendBudget(plan, m);
    return {
      month: m,
      label: MONTH_SHORT_LABELS[idx],
      fullLabel: MONTH_FULL_LABELS[idx],
      spent,
      budget,
      remaining: roundCents(budget - spent),
      count: mEntries.length,
    };
  });

  // Merge budgeted non-savings categories with any ad-hoc categories in entries
  const catMap = new Map();
  for (const cat of getSpendBudgetCategories(plan, targetMonth)) {
    catMap.set(cat.key, {
      ...cat,
      monthlySpent: 0,
      yearlySpent: 0,
    });
  }

  for (const entry of yearEntries) {
    const name = String(entry.category || '').trim() || 'Other';
    const key = name.toLowerCase();
    if (!catMap.has(key)) {
      catMap.set(key, {
        key,
        name,
        color: '#64748b',
        monthlyBudget: 0,
        yearlyBudget: 0,
        monthlySpent: 0,
        yearlySpent: 0,
      });
    }
    const item = catMap.get(key);
    const amt = Number(entry.amount) || 0;
    item.yearlySpent = roundCents(item.yearlySpent + amt);
    if (clampMonth(entry.month) === targetMonth) {
      item.monthlySpent = roundCents(item.monthlySpent + amt);
    }
  }

  const byCategory = Array.from(catMap.values()).sort(
    (a, b) => b.yearlySpent - a.yearlySpent || b.yearlyBudget - a.yearlyBudget
  );

  const monthsLeftAfterCurrent = Math.max(0, 12 - targetMonth);
  const avgMonthlyLeftForRestOfYear =
    monthsLeftAfterCurrent > 0
      ? roundCents(yearlyRemaining / monthsLeftAfterCurrent)
      : yearlyRemaining;

  return {
    year,
    month: targetMonth,
    monthLabel: MONTH_FULL_LABELS[targetMonth - 1],
    monthEntries,
    yearEntries,
    monthlySpent,
    monthlyBudget,
    monthlyRemaining,
    monthlyPercentUsed,
    yearlySpent,
    yearlyBudget,
    yearlySalaryBudget,
    yearlyBonusBudget,
    yearlyRemaining,
    yearlyPercentUsed,
    monthsLeftAfterCurrent,
    avgMonthlyLeftForRestOfYear,
    byMonth,
    byCategory,
  };
}
