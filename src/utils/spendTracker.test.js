import { describe, it, expect } from 'vitest';
import {
  createSpendEntry,
  normalizeSpendEntries,
  getYearlySpendBudget,
  getMonthlySpendBudget,
  getMonthlySpendTotal,
  getYearlySpendTotal,
  getSpendSummary,
} from './spendTracker.js';

const samplePlan = {
  id: 'plan-2026',
  year: '2026',
  periods: [
    {
      id: 'p1',
      startMonth: 1,
      endMonth: 6,
      categories: [
        { id: 'c1', name: 'Housing + Utilities', monthlyAmount: 2000, color: '#3b82f6' },
        { id: 'c2', name: 'Groceries', monthlyAmount: 500, color: '#10b981' },
        { id: 'c3', name: 'Investments', monthlyAmount: 1000, color: '#8b5cf6' },
        { id: 'c4', name: 'Savings', monthlyAmount: 500, color: '#f59e0b' },
      ],
    },
    {
      id: 'p2',
      startMonth: 7,
      endMonth: 12,
      categories: [
        { id: 'c5', name: 'Housing + Utilities', monthlyAmount: 2200, color: '#3b82f6' },
        { id: 'c6', name: 'Groceries', monthlyAmount: 600, color: '#10b981' },
        { id: 'c7', name: 'Investments', monthlyAmount: 1200, color: '#8b5cf6' },
      ],
    },
  ],
  bonusCategories: [
    { id: 'b1', name: 'Investments', yearlyAmount: 5000, color: '#8b5cf6' },
    { id: 'b2', name: 'Fun / Travel', yearlyAmount: 2000, color: '#ec4899' },
  ],
};

describe('spendTracker utilities', () => {
  it('computes yearly spend budget excluding savings and investments', () => {
    const budget = getYearlySpendBudget(samplePlan);
    // p1: (2000 + 500) * 6 = 15000
    // p2: (2200 + 600) * 6 = 16800
    // salaryBudget = 31800, bonusBudget = 2000 (Fun / Travel only)
    expect(budget.salaryBudget).toBe(31800);
    expect(budget.bonusBudget).toBe(2000);
    expect(budget.total).toBe(33800);
  });

  it('computes monthly spend budget for the matching period', () => {
    expect(getMonthlySpendBudget(samplePlan, 3)).toBe(2500);
    expect(getMonthlySpendBudget(samplePlan, 9)).toBe(2800);
  });

  it('creates and normalizes spend entries with rounded cents', () => {
    const entry = createSpendEntry({
      date: '2026-04-15',
      description: '  Trader Joes  ',
      category: 'Groceries',
      amount: 123.456,
    });
    expect(entry.year).toBe('2026');
    expect(entry.month).toBe(4);
    expect(entry.date).toBe('2026-04-15');
    expect(entry.description).toBe('Trader Joes');
    expect(entry.amount).toBe(123.46);

    const normalized = normalizeSpendEntries([entry, null]);
    expect(normalized).toHaveLength(1);
    expect(normalized[0].amount).toBe(123.46);
  });

  it('calculates monthly spend, yearly spend, and remaining yearly budget', () => {
    const entries = [
      createSpendEntry({
        id: 'e1',
        date: '2026-03-02',
        description: 'Rent',
        category: 'Housing + Utilities',
        amount: 2000,
      }),
      createSpendEntry({
        id: 'e2',
        date: '2026-03-10',
        description: 'Groceries',
        category: 'Groceries',
        amount: 325.5,
      }),
      createSpendEntry({
        id: 'e3',
        date: '2026-04-01',
        description: 'Rent',
        category: 'Housing + Utilities',
        amount: 2000,
      }),
      createSpendEntry({
        id: 'e4',
        date: '2025-03-01',
        description: 'Prior year expense',
        category: 'Groceries',
        amount: 999,
      }),
    ];

    expect(getMonthlySpendTotal(entries, '2026', 3)).toBe(2325.5);
    expect(getYearlySpendTotal(entries, '2026')).toBe(4325.5);

    const summary = getSpendSummary(entries, samplePlan, 3);
    expect(summary.monthlySpent).toBe(2325.5);
    expect(summary.monthlyBudget).toBe(2500);
    expect(summary.monthlyRemaining).toBe(174.5);
    expect(summary.yearlySpent).toBe(4325.5);
    expect(summary.yearlyBudget).toBe(33800);
    expect(summary.yearlyRemaining).toBe(29474.5);
    expect(summary.byMonth[2].spent).toBe(2325.5);
    expect(summary.byMonth[3].spent).toBe(2000);
    expect(summary.byCategory.find((c) => c.name === 'Groceries').monthlySpent).toBe(325.5);
  });

  it('handles over-budget spending with negative remaining values', () => {
    const entries = [
      createSpendEntry({
        date: '2026-01-10',
        description: 'Big purchase',
        category: 'Other',
        amount: 40000,
      }),
    ];
    const summary = getSpendSummary(entries, samplePlan, 1);
    expect(summary.monthlyRemaining).toBe(-37500);
    expect(summary.yearlyRemaining).toBe(-6200);
  });
});
