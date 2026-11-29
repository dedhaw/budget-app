import { describe, it, expect } from 'vitest';
import {
  calculateCompensationBreakdown,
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
