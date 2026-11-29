// Federal & Washington State Tax Calculator (2025/2026 Tax Rules)

const STANDARD_DEDUCTION = {
  single: 15000,
  married: 30000,
};

const FEDERAL_BRACKETS = {
  single: [
    { min: 0, max: 11925, rate: 0.10 },
    { min: 11925, max: 48475, rate: 0.12 },
    { min: 48475, max: 103350, rate: 0.22 },
    { min: 103350, max: 197300, rate: 0.24 },
    { min: 197300, max: 250525, rate: 0.32 },
    { min: 250525, max: 626350, rate: 0.35 },
    { min: 626350, max: Infinity, rate: 0.37 },
  ],
  married: [
    { min: 0, max: 23850, rate: 0.10 },
    { min: 23850, max: 96950, rate: 0.12 },
    { min: 96950, max: 206700, rate: 0.22 },
    { min: 206700, max: 394600, rate: 0.24 },
    { min: 394600, max: 501050, rate: 0.32 },
    { min: 501050, max: 751600, rate: 0.35 },
    { min: 751600, max: Infinity, rate: 0.37 },
  ],
};

const SS_WAGE_CAP = 176100;
const SS_RATE = 0.062;
const MEDICARE_RATE = 0.0145;
const ADDL_MEDICARE_RATE = 0.009;
const ADDL_MEDICARE_THRESHOLD = {
  single: 200000,
  married: 250000,
};

// Washington State Payroll Taxes (0% State Income Tax)
const WA_CARES_LTC_RATE = 0.0058; // 0.58% uncapped on gross wages
const WA_PFML_EMPLOYEE_RATE = 0.00528; // ~0.528% employee portion (capped at SS wage cap)

export function computeTaxesForGross(grossIncome, filingStatus = 'single') {
  const gross = Math.max(0, Number(grossIncome) || 0);
  const status = filingStatus === 'married' ? 'married' : 'single';

  const standardDeduction = STANDARD_DEDUCTION[status];
  const taxableIncome = Math.max(0, gross - standardDeduction);

  // Progressive Federal Income Tax
  let federalIncomeTax = 0;
  let marginalRate = 0.10;
  for (const bracket of FEDERAL_BRACKETS[status]) {
    if (taxableIncome > bracket.min) {
      const taxableInBracket = Math.min(taxableIncome, bracket.max) - bracket.min;
      federalIncomeTax += taxableInBracket * bracket.rate;
      marginalRate = bracket.rate;
    }
  }

  // FICA Taxes
  const socialSecurityTax = Math.min(gross, SS_WAGE_CAP) * SS_RATE;
  const baseMedicareTax = gross * MEDICARE_RATE;
  const addlMedicareTax =
    Math.max(0, gross - ADDL_MEDICARE_THRESHOLD[status]) * ADDL_MEDICARE_RATE;
  const medicareTax = baseMedicareTax + addlMedicareTax;
  const totalFicaTax = socialSecurityTax + medicareTax;

  // Washington State Taxes
  const waStateIncomeTax = 0; // WA has 0% state income tax
  const waPfmlTax = Math.min(gross, SS_WAGE_CAP) * WA_PFML_EMPLOYEE_RATE;
  const waCaresTax = gross * WA_CARES_LTC_RATE;
  const totalWaTax = waStateIncomeTax + waPfmlTax + waCaresTax;

  const totalTax = federalIncomeTax + totalFicaTax + totalWaTax;
  const netPay = Math.max(0, gross - totalTax);
  const effectiveTaxRate = gross > 0 ? (totalTax / gross) * 100 : 0;

  return {
    gross,
    taxableIncome,
    standardDeduction,
    federalIncomeTax,
    socialSecurityTax,
    medicareTax,
    totalFicaTax,
    waStateIncomeTax,
    waPfmlTax,
    waCaresTax,
    totalWaTax,
    totalTax,
    netPay,
    effectiveTaxRate,
    marginalRate: marginalRate * 100,
  };
}

