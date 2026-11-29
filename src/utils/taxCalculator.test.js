import { describe, it, expect } from 'vitest';
import {
  calculateCompensationBreakdown,
  calculateYearPlanBreakdown,
  computeTaxesForGross,
} from './taxCalculator.js';

const COMP = {
  salary: 140000,
  bonus: 15000,
  stockOptions: 25000,
  stockLiquidatable: true,
  filingStatus: 'single',
};

describe('calculateCompensationBreakdown', () => {
  it('defaults to a full 12-month year (backwards compatible)', () => {
    const full = calculateCompensationBreakdown(COMP);
    const explicit = calculateCompensationBreakdown(COMP, 12);
    expect(full).toEqual(explicit);
    expect(full.yearly.grossSalary).toBe(140000);
    expect(full.yearly.trackedMonths).toBe(12);
    const salaryNet = computeTaxesForGross(140000, 'single').netPay;
    expect(full.monthly.netSalaryTakeHome).toBeCloseTo(salaryNet / 12, 6);
  });

  it('prorates salary to tracked months and taxes the lower income', () => {
    const oneMonth = calculateCompensationBreakdown(
      { ...COMP, bonus: 0, stockOptions: 0 },
      1
    );
    const full = calculateCompensationBreakdown(
      { ...COMP, bonus: 0, stockOptions: 0 },
      12
    );
    expect(oneMonth.yearly.grossSalary).toBeCloseTo(140000 / 12, 6);
    expect(oneMonth.yearly.annualSalaryRate).toBe(140000);
    // Lower annual income => lower effective tax rate
    expect(oneMonth.yearly.taxes.effectiveTaxRate).toBeLessThan(
      full.yearly.taxes.effectiveTaxRate
    );
    // Monthly take-home is the single month's net pay, which is higher than
    // the full-year monthly net because less tax applies.
    expect(oneMonth.monthly.netSalaryTakeHome).toBeCloseTo(
      oneMonth.yearly.netSalary,
      6
    );
    expect(oneMonth.monthly.netSalaryTakeHome).toBeGreaterThan(
      full.monthly.netSalaryTakeHome
    );
  });

  it('does not prorate bonus or stock', () => {
    const partial = calculateCompensationBreakdown(COMP, 4);
    expect(partial.yearly.grossBonus).toBe(15000);
    expect(partial.yearly.grossStock).toBe(25000);
    expect(partial.yearly.grossTotal).toBeCloseTo(
      (140000 * 4) / 12 + 15000 + 25000,
      6
    );
  });

  it('handles zero tracked months without dividing by zero', () => {
    const none = calculateCompensationBreakdown(COMP, 0);
    expect(none.yearly.grossSalary).toBe(0);
    expect(none.monthly.netSalaryTakeHome).toBe(0);
  });

  it('clamps tracked months to the 0-12 range', () => {
    expect(calculateCompensationBreakdown(COMP, 20).yearly.trackedMonths).toBe(12);
    expect(calculateCompensationBreakdown(COMP, -3).yearly.trackedMonths).toBe(0);
  });
});

describe('calculateYearPlanBreakdown (per-period compensation)', () => {
  it('preserves exact yearly totals when splitting a full year into two equal-comp periods', () => {
    const single = calculateYearPlanBreakdown({
      compensation: { filingStatus: 'single' },
      periods: [
        { id: 'full', startMonth: 1, endMonth: 12, compensation: COMP },
      ],
    });
    const split = calculateYearPlanBreakdown({
      compensation: { filingStatus: 'single' },
      periods: [
        { id: 'p1', startMonth: 1, endMonth: 4, compensation: COMP },
        { id: 'p2', startMonth: 5, endMonth: 12, compensation: COMP },
      ],
    });

    expect(split.yearly.grossTotal).toBeCloseTo(single.yearly.grossTotal, 6);
    expect(split.yearly.netTotalTakeHome).toBeCloseTo(
      single.yearly.netTotalTakeHome,
      6
    );
    expect(split.byPeriodId.p1.monthlyNetSalary).toBeCloseTo(
      split.byPeriodId.p2.monthlyNetSalary,
      6
    );
  });

  it('computes distinct monthly take-home per period and reconciles to yearly net totals', () => {
    const plan = {
      compensation: { filingStatus: 'single' },
      periods: [
        {
          id: 'intern',
          startMonth: 1,
          endMonth: 4,
          compensation: {
            salary: 90000,
            bonus: 0,
            stockOptions: 0,
            stockLiquidatable: true,
            bonusStockProrated: true,
          },
        },
        {
          id: 'fulltime',
          startMonth: 5,
          endMonth: 12,
          compensation: {
            salary: 180000,
            bonus: 30000,
            stockOptions: 45000,
            stockLiquidatable: true,
            bonusStockProrated: true,
          },
        },
      ],
    };

    const res = calculateYearPlanBreakdown(plan);
    // Gross salary = 4/12 * 90k + 8/12 * 180k = 30k + 120k = 150k
    expect(res.yearly.grossSalary).toBeCloseTo(150000, 6);
    // Gross bonus = 8/12 * 30k = 20k; Gross stock = 8/12 * 45k = 30k
    expect(res.yearly.grossBonus).toBeCloseTo(20000, 6);
    expect(res.yearly.grossStock).toBeCloseTo(30000, 6);

    const p1 = res.byPeriodId.intern;
    const p2 = res.byPeriodId.fulltime;
    expect(p2.monthlyNetSalary).toBeCloseTo(p1.monthlyNetSalary * 2, 6);
    expect(p1.monthlyNetSalary * 4 + p2.monthlyNetSalary * 8).toBeCloseTo(
      res.yearly.netSalary,
      6
    );
    expect(p1.netBonus + p2.netBonus).toBeCloseTo(res.yearly.netBonus, 6);
    expect(p1.netStock + p2.netStock).toBeCloseTo(res.yearly.netStock, 6);
  });

  it('supports mixed liquidatable and non-liquidatable stock across periods and exact-dollar bonus mode', () => {
    const res = calculateYearPlanBreakdown({
      compensation: { filingStatus: 'single' },
      periods: [
        {
          id: 'startup',
          startMonth: 1,
          endMonth: 6,
          compensation: {
            salary: 120000,
            bonus: 5000,
            stockOptions: 40000,
            stockLiquidatable: false,
            bonusStockProrated: false,
          },
        },
        {
          id: 'public',
          startMonth: 7,
          endMonth: 12,
          compensation: {
            salary: 160000,
            bonus: 20000,
            stockOptions: 60000,
            stockLiquidatable: true,
            bonusStockProrated: true,
          },
        },
      ],
    });

    // Startup: 60k sal, 5k exact bonus, 40k exact unliquidated stock
    // Public: 80k sal, 10k prorated bonus, 30k prorated liquid stock
    expect(res.yearly.grossSalary).toBeCloseTo(140000, 6);
    expect(res.yearly.grossBonus).toBeCloseTo(15000, 6);
    expect(res.yearly.grossLiquidStock).toBeCloseTo(30000, 6);
    expect(res.yearly.unliquidatedStockCurrentPrice).toBeCloseTo(40000, 6);
    expect(res.yearly.hasLiquidatableStock).toBe(true);
    expect(res.yearly.hasUnliquidatedStock).toBe(true);
    expect(res.byPeriodId.startup.netStock).toBe(0);
    expect(res.byPeriodId.public.netStock).toBeGreaterThan(0);
  });
});
