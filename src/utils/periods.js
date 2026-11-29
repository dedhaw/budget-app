// Budget period helpers.
//
// A year plan is split into one or more non-overlapping month periods
// (months are 1-12, inclusive). Each period has its own monthly salary budget
// categories. Months not covered by any period are "untracked": no salary is
// earned or budgeted for them in that year.

export const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const MONTH_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const DEFAULT_PERIOD_NAME = 'Full Year';

export function isSavedCategory(c) {
  const name = (c?.name || '').toLowerCase();
  return (
    c?.id === 'investments' ||
    c?.id === 'savings' ||
    c?.id === 'bonus-investments' ||
    c?.id === 'bonus-savings' ||
    name.includes('invest') ||
    name.includes('saving')
  );
}

export function clampMonth(month) {
  const n = Math.round(Number(month));
  if (!Number.isFinite(n)) return 1;
  return Math.min(12, Math.max(1, n));
}

let idCounter = 0;
export function generatePeriodId() {
  idCounter += 1;
  return `period-${Date.now()}-${idCounter}`;
}

export function normalizePeriodCompensation(comp = {}, fallback = {}) {
  const src = comp && typeof comp === 'object' ? comp : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  return {
    salary: Math.max(0, Number(src.salary ?? fb.salary ?? 0) || 0),
    bonus: Math.max(0, Number(src.bonus ?? fb.bonus ?? 0) || 0),
    stockOptions: Math.max(
      0,
      Number(src.stockOptions ?? fb.stockOptions ?? 0) || 0
    ),
    stockLiquidatable:
      src.stockLiquidatable !== undefined
        ? src.stockLiquidatable !== false
        : fb.stockLiquidatable !== false,
    bonusStockProrated:
      src.bonusStockProrated !== undefined
        ? src.bonusStockProrated !== false
        : fb.bonusStockProrated !== false,
  };
}

export function createPeriod({
  id = generatePeriodId(),
  name = DEFAULT_PERIOD_NAME,
  startMonth = 1,
  endMonth = 12,
  compensation = null,
  categories = [],
} = {}) {
  const out = {
    id,
    name,
    startMonth: clampMonth(startMonth),
    endMonth: clampMonth(endMonth),
    categories,
  };
  if (compensation) {
    out.compensation = normalizePeriodCompensation(compensation);
  }
  return out;
}

export function createFullYearPeriod(
  categories = [],
  id = generatePeriodId(),
  compensation = null
) {
  return createPeriod({
    id,
    startMonth: 1,
    endMonth: 12,
    compensation,
    categories,
  });
}

export function periodLength(period) {
  if (!period) return 0;
  return Math.max(0, period.endMonth - period.startMonth + 1);
}

export function formatMonthRange(startMonth, endMonth) {
  const s = MONTH_SHORT[clampMonth(startMonth) - 1];
  const e = MONTH_SHORT[clampMonth(endMonth) - 1];
  return startMonth === endMonth ? s : `${s}–${e}`;
}

export function formatPeriodRange(period) {
  return formatMonthRange(period.startMonth, period.endMonth);
}

export function sortPeriods(periods = []) {
  return [...periods].sort((a, b) => a.startMonth - b.startMonth);
}

/**
 * Clamps months to 1-12, fixes start > end, sorts, and trims overlaps
 * (later periods are pushed to start after the previous one ends; periods
 * that become empty are dropped).
 */
export function normalizePeriods(periods = [], fallbackCompensation = null) {
  const cleaned = (Array.isArray(periods) ? periods : [])
    .filter(Boolean)
    .map((p) => {
      let startMonth = clampMonth(p.startMonth);
      let endMonth = clampMonth(p.endMonth);
      if (startMonth > endMonth) [startMonth, endMonth] = [endMonth, startMonth];
      const normalized = {
        ...p,
        id: p.id || generatePeriodId(),
        name: p.name ?? DEFAULT_PERIOD_NAME,
        startMonth,
        endMonth,
        categories: Array.isArray(p.categories) ? p.categories : [],
      };
      if (p.compensation || fallbackCompensation) {
        normalized.compensation = normalizePeriodCompensation(
          p.compensation,
          fallbackCompensation || {}
        );
      }
      return normalized;
    });

  const result = [];
  let lastEnd = 0;
  for (const p of sortPeriods(cleaned)) {
    const startMonth = Math.max(p.startMonth, lastEnd + 1);
    if (startMonth > p.endMonth) continue;
    result.push({ ...p, startMonth });
    lastEnd = p.endMonth;
  }
  return result;
}

export function getTrackedMonths(plan) {
  return (plan?.periods || []).reduce((sum, p) => sum + periodLength(p), 0);
}

/** Months 1-12 not covered by any period. */
export function getUntrackedMonths(periods = []) {
  const covered = new Set();
  periods.forEach((p) => {
    for (let m = p.startMonth; m <= p.endMonth; m++) covered.add(m);
  });
  const out = [];
  for (let m = 1; m <= 12; m++) if (!covered.has(m)) out.push(m);
  return out;
}

/** e.g. "Dec", "Jan–Dec", "Mar–Dec (9 mo)" style label for the tracked span. */
export function getTrackedRangeLabel(plan) {
  const sorted = sortPeriods(plan?.periods || []);
  if (sorted.length === 0) return 'No months tracked';
  return formatMonthRange(sorted[0].startMonth, sorted[sorted.length - 1].endMonth);
}

/**
 * The widest start/end a period can be moved to without overlapping its
 * neighbours.
 */
