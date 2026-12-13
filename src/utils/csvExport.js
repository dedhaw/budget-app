import { calculateYearPlanBreakdown } from './taxCalculator.js';
import {
  isSavedCategory as sharedIsSavedCategory,
  getTrackedMonths,
  getTrackedRangeLabel,
  getYearlySalarySpent,
  getYearlySalaryAllocated,
  getYearlySalarySaved,
  aggregatePlanCategories,
  periodLength,
  periodMonthlySpent,
  formatPeriodRange,
  sortPeriods,
} from './periods.js';

/**
 * Escapes a single CSV field following RFC 4180 rules.
 */
export function escapeCsv(value) {
  if (value === null || value === undefined) return '""';
  const str = String(value);
  if (
    str.includes(',') ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r')
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return `"${str}"`;
}

function formatNum(value) {
  return Math.round(Number(value) || 0);
}

function formatCategoryNum(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatPct(value) {
  const num = Number(value) || 0;
  return `${num.toFixed(1)}%`;
}

const isSavedCategory = sharedIsSavedCategory;

/**
 * Generates formatted CSV string for a single year plan.
 */
export function generateYearPlanCsv(plan) {
  const breakdown = calculateYearPlanBreakdown(plan);
  const trackedMonths = breakdown.trackedMonths;
  const year = plan.year || 'Unknown';
  const status = breakdown.filingStatus === 'married' ? 'Married' : 'Single';

  const monthlyNetSalary = breakdown.monthly.netSalaryTakeHome;
  const yearlyNetSalary = breakdown.yearly.netSalary;
  const yearlyNetBonus = breakdown.yearly.netBonus;
  const yearlyNetStock = breakdown.yearly.netStock;
  const isStockLiquidatable = breakdown.yearly.stockLiquidatable !== false;
  const yearlyNetTotal = breakdown.yearly.netTotalTakeHome;

  const periods = sortPeriods(plan.periods || []);
  const bonusCategories = plan.bonusCategories || [];

  const totalYearlySalarySpent = getYearlySalarySpent(plan);
  const salaryLeftoverYearly = Math.max(
    0,
    yearlyNetSalary - getYearlySalaryAllocated(plan, breakdown.byPeriodId)
  );

  const totalBonusSpent = bonusCategories.reduce(
    (sum, c) => sum + (Number(c.yearlyAmount) || 0),
    0
  );
  const bonusLeftover = Math.max(0, yearlyNetBonus - totalBonusSpent);

  const yearlySalarySaved = getYearlySalarySaved(plan);
  // Monthly estimates are spread over the tracked months only
  const monthDivisor = Math.max(1, trackedMonths);

  const yearlyBonusSaved = bonusCategories
    .filter(isSavedCategory)
    .reduce((sum, c) => sum + (Number(c.yearlyAmount) || 0), 0);

  const liquidStockSaved = yearlyNetStock;
  const totalYearlySaved =
    yearlySalarySaved + yearlyBonusSaved + liquidStockSaved;
  const totalYearlyNetWorth =
    totalYearlySaved + salaryLeftoverYearly + bonusLeftover;
  const totalSavingsRate =
    yearlyNetTotal > 0 ? (totalYearlySaved / yearlyNetTotal) * 100 : 0;

  const lines = [];

  // Metadata
  lines.push([escapeCsv('BUDGET YEAR'), escapeCsv(year)].join(','));
  lines.push([escapeCsv('FILING STATUS'), escapeCsv(status)].join(','));
  lines.push(
    [
      escapeCsv('TRACKED MONTHS'),
      escapeCsv(`${trackedMonths} (${getTrackedRangeLabel(plan)})`),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('STOCK LIQUIDATABLE'),
      escapeCsv(isStockLiquidatable ? 'Yes (Liquidatable)' : 'No (Current Price Only - Excluded from Totals)'),
    ].join(',')
  );
  lines.push('');

  // Income Breakdown
  lines.push(
    [
      escapeCsv('INCOME COMPONENT'),
      escapeCsv('MONTHLY GROSS ($)'),
      escapeCsv('ANNUAL GROSS ($)'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Base Salary'),
      formatNum(breakdown.monthly.grossSalary),
      formatNum(breakdown.yearly.grossSalary),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Annual Bonus'),
      escapeCsv('-'),
      formatNum(breakdown.yearly.grossBonus),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv(
        isStockLiquidatable
          ? 'Stock Options / Equity (Liquidatable)'
          : 'Stock Options / Equity (Not Liquidatable - Current Price Only)'
      ),
      escapeCsv('-'),
      formatNum(breakdown.yearly.grossStock),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Total Gross Compensation (Liquid)'),
      formatNum(breakdown.yearly.grossTotal / monthDivisor),
      formatNum(breakdown.yearly.grossTotal),
    ].join(',')
  );
  lines.push('');

  // Tax Breakdown
  lines.push(
    [
      escapeCsv('TAX COMPONENT'),
      escapeCsv('MONTHLY ESTIMATE ($)'),
      escapeCsv('ANNUAL ESTIMATE ($)'),
      escapeCsv('EFFECTIVE / MARGINAL RATE'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Federal Income Tax'),
      formatNum(breakdown.yearly.taxes.federalIncomeTax / monthDivisor),
      formatNum(breakdown.yearly.taxes.federalIncomeTax),
      escapeCsv('-'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('FICA Taxes (SS & Medicare)'),
      formatNum(breakdown.yearly.taxes.totalFicaTax / monthDivisor),
      formatNum(breakdown.yearly.taxes.totalFicaTax),
      escapeCsv('-'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Washington State Payroll Taxes (PFML & LTC)'),
      formatNum(breakdown.yearly.taxes.totalWaTax / monthDivisor),
      formatNum(breakdown.yearly.taxes.totalWaTax),
      escapeCsv('-'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Total Estimated Taxes'),
      formatNum(breakdown.yearly.taxes.totalTax / monthDivisor),
      formatNum(breakdown.yearly.taxes.totalTax),
      formatPct(breakdown.yearly.taxes.effectiveTaxRate),
    ].join(',')
  );
  lines.push('');

  // Net Take-Home
  lines.push(
    [
      escapeCsv('NET TAKE-HOME PAY'),
      escapeCsv('MONTHLY ($)'),
      escapeCsv('ANNUAL ($)'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Net Base Salary Take-Home'),
      formatNum(monthlyNetSalary),
      formatNum(yearlyNetSalary),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Net Annual Bonus Take-Home'),
      escapeCsv('-'),
      formatNum(yearlyNetBonus),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Net Stock Take-Home'),
      escapeCsv('-'),
      formatNum(yearlyNetStock),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Total Net Take-Home Compensation'),
      formatNum(yearlyNetTotal / monthDivisor),
      formatNum(yearlyNetTotal),
    ].join(',')
  );
  lines.push('');

  // Per-period compensation breakdown when periods exist
  if (periods.length > 0) {
    lines.push(
      [
        escapeCsv('PERIOD COMPENSATION'),
        escapeCsv('MONTHS'),
        escapeCsv('SALARY RATE / YR ($)'),
        escapeCsv('PERIOD GROSS SALARY ($)'),
        escapeCsv('PERIOD GROSS BONUS ($)'),
        escapeCsv('PERIOD GROSS STOCK ($)'),
        escapeCsv('STOCK LIQUIDATABLE'),
        escapeCsv('MONTHLY NET SALARY ($)'),
      ].join(',')
    );
    periods.forEach((period) => {
      const pb = breakdown.byPeriodId[period.id];
      const months = periodLength(period);
      lines.push(
        [
          escapeCsv(
            `${period.name || 'Unnamed'} (${formatPeriodRange(period)})`
          ),
          months,
          formatNum(pb?.annualSalaryRate ?? 0),
          formatNum(pb?.grossSalary ?? 0),
          formatNum(pb?.grossBonus ?? 0),
          formatNum(pb?.grossStock ?? 0),
          escapeCsv(pb?.stockLiquidatable !== false ? 'Yes' : 'No'),
          formatNum(pb?.monthlyNetSalary ?? monthlyNetSalary),
        ].join(',')
      );
    });
    lines.push('');
  }

  // Salary Budget Categories, one section per period
  periods.forEach((period) => {
    const months = periodLength(period);
    const periodNetMo =
      breakdown.byPeriodId[period.id]?.monthlyNetSalary ?? monthlyNetSalary;
    const periodMonthly = periodMonthlySpent(period);
    const periodLeftoverMonthly = Math.max(0, periodNetMo - periodMonthly);

    lines.push(
      [
        escapeCsv(
          `SALARY BUDGET PERIOD: ${period.name || 'Unnamed'} (${formatPeriodRange(
            period
          )}, ${months} ${months === 1 ? 'month' : 'months'}, $${formatNum(
            periodNetMo
          )}/mo net)`
        ),
        escapeCsv('MONTHLY AMOUNT ($)'),
        escapeCsv('PERIOD TOTAL ($)'),
        escapeCsv('% OF MONTHLY NET SALARY'),
        escapeCsv('LOCKED'),
      ].join(',')
    );
    (period.categories || []).forEach((c) => {
      const monthlyAmt = Number(c.monthlyAmount) || 0;
      const pct = periodNetMo > 0 ? (monthlyAmt / periodNetMo) * 100 : 0;
      lines.push(
        [
          escapeCsv(c.name || 'Unnamed'),
          formatCategoryNum(monthlyAmt),
          formatCategoryNum(monthlyAmt * months),
          formatPct(pct),
          escapeCsv(c.locked ? 'Yes' : 'No'),
        ].join(',')
      );
    });
    lines.push(
      [
        escapeCsv('Total Salary Budget Allocated'),
        formatCategoryNum(periodMonthly),
        formatCategoryNum(periodMonthly * months),
        formatPct(periodNetMo > 0 ? (periodMonthly / periodNetMo) * 100 : 0),
        escapeCsv('-'),
      ].join(',')
    );
    lines.push(
      [
        escapeCsv('Unallocated Salary Leftover'),
        formatNum(periodLeftoverMonthly),
        formatNum(periodLeftoverMonthly * months),
        formatPct(
          periodNetMo > 0 ? (periodLeftoverMonthly / periodNetMo) * 100 : 0
        ),
        escapeCsv('-'),
      ].join(',')
    );
    lines.push('');
  });

  // Yearly Salary Budget (aggregated across periods)
  lines.push(
    [
      escapeCsv('YEARLY SALARY BUDGET CATEGORY (ALL PERIODS)'),
      escapeCsv('ANNUAL AMOUNT ($)'),
      escapeCsv('% OF ANNUAL NET SALARY'),
    ].join(',')
  );
  aggregatePlanCategories(plan).forEach((item) => {
    lines.push(
      [
        escapeCsv(item.name || 'Unnamed'),
        formatCategoryNum(item.yearlyAmount),
        formatPct(
          yearlyNetSalary > 0 ? (item.yearlyAmount / yearlyNetSalary) * 100 : 0
        ),
      ].join(',')
    );
  });
  lines.push(
    [
      escapeCsv('Total Salary Budget Allocated'),
      formatCategoryNum(totalYearlySalarySpent),
      formatPct(
        yearlyNetSalary > 0 ? (totalYearlySalarySpent / yearlyNetSalary) * 100 : 0
      ),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Unallocated Salary Leftover'),
      formatNum(salaryLeftoverYearly),
      formatPct(
        yearlyNetSalary > 0 ? (salaryLeftoverYearly / yearlyNetSalary) * 100 : 0
      ),
    ].join(',')
  );
  lines.push('');

  // Bonus Budget Categories
  lines.push(
    [
      escapeCsv('ANNUAL BONUS BUDGET CATEGORY'),
      escapeCsv('ANNUAL AMOUNT ($)'),
      escapeCsv('% OF NET BONUS'),
      escapeCsv('LOCKED'),
    ].join(',')
  );
  bonusCategories.forEach((c) => {
    const yearlyAmt = Number(c.yearlyAmount) || 0;
    const pct = yearlyNetBonus > 0 ? (yearlyAmt / yearlyNetBonus) * 100 : 0;
    lines.push(
      [
        escapeCsv(c.name || 'Unnamed'),
        formatCategoryNum(yearlyAmt),
        formatPct(pct),
        escapeCsv(c.locked ? 'Yes' : 'No'),
      ].join(',')
    );
  });
  lines.push(
    [
      escapeCsv('Total Bonus Budget Allocated'),
      formatCategoryNum(totalBonusSpent),
      formatPct(
        yearlyNetBonus > 0 ? (totalBonusSpent / yearlyNetBonus) * 100 : 0
      ),
      escapeCsv('-'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Unallocated Bonus Leftover'),
      formatNum(bonusLeftover),
      formatPct(yearlyNetBonus > 0 ? (bonusLeftover / yearlyNetBonus) * 100 : 0),
      escapeCsv('-'),
    ].join(',')
  );
  lines.push('');

  // Savings & Wealth Summary
  lines.push(
    [
      escapeCsv('SAVINGS & WEALTH SUMMARY'),
      escapeCsv('ANNUAL AMOUNT ($)'),
      escapeCsv('% OF NET TAKE-HOME'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Annual Salary Savings & Investments'),
      formatNum(yearlySalarySaved),
      formatPct(
        yearlyNetSalary > 0 ? (yearlySalarySaved / yearlyNetSalary) * 100 : 0
      ),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Annual Bonus Savings & Investments'),
      formatNum(yearlyBonusSaved),
      formatPct(
        yearlyNetBonus > 0 ? (yearlyBonusSaved / yearlyNetBonus) * 100 : 0
      ),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv(
        isStockLiquidatable
          ? 'Annual Liquidatable Stock (Net)'
          : 'Annual Stock (Not Liquidatable - Excluded from Saved & Net Worth)'
      ),
      formatNum(liquidStockSaved),
      formatPct(
        yearlyNetTotal > 0 ? (liquidStockSaved / yearlyNetTotal) * 100 : 0
      ),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Total Combined Annual Savings & Investments'),
      formatNum(totalYearlySaved),
      formatPct(totalSavingsRate),
    ].join(',')
  );
  lines.push(
    [
      escapeCsv('Total Year Net Worth Added (Saved + Unallocated Leftover)'),
      formatNum(totalYearlyNetWorth),
      formatPct(
        yearlyNetTotal > 0 ? (totalYearlyNetWorth / yearlyNetTotal) * 100 : 0
      ),
    ].join(',')
  );

  return lines.join('\r\n');
}

/**
 * Generates comprehensive multi-year CSV containing all years.
 */
export function generateAllYearsCsv(plans) {
  const planList = Object.values(plans).sort(
    (a, b) => (Number(a.year) || 0) - (Number(b.year) || 0)
  );

  const lines = [];

  // Multi-Year Overview Table
  lines.push(escapeCsv('=== MULTI-YEAR BUDGET OVERVIEW & COMPARISON ==='));
  lines.push(
    [
      escapeCsv('Year'),
      escapeCsv('Tracked Months'),
      escapeCsv('Filing Status'),
      escapeCsv('Stock Liquidatable'),
      escapeCsv('Gross Total ($)'),
      escapeCsv('Gross Salary ($)'),
      escapeCsv('Gross Bonus ($)'),
      escapeCsv('Gross Stock ($)'),
      escapeCsv('Total Taxes ($)'),
      escapeCsv('Effective Tax Rate'),
      escapeCsv('Net Take-Home ($)'),
      escapeCsv('Net Salary ($)'),
      escapeCsv('Net Bonus ($)'),
      escapeCsv('Net Stock ($)'),
      escapeCsv('Annual Salary Budgeted ($)'),
      escapeCsv('Annual Bonus Budgeted ($)'),
      escapeCsv('Total Annual Savings ($)'),
      escapeCsv('Total Year Net Worth Added ($)'),
      escapeCsv('Savings Rate %'),
    ].join(',')
  );

  planList.forEach((plan) => {
    const breakdown = calculateYearPlanBreakdown(plan);
    const trackedMonths = breakdown.trackedMonths;
    const yearlyNetSalary = breakdown.yearly.netSalary;
    const yearlyNetBonus = breakdown.yearly.netBonus;
    const yearlyNetStock = breakdown.yearly.netStock;
    const isStockLiquidatable = breakdown.yearly.stockLiquidatable !== false;
    const yearlyNetTotal = breakdown.yearly.netTotalTakeHome;

    const bonusCategories = plan.bonusCategories || [];

    const totalSalaryBudgetedYearly = getYearlySalarySpent(plan);

    const totalBonusBudgeted = bonusCategories.reduce(
      (sum, c) => sum + (Number(c.yearlyAmount) || 0),
      0
    );

    const yearlySalarySaved = getYearlySalarySaved(plan);

    const yearlyBonusSaved = bonusCategories
      .filter(isSavedCategory)
      .reduce((sum, c) => sum + (Number(c.yearlyAmount) || 0), 0);

    const salaryLeftoverYearly = Math.max(
      0,
      yearlyNetSalary - getYearlySalaryAllocated(plan, breakdown.byPeriodId)
    );
    const bonusLeftover = Math.max(0, yearlyNetBonus - totalBonusBudgeted);

    const liquidStockSaved = yearlyNetStock;
    const totalYearlySaved =
      yearlySalarySaved + yearlyBonusSaved + liquidStockSaved;
    const totalYearlyNetWorth =
      totalYearlySaved + salaryLeftoverYearly + bonusLeftover;
    const totalSavingsRate =
      yearlyNetTotal > 0 ? (totalYearlySaved / yearlyNetTotal) * 100 : 0;

    const stockStatusLabel = breakdown.yearly.hasUnliquidatedStock
      ? breakdown.yearly.hasLiquidatableStock
        ? 'Mixed'
        : 'No (Current Price)'
      : isStockLiquidatable
        ? 'Yes'
        : 'No (Current Price)';

    lines.push(
      [
        escapeCsv(plan.year || 'Unknown'),
        escapeCsv(`${trackedMonths} (${getTrackedRangeLabel(plan)})`),
        escapeCsv(breakdown.filingStatus === 'married' ? 'Married' : 'Single'),
        escapeCsv(stockStatusLabel),
        formatNum(breakdown.yearly.grossTotal),
        formatNum(breakdown.yearly.grossSalary),
        formatNum(breakdown.yearly.grossBonus),
        formatNum(breakdown.yearly.grossStock),
        formatNum(breakdown.yearly.taxes.totalTax),
        formatPct(breakdown.yearly.taxes.effectiveTaxRate),
        formatNum(breakdown.yearly.netTotalTakeHome),
        formatNum(breakdown.yearly.netSalary),
        formatNum(breakdown.yearly.netBonus),
        formatNum(breakdown.yearly.netStock),
        formatNum(totalSalaryBudgetedYearly),
        formatNum(totalBonusBudgeted),
        formatNum(totalYearlySaved),
        formatNum(totalYearlyNetWorth),
        formatPct(totalSavingsRate),
      ].join(',')
    );
  });

  lines.push('');
  lines.push(escapeCsv('=== ALL YEARS - ITEMIZED BUDGET LINE ITEMS ==='));
  lines.push(
    [
      escapeCsv('Year'),
      escapeCsv('Budget Section'),
      escapeCsv('Category / Item'),
      escapeCsv('Monthly Amount ($)'),
      escapeCsv('Annual Amount ($)'),
      escapeCsv('% Allocation'),
      escapeCsv('Locked'),
    ].join(',')
  );

  planList.forEach((plan) => {
    const breakdown = calculateYearPlanBreakdown(plan);
    const fallbackMonthlyNet = breakdown.monthly.netSalaryTakeHome;
    const yearlyNetBonus = breakdown.yearly.netBonus;
    const yr = plan.year || 'Unknown';

    sortPeriods(plan.periods || []).forEach((period) => {
      const months = periodLength(period);
      const periodNetMo =
        breakdown.byPeriodId[period.id]?.monthlyNetSalary ?? fallbackMonthlyNet;
      (period.categories || []).forEach((c) => {
        const monthlyAmt = Number(c.monthlyAmount) || 0;
        const pct = periodNetMo > 0 ? (monthlyAmt / periodNetMo) * 100 : 0;
        lines.push(
          [
            escapeCsv(yr),
            escapeCsv(
              `Salary: ${period.name || 'Unnamed'} (${formatPeriodRange(period)})`
            ),
            escapeCsv(c.name || 'Unnamed'),
            formatCategoryNum(monthlyAmt),
            formatCategoryNum(monthlyAmt * months),
            formatPct(pct),
            escapeCsv(c.locked ? 'Yes' : 'No'),
          ].join(',')
        );
      });
    });

    (plan.bonusCategories || []).forEach((c) => {
      const yearlyAmt = Number(c.yearlyAmount) || 0;
      const pct = yearlyNetBonus > 0 ? (yearlyAmt / yearlyNetBonus) * 100 : 0;
      lines.push(
        [
          escapeCsv(yr),
          escapeCsv('Bonus Allocation'),
          escapeCsv(c.name || 'Unnamed'),
          escapeCsv('-'),
          formatCategoryNum(yearlyAmt),
          formatPct(pct),
          escapeCsv(c.locked ? 'Yes' : 'No'),
        ].join(',')
      );
    });
  });

  return lines.join('\r\n');
}

/**
 * Triggers a browser download of a CSV file.
 */
export function downloadCsv(filename, csvContent) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