export function calculateCompensationBreakdown({
  salary = 0,
  bonus = 0,
  stockOptions = 0,
  stockLiquidatable = true,
  filingStatus = 'single',
} = {}, trackedMonths = 12) {
  // Number of months of the calendar year being tracked (salary is prorated)
  const parsedMonths = Number(trackedMonths);
  const months = Math.min(
    12,
    Math.max(0, Number.isFinite(parsedMonths) ? parsedMonths : 12)
  );
  const annualSalaryRate = Math.max(0, Number(salary) || 0);
  const cleanSalary = (annualSalaryRate * months) / 12;
  const cleanBonus = Math.max(0, Number(bonus) || 0);
  const cleanStock = Math.max(0, Number(stockOptions) || 0);
  const isStockLiquidatable = stockLiquidatable !== false;
  const effectiveLiquidStock = isStockLiquidatable ? cleanStock : 0;
  const totalGrossYearly = cleanSalary + cleanBonus + effectiveLiquidStock;
  const totalGrossWithAllStock = cleanSalary + cleanBonus + cleanStock;

  // 1. Base Salary Only (used for Monthly View take-home pay)
  const salaryOnlyTaxes = computeTaxesForGross(cleanSalary, filingStatus);
  const perMonth = (value) => (months > 0 ? value / months : 0);
  const monthlySalaryGross = perMonth(cleanSalary);
  const monthlySalaryTax = perMonth(salaryOnlyTaxes.totalTax);
  const monthlySalaryNet = perMonth(salaryOnlyTaxes.netPay);

  // 2. Salary + Bonus (to isolate bonus vs stock net impact)
  const salaryPlusBonusTaxes = computeTaxesForGross(
    cleanSalary + cleanBonus,
    filingStatus
  );

  // 3. Full Yearly Compensation (Salary + Bonus + Liquidatable Stock)
  const yearlyTotalTaxes = computeTaxesForGross(totalGrossYearly, filingStatus);

  // 4. Hypothetical taxes if all stock were liquidatable (for reference)
  const allStockTaxes = computeTaxesForGross(
    totalGrossWithAllStock,
    filingStatus
  );

  const bonusNetYearly = Math.max(
    0,
    salaryPlusBonusTaxes.netPay - salaryOnlyTaxes.netPay
  );
  const potentialStockNetYearly = Math.max(
    0,
    allStockTaxes.netPay - salaryPlusBonusTaxes.netPay
  );
  const stockNetYearly = isStockLiquidatable ? potentialStockNetYearly : 0;

  return {
    inputs: {
      salary: cleanSalary,
      bonus: cleanBonus,
      stockOptions: cleanStock,
      stockLiquidatable: isStockLiquidatable,
      filingStatus,
      annualSalaryRate,
      trackedMonths: months,
    },
    monthly: {
      grossSalary: monthlySalaryGross,
      totalTax: monthlySalaryTax,
      netSalaryTakeHome: monthlySalaryNet,
      federalIncomeTax: perMonth(salaryOnlyTaxes.federalIncomeTax),
      ficaTax: perMonth(salaryOnlyTaxes.totalFicaTax),
      waTax: perMonth(salaryOnlyTaxes.totalWaTax),
      effectiveTaxRate: salaryOnlyTaxes.effectiveTaxRate,
    },
    yearly: {
      trackedMonths: months,
      annualSalaryRate,
      grossTotal: totalGrossYearly,
      grossTotalWithUnliquidatedStock: totalGrossWithAllStock,
      grossSalary: cleanSalary,
      grossBonus: cleanBonus,
      grossStock: cleanStock,
      stockLiquidatable: isStockLiquidatable,
      unliquidatedStockCurrentPrice: isStockLiquidatable ? 0 : cleanStock,
      potentialNetStock: potentialStockNetYearly,
      netTotalTakeHome: yearlyTotalTaxes.netPay,
      netSalary: salaryOnlyTaxes.netPay,
      netBonus: bonusNetYearly,
      netStock: stockNetYearly,
      taxes: yearlyTotalTaxes,
      salaryOnlyTaxes,
    },
  };
}