export function getAvailableRange(periods = [], periodId) {
  const sorted = sortPeriods(periods);
  const idx = sorted.findIndex((p) => p.id === periodId);
  if (idx === -1) return { min: 1, max: 12 };
  const prev = sorted[idx - 1];
  const next = sorted[idx + 1];
  return {
    min: prev ? prev.endMonth + 1 : 1,
    max: next ? next.startMonth - 1 : 12,
  };
}

/** First contiguous run of untracked months, or null if fully tracked. */
export function findFirstGap(periods = []) {
  const untracked = getUntrackedMonths(periods);
  if (untracked.length === 0) return null;
  const startMonth = untracked[0];
  let endMonth = startMonth;
  while (untracked.includes(endMonth + 1)) endMonth += 1;
  return { startMonth, endMonth };
}

/**
 * Splits a period so that `atMonth` becomes the first month of a new period.
 * The new period copies the source categories (locks cleared).
 * Returns the original array unchanged if the split is invalid.
 */
export function splitPeriod(
  periods = [],
  periodId,
  atMonth,
  newId = generatePeriodId(),
  newName = 'New Period'
) {
  const target = periods.find((p) => p.id === periodId);
  const month = Math.round(Number(atMonth));
  if (!target || !(month > target.startMonth && month <= target.endMonth)) {
    return periods;
  }
  const first = { ...target, endMonth: month - 1 };
  const second = {
    id: newId,
    name: newName,
    startMonth: month,
    endMonth: target.endMonth,
    ...(target.compensation
      ? { compensation: normalizePeriodCompensation(target.compensation) }
      : {}),
    categories: (target.categories || []).map((c) => {
      const { locked, ...rest } = c;
      return rest;
    }),
  };
  return sortPeriods(
    periods.flatMap((p) => (p.id === periodId ? [first, second] : [p]))
  );
}

export function periodMonthlySpent(period) {
  return (period?.categories || []).reduce(
    (sum, c) => sum + (Number(c.monthlyAmount) || 0),
    0
  );
}

/** Total budgeted salary spend across all periods of the year. */
export function getYearlySalarySpent(plan) {
  return (plan?.periods || []).reduce(
    (sum, p) => sum + periodMonthlySpent(p) * periodLength(p),
    0
  );
}

/**
 * Yearly salary allocated, capping each period's monthly spend at that
 * period's monthly take-home (so over-budget periods don't count beyond income).
 * `monthlyCapOrByPeriod` may be a number (uniform cap) or an object keyed by
 * `period.id` with `{ monthlyNetSalary }` (from `calculateYearPlanBreakdown`).
 */
export function getYearlySalaryAllocated(plan, monthlyCapOrByPeriod) {
  const resolveCap = (p) => {
    if (typeof monthlyCapOrByPeriod === 'function') {
      return Math.max(0, Number(monthlyCapOrByPeriod(p)) || 0);
    }
    if (monthlyCapOrByPeriod && typeof monthlyCapOrByPeriod === 'object') {
      const entry = monthlyCapOrByPeriod[p.id];
      const val =
        typeof entry === 'object' && entry !== null
          ? entry.monthlyNetSalary
          : entry;
      return Math.max(0, Number(val) || 0);
    }
    return Math.max(0, Number(monthlyCapOrByPeriod) || 0);
  };

  return (plan?.periods || []).reduce(
    (sum, p) => sum + Math.min(resolveCap(p), periodMonthlySpent(p)) * periodLength(p),
    0
  );
}

export function getYearlySalarySaved(plan) {
  return (plan?.periods || []).reduce(
    (sum, p) =>
      sum +
      (p.categories || [])
        .filter(isSavedCategory)
        .reduce((s, c) => s + (Number(c.monthlyAmount) || 0), 0) *
        periodLength(p),
    0
  );
}

/**
 * Merges salary categories across periods (by name, case-insensitive) into
 * yearly totals, with a per-period breakdown.
 */
export function aggregatePlanCategories(plan) {
  const map = new Map();
  sortPeriods(plan?.periods || []).forEach((p) => {
    const months = periodLength(p);
    (p.categories || []).forEach((c) => {
      const monthlyAmount = Number(c.monthlyAmount) || 0;
      const key = (c.name || '').trim().toLowerCase() || c.id;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: c.id,
          name: c.name,
          color: c.color,
          yearlyAmount: 0,
          isSaved: false,
          byPeriod: [],
        });
      }
      const entry = map.get(key);
      entry.yearlyAmount += monthlyAmount * months;
      entry.isSaved = entry.isSaved || isSavedCategory(c);
      entry.byPeriod.push({
        periodId: p.id,
        periodName: p.name,
        range: formatPeriodRange(p),
        months,
        monthlyAmount,
      });
    });
  });
  return Array.from(map.values());
}

/**
 * Converts a legacy plan (with `categories`) into the period-based shape.
 * Plans that already have periods are normalized.
 */
export function migratePlanToPeriods(plan) {
  if (!plan) return plan;
  const { categories, ...rest } = plan;
  const fallbackComp = plan.compensation || {};
  let periods;
  if (Array.isArray(plan.periods) && plan.periods.length > 0) {
    periods = normalizePeriods(plan.periods, fallbackComp);
  } else {
    periods = [
      createFullYearPeriod(
        Array.isArray(categories) ? categories : [],
        `period-${plan.id || plan.year || 'default'}-1`,
        fallbackComp
      ),
    ];
  }
  if (periods.length === 0) {
    periods = [
      createFullYearPeriod(
        [],
        `period-${plan.id || 'default'}-1`,
        fallbackComp
      ),
    ];
  }
  return { ...rest, periods };
}
