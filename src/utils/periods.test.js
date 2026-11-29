import { describe, it, expect } from 'vitest';
import {
  normalizePeriods,
  splitPeriod,
  getAvailableRange,
  findFirstGap,
  getTrackedMonths,
  getUntrackedMonths,
  getYearlySalarySpent,
  getYearlySalaryAllocated,
  getYearlySalarySaved,
  aggregatePlanCategories,
  migratePlanToPeriods,
  formatPeriodRange,
  getTrackedRangeLabel,
} from './periods.js';

const cat = (id, name, monthlyAmount, extra = {}) => ({
  id,
  name,
  monthlyAmount,
  color: '#000',
  ...extra,
});

const p = (id, startMonth, endMonth, categories = []) => ({
  id,
  name: id,
  startMonth,
  endMonth,
  categories,
});

describe('formatting', () => {
  it('formats ranges', () => {
    expect(formatPeriodRange(p('a', 1, 4))).toBe('Jan–Apr');
    expect(formatPeriodRange(p('a', 12, 12))).toBe('Dec');
    expect(getTrackedRangeLabel({ periods: [p('b', 5, 12), p('a', 3, 4)] })).toBe(
      'Mar–Dec'
    );
  });
});

describe('normalizePeriods', () => {
  it('clamps, swaps reversed ranges and sorts', () => {
    const out = normalizePeriods([p('b', 14, 9), p('a', 0, 3)]);
    expect(out.map((x) => [x.id, x.startMonth, x.endMonth])).toEqual([
      ['a', 1, 3],
      ['b', 9, 12],
    ]);
  });

  it('trims overlaps and drops fully-overlapped periods', () => {
    const out = normalizePeriods([p('a', 1, 6), p('b', 4, 8), p('c', 5, 7)]);
    expect(out.map((x) => [x.id, x.startMonth, x.endMonth])).toEqual([
      ['a', 1, 6],
      ['b', 7, 8],
    ]);
  });
});

describe('splitPeriod', () => {
  it('splits so atMonth starts the new period and copies categories without locks', () => {
    const periods = [p('a', 1, 12, [cat('rent', 'Rent', 500, { locked: true })])];
    const out = splitPeriod(periods, 'a', 5, 'b', 'Moved Out');
    expect(out.map((x) => [x.id, x.startMonth, x.endMonth])).toEqual([
      ['a', 1, 4],
      ['b', 5, 12],
    ]);
    expect(out[1].name).toBe('Moved Out');
    expect(out[1].categories[0]).toEqual(cat('rent', 'Rent', 500));
    expect(out[0].categories[0].locked).toBe(true);
  });

  it('rejects invalid split months', () => {
    const periods = [p('a', 3, 6)];
    expect(splitPeriod(periods, 'a', 3)).toBe(periods);
    expect(splitPeriod(periods, 'a', 7)).toBe(periods);
    expect(splitPeriod(periods, 'missing', 4)).toBe(periods);
  });
});

describe('ranges and gaps', () => {
  const periods = [p('b', 5, 8), p('a', 1, 2)];

  it('computes available range bounded by neighbours', () => {
    expect(getAvailableRange(periods, 'a')).toEqual({ min: 1, max: 4 });
    expect(getAvailableRange(periods, 'b')).toEqual({ min: 3, max: 12 });
  });

  it('finds first gap and untracked months', () => {
    expect(findFirstGap(periods)).toEqual({ startMonth: 3, endMonth: 4 });
    expect(getUntrackedMonths(periods)).toEqual([3, 4, 9, 10, 11, 12]);
    expect(findFirstGap([p('a', 1, 12)])).toBeNull();
  });

  it('counts tracked months', () => {
    expect(getTrackedMonths({ periods })).toBe(6);
    expect(getTrackedMonths({ periods: [p('dec', 12, 12)] })).toBe(1);
  });
});

describe('yearly aggregation', () => {
  const plan = {
    periods: [
      p('home', 1, 4, [cat('rent', 'Rent', 200), cat('savings', 'Savings', 800)]),
      p('moved', 5, 12, [cat('rent', 'Rent', 1500), cat('savings', 'Savings', 500)]),
    ],
  };

  it('sums monthly spend times period length', () => {
    expect(getYearlySalarySpent(plan)).toBe(4 * 1000 + 8 * 2000);
  });

  it('caps allocation per period at monthly take-home', () => {
    expect(getYearlySalaryAllocated(plan, 1800)).toBe(4 * 1000 + 8 * 1800);
  });

  it('sums saved categories', () => {
    expect(getYearlySalarySaved(plan)).toBe(4 * 800 + 8 * 500);
  });

  it('merges categories by name with per-period breakdown', () => {
    const agg = aggregatePlanCategories(plan);
    const rent = agg.find((a) => a.name === 'Rent');
    expect(rent.yearlyAmount).toBe(4 * 200 + 8 * 1500);
    expect(rent.byPeriod.map((b) => [b.range, b.monthlyAmount])).toEqual([
      ['Jan–Apr', 200],
      ['May–Dec', 1500],
    ]);
    expect(agg.find((a) => a.name === 'Savings').isSaved).toBe(true);
  });
});

describe('migratePlanToPeriods', () => {
  it('wraps legacy categories in a single full-year period with unchanged totals', () => {
    const legacy = {
      id: 'plan-2026',
      year: '2026',
      compensation: {},
      categories: [cat('rent', 'Rent', 1000)],
    };
    const out = migratePlanToPeriods(legacy);
    expect(out.categories).toBeUndefined();
    expect(out.periods).toHaveLength(1);
    expect(out.periods[0]).toMatchObject({
      name: 'Full Year',
      startMonth: 1,
      endMonth: 12,
    });
    expect(getYearlySalarySpent(out)).toBe(12 * 1000);
  });

  it('keeps existing periods (normalized)', () => {
    const plan = { id: 'x', periods: [p('b', 5, 12), p('a', 1, 4)] };
    const out = migratePlanToPeriods(plan);
    expect(out.periods.map((x) => x.id)).toEqual(['a', 'b']);
  });
});