/**
 * Computes full calendar-year and per-period compensation & tax breakdowns for
 * a year plan whose periods each carry their own compensation
 * ({ salary, bonus, stockOptions, stockLiquidatable, bonusStockProrated }).
 */
export function calculateYearPlanBreakdown(plan = {}) {
  const filingStatus =
    plan?.filingStatus === 'married' ||
    plan?.compensation?.filingStatus === 'married'
      ? 'married'
      : 'single';

  const rawPeriods =
    Array.isArray(plan?.periods) && plan.periods.length > 0
      ? plan.periods
      : [
          {
            id: 'default',
            startMonth: 1,
            endMonth: 12,
            compensation: plan?.compensation || {},
          },
        ];

  let trackedMonths = 0;
  let yearlyGrossSalary = 0;
  let yearlyGrossBonus = 0;
  let yearlyGrossLiquidStock = 0;
  let yearlyGrossUnliquidatedStock = 0;

  const periodGrossList = rawPeriods.map((p) => {
    const start = Math.min(12, Math.max(1, Math.round(Number(p.startMonth) || 1)));
    const end = Math.min(12, Math.max(start, Math.round(Number(p.endMonth) || 12)));
    const months = Math.max(0, end - start + 1);
    const comp = p.compensation || plan?.compensation || {};

    const annualSalaryRate = Math.max(0, Number(comp.salary) || 0);
    const bonusInput = Math.max(0, Number(comp.bonus) || 0);
    const stockInput = Math.max(0, Number(comp.stockOptions) || 0);
    const stockLiquidatable = comp.stockLiquidatable !== false;
    const bonusStockProrated = comp.bonusStockProrated !== false;
    const bsFactor = bonusStockProrated ? months / 12 : 1;

    const grossSalary = (annualSalaryRate * months) / 12;
    const grossBonus = bonusInput * bsFactor;
    const grossStock = stockInput * bsFactor;
    const liquidStockGross = stockLiquidatable ? grossStock : 0;
    const unliquidatedStockGross = stockLiquidatable ? 0 : grossStock;

    trackedMonths += months;
    yearlyGrossSalary += grossSalary;
    yearlyGrossBonus += grossBonus;
    yearlyGrossLiquidStock += liquidStockGross;
    yearlyGrossUnliquidatedStock += unliquidatedStockGross;

    return {
      periodId: p.id,
      months,
      annualSalaryRate,
      bonusInput,
      stockInput,
      stockLiquidatable,
      bonusStockProrated,
      grossSalary,
      grossBonus,
      grossStock,
      liquidStockGross,
      unliquidatedStockGross,
    };
  });

  trackedMonths = Math.min(12, trackedMonths);
  const yearlyGrossStock = yearlyGrossLiquidStock + yearlyGrossUnliquidatedStock;
  const totalGrossYearly =
    yearlyGrossSalary + yearlyGrossBonus + yearlyGrossLiquidStock;
  const totalGrossWithAllStock =
    yearlyGrossSalary + yearlyGrossBonus + yearlyGrossStock;

  const salaryOnlyTaxes = computeTaxesForGross(yearlyGrossSalary, filingStatus);
  const salaryPlusBonusTaxes = computeTaxesForGross(
    yearlyGrossSalary + yearlyGrossBonus,
    filingStatus
  );
  const yearlyTotalTaxes = computeTaxesForGross(totalGrossYearly, filingStatus);
  const allStockTaxes = computeTaxesForGross(
    totalGrossWithAllStock,
    filingStatus
  );

  const yearlyNetSalary = salaryOnlyTaxes.netPay;
  const yearlyNetBonus = Math.max(
    0,
    salaryPlusBonusTaxes.netPay - salaryOnlyTaxes.netPay
  );
  const yearlyNetStock = Math.max(
    0,
    yearlyTotalTaxes.netPay - salaryPlusBonusTaxes.netPay
  );
  const potentialNetStock = Math.max(
    0,
    allStockTaxes.netPay - salaryPlusBonusTaxes.netPay
  );
  const yearlyNetTotal = yearlyTotalTaxes.netPay;

  const salaryNetRatio =
    yearlyGrossSalary > 0 ? yearlyNetSalary / yearlyGrossSalary : 0;
  const bonusNetRatio =
    yearlyGrossBonus > 0 ? yearlyNetBonus / yearlyGrossBonus : 0;
  const liquidStockNetRatio =
    yearlyGrossLiquidStock > 0 ? yearlyNetStock / yearlyGrossLiquidStock : 0;

  const byPeriodId = {};
  const periods = periodGrossList.map((pg) => {
    const netSalary = pg.grossSalary * salaryNetRatio;
    const monthlyGrossSalary = pg.months > 0 ? pg.grossSalary / pg.months : 0;
    const monthlyNetSalary = pg.months > 0 ? netSalary / pg.months : 0;
    const monthlySalaryTax = Math.max(0, monthlyGrossSalary - monthlyNetSalary);
    const netBonus = pg.grossBonus * bonusNetRatio;
    const netStock = pg.liquidStockGross * liquidStockNetRatio;
    const grossTotal = pg.grossSalary + pg.grossBonus + pg.liquidStockGross;
    const netTotalTakeHome = netSalary + netBonus + netStock;

    const entry = {
      ...pg,
      grossTotal,
      monthlyGrossSalary,
      monthlySalaryTax,
      monthlyNetSalary,
      netSalary,
      netBonus,
      netStock,
      netTotalTakeHome,
    };
    if (pg.periodId) byPeriodId[pg.periodId] = entry;
    return entry;
  });

  const perMonthAvg = (val) => (trackedMonths > 0 ? val / trackedMonths : 0);
  const allPeriodsLiquidatable =
    yearlyGrossUnliquidatedStock === 0 &&
    periodGrossList.every((pg) => pg.stockLiquidatable);

  return {
    filingStatus,
    trackedMonths,
    periods,
    byPeriodId,
    monthly: {
      grossSalary: perMonthAvg(yearlyGrossSalary),
      totalTax: perMonthAvg(salaryOnlyTaxes.totalTax),
      netSalaryTakeHome: perMonthAvg(yearlyNetSalary),
      federalIncomeTax: perMonthAvg(salaryOnlyTaxes.federalIncomeTax),
      ficaTax: perMonthAvg(salaryOnlyTaxes.totalFicaTax),
      waTax: perMonthAvg(salaryOnlyTaxes.totalWaTax),
      effectiveTaxRate: salaryOnlyTaxes.effectiveTaxRate,
    },
    yearly: {
      trackedMonths,
      grossTotal: totalGrossYearly,
      grossTotalWithUnliquidatedStock: totalGrossWithAllStock,
      grossSalary: yearlyGrossSalary,
      grossBonus: yearlyGrossBonus,
      grossStock: yearlyGrossStock,
      grossLiquidStock: yearlyGrossLiquidStock,
      stockLiquidatable: allPeriodsLiquidatable,
      hasLiquidatableStock: yearlyGrossLiquidStock > 0,
      hasUnliquidatedStock: yearlyGrossUnliquidatedStock > 0,
      unliquidatedStockCurrentPrice: yearlyGrossUnliquidatedStock,
      potentialNetStock,
      netTotalTakeHome: yearlyNetTotal,
      netSalary: yearlyNetSalary,
      netBonus: yearlyNetBonus,
      netStock: yearlyNetStock,
      taxes: yearlyTotalTaxes,
      salaryOnlyTaxes,
    },
  };
}
