import { describe, it, expect } from 'vitest';
import { generateYearPlanCsv, generateAllYearsCsv } from './csvExport.js';
import { createDefaultYearPlan } from './defaultBudget.js';
import { createPeriod } from './periods.js';

describe('csvExport with custom budget periods', () => {
  it('exports default full-year plan cleanly', () => {
    const plan = { ...createDefaultYearPlan(2026), id: 'plan-2026' };
    const csv = generateYearPlanCsv(plan);
    expect(csv).toContain('"BUDGET YEAR","2026"');
    expect(csv).toContain('"TRACKED MONTHS","12 (Jan–Dec)"');
    expect(csv).toContain('SALARY BUDGET PERIOD: Full Year (Jan–Dec, 12 months');
  });

  it('prorates partial-year (Dec only) and aggregates multi-period year in CSV', () => {
    const dec2026 = {
      id: 'plan-2026',
      year: '2026',
      compensation: {
        salary: 120000,
        bonus: 0,
        stockOptions: 0,
        stockLiquidatable: true,
        filingStatus: 'single',
      },
      periods: [
        createPeriod({
          id: 'p-dec',
          name: 'New Job',
          startMonth: 12,
          endMonth: 12,
          categories: [
            { id: 'housing', name: 'Housing', monthlyAmount: 500 },
            { id: 'savings', name: 'Savings', monthlyAmount: 4000 },
          ],
        }),
      ],
      bonusCategories: [],
    };

    const split2027 = {
      id: 'plan-2027',
      year: '2027',
      compensation: {
        salary: 120000,
        bonus: 10000,
        stockOptions: 0,
        stockLiquidatable: true,
        filingStatus: 'single',
      },
      periods: [
        createPeriod({
          id: 'p-home',
          name: 'Living at Home',
          startMonth: 1,
          endMonth: 4,
          compensation: {
            salary: 90000,
            bonus: 0,
            stockOptions: 0,
            stockLiquidatable: true,
            bonusStockProrated: true,
          },
          categories: [
            { id: 'housing', name: 'Housing', monthlyAmount: 400 },
            { id: 'savings', name: 'Savings', monthlyAmount: 3500 },
          ],
        }),
        createPeriod({
          id: 'p-moved',
          name: 'Moved Out',
          startMonth: 5,
          endMonth: 12,
          compensation: {
            salary: 150000,
            bonus: 15000,
            stockOptions: 30000,
            stockLiquidatable: true,
            bonusStockProrated: true,
          },
          categories: [
            { id: 'housing', name: 'Housing', monthlyAmount: 2200 },
            { id: 'savings', name: 'Savings', monthlyAmount: 1700 },
          ],
        }),
      ],
      bonusCategories: [
        { id: 'bonus-savings', name: 'Savings', yearlyAmount: 5000 },
      ],
    };

    const csv2026 = generateYearPlanCsv(dec2026);
    expect(csv2026).toContain('"TRACKED MONTHS","1 (Dec)"');
    // Prorated 1 month of $120k = $10,000 gross
    expect(csv2026).toContain('"Base Salary",10000,10000');

    const csv2027 = generateYearPlanCsv(split2027);
    expect(csv2027).toContain(
      'SALARY BUDGET PERIOD: Living at Home (Jan–Apr, 4 months'
    );
    expect(csv2027).toContain(
      'SALARY BUDGET PERIOD: Moved Out (May–Dec, 8 months'
    );
    // 4/12 * 90k + 8/12 * 150k = 30k + 100k = 130k gross salary
    expect(csv2027).toContain(',130000');
    // Aggregated Housing = 4 * 400 + 8 * 2200 = 1600 + 17600 = 19200
    expect(csv2027).toContain('"Housing",19200,');

    const allCsv = generateAllYearsCsv({
      'plan-2026': dec2026,
      'plan-2027': split2027,
    });
    expect(allCsv).toContain('"1 (Dec)"');
    expect(allCsv).toContain('"12 (Jan–Dec)"');
    expect(allCsv).toContain('"Salary: Living at Home (Jan–Apr)"');
    expect(allCsv).toContain('"Salary: Moved Out (May–Dec)"');
  });

  it('preserves cents in salary and bonus category amounts', () => {
    const plan = {
      id: 'plan-2026',
      year: '2026',
      compensation: {
        salary: 120000,
        bonus: 10000,
        stockOptions: 0,
        stockLiquidatable: true,
        filingStatus: 'single',
      },
      periods: [
        createPeriod({
          id: 'p-1',
          name: 'Full Year',
          startMonth: 1,
          endMonth: 12,
          categories: [
            { id: 'subs', name: 'Subscriptions', monthlyAmount: 169.95 },
          ],
        }),
      ],
      bonusCategories: [
        { id: 'bonus-fun', name: 'Fun', yearlyAmount: 249.5 },
      ],
    };

    const csv = generateYearPlanCsv(plan);
    expect(csv).toContain('"Subscriptions",169.95,2039.4,');
    expect(csv).toContain('"Fun",249.5,');

    const allCsv = generateAllYearsCsv({ 'plan-2026': plan });
    expect(allCsv).toContain('"Subscriptions",169.95,2039.4,');
    expect(allCsv).toContain('"Fun","-",249.5,');
  });
});
