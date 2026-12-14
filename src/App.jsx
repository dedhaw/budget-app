import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  RotateCcw,
  Undo2,
  Redo2,
  Trash2,
  ChevronDown,
  ChevronUp,
  Lock,
  Unlock,
  Download,
  FileSpreadsheet,
  HardDrive,
  Copy,
  Check,
  Scissors,
  Calendar,
  Wallet,
  PlusCircle,
} from 'lucide-react';
import {
  calculateCompensationBreakdown,
  calculateYearPlanBreakdown,
} from './utils/taxCalculator.js';
import {
  CATEGORY_COLOR_PALETTE,
  buildRecommendedCategoriesFromMonthlyNet,
  buildRecommendedBonusCategoriesFromNetBonus,
  createDefaultYearPlan,
} from './utils/defaultBudget.js';
import {
  generateYearPlanCsv,
  generateAllYearsCsv,
  downloadCsv,
} from './utils/csvExport.js';
import {
  MONTH_SHORT,
  isSavedCategory,
  getTrackedMonths,
  getTrackedRangeLabel,
  getUntrackedMonths,
  getAvailableRange,
  findFirstGap,
  splitPeriod,
  formatPeriodRange,
  normalizePeriods,
  normalizePeriodCompensation,
  getYearlySalarySpent,
  getYearlySalaryAllocated,
  getYearlySalarySaved,
  aggregatePlanCategories,
  migratePlanToPeriods,
  periodLength,
  periodMonthlySpent,
  sortPeriods,
  createPeriod,
  createFullYearPeriod,
  generatePeriodId,
} from './utils/periods.js';
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPE_COLORS,
  createAccount,
  normalizeAccounts,
  totalBalance,
  generateAccountId,
} from './utils/accounts.js';
import {
  SPEND_ENTRIES_STORAGE_KEY,
  normalizeSpendEntries,
} from './utils/spendTracker.js';
import SpendTrackerPage from './components/SpendTrackerPage.jsx';

const VALID_MAIN_VIEWS = ['planner', 'multi-year', 'accounts', 'spend-tracker'];

function getInitialMainView() {
  if (typeof window === 'undefined') return 'planner';
  const hashView = window.location.hash.replace(/^#\/?/, '').trim();
  if (VALID_MAIN_VIEWS.includes(hashView)) return hashView;
  const params = new URLSearchParams(window.location.search);
  const queryView = (params.get('view') || '').trim();
  if (VALID_MAIN_VIEWS.includes(queryView)) return queryView;
  return 'planner';
}

const STORAGE_KEY = 'wa_budget_yearly_plans_v1';
const ACCOUNTS_STORAGE_KEY = 'wa_budget_accounts_v1';
const PERIOD_PALETTE = [
  '#2563eb', // blue-600
  '#7c3aed', // violet-600
  '#0d9488', // teal-600
  '#ea580c', // orange-600
  '#db2777', // pink-600
  '#4f46e5', // indigo-600
];

function roundCents(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatMoney(value) {
  const num = Math.max(0, Math.round(Number(value) || 0));
  return num.toLocaleString('en-US');
}

function formatMoneyWithCents(value) {
  const num = Math.max(0, roundCents(value));
  const hasCents = !Number.isInteger(num);
  return num.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  });
}

/**
 * Rebalances a category list so the total never exceeds maxTotal.
 * Locked categories (c.locked === true) are preserved and never scaled down.
 */
function rebalanceCategories(list, targetId, requestedAmount, maxTotal, key) {
  const cap = Math.max(0, Number(maxTotal) || 0);

  const lockedOtherSum = list.reduce(
    (sum, c) =>
      c.id !== targetId && c.locked
        ? sum + Math.max(0, Number(c[key]) || 0)
        : sum,
    0
  );
  const unlockedOtherSum = list.reduce(
    (sum, c) =>
      c.id !== targetId && !c.locked
        ? sum + Math.max(0, Number(c[key]) || 0)
        : sum,
    0
  );

  const maxAvailableForTarget = Math.max(0, cap - lockedOtherSum);
  const clampedTarget = Math.max(
    0,
    Math.min(maxAvailableForTarget, Math.max(0, Number(requestedAmount) || 0))
  );

  // If there is enough leftover room, only update the target category
  if (clampedTarget + lockedOtherSum + unlockedOtherSum <= cap) {
    return list.map((c) =>
      c.id === targetId ? { ...c, [key]: clampedTarget } : c
    );
  }

  // Otherwise, scale down only the unlocked other categories so total === cap
  const remainingForUnlocked = Math.max(
    0,
    cap - lockedOtherSum - clampedTarget
  );
  return list.map((c) => {
    if (c.id === targetId) {
      return { ...c, [key]: clampedTarget };
    }
    if (c.locked) {
      return c;
    }
    const currentVal = Math.max(0, Number(c[key]) || 0);
    const scaledVal =
      unlockedOtherSum > 0
        ? (currentVal * remainingForUnlocked) / unlockedOtherSum
        : 0;
    return { ...c, [key]: Math.max(0, scaledVal) };
  });
}

function EditableNumberInput({
  value,
  onChange,
  prefix,
  suffix,
  placeholder = '0',
  className = '',
  step = 'any',
  disabled = false,
  formatCents = false,
}) {
  const safeValue = Math.max(0, Number(value) || 0);
  const formatDisplay = (num) => {
    if (num === 0) return '0';
    if (!formatCents) return String(num);
    const rounded = roundCents(num);
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  };
  const displayValue = formatDisplay(safeValue);
  const [localStr, setLocalStr] = useState(displayValue);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setLocalStr(safeValue === 0 || safeValue ? displayValue : '');
    }
  }, [safeValue, displayValue, isFocused]);

  const handleChange = (e) => {
    if (disabled) return;
    const raw = e.target.value.replace(/-/g, '');
    if (raw === '') {
      setLocalStr('');
      onChange(0);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isNaN(parsed)) {
      const clamped = Math.max(0, parsed);
      setLocalStr(parsed < 0 ? String(clamped) : raw);
      onChange(clamped);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === '-') {
      e.preventDefault();
    }
  };

  return (
    <div className={`relative flex items-center ${className}`}>
      {prefix && (
        <span className="absolute left-3 text-slate-400 font-medium select-none pointer-events-none">
          {prefix}
        </span>
      )}
      <input
        type="number"
        min="0"
        step={step}
        disabled={disabled}
        value={isFocused ? localStr : displayValue}
        placeholder={placeholder}
        onFocus={() => {
          setIsFocused(true);
          setLocalStr(safeValue === 0 ? '' : displayValue);
        }}
        onBlur={() => {
          setIsFocused(false);
        }}
        onKeyDown={handleKeyDown}
        onChange={handleChange}
        className={`w-full border rounded-xl py-2 font-semibold focus:outline-none transition ${
          disabled
            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
            : 'bg-white border-slate-300 text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20'
        } ${prefix ? 'pl-7' : 'pl-3'} ${suffix ? 'pr-8' : 'pr-3'}`}
      />
      {suffix && (
        <span className="absolute right-3 text-slate-400 text-sm font-medium select-none pointer-events-none">
          {suffix}
        </span>
      )}
    </div>
  );
}

function BudgetPieChart({ items, totalBase }) {
  const slices = useMemo(() => {
    if (totalBase <= 0) return [];
    const mapped = items
      .map((item) => {
        const amt = Number(item.amount) || 0;
        const pct = Math.max(0, (amt / totalBase) * 100);
        return {
          id: item.id,
          name: item.name,
          color: item.color,
          amount: amt,
          pct,
        };
      })
      .filter((s) => s.pct > 0);

    const totalPct = mapped.reduce((sum, i) => sum + i.pct, 0);
    if (totalPct < 100) {
      mapped.push({
        id: 'unallocated',
        name: 'Leftover',
        color: '#e2e8f0',
        amount: totalBase * ((100 - totalPct) / 100),
        pct: 100 - totalPct,
      });
    }
    return mapped;
  }, [items, totalBase]);

  if (totalBase <= 0) {
    return (
      <div className="text-center py-6 text-sm text-slate-400">
        Enter an amount above $0 to see the chart
      </div>
    );
  }

  const totalSlicePct = slices.reduce((s, i) => s + i.pct, 0) || 100;
  let cumulativeAngle = 0;

  const getCoordinatesForAngle = (angleInDegrees) => {
    const radians = ((angleInDegrees - 90) * Math.PI) / 180.0;
    return {
      x: 100 + 85 * Math.cos(radians),
      y: 100 + 85 * Math.sin(radians),
    };
  };

  return (
    <div className="flex flex-col sm:flex-row items-center justify-center gap-8 py-2">
      <svg viewBox="0 0 200 200" className="w-48 h-48 shrink-0">
        {slices.map((slice) => {
          const sliceAngle = (slice.pct / totalSlicePct) * 360;
          if (sliceAngle >= 359.9) {
            return (
              <circle
                key={slice.id}
                cx="100"
                cy="100"
                r="85"
                fill={slice.color}
              />
            );
          }
          const startAngle = cumulativeAngle;
          const endAngle = cumulativeAngle + sliceAngle;
          cumulativeAngle = endAngle;

          const start = getCoordinatesForAngle(endAngle);
          const end = getCoordinatesForAngle(startAngle);
          const largeArcFlag = sliceAngle > 180 ? 1 : 0;

          const pathData = [
            `M 100 100`,
            `L ${start.x} ${start.y}`,
            `A 85 85 0 ${largeArcFlag} 0 ${end.x} ${end.y}`,
            `Z`,
          ].join(' ');

          return (
            <path
              key={slice.id}
              d={pathData}
              fill={slice.color}
              stroke="#ffffff"
              strokeWidth="2"
            >
              <title>{`${slice.name}: ${slice.pct.toFixed(1)}%`}</title>
            </path>
          );
        })}
      </svg>

      <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
        {slices.map((slice) => (
          <div key={slice.id} className="flex items-center gap-2">
            <span
              className="w-3.5 h-3.5 rounded-full shrink-0"
              style={{ backgroundColor: slice.color }}
            />
            <span className="text-slate-700 font-medium">{slice.name}</span>
            <span className="font-bold text-slate-900">
              {slice.pct.toFixed(0)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function migrateLegacyCategoryList(categories, monthlyNet) {
  let list = (categories || []).filter((c) => c.id !== 'transportation-car');

  const hasTransport = list.some(
    (c) =>
      c.id === 'transportation' ||
      (c.name || '').toLowerCase() === 'transportation'
  );
  const hasCarPayments = list.some(
    (c) =>
      c.id === 'car-payments' ||
      (c.name || '').toLowerCase() === 'car payments'
  );

  if (!hasTransport) {
    list = [...list];
    list.splice(2, 0, {
      id: 'transportation',
      name: 'Transportation',
      recommendedPercent: 5,
      color: '#06b6d4',
      isDefault: true,
      monthlyAmount: Math.round((monthlyNet * 5) / 100),
    });
  }

  if (!hasCarPayments) {
    list = [...list];
    list.splice(3, 0, {
      id: 'car-payments',
      name: 'Car Payments',
      recommendedPercent: 8,
      color: '#f97316',
      isDefault: true,
      monthlyAmount: Math.round((monthlyNet * 8) / 100),
    });
  }

  return list;
}

function migratePlans(parsed) {
  if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
    const migrated = {};
    for (const key of Object.keys(parsed)) {
      if (key === 'accounts' || key === 'spendEntries') continue;
      const rawPlan = parsed[key];
      const isLegacyPlan = rawPlan && Array.isArray(rawPlan.categories);
      const isPeriodPlan = rawPlan && Array.isArray(rawPlan.periods);
      if (isLegacyPlan || isPeriodPlan) {
        const id = rawPlan.id || `plan-${key}`;
        const yr = rawPlan.year || key;

        // Convert legacy single-budget plans into periods with per-period compensation
        const plan = migratePlanToPeriods({ ...rawPlan, id });
        const breakdown = calculateYearPlanBreakdown(plan);

        plan.periods = plan.periods.map((period) => {
          const periodNetMo =
            breakdown.byPeriodId[period.id]?.monthlyNetSalary ??
            breakdown.monthly.netSalaryTakeHome;
          return {
            ...period,
            compensation: normalizePeriodCompensation(
              period.compensation,
              rawPlan.compensation
            ),
            categories: migrateLegacyCategoryList(
              period.categories,
              periodNetMo
            ),
          };
        });

        if (
          !Array.isArray(plan.bonusCategories) ||
          plan.bonusCategories.length === 0
        ) {
          plan.bonusCategories = buildRecommendedBonusCategoriesFromNetBonus(
            breakdown.yearly.netBonus
          );
        }

        migrated[id] = {
          ...plan,
          id,
          year: String(yr),
          compensation: {
            ...plan.compensation,
            stockLiquidatable: plan.compensation?.stockLiquidatable !== false,
          },
          updatedAt: plan.updatedAt || Date.now(),
        };
      }
    }
    if (Object.keys(migrated).length > 0) {
      return migrated;
    }
  }
  return null;
}

export default function App() {
  const [plans, setPlansRaw] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const migrated = migratePlans(parsed);
        if (migrated) return migrated;
      }
    } catch (e) {
      console.error(e);
    }
    const defaultPlan = createDefaultYearPlan(2026);
    return {
      'plan-2026': {
        ...defaultPlan,
        id: 'plan-2026',
        year: '2026',
        updatedAt: Date.now(),
      },
    };
  });

  const [accounts, setAccountsRaw] = useState(() => {
    try {
      const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = normalizeAccounts(parsed);
        if (normalized.length > 0) return normalized;
      }
    } catch (e) {
      console.error(e);
    }
    return [];
  });

  const [spendEntries, setSpendEntriesRaw] = useState(() => {
    try {
      const raw = localStorage.getItem(SPEND_ENTRIES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = normalizeSpendEntries(parsed);
        if (normalized.length > 0) return normalized;
      }
    } catch (e) {
      console.error(e);
    }
    return [];
  });

  const [history, setHistory] = useState({ past: [], future: [] });
  const lastHistoryPushTimeRef = useRef(0);
  const stateRef = useRef({ plans, accounts, spendEntries });
  useEffect(() => {
    stateRef.current = { plans, accounts, spendEntries };
  }, [plans, accounts, spendEntries]);

  const setState = useCallback((updater, options = {}) => {
    const { recordHistory = true } = options;
    const prev = stateRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (next === prev) return;

    if (recordHistory) {
      const now = Date.now();
      const shouldCoalesce = now - lastHistoryPushTimeRef.current < 500;
      lastHistoryPushTimeRef.current = now;
      setHistory((h) => {
        if (shouldCoalesce && h.past.length > 0) {
          return { past: h.past, future: [] };
        }
        return {
          past: [...h.past.slice(-99), prev],
          future: [],
        };
      });
    }

    stateRef.current = next;
    setPlansRaw(next.plans);
    setAccountsRaw(next.accounts);
    setSpendEntriesRaw(next.spendEntries);
  }, []);

  const setPlans = useCallback(
    (updater, options = {}) => {
      setState((prev) => ({
        ...prev,
        plans: typeof updater === 'function' ? updater(prev.plans) : updater,
      }), options);
    },
    [setState]
  );

  const setAccounts = useCallback(
    (updater, options = {}) => {
      setState((prev) => ({
        ...prev,
        accounts: typeof updater === 'function' ? updater(prev.accounts) : updater,
      }), options);
    },
    [setState]
  );

  const setSpendEntries = useCallback(
    (updater, options = {}) => {
      setState((prev) => ({
        ...prev,
        spendEntries:
          typeof updater === 'function' ? updater(prev.spendEntries) : updater,
      }), options);
    },
    [setState]
  );

  const handleUndo = useCallback(() => {
    lastHistoryPushTimeRef.current = 0;
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      const newPast = h.past.slice(0, -1);
      const current = stateRef.current;
      stateRef.current = previous;
      setPlansRaw(previous.plans);
      setAccountsRaw(previous.accounts);
      setSpendEntriesRaw(previous.spendEntries);
      return {
        past: newPast,
        future: [current, ...h.future.slice(0, 99)],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    lastHistoryPushTimeRef.current = 0;
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      const newFuture = h.future.slice(1);
      const current = stateRef.current;
      stateRef.current = next;
      setPlansRaw(next.plans);
      setAccountsRaw(next.accounts);
      setSpendEntriesRaw(next.spendEntries);
      return {
        past: [...h.past.slice(-99), current],
        future: newFuture,
      };
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  const [storageStatus, setStorageStatus] = useState('checking'); // 'checking' | 'synced' | 'saving' | 'offline'
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef(null);
  const hasInitializedDiskRef = useRef(false);

  const sortedPlans = useMemo(
    () =>
      Object.values(plans).sort(
        (a, b) => (Number(a.year) || 0) - (Number(b.year) || 0)
      ),
    [plans]
  );

  const [activePlanId, setActivePlanId] = useState(
    () => sortedPlans[0]?.id || 'plan-2026'
  );
  const [lastEditedPlanId, setLastEditedPlanId] = useState(
    () => sortedPlans[0]?.id || 'plan-2026'
  );
  const [syncFeedback, setSyncFeedback] = useState(null); // 'salary' | 'bonus' | null
  const [activePeriodId, setActivePeriodId] = useState(null);
  const [splitAtMonth, setSplitAtMonth] = useState(null);
  const [activeMainView, setActiveMainView] = useState(getInitialMainView); // 'planner' | 'multi-year' | 'accounts' | 'spend-tracker'

  useEffect(() => {
    const onHashChange = () => {
      const hashView = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_MAIN_VIEWS.includes(hashView)) {
        setActiveMainView(hashView);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [activeTab, setActiveTab] = useState('monthly'); // 'monthly' | 'yearly'
  const [rangeStartPlanId, setRangeStartPlanId] = useState('');
  const [rangeEndPlanId, setRangeEndPlanId] = useState('');
  const [showTaxDetails, setShowTaxDetails] = useState(false);

  // Add category inputs (Salary budget)
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryPercent, setNewCategoryPercent] = useState('5');

  // Add category inputs (Bonus budget in Yearly View)
  const [newBonusCatName, setNewBonusCatName] = useState('');
  const [newBonusCatPercent, setNewBonusCatPercent] = useState('10');

  // Accounts view inputs
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState('checking');
  const [newAccountBalance, setNewAccountBalance] = useState('');
  const [accountAddAmount, setAccountAddAmount] = useState({}); // { [accountId]: string }
  const [showAccountForm, setShowAccountForm] = useState(false);

  // Close export dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setShowExportMenu(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Ensure activePlanId points to an existing plan
  useEffect(() => {
    if (!plans[activePlanId]) {
      const first = sortedPlans[0];
      if (first) setActivePlanId(first.id);
    }
  }, [plans, activePlanId, sortedPlans]);

  // Initial load: Fetch persistent data from local disk API
  useEffect(() => {
    let isMounted = true;
    async function loadFromDisk() {
      try {
        const res = await fetch('/api/budget');
        if (!res.ok) throw new Error('API request failed');
        const data = await res.json();

        if (data && data.exists === false) {
          // File does not exist yet on disk. Persist initial/localStorage data to data/budget-data.json
          await fetch('/api/budget', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...plans, accounts, spendEntries }),
          });
          if (isMounted) {
            hasInitializedDiskRef.current = true;
            setStorageStatus('synced');
          }
        } else if (data && typeof data === 'object') {
          const migrated = migratePlans(data);
          const diskAccounts = normalizeAccounts(data.accounts);
          const diskSpendEntries = normalizeSpendEntries(data.spendEntries);
          if (migrated && Object.keys(migrated).length > 0) {
            if (isMounted) {
              setState(
                (prev) => ({
                  ...prev,
                  plans: migrated,
                  accounts: diskAccounts.length > 0 ? diskAccounts : prev.accounts,
                  spendEntries:
                    diskSpendEntries.length > 0
                      ? diskSpendEntries
                      : prev.spendEntries,
                }),
                { recordHistory: false }
              );
              localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
              hasInitializedDiskRef.current = true;
              setStorageStatus('synced');
            }
          } else {
            if (isMounted) {
              if (diskAccounts.length > 0 || diskSpendEntries.length > 0) {
                setState(
                  (prev) => ({
                    ...prev,
                    accounts:
                      diskAccounts.length > 0 ? diskAccounts : prev.accounts,
                    spendEntries:
                      diskSpendEntries.length > 0
                        ? diskSpendEntries
                        : prev.spendEntries,
                  }),
                  { recordHistory: false }
                );
              }
              hasInitializedDiskRef.current = true;
              setStorageStatus('synced');
            }
          }
        }
      } catch (err) {
        console.warn('Could not connect to local disk API:', err);
        if (isMounted) {
          hasInitializedDiskRef.current = true;
          setStorageStatus('offline');
        }
      }
    }
    loadFromDisk();
    return () => {
      isMounted = false;
    };
  }, []);

  // Persist changes to localStorage immediately and debounced to local disk
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plans));
      localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
      localStorage.setItem(
        SPEND_ENTRIES_STORAGE_KEY,
        JSON.stringify(spendEntries)
      );
    } catch (e) {
      console.error(e);
    }

    if (!hasInitializedDiskRef.current) return;

    setStorageStatus('saving');
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/budget', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...plans, accounts, spendEntries }),
        });
        if (res.ok) {
          setStorageStatus('synced');
        } else {
          setStorageStatus('offline');
        }
      } catch (err) {
        console.warn('Failed to save to local disk:', err);
        setStorageStatus('offline');
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [plans, accounts, spendEntries]);

  const currentPlan = plans[activePlanId] || sortedPlans[0];
  const currentPeriods = useMemo(
    () => sortPeriods(currentPlan?.periods || []),
    [currentPlan]
  );
  const currentPeriod =
    currentPeriods.find((p) => p.id === activePeriodId) || currentPeriods[0];
  const trackedMonths = getTrackedMonths(currentPlan);

  const taxBreakdown = useMemo(() => {
    if (!currentPlan) return null;
    return calculateYearPlanBreakdown(currentPlan);
  }, [currentPlan]);

  if (!currentPlan || !currentPeriod || !taxBreakdown) return null;

  const activeCategories = currentPeriod.categories || [];
  const activePeriodMonths = periodLength(currentPeriod);
  const hasMultiplePeriods = currentPeriods.length > 1;
  const activePeriodIdx = Math.max(
    0,
    currentPeriods.findIndex((p) => p.id === currentPeriod.id)
  );
  const activePeriodColor =
    PERIOD_PALETTE[activePeriodIdx % PERIOD_PALETTE.length];
  const activePeriodComp = normalizePeriodCompensation(
    currentPeriod.compensation,
    currentPlan.compensation
  );
  const activePeriodTax =
    taxBreakdown.byPeriodId[currentPeriod.id] || taxBreakdown.periods[0];

  // Monthly net salary for the active period (used in Monthly View & sliders)
  const monthlyNetSalary =
    activePeriodTax?.monthlyNetSalary ??
    taxBreakdown.monthly.netSalaryTakeHome;
  const avgMonthlyNetSalary = taxBreakdown.monthly.netSalaryTakeHome;
  const yearlyNetSalary = taxBreakdown.yearly.netSalary;
  const yearlyNetBonus = taxBreakdown.yearly.netBonus;
  const yearlyNetStock = taxBreakdown.yearly.netStock;
  const grossStock = taxBreakdown.yearly.grossStock;
  const unliquidatedStockGross =
    taxBreakdown.yearly.unliquidatedStockCurrentPrice;
  const potentialNetStock = taxBreakdown.yearly.potentialNetStock;
  const isPeriodStockLiquidatable =
    activePeriodComp.stockLiquidatable !== false;
  const isBonusStockProrated = activePeriodComp.bonusStockProrated !== false;
  const isStockLiquidatable = taxBreakdown.yearly.stockLiquidatable !== false;
  const hasLiquidatableStock = Boolean(
    taxBreakdown.yearly.hasLiquidatableStock
  );
  const hasUnliquidatedStock = Boolean(
    taxBreakdown.yearly.hasUnliquidatedStock
  );
  const yearlyNetTotal = taxBreakdown.yearly.netTotalTakeHome;

  const isMonthly = activeTab === 'monthly';
  const isMultiYear = activeMainView === 'multi-year';
  const isAccounts = activeMainView === 'accounts';
  const isSpendTracker = activeMainView === 'spend-tracker';
  const isPlanner = !isMultiYear && !isAccounts && !isSpendTracker;
  // In the Yearly View, a single-period year is edited as period totals
  // (monthly x months in the period). Multi-period years are read-only there.
  const yearlyViewMultiplier = activePeriodMonths;
  const viewMultiplier = isMonthly ? 1 : yearlyViewMultiplier;
  const activeSalaryTakeHome = isMonthly ? monthlyNetSalary : yearlyNetSalary;

  const totalMonthlySpent = periodMonthlySpent(currentPeriod);
  const totalYearlySalarySpent = getYearlySalarySpent(currentPlan);
  const yearlySalaryAllocated = Math.min(
    yearlyNetSalary,
    getYearlySalaryAllocated(currentPlan, taxBreakdown.byPeriodId)
  );
  const yearlySalaryLeftover = Math.max(
    0,
    yearlyNetSalary - yearlySalaryAllocated
  );
  const activeSpent = isMonthly
    ? Math.min(monthlyNetSalary, totalMonthlySpent)
    : yearlySalaryAllocated;
  const activeLeftover = Math.max(0, activeSalaryTakeHome - activeSpent);
  const activeSpentPercent =
    activeSalaryTakeHome > 0
      ? Math.min(100, (activeSpent / activeSalaryTakeHome) * 100)
      : 0;

  const yearlySalarySaved = getYearlySalarySaved(currentPlan);
  const yearlySalarySavedPercent =
    yearlyNetSalary > 0
      ? Math.min(100, (yearlySalarySaved / yearlyNetSalary) * 100)
      : 0;

  // Bonus categories math (Yearly tab)
  const bonusCategories = currentPlan.bonusCategories || [];
  const rawBonusSpent = bonusCategories.reduce(
    (sum, c) => sum + (Number(c.yearlyAmount) || 0),
    0
  );
  const totalBonusSpent = Math.min(yearlyNetBonus, rawBonusSpent);
  const bonusLeftover = Math.max(0, yearlyNetBonus - totalBonusSpent);
  const bonusSpentPercent =
    yearlyNetBonus > 0
      ? Math.min(100, (totalBonusSpent / yearlyNetBonus) * 100)
      : 0;

  const yearlyBonusSaved = bonusCategories
    .filter(isSavedCategory)
    .reduce((sum, c) => sum + (Number(c.yearlyAmount) || 0), 0);
  const yearlyBonusSavedPercent =
    yearlyNetBonus > 0
      ? Math.min(100, (yearlyBonusSaved / yearlyNetBonus) * 100)
      : 0;

  // Combined Yearly Total (Tracked Salary + Bonus + Liquidatable Stock)
  // `yearlyNetStock` from calculateYearPlanBreakdown already includes only liquidatable stock
  const liquidStockIncluded = yearlyNetStock;
  const combinedTotalSaved =
    yearlySalarySaved + yearlyBonusSaved + liquidStockIncluded;
  const combinedSavedPercent =
    yearlyNetTotal > 0
      ? Math.min(100, (combinedTotalSaved / yearlyNetTotal) * 100)
      : 0;
  const combinedTotalAllocated =
    yearlySalaryAllocated + totalBonusSpent + liquidStockIncluded;
  const combinedNonSavingsSpent = Math.max(
    0,
    Math.max(0, yearlySalaryAllocated - yearlySalarySaved) +
      Math.max(0, totalBonusSpent - yearlyBonusSaved)
  );
  const combinedAllocatedPercent =
    yearlyNetTotal > 0
      ? Math.min(100, (combinedTotalAllocated / yearlyNetTotal) * 100)
      : 0;
  const combinedTotalLeftover = yearlySalaryLeftover + bonusLeftover;
  const combinedLeftoverPercent =
    yearlyNetTotal > 0
      ? Math.min(100, (combinedTotalLeftover / yearlyNetTotal) * 100)
      : 0;
  const combinedYearNetWorth = combinedTotalSaved + combinedTotalLeftover;
  const combinedNetWorthPercent =
    yearlyNetTotal > 0
      ? Math.min(100, (combinedYearNetWorth / yearlyNetTotal) * 100)
      : 0;

  const updateCurrentPlan = (updater) => {
    const targetId = currentPlan.id;
    const now = Date.now();
    setLastEditedPlanId(targetId);
    setPlans((prev) => ({
      ...prev,
      [targetId]: {
        ...updater(prev[targetId]),
        updatedAt: now,
      },
    }));
  };

  // Applies an updater to the active period's categories of the current plan
  const updateCurrentPeriod = (categoriesUpdater) => {
    const targetPeriodId = currentPeriod.id;
    updateCurrentPlan((plan) => ({
      ...plan,
      periods: (plan.periods || []).map((p) =>
        p.id === targetPeriodId
          ? { ...p, categories: categoriesUpdater(p.categories || [], plan) }
          : p
      ),
    }));
  };

  const handleYearChange = (planId, newYearStr) => {
    const cleanStr = String(newYearStr).replace(/-/g, '');
    const nextYear =
      cleanStr === '' ? '' : String(Math.max(0, Number(cleanStr) || 0));
    setLastEditedPlanId(planId);
    setPlans((prev) => ({
      ...prev,
      [planId]: {
        ...prev[planId],
        year: nextYear,
        updatedAt: Date.now(),
      },
    }));
  };

  // Re-normalizes periods and updates per-period category caps and the year's
  // combined bonus allocations whenever period compensation or month ranges change.
  const clampPlanToIncome = (draftPlan, prevPlan = null) => {
    const normalizedPeriods = normalizePeriods(
      draftPlan.periods || [],
      draftPlan.compensation
    );
    const nextTax = calculateYearPlanBreakdown({
      ...draftPlan,
      periods: normalizedPeriods,
    });
    const prevTax = prevPlan ? calculateYearPlanBreakdown(prevPlan) : null;

    const clampedPeriods = normalizedPeriods.map((period) => {
      const cap =
        nextTax.byPeriodId[period.id]?.monthlyNetSalary ??
        nextTax.monthly.netSalaryTakeHome;
      const prevCap = prevTax?.byPeriodId?.[period.id]?.monthlyNetSalary ?? null;
      const cats = period.categories || [];
      const curSum = periodMonthlySpent(period);

      // If this period previously had $0 salary and just gained salary, populate defaults
      if (
        curSum === 0 &&
        cap > 0 &&
        prevCap === 0 &&
        cats.some((c) => Number(c.recommendedPercent) > 0)
      ) {
        return {
          ...period,
          categories: cats.map((c) => ({
            ...c,
            monthlyAmount: Math.round(
              (cap * (Number(c.recommendedPercent) || 0)) / 100
            ),
          })),
        };
      }

      if (!(curSum > cap && curSum > 0)) return period;
      return {
        ...period,
        categories: cats.map((c) => ({
          ...c,
          monthlyAmount: ((Number(c.monthlyAmount) || 0) * cap) / curSum,
        })),
      };
    });

    // Recalculate Yearly Bonus Split proportionally from the total bonus across all periods
    const nextBonusCap = nextTax.yearly.netBonus;
    const prevBonusCap = prevTax ? prevTax.yearly.netBonus : nextBonusCap;
    const curBonusList = draftPlan.bonusCategories || [];
    const curBonusSum = curBonusList.reduce(
      (s, c) => s + (Number(c.yearlyAmount) || 0),
      0
    );

    let nextBonusCategories = curBonusList;
    if (nextBonusCap <= 0) {
      nextBonusCategories = curBonusList.map((c) => ({
        ...c,
        yearlyAmount: 0,
      }));
    } else if (
      curBonusSum === 0 &&
      curBonusList.some((c) => Number(c.recommendedPercent) > 0)
    ) {
      nextBonusCategories = curBonusList.map((c) => ({
        ...c,
        yearlyAmount: Math.round(
          (nextBonusCap * (Number(c.recommendedPercent) || 0)) / 100
        ),
      }));
    } else if (prevBonusCap > 0 && Math.abs(nextBonusCap - prevBonusCap) > 0.01) {
      const lockedSum = curBonusList
        .filter((c) => c.locked)
        .reduce((s, c) => s + (Number(c.yearlyAmount) || 0), 0);
      const scaled = curBonusList.map((c) => {
        if (c.locked) {
          return {
            ...c,
            yearlyAmount:
              lockedSum > nextBonusCap && lockedSum > 0
                ? roundCents(
                    ((Number(c.yearlyAmount) || 0) * nextBonusCap) / lockedSum
                  )
                : Number(c.yearlyAmount) || 0,
          };
        }
        const pct = (Number(c.yearlyAmount) || 0) / prevBonusCap;
        return {
          ...c,
          yearlyAmount: roundCents(nextBonusCap * pct),
        };
      });
      const scaledSum = scaled.reduce(
        (s, c) => s + (Number(c.yearlyAmount) || 0),
        0
      );
      nextBonusCategories =
        scaledSum > nextBonusCap && scaledSum > 0
          ? scaled.map((c) => ({
              ...c,
              yearlyAmount:
                ((Number(c.yearlyAmount) || 0) * nextBonusCap) / scaledSum,
            }))
          : scaled;
    } else if (curBonusSum > nextBonusCap && curBonusSum > 0) {
      nextBonusCategories = curBonusList.map((c) => ({
        ...c,
        yearlyAmount:
          ((Number(c.yearlyAmount) || 0) * nextBonusCap) / curBonusSum,
      }));
    }

    return {
      ...draftPlan,
      periods: clampedPeriods,
      bonusCategories: nextBonusCategories,
    };
  };

  // Updates compensation for the active period (or tax filingStatus for the year)
  const handleCompChange = (field, value) => {
    const safeValue =
      field === 'filingStatus'
        ? value
        : field === 'stockLiquidatable' || field === 'bonusStockProrated'
          ? Boolean(value)
          : Math.max(0, Number(value) || 0);
    const targetPeriodId = currentPeriod.id;
    setLastEditedPlanId(currentPlan.id);

    updateCurrentPlan((plan) => {
      if (field === 'filingStatus') {
        return clampPlanToIncome(
          {
            ...plan,
            compensation: {
              ...plan.compensation,
              filingStatus: safeValue,
            },
          },
          plan
        );
      }

      const nextPeriods = (plan.periods || []).map((period) => {
        if (period.id !== targetPeriodId) return period;
        const baseComp = normalizePeriodCompensation(
          period.compensation,
          plan.compensation
        );
        return {
          ...period,
          compensation: {
            ...baseComp,
            [field]: safeValue,
          },
        };
      });

      // Keep plan-level compensation mirror synced when single-period
      const nextPlanComp =
        nextPeriods.length === 1
          ? {
              ...plan.compensation,
              ...nextPeriods[0].compensation,
            }
          : plan.compensation;

      return clampPlanToIncome(
        {
          ...plan,
          compensation: nextPlanComp,
          periods: nextPeriods,
        },
        plan
      );
    });
  };

  // Toggles stockLiquidatable across all periods of the current year (used in Yearly Combined card)
  const handleToggleYearStockLiquidatable = () => {
    const nextVal = !isStockLiquidatable;
    setLastEditedPlanId(currentPlan.id);
    updateCurrentPlan((plan) =>
      clampPlanToIncome(
        {
          ...plan,
          compensation: {
            ...plan.compensation,
            stockLiquidatable: nextVal,
          },
          periods: (plan.periods || []).map((period) => ({
            ...period,
            compensation: {
              ...normalizePeriodCompensation(
                period.compensation,
                plan.compensation
              ),
              stockLiquidatable: nextVal,
            },
          })),
        },
        plan
      )
    );
  };

  // Salary Category Handlers (operate on the active period)
  const handleCategoryAmountChange = (id, newAmountInView) => {
    const monthlyAmount = roundCents(newAmountInView) / viewMultiplier;
    updateCurrentPeriod((categories) =>
      rebalanceCategories(
        categories,
        id,
        monthlyAmount,
        monthlyNetSalary,
        'monthlyAmount'
      )
    );
  };

  const handleCategoryPercentChange = (id, newPct) => {
    const clampedPct = Math.max(0, Math.min(100, Number(newPct) || 0));
    const dollarInView = (activeSalaryTakeHome * clampedPct) / 100;
    const monthlyAmount = dollarInView / viewMultiplier;
    updateCurrentPeriod((categories) =>
      rebalanceCategories(
        categories,
        id,
        monthlyAmount,
        monthlyNetSalary,
        'monthlyAmount'
      )
    );
  };

  // Renames a category everywhere (all periods of all years)
  const handleCategoryNameChange = (id, newName, matchKey = null) => {
    setLastEditedPlanId(currentPlan.id);
    const now = Date.now();
    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        const plan = prev[planId];
        next[planId] = {
          ...plan,
          periods: (plan.periods || []).map((period) => ({
            ...period,
            categories: (period.categories || []).map((c) => {
              const key = (c.name || '').trim().toLowerCase() || c.id;
              return c.id === id || (matchKey && key === matchKey)
                ? { ...c, name: newName }
                : c;
            }),
          })),
          updatedAt: planId === currentPlan.id ? now : plan.updatedAt,
        };
      }
      return next;
    });
  };

  // Adds a category to every period of every year
  const handleAddCategory = (e) => {
    e.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    const pct = Math.max(0, Math.min(100, Number(newCategoryPercent) || 0));
    const color =
      CATEGORY_COLOR_PALETTE[
        activeCategories.length % CATEGORY_COLOR_PALETTE.length
      ];
    const newId = `cat-${Date.now()}`;
    const now = Date.now();

    setLastEditedPlanId(currentPlan.id);
    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        const plan = prev[planId];
        const breakdown = calculateYearPlanBreakdown(plan);

        let changed = false;
        const nextPeriods = (plan.periods || []).map((period) => {
          const cats = period.categories || [];
          const exists = cats.some(
            (c) =>
              c.id === newId ||
              (c.name || '').toLowerCase() === name.toLowerCase()
          );
          if (exists) return period;
          changed = true;
          const periodMonthlyNet =
            breakdown.byPeriodId[period.id]?.monthlyNetSalary ??
            breakdown.monthly.netSalaryTakeHome;
          const periodMonthlyAmount = roundCents(
            (periodMonthlyNet * pct) / 100
          );
          const withNew = [
            ...cats,
            {
              id: newId,
              name,
              recommendedPercent: null,
              color,
              monthlyAmount: 0,
            },
          ];
          return {
            ...period,
            categories: rebalanceCategories(
              withNew,
              newId,
              periodMonthlyAmount,
              periodMonthlyNet,
              'monthlyAmount'
            ),
          };
        });

        next[planId] = changed
          ? {
              ...plan,
              periods: nextPeriods,
              updatedAt:
                planId === currentPlan.id ? now : plan.updatedAt || now,
            }
          : plan;
      }
      return next;
    });
    setNewCategoryName('');
    setNewCategoryPercent('5');
  };

  const handleDeleteCategory = (id) => {
    updateCurrentPeriod((categories) => categories.filter((c) => c.id !== id));
  };

  const handleDeleteCategoryAcrossPlan = (matchKey, id) => {
    updateCurrentPlan((plan) => ({
      ...plan,
      periods: (plan.periods || []).map((period) => ({
        ...period,
        categories: (period.categories || []).filter((c) => {
          const key = (c.name || '').trim().toLowerCase() || c.id;
          return c.id !== id && key !== matchKey;
        }),
      })),
    }));
  };

  const handleToggleCategoryLock = (id) => {
    updateCurrentPeriod((categories) =>
      categories.map((c) => (c.id === id ? { ...c, locked: !c.locked } : c))
    );
  };

  const handleToggleBonusLock = (id) => {
    updateCurrentPlan((plan) => ({
      ...plan,
      bonusCategories: (plan.bonusCategories || []).map((c) =>
        c.id === id ? { ...c, locked: !c.locked } : c
      ),
    }));
  };

  const handleResetSalaryCategories = () => {
    const targetPeriodId = currentPeriod.id;
    const resetWholeYear = !isMonthly && hasMultiplePeriods;
    updateCurrentPlan((plan) => {
      const breakdown = calculateYearPlanBreakdown(plan);
      return {
        ...plan,
        periods: (plan.periods || []).map((p) => {
          if (!resetWholeYear && p.id !== targetPeriodId) return p;
          const periodNetMo =
            breakdown.byPeriodId[p.id]?.monthlyNetSalary ??
            breakdown.monthly.netSalaryTakeHome;
          return {
            ...p,
            categories: buildRecommendedCategoriesFromMonthlyNet(periodNetMo),
          };
        }),
      };
    });
  };

  // Period CRUD Handlers
  const handlePeriodNameChange = (periodId, newName) => {
    updateCurrentPlan((plan) => ({
      ...plan,
      periods: (plan.periods || []).map((p) =>
        p.id === periodId ? { ...p, name: newName } : p
      ),
    }));
  };

  const handlePeriodRangeChange = (periodId, field, rawMonth) => {
    updateCurrentPlan((plan) => {
      const bounds = getAvailableRange(plan.periods || [], periodId);
      const parsed = Math.round(Number(rawMonth) || 1);
      const nextPeriods = (plan.periods || []).map((p) => {
        if (p.id !== periodId) return p;
        if (field === 'startMonth') {
          const startMonth = Math.min(
            p.endMonth,
            Math.max(bounds.min, parsed)
          );
          return { ...p, startMonth };
        }
        const endMonth = Math.max(
          p.startMonth,
          Math.min(bounds.max, parsed)
        );
        return { ...p, endMonth };
      });
      return clampPlanToIncome({ ...plan, periods: nextPeriods }, plan);
    });
  };

  const handleSplitPeriod = (atMonth) => {
    const month = Math.round(Number(atMonth));
    if (
      !currentPeriod ||
      !(month > currentPeriod.startMonth && month <= currentPeriod.endMonth)
    ) {
      return;
    }
    const newId = generatePeriodId();
    updateCurrentPlan((plan) => {
      const existingCount = (plan.periods || []).length;
      const preRenamed = (plan.periods || []).map((p) =>
        p.id === currentPeriod.id && p.name === 'Full Year'
          ? { ...p, name: 'Period 1' }
          : p
      );
      const nextName =
        currentPeriod.name === 'Full Year'
          ? 'Period 2'
          : `Period ${existingCount + 1}`;
      const split = splitPeriod(
        preRenamed,
        currentPeriod.id,
        month,
        newId,
        nextName
      );
      return clampPlanToIncome({ ...plan, periods: split }, plan);
    });
    setActivePeriodId(newId);
    setSplitAtMonth(null);
    setActiveTab('monthly');
  };

  const handleAddPeriod = () => {
    const gap = findFirstGap(currentPeriods);
    if (!gap) return;
    const newId = generatePeriodId();
    updateCurrentPlan((plan) => {
      const templateCats = (currentPeriod?.categories || []).map((c) => {
        const { locked, ...rest } = c;
        return rest;
      });
      const templateComp = normalizePeriodCompensation(
        currentPeriod?.compensation,
        plan.compensation
      );
      const added = [
        ...(plan.periods || []),
        createPeriod({
          id: newId,
          name: `Period ${(plan.periods || []).length + 1}`,
          startMonth: gap.startMonth,
          endMonth: gap.endMonth,
          compensation: templateComp,
          categories: templateCats,
        }),
      ];
      return clampPlanToIncome({ ...plan, periods: added }, plan);
    });
    setActivePeriodId(newId);
    setActiveTab('monthly');
  };

  const handleFocusPeriod = (periodId) => {
    setActivePeriodId(periodId);
    setSplitAtMonth(null);
    if (hasMultiplePeriods && activeTab === 'yearly') {
      setActiveTab('monthly');
    }
  };

  const handleDeletePeriod = (periodId) => {
    if (currentPeriods.length <= 1) return;
    const remaining = currentPeriods.filter((p) => p.id !== periodId);
    updateCurrentPlan((plan) =>
      clampPlanToIncome(
        {
          ...plan,
          periods: (plan.periods || []).filter((p) => p.id !== periodId),
        },
        plan
      )
    );
    if (currentPeriod.id === periodId && remaining[0]) {
      setActivePeriodId(remaining[0].id);
    }
  };

  // Bonus Category Handlers (Yearly View)
  const handleBonusAmountChange = (id, newYearlyAmount) => {
    updateCurrentPlan((plan) => ({
      ...plan,
      bonusCategories: rebalanceCategories(
        plan.bonusCategories || [],
        id,
        roundCents(newYearlyAmount),
        yearlyNetBonus,
        'yearlyAmount'
      ),
    }));
  };

  const handleBonusPercentChange = (id, newPct) => {
    const clampedPct = Math.max(0, Math.min(100, Number(newPct) || 0));
    const yearlyAmount = roundCents((yearlyNetBonus * clampedPct) / 100);
    updateCurrentPlan((plan) => ({
      ...plan,
      bonusCategories: rebalanceCategories(
        plan.bonusCategories || [],
        id,
        yearlyAmount,
        yearlyNetBonus,
        'yearlyAmount'
      ),
    }));
  };

  const handleBonusNameChange = (id, newName) => {
    setLastEditedPlanId(currentPlan.id);
    const now = Date.now();
    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        const plan = prev[planId];
        next[planId] = {
          ...plan,
          bonusCategories: (plan.bonusCategories || []).map((c) =>
            c.id === id ? { ...c, name: newName } : c
          ),
          updatedAt: planId === currentPlan.id ? now : plan.updatedAt,
        };
      }
      return next;
    });
  };

  const handleAddBonusCategory = (e) => {
    e.preventDefault();
    const name = newBonusCatName.trim();
    if (!name) return;
    const pct = Math.max(0, Math.min(100, Number(newBonusCatPercent) || 0));
    const color =
      CATEGORY_COLOR_PALETTE[
        bonusCategories.length % CATEGORY_COLOR_PALETTE.length
      ];
    const newId = `bonus-cat-${Date.now()}`;
    const now = Date.now();

    setLastEditedPlanId(currentPlan.id);
    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        const plan = prev[planId];
        const breakdown = calculateYearPlanBreakdown(plan);
        const planNetBonus = breakdown.yearly.netBonus;
        const planYearlyAmount = roundCents((planNetBonus * pct) / 100);

        const exists = (plan.bonusCategories || []).some(
          (c) => c.id === newId || c.name.toLowerCase() === name.toLowerCase()
        );

        if (exists) {
          next[planId] = plan;
        } else {
          const withNew = [
            ...(plan.bonusCategories || []),
            {
              id: newId,
              name,
              recommendedPercent: null,
              color,
              yearlyAmount: 0,
            },
          ];
          next[planId] = {
            ...plan,
            bonusCategories: rebalanceCategories(
              withNew,
              newId,
              planYearlyAmount,
              planNetBonus,
              'yearlyAmount'
            ),
            updatedAt: planId === currentPlan.id ? now : plan.updatedAt || now,
          };
        }
      }
      return next;
    });
    setNewBonusCatName('');
    setNewBonusCatPercent('10');
  };

  const handleDeleteBonusCategory = (id) => {
    updateCurrentPlan((plan) => ({
      ...plan,
      bonusCategories: (plan.bonusCategories || []).filter((c) => c.id !== id),
    }));
  };

  const handleResetBonusCategories = () => {
    updateCurrentPlan((plan) => {
      const breakdown = calculateYearPlanBreakdown(plan);
      return {
        ...plan,
        bonusCategories: buildRecommendedBonusCategoriesFromNetBonus(
          breakdown.yearly.netBonus
        ),
      };
    });
  };

  // Sync salary categories across all other years:
  // - In Monthly View (or single-period): uses active period's % mix
  // - In multi-period Yearly View: uses the full-year combined % mix across all periods
  const handleSyncSalaryCategoriesToAllYears = () => {
    const sourcePlan = currentPlan;
    const useYearAggregate = !isMonthly && hasMultiplePeriods;
    const templateItems = useYearAggregate
      ? aggregatedSalaryCategories.map((item) => ({
          id: item.id,
          name: item.name,
          color: item.color,
          recommendedPercent: null,
          pct: yearlyNetSalary > 0 ? item.yearlyAmount / yearlyNetSalary : 0,
        }))
      : (currentPeriod.categories || []).map((c) => ({
          ...c,
          pct:
            monthlyNetSalary > 0
              ? (Number(c.monthlyAmount) || 0) / monthlyNetSalary
              : 0,
        }));
    const now = Date.now();

    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        if (planId === sourcePlan.id) {
          next[planId] = { ...prev[planId], updatedAt: now };
          continue;
        }
        const targetPlan = prev[planId];
        const targetBreakdown = calculateYearPlanBreakdown(targetPlan);

        next[planId] = {
          ...targetPlan,
          periods: (targetPlan.periods || []).map((period) => {
            const targetPeriodNet =
              targetBreakdown.byPeriodId[period.id]?.monthlyNetSalary ??
              targetBreakdown.monthly.netSalaryTakeHome;
            return {
              ...period,
              categories: templateItems.map(({ pct, ...rest }) => ({
                ...rest,
                monthlyAmount: roundCents(targetPeriodNet * pct),
              })),
            };
          }),
          updatedAt: now,
        };
      }
      return next;
    });

    setSyncFeedback('salary');
    setTimeout(() => setSyncFeedback(null), 2000);
  };

  // Sync active year bonus categories across all other existing years
  const handleSyncBonusCategoriesToAllYears = () => {
    const sourcePlan = currentPlan;
    const sourceNetBonus = yearlyNetBonus;
    const now = Date.now();

    setPlans((prev) => {
      const next = {};
      for (const planId of Object.keys(prev)) {
        if (planId === sourcePlan.id) {
          next[planId] = { ...prev[planId], updatedAt: now };
          continue;
        }
        const targetPlan = prev[planId];
        const targetBreakdown = calculateYearPlanBreakdown(targetPlan);
        const targetNetBonus = targetBreakdown.yearly.netBonus;

        const targetBonusCategories = (
          sourcePlan.bonusCategories || []
        ).map((c) => {
          const pct =
            sourceNetBonus > 0
              ? (Number(c.yearlyAmount) || 0) / sourceNetBonus
              : 0;
          return {
            ...c,
            yearlyAmount: roundCents(targetNetBonus * pct),
          };
        });

        next[planId] = {
          ...targetPlan,
          bonusCategories: targetBonusCategories,
          updatedAt: now,
        };
      }
      return next;
    });

    setSyncFeedback('bonus');
    setTimeout(() => setSyncFeedback(null), 2000);
  };

  const handleAddNextYear = () => {
    const years = sortedPlans.map((p) => Number(p.year) || 2026);
    const maxYear = years.length > 0 ? Math.max(...years) : 2025;
    const nextYear = String(maxYear + 1);
    const newId = `plan-${Date.now()}`;
    const newPeriodId = generatePeriodId();

    // Select the most recently edited plan as the blueprint
    const allPlans = Object.values(plans);
    const mostRecentlyEditedPlan =
      allPlans
        .slice()
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] ||
      plans[lastEditedPlanId] ||
      currentPlan;

    // Use the latest period in the source year as the pay & budget blueprint
    const sourcePeriods = sortPeriods(mostRecentlyEditedPlan.periods || []);
    const blueprintPeriod =
      sourcePeriods[sourcePeriods.length - 1] || currentPeriod;
    const blueprintPeriodComp = normalizePeriodCompensation(
      blueprintPeriod?.compensation,
      mostRecentlyEditedPlan.compensation
    );
    const filingStatus =
      mostRecentlyEditedPlan.compensation?.filingStatus ||
      currentPlan.compensation?.filingStatus ||
      'single';

    const baseComp = {
      ...blueprintPeriodComp,
      filingStatus,
    };

    const newBreakdown = calculateCompensationBreakdown(baseComp, 12);
    const newMonthlyNet = newBreakdown.monthly.netSalaryTakeHome;
    const newNetBonus = newBreakdown.yearly.netBonus;

    const sourceBreakdown = calculateYearPlanBreakdown(mostRecentlyEditedPlan);
    const sourceMonthlyNet =
      sourceBreakdown.byPeriodId[blueprintPeriod?.id]?.monthlyNetSalary ??
      sourceBreakdown.monthly.netSalaryTakeHome;
    const sourceNetBonus = sourceBreakdown.yearly.netBonus;

    const scaledCategories = (blueprintPeriod?.categories || []).map((c) => {
      const pct =
        sourceMonthlyNet > 0
          ? (Number(c.monthlyAmount) || 0) / sourceMonthlyNet
          : 0;
      return {
        ...c,
        monthlyAmount: roundCents(newMonthlyNet * pct),
      };
    });

    const scaledBonusCategories = (
      mostRecentlyEditedPlan.bonusCategories || []
    ).map((c) => {
      const pct =
        sourceNetBonus > 0
          ? (Number(c.yearlyAmount) || 0) / sourceNetBonus
          : 0;
      return {
        ...c,
        yearlyAmount: roundCents(newNetBonus * pct),
      };
    });

    const now = Date.now();
    setPlans((prev) => ({
      ...prev,
      [newId]: {
        id: newId,
        year: nextYear,
        compensation: baseComp,
        periods: [
          createFullYearPeriod(
            scaledCategories,
            newPeriodId,
            blueprintPeriodComp
          ),
        ],
        bonusCategories: scaledBonusCategories,
        updatedAt: now,
      },
    }));
    setLastEditedPlanId(newId);
    setActivePlanId(newId);
    setActivePeriodId(newPeriodId);
  };

  const handleDeleteYear = (idToDelete) => {
    if (sortedPlans.length <= 1) return;
    setPlans((prev) => {
      const copy = { ...prev };
      delete copy[idToDelete];
      return copy;
    });
    if (currentPlan.id === idToDelete) {
      const remaining = sortedPlans.filter((p) => p.id !== idToDelete);
      if (remaining[0]) setActivePlanId(remaining[0].id);
    }
  };

  const handleAddAccount = ({ name, type, balance }) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const account = createAccount({
      name: trimmed,
      type,
      balance: Math.max(0, Number(balance) || 0),
    });
    setAccounts((prev) => [...prev, account]);
  };

  const handleUpdateAccount = (id, patch) => {
    setAccounts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, ...patch, updatedAt: Date.now() } : a))
    );
  };

  const handleAddMoneyToAccount = (id, amount) => {
    const amt = Math.max(0, Number(amount) || 0);
    if (amt <= 0) return;
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === id ? { ...a, balance: Math.max(0, Number(a.balance) || 0) + amt, updatedAt: Date.now() } : a
      )
    );
  };

  const handleDeleteAccount = (id) => {
    setAccounts((prev) => prev.filter((a) => a.id !== id));
  };

  const aggregatedSalaryCategories = useMemo(
    () => aggregatePlanCategories(currentPlan),
    [currentPlan]
  );

  const salaryPieItems = isMonthly
    ? activeCategories.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        amount: Number(c.monthlyAmount) || 0,
      }))
    : aggregatedSalaryCategories.map((item) => ({
        id: item.id,
        name: item.name,
        color: item.color,
        amount: item.yearlyAmount,
      }));

  const bonusPieItems = bonusCategories.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    amount: Number(c.yearlyAmount) || 0,
  }));

  const combinedBreakdownItems = useMemo(() => {
    const mergedMap = new Map();

    aggregatedSalaryCategories.forEach((item) => {
      const yearlyAmt = item.yearlyAmount;
      const key = item.key;
      if (mergedMap.has(key)) {
        const existing = mergedMap.get(key);
        existing.monthlyYearlyAmount += yearlyAmt;
        existing.amount += yearlyAmt;
        existing.isSaved = existing.isSaved || item.isSaved;
      } else {
        mergedMap.set(key, {
          id: `combined-${item.id}`,
          name: item.name,
          color: item.color,
          monthlyYearlyAmount: yearlyAmt,
          bonusYearlyAmount: 0,
          stockYearlyAmount: 0,
          amount: yearlyAmt,
          isSaved: item.isSaved,
        });
      }
    });

    (bonusCategories || []).forEach((c) => {
      const yearlyAmt = Number(c.yearlyAmount) || 0;
      const key = (c.name || '').trim().toLowerCase() || c.id;
      if (mergedMap.has(key)) {
        const existing = mergedMap.get(key);
        existing.bonusYearlyAmount += yearlyAmt;
        existing.amount += yearlyAmt;
        existing.isSaved = existing.isSaved || isSavedCategory(c);
      } else {
        mergedMap.set(key, {
          id: `combined-${c.id}`,
          name: c.name,
          color: c.color,
          monthlyYearlyAmount: 0,
          bonusYearlyAmount: yearlyAmt,
          stockYearlyAmount: 0,
          amount: yearlyAmt,
          isSaved: isSavedCategory(c),
        });
      }
    });

    if (yearlyNetStock > 0) {
      mergedMap.set('__liquidatable_stock__', {
        id: 'combined-liquid-stock',
        name: 'Stock / Equity (Liquidatable)',
        color: '#6366f1', // indigo-500
        monthlyYearlyAmount: 0,
        bonusYearlyAmount: 0,
        stockYearlyAmount: yearlyNetStock,
        amount: yearlyNetStock,
        isSaved: true,
      });
    }

    return Array.from(mergedMap.values());
  }, [aggregatedSalaryCategories, bonusCategories, yearlyNetStock]);

  const combinedPieItems = combinedBreakdownItems.map((item) => ({
    id: item.id,
    name: item.name,
    color: item.color,
    amount: item.amount,
  }));

  const multiYearData = useMemo(() => {
    if (sortedPlans.length === 0) return null;

    const firstId = sortedPlans[0].id;
    const lastId = sortedPlans[sortedPlans.length - 1].id;

    const validStartId = sortedPlans.some((p) => p.id === rangeStartPlanId)
      ? rangeStartPlanId
      : firstId;
    const validEndId = sortedPlans.some((p) => p.id === rangeEndPlanId)
      ? rangeEndPlanId
      : lastId;

    const idxA = sortedPlans.findIndex((p) => p.id === validStartId);
    const idxB = sortedPlans.findIndex((p) => p.id === validEndId);
    const startIdx = Math.max(0, Math.min(idxA, idxB));
    const endIdx = Math.max(idxA, idxB);

    const selectedPlans = sortedPlans.slice(startIdx, endIdx + 1);

    let cumulativeSaved = 0;
    let cumulativeNetWorth = 0;
    let totalSalarySaved = 0;
    let totalBonusSaved = 0;
    let totalLiquidStockSaved = 0;
    let totalUnliquidatedStock = 0;
    let totalLeftover = 0;
    let totalTakeHome = 0;
    let totalTrackedMonths = 0;

    const categoryTotalsMap = new Map();

    const perYearRows = selectedPlans.map((plan) => {
      const breakdown = calculateYearPlanBreakdown(plan);
      const yrTrackedMonths = breakdown.trackedMonths;
      const yrRangeLabel = getTrackedRangeLabel(plan);
      const yrNetSalary = breakdown.yearly.netSalary;
      const yrNetBonus = breakdown.yearly.netBonus;
      const yrNetStock = breakdown.yearly.netStock;
      const yrUnliquidatedStock = breakdown.yearly.unliquidatedStockCurrentPrice;
      const yrStockLiquidatable = breakdown.yearly.stockLiquidatable !== false;
      const yrNetTotal = breakdown.yearly.netTotalTakeHome;

      const bCats = plan.bonusCategories || [];

      const yrSalaryAllocated = Math.min(
        yrNetSalary,
        getYearlySalaryAllocated(plan, breakdown.byPeriodId)
      );
      const yrSalaryLeftover = Math.max(0, yrNetSalary - yrSalaryAllocated);

      const yrBonusSpent = bCats.reduce(
        (s, c) => s + (Number(c.yearlyAmount) || 0),
        0
      );
      const yrBonusAllocated = Math.min(yrNetBonus, yrBonusSpent);
      const yrBonusLeftover = Math.max(0, yrNetBonus - yrBonusAllocated);

      const yrSalarySaved = getYearlySalarySaved(plan);

      const yrBonusSaved = bCats
        .filter(isSavedCategory)
        .reduce((s, c) => s + (Number(c.yearlyAmount) || 0), 0);

      const yrLiquidStock = yrNetStock;
      const yrSaved = yrSalarySaved + yrBonusSaved + yrLiquidStock;
      const yrLeftover = yrSalaryLeftover + yrBonusLeftover;
      const yrNetWorth = yrSaved + yrLeftover;
      const yrSavingsRate = yrNetTotal > 0 ? (yrSaved / yrNetTotal) * 100 : 0;

      cumulativeSaved += yrSaved;
      cumulativeNetWorth += yrNetWorth;
      totalSalarySaved += yrSalarySaved;
      totalBonusSaved += yrBonusSaved;
      totalLiquidStockSaved += yrLiquidStock;
      if (yrUnliquidatedStock > 0) {
        totalUnliquidatedStock += yrUnliquidatedStock;
      }
      totalLeftover += yrLeftover;
      totalTakeHome += yrNetTotal;
      totalTrackedMonths += yrTrackedMonths;

      // Aggregate saved categories across years (period-aware)
      aggregatePlanCategories(plan)
        .filter((item) => item.isSaved)
        .forEach((item) => {
          const amt = item.yearlyAmount;
          if (amt <= 0) return;
          const key = item.key;
          if (categoryTotalsMap.has(key)) {
            const ex = categoryTotalsMap.get(key);
            ex.salaryAmount += amt;
            ex.amount += amt;
          } else {
            categoryTotalsMap.set(key, {
              id: `multi-cat-${key}`,
              name: item.name,
              color: item.color,
              salaryAmount: amt,
              bonusAmount: 0,
              stockAmount: 0,
              amount: amt,
            });
          }
        });

      bCats.filter(isSavedCategory).forEach((c) => {
        const amt = Number(c.yearlyAmount) || 0;
        if (amt <= 0) return;
        const key = (c.name || '').trim().toLowerCase() || c.id;
        if (categoryTotalsMap.has(key)) {
          const ex = categoryTotalsMap.get(key);
          ex.bonusAmount += amt;
          ex.amount += amt;
        } else {
          categoryTotalsMap.set(key, {
            id: `multi-cat-${key}`,
            name: c.name,
            color: c.color,
            salaryAmount: 0,
            bonusAmount: amt,
            stockAmount: 0,
            amount: amt,
          });
        }
      });

      if (yrLiquidStock > 0) {
        const key = '__liquid_stock__';
        if (categoryTotalsMap.has(key)) {
          const ex = categoryTotalsMap.get(key);
          ex.stockAmount += yrLiquidStock;
          ex.amount += yrLiquidStock;
        } else {
          categoryTotalsMap.set(key, {
            id: 'multi-cat-liquid-stock',
            name: 'Stock / Equity (Liquidatable)',
            color: '#6366f1',
            salaryAmount: 0,
            bonusAmount: 0,
            stockAmount: yrLiquidStock,
            amount: yrLiquidStock,
          });
        }
      }

      return {
        id: plan.id,
        year: plan.year || '----',
        yrTrackedMonths,
        yrRangeLabel,
        yrNetTotal,
        yrSalarySaved,
        yrBonusSaved,
        yrLiquidStock,
        yrStockLiquidatable,
        yrGrossStock: yrUnliquidatedStock,
        yrSaved,
        yrLeftover,
        yrNetWorth,
        yrSavingsRate,
        cumulativeSaved,
        cumulativeNetWorth,
      };
    });

    const overallSavingsRate =
      totalTakeHome > 0 ? (cumulativeSaved / totalTakeHome) * 100 : 0;

    return {
      validStartId,
      validEndId,
      startYearLabel: selectedPlans[0]?.year || '----',
      endYearLabel: selectedPlans[selectedPlans.length - 1]?.year || '----',
      yearCount: selectedPlans.length,
      totalTrackedMonths,
      totalSaved: cumulativeSaved,
      totalNetWorth: cumulativeNetWorth,
      totalSalarySaved,
      totalBonusSaved,
      totalLiquidStockSaved,
      totalUnliquidatedStock,
      totalLeftover,
      totalTakeHome,
      overallSavingsRate,
      perYearRows,
      savedCategoryBreakdown: Array.from(categoryTotalsMap.values()),
    };
  }, [sortedPlans, rangeStartPlanId, rangeEndPlanId]);

  return (
    <div className="min-h-screen bg-slate-100 py-8 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold text-slate-900">
              {isSpendTracker
                ? 'Spend Tracker'
                : isAccounts
                ? 'Accounts'
                : isMultiYear
                ? 'Multi-Year Savings'
                : 'Budget Planner'}
            </h1>
            {storageStatus === 'synced' && (
              <span
                title="Data is saved locally on this machine to data/budget-data.json (gitignored)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80"
              >
                <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                <span>Saved locally</span>
              </span>
            )}
            {storageStatus === 'saving' && (
              <span
                title="Saving changes to data/budget-data.json..."
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 animate-pulse"
              >
                <HardDrive className="w-3.5 h-3.5 text-blue-600" />
                <span>Saving to disk...</span>
              </span>
            )}
            {storageStatus === 'checking' && (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-100 text-slate-600 border border-slate-200/80"
              >
                <span>Checking local disk...</span>
              </span>
            )}
            {storageStatus === 'offline' && (
              <span
                title="Running in browser-only mode (data saved to localStorage)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-50 text-amber-700 border border-amber-200/80"
              >
                <span>Browser storage</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Top-Level Main View Switcher */}
            <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveMainView('planner')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  isPlanner
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Budget Planner
              </button>
              <button
                type="button"
                onClick={() => setActiveMainView('multi-year')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  isMultiYear
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Multi-Year Savings ({sortedPlans[0]?.year || '----'}–
                {sortedPlans[sortedPlans.length - 1]?.year || '----'})
              </button>
              <button
                type="button"
                onClick={() => setActiveMainView('accounts')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                  isAccounts
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Wallet className="w-3.5 h-3.5" />
                Accounts
              </button>
            </div>

            {/* Undo / Redo Buttons */}
            <div className="inline-flex items-center rounded-xl bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.past.length === 0}
                title="Undo (Ctrl+Z / Cmd+Z)"
                aria-label="Undo"
                className={`p-1.5 rounded-lg transition ${
                  history.past.length > 0
                    ? 'text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-xs cursor-pointer'
                    : 'text-slate-300 cursor-not-allowed'
                }`}
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={history.future.length === 0}
                title="Redo (Ctrl+Y / Cmd+Shift+Z)"
                aria-label="Redo"
                className={`p-1.5 rounded-lg transition ${
                  history.future.length > 0
                    ? 'text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-xs cursor-pointer'
                    : 'text-slate-300 cursor-not-allowed'
                }`}
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            {/* Export CSV Dropdown */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setShowExportMenu((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition cursor-pointer shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>Export CSV</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    showExportMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showExportMenu && (
                <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl shadow-lg border border-slate-200 py-1.5 z-30 text-sm animate-in fade-in slide-in-from-top-1">
                  <button
                    type="button"
                    onClick={() => {
                      const csv = generateYearPlanCsv(currentPlan);
                      downloadCsv(
                        `budget-${currentPlan.year || 'year'}.csv`,
                        csv
                      );
                      setShowExportMenu(false);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center gap-2.5 text-slate-700 hover:text-slate-900 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                    <div>
                      <div className="font-semibold text-slate-900">
                        Export {currentPlan.year} Plan (.csv)
                      </div>
                      <div className="text-xs text-slate-500">
                        Detailed salary, tax & bonus breakdown
                      </div>
                    </div>
                  </button>
                  <div className="border-t border-slate-100 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      const csv = generateAllYearsCsv(plans);
                      downloadCsv('budget-all-years.csv', csv);
                      setShowExportMenu(false);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center gap-2.5 text-slate-700 hover:text-slate-900 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-blue-600 shrink-0" />
                    <div>
                      <div className="font-semibold text-slate-900">
                        Export All Years (.csv)
                      </div>
                      <div className="text-xs text-slate-500">
                        Multi-year overview & itemized items
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Year Selector Section */}
        {isPlanner && (
        <div className="bg-white rounded-2xl p-4 shadow-xs border border-slate-200/80 flex items-center gap-3">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400 shrink-0 pl-1">
            Years
          </span>
          <div className="flex items-center gap-2 overflow-x-auto flex-1 py-1 scroll-smooth">
            {sortedPlans.map((plan) => {
              const active = plan.id === currentPlan.id;
              const planTracked = getTrackedMonths(plan);
              const planPeriodCount = (plan.periods || []).length;
              const badgeText =
                planTracked < 12
                  ? planTracked === 1
                    ? getTrackedRangeLabel(plan)
                    : `${planTracked} mo`
                  : planPeriodCount > 1
                    ? `${planPeriodCount} periods`
                    : null;

              return (
                <div
                  key={plan.id}
                  onClick={() => {
                    if (plan.id !== currentPlan.id) {
                      setActivePlanId(plan.id);
                      setActivePeriodId(null);
                      setSplitAtMonth(null);
                    }
                    if (isMultiYear) setActiveMainView('planner');
                  }}
                  className={`inline-flex items-center shrink-0 rounded-xl text-sm font-semibold transition cursor-pointer ${
                    active && isPlanner
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {active && isPlanner ? (
                    <div className="inline-flex items-center">
                      <input
                        type="number"
                        min="0"
                        value={plan.year}
                        onKeyDown={(e) => {
                          if (e.key === '-') e.preventDefault();
                        }}
                        onChange={(e) => handleYearChange(plan.id, e.target.value)}
                        aria-label="Edit Year"
                        className="w-18 px-2.5 py-2 bg-transparent text-white font-bold text-center focus:outline-none"
                      />
                      {badgeText && (
                        <span className="pr-2 text-[11px] font-semibold text-blue-100">
                          · {badgeText}
                        </span>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (plan.id !== currentPlan.id) {
                          setActivePlanId(plan.id);
                          setActivePeriodId(null);
                          setSplitAtMonth(null);
                        }
                        if (isMultiYear) setActiveMainView('planner');
                      }}
                      className="px-3.5 py-2 cursor-pointer inline-flex items-center gap-1"
                    >
                      <span>{plan.year || '----'}</span>
                      {badgeText && (
                        <span className="text-[11px] font-medium text-slate-500">
                          · {badgeText}
                        </span>
                      )}
                    </button>
                  )}
                  {sortedPlans.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteYear(plan.id);
                      }}
                      className={`pr-2.5 pl-0.5 py-2 text-xs cursor-pointer ${
                        active && isPlanner
                          ? 'text-blue-200 hover:text-white'
                          : 'text-slate-400 hover:text-red-600'
                      }`}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleAddNextYear}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-sm font-semibold bg-slate-100 text-blue-600 hover:bg-blue-50 transition cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" /> Year
          </button>
        </div>
        )}

        {/* Budget Periods Section */}
        {isPlanner && (() => {
          const isYearSummaryFocused = !isMonthly && hasMultiplePeriods;
          const activeBounds = getAvailableRange(
            currentPeriods,
            currentPeriod.id
          );
          const firstGap = findFirstGap(currentPeriods);
          const untrackedMonths = getUntrackedMonths(currentPeriods);
          const effectiveSplitMonth =
            splitAtMonth &&
            splitAtMonth > currentPeriod.startMonth &&
            splitAtMonth <= currentPeriod.endMonth
              ? splitAtMonth
              : Math.min(
                  currentPeriod.endMonth,
                  currentPeriod.startMonth +
                    Math.max(1, Math.floor(activePeriodMonths / 2))
                );

          return (
            <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-blue-600" />
                  <h2 className="text-base font-bold text-slate-900">
                    Budget Periods ({currentPlan.year || '----'})
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                      trackedMonths === 12
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    Tracking {trackedMonths} of 12 months ·{' '}
                    {getTrackedRangeLabel(currentPlan)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!firstGap}
                  onClick={handleAddPeriod}
                  title={
                    firstGap
                      ? `Create a budget period covering ${formatPeriodRange(firstGap)}`
                      : 'All 12 months are covered — shrink a period or use Split below to add another'
                  }
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                    firstGap
                      ? 'bg-blue-50 text-blue-700 hover:bg-blue-100 cursor-pointer'
                      : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {firstGap
                      ? `Add Period (${formatPeriodRange(firstGap)})`
                      : 'Period'}
                  </span>
                </button>
              </div>

              {/* 12-Month Visual Timeline */}
              <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
                {MONTH_SHORT.map((label, idx) => {
                  const monthNum = idx + 1;
                  const pIdx = currentPeriods.findIndex(
                    (p) => monthNum >= p.startMonth && monthNum <= p.endMonth
                  );
                  const owner = pIdx >= 0 ? currentPeriods[pIdx] : null;
                  const isSelected =
                    owner &&
                    owner.id === currentPeriod.id &&
                    !isYearSummaryFocused;
                  const color =
                    pIdx >= 0
                      ? PERIOD_PALETTE[pIdx % PERIOD_PALETTE.length]
                      : null;

                  if (!owner) {
                    return (
                      <div
                        key={label}
                        title={`${label}: Untracked (no salary or spending counted)`}
                        className="py-2 px-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center select-none"
                      >
                        <div className="text-[11px] font-semibold text-slate-400">
                          {label}
                        </div>
                        <div className="text-[9px] font-medium text-slate-400 truncate">
                          Off
                        </div>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => handleFocusPeriod(owner.id)}
                      title={`Click to focus ${owner.name} (${formatPeriodRange(owner)})`}
                      style={{
                        backgroundColor: isSelected ? color : `${color}18`,
                        borderColor: isSelected ? color : `${color}55`,
                        color: isSelected ? '#ffffff' : '#0f172a',
                      }}
                      className={`py-2 px-1 rounded-lg border text-center transition cursor-pointer ${
                        isSelected ? 'shadow-xs font-bold' : 'hover:opacity-90'
                      }`}
                    >
                      <div className="text-[11px] font-bold">{label}</div>
                      <div
                        className={`text-[9px] truncate px-0.5 ${
                          isSelected ? 'text-white/90' : 'text-slate-600'
                        }`}
                      >
                        {owner.name}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Period Selector Chips */}
              <div className="flex flex-wrap items-center gap-2">
                {currentPeriods.map((period, idx) => {
                  const selected =
                    period.id === currentPeriod.id && !isYearSummaryFocused;
                  const pLen = periodLength(period);
                  const color = PERIOD_PALETTE[idx % PERIOD_PALETTE.length];
                  const pComp = normalizePeriodCompensation(
                    period.compensation,
                    currentPlan.compensation
                  );
                  return (
                    <button
                      key={period.id}
                      type="button"
                      onClick={() => handleFocusPeriod(period.id)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span>{period.name || 'Unnamed'}</span>
                      <span
                        className={
                          selected ? 'text-slate-300' : 'text-slate-400'
                        }
                      >
                        · {formatPeriodRange(period)} ({pLen}{' '}
                        {pLen === 1 ? 'mo' : 'mos'}) · $
                        {formatMoney(pComp.salary)}/yr
                      </span>
                    </button>
                  );
                })}

                {hasMultiplePeriods && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('yearly')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                      isYearSummaryFocused
                        ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                        : 'bg-blue-50/70 text-blue-700 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    <span>
                      All Periods Summary ({trackedMonths}{' '}
                      {trackedMonths === 1 ? 'mo' : 'mos'})
                    </span>
                  </button>
                )}
              </div>

              {/* Active Period Controls */}
              {isYearSummaryFocused ? (
                <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200/80 text-xs text-blue-900">
                  Viewing combined summary across all{' '}
                  <span className="font-bold">
                    {currentPeriods.length} periods
                  </span>
                  . Click any period chip or month block above to focus its
                  income and budget.
                </div>
              ) : (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    aria-label="Period Name"
                    value={currentPeriod.name}
                    onChange={(e) =>
                      handlePeriodNameChange(currentPeriod.id, e.target.value)
                    }
                    placeholder="Period name..."
                    className="w-40 sm:w-44 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600"
                  />

                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                    <span className="text-slate-400 uppercase tracking-wider text-[11px]">
                      From
                    </span>
                    <select
                      aria-label="Period Start Month"
                      value={currentPeriod.startMonth}
                      onChange={(e) =>
                        handlePeriodRangeChange(
                          currentPeriod.id,
                          'startMonth',
                          e.target.value
                        )
                      }
                      className="bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                    >
                      {MONTH_SHORT.map((mName, idx) => {
                        const m = idx + 1;
                        if (m < activeBounds.min || m > currentPeriod.endMonth) {
                          return null;
                        }
                        return (
                          <option key={mName} value={m}>
                            {mName}
                          </option>
                        );
                      })}
                    </select>

                    <span className="text-slate-400 uppercase tracking-wider text-[11px]">
                      To
                    </span>
                    <select
                      aria-label="Period End Month"
                      value={currentPeriod.endMonth}
                      onChange={(e) =>
                        handlePeriodRangeChange(
                          currentPeriod.id,
                          'endMonth',
                          e.target.value
                        )
                      }
                      className="bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                    >
                      {MONTH_SHORT.map((mName, idx) => {
                        const m = idx + 1;
                        if (
                          m < currentPeriod.startMonth ||
                          m > activeBounds.max
                        ) {
                          return null;
                        }
                        return (
                          <option key={mName} value={m}>
                            {mName}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activePeriodMonths > 1 && (
                    <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Split at
                      </span>
                      <select
                        aria-label="Split Period Month"
                        value={effectiveSplitMonth}
                        onChange={(e) =>
                          setSplitAtMonth(Number(e.target.value))
                        }
                        className="text-xs font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                      >
                        {MONTH_SHORT.map((mName, idx) => {
                          const m = idx + 1;
                          if (
                            m <= currentPeriod.startMonth ||
                            m > currentPeriod.endMonth
                          ) {
                            return null;
                          }
                          return (
                            <option key={mName} value={m}>
                              {mName}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleSplitPeriod(effectiveSplitMonth)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer"
                      >
                        <Scissors className="w-3 h-3" />
                        <span>Split</span>
                      </button>
                    </div>
                  )}

                  {currentPeriods.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeletePeriod(currentPeriod.id)}
                      title="Delete this period (its months become untracked)"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Period</span>
                    </button>
                  )}
                </div>
              </div>
              )}

              {untrackedMonths.length > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50/70 border border-amber-200/80 rounded-xl px-3.5 py-2">
                  Untracked months ({untrackedMonths.map((m) => MONTH_SHORT[m - 1]).join(', ')}):
                  salary and taxes for {currentPlan.year} are prorated to the{' '}
                  <span className="font-bold">{trackedMonths} tracked {trackedMonths === 1 ? 'month' : 'months'}</span>.
                </div>
              )}
            </div>
          );
        })()}

        {/* Income Inputs (Driven Automatically by Top Period Selection) */}
        {isPlanner && (
        <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">Income</h2>
              {!isMonthly && hasMultiplePeriods ? (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  All Periods Combined · {getTrackedRangeLabel(currentPlan)} (
                  {trackedMonths} {trackedMonths === 1 ? 'mo' : 'mos'})
                </span>
              ) : (
                <span
                  style={{
                    backgroundColor: `${activePeriodColor}15`,
                    borderColor: `${activePeriodColor}45`,
                    color: activePeriodColor,
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activePeriodColor }}
                  />
                  <span>
                    {currentPeriod.name || 'Period'} ·{' '}
                    {formatPeriodRange(currentPeriod)} ({activePeriodMonths}{' '}
                    {activePeriodMonths === 1 ? 'mo' : 'mos'})
                  </span>
                </span>
              )}
              <input
                type="number"
                min="0"
                value={currentPlan.year}
                onKeyDown={(e) => {
                  if (e.key === '-') e.preventDefault();
                }}
                onChange={(e) => handleYearChange(currentPlan.id, e.target.value)}
                aria-label="Plan Year"
                className="w-20 px-2.5 py-1 text-sm font-bold text-blue-600 bg-blue-50 border border-blue-200 rounded-lg text-center focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(isMonthly || !hasMultiplePeriods) && activePeriodMonths < 12 && (
                <div
                  title="Choose whether Bonus and Stock entered for this period are annual /yr run-rates (prorated to this period's months) or exact dollar amounts received in this period"
                  className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold"
                >
                  <button
                    type="button"
                    onClick={() =>
                      handleCompChange('bonusStockProrated', true)
                    }
                    className={`px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
                      isBonusStockProrated
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Bonus/Stock: /Yr Rate
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCompChange('bonusStockProrated', false)
                    }
                    className={`px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
                      !isBonusStockProrated
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Exact Period $
                  </button>
                </div>
              )}

              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => handleCompChange('filingStatus', 'single')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    taxBreakdown.filingStatus === 'single'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Single
                </button>
                <button
                  type="button"
                  onClick={() => handleCompChange('filingStatus', 'married')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    taxBreakdown.filingStatus === 'married'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Married
                </button>
              </div>
            </div>
          </div>

          {!isMonthly && hasMultiplePeriods ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {currentPeriods.map((p, idx) => {
                const pTax = taxBreakdown.byPeriodId[p.id];
                const pLen = periodLength(p);
                const color = PERIOD_PALETTE[idx % PERIOD_PALETTE.length];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleFocusPeriod(p.id)}
                    title="Click to focus and edit this period's income and budget"
                    className="text-left p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 hover:border-blue-400 transition cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-bold text-sm text-slate-900">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        {p.name || 'Unnamed'} ({formatPeriodRange(p)} · {pLen}{' '}
                        {pLen === 1 ? 'mo' : 'mos'})
                      </span>
                      <span className="text-xs font-bold text-blue-600">
                        Edit →
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      Salary: ${formatMoney(pTax?.annualSalaryRate || 0)}/yr ($
                      {formatMoney(pTax?.monthlyNetSalary || 0)}/mo net)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Period Gross: ${formatMoney(pTax?.grossSalary || 0)} sal •
                      ${formatMoney(pTax?.grossBonus || 0)} bon • $
                      {formatMoney(pTax?.grossStock || 0)} stk
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                  Salary / Yr (Annual Rate)
                </label>
                <EditableNumberInput
                  key={`${currentPlan.id}-${currentPeriod.id}-salary`}
                  prefix="$"
                  step="1000"
                  value={activePeriodComp.salary}
                  onChange={(val) => handleCompChange('salary', val)}
                />
                {activePeriodMonths < 12 && (
                  <div className="mt-1 text-[11px] text-blue-700 font-medium">
                    This period ({activePeriodMonths}{' '}
                    {activePeriodMonths === 1 ? 'mo' : 'mos'}): $
                    {formatMoney(activePeriodTax?.grossSalary || 0)} gross
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                  {activePeriodMonths < 12 && !isBonusStockProrated
                    ? 'Bonus (This Period)'
                    : 'Bonus / Yr'}
                </label>
                <EditableNumberInput
                  key={`${currentPlan.id}-${currentPeriod.id}-bonus`}
                  prefix="$"
                  step="1000"
                  value={activePeriodComp.bonus}
                  onChange={(val) => handleCompChange('bonus', val)}
                />
                {activePeriodMonths < 12 && (
                  <div className="mt-1 text-[11px] text-slate-500 font-medium">
                    {isBonusStockProrated
                      ? `Prorated (${activePeriodMonths} ${
                          activePeriodMonths === 1 ? 'mo' : 'mos'
                        }): $${formatMoney(activePeriodTax?.grossBonus || 0)} gross`
                      : 'Exact bonus paid in this period'}
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {isPeriodStockLiquidatable
                      ? activePeriodMonths < 12 && !isBonusStockProrated
                        ? 'Stock (This Period)'
                        : 'Stock Options / Yr'
                      : activePeriodMonths < 12 && !isBonusStockProrated
                        ? 'Stock (Current Price)'
                        : 'Stock (Current Price) / Yr'}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      handleCompChange(
                        'stockLiquidatable',
                        !isPeriodStockLiquidatable
                      )
                    }
                    title={
                      isPeriodStockLiquidatable
                        ? 'Stock in this period can be liquidated: included in Saved, Net Worth & Total Take-Home'
                        : 'Stock in this period cannot be liquidated: tracked at current price only, excluded from Saved & Net Worth'
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer border ${
                      isPeriodStockLiquidatable
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    {isPeriodStockLiquidatable ? (
                      <>
                        <Unlock className="w-3 h-3" />
                        <span>Liquidatable</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3 h-3" />
                        <span>Not Liquidatable</span>
                      </>
                    )}
                  </button>
                </div>
                <EditableNumberInput
                  key={`${currentPlan.id}-${currentPeriod.id}-stock`}
                  prefix="$"
                  step="1000"
                  value={activePeriodComp.stockOptions}
                  onChange={(val) => handleCompChange('stockOptions', val)}
                />
                {!isPeriodStockLiquidatable &&
                (activePeriodTax?.grossStock || 0) > 0 ? (
                  <div className="mt-1 text-[11px] text-amber-700 font-medium">
                    Current price only — not added to Total Net Worth or Saved
                  </div>
                ) : activePeriodMonths < 12 &&
                  (activePeriodTax?.grossStock || 0) > 0 ? (
                  <div className="mt-1 text-[11px] text-slate-500 font-medium">
                    {isBonusStockProrated
                      ? `Prorated (${activePeriodMonths} ${
                          activePeriodMonths === 1 ? 'mo' : 'mos'
                        }): $${formatMoney(activePeriodTax?.grossStock || 0)} gross`
                      : 'Exact stock vested in this period'}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* Take-Home Strip (Period-focused in Monthly View; Sum of All Periods in Yearly View) */}
          <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            {!isMonthly ? (
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <div className="text-xs text-slate-400">
                    Yearly Net Salary ({trackedMonths}{' '}
                    {trackedMonths === 1 ? 'mo' : 'mos'})
                  </div>
                  <div className="text-xl font-bold text-white">
                    ${formatMoney(yearlyNetSalary)}/yr
                  </div>
                  <div className="text-[11px] text-slate-400">
                    ~${formatMoney(avgMonthlyNetSalary)}/mo avg • $
                    {formatMoney(taxBreakdown.yearly.grossSalary)} gross
                  </div>
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    Yearly Net Bonus{hasMultiplePeriods ? ' (All Periods)' : ''}
                  </div>
                  <div className="text-xl font-bold text-amber-400">
                    ${formatMoney(yearlyNetBonus)}/yr
                  </div>
                  <div className="text-[11px] text-slate-400">
                    ${formatMoney(taxBreakdown.yearly.grossBonus)} gross bonus
                  </div>
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    {hasLiquidatableStock || isStockLiquidatable
                      ? `Yearly Net Stock${hasMultiplePeriods ? ' (All Periods)' : ''}`
                      : 'Stock (Current Price)'}
                  </div>
                  {hasLiquidatableStock || isStockLiquidatable ? (
                    <div>
                      <div className="text-xl font-bold text-indigo-400">
                        ${formatMoney(yearlyNetStock)}/yr
                      </div>
                      <div className="text-[11px] text-slate-400">
                        ${formatMoney(taxBreakdown.yearly.grossLiquidStock)}{' '}
                        gross
                        {hasUnliquidatedStock
                          ? ` • +$${formatMoney(unliquidatedStockGross)} unliq.`
                          : ''}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xl font-bold text-slate-400">
                        ${formatMoney(unliquidatedStockGross)}
                      </span>
                      <span className="text-[11px] font-semibold text-amber-400/90">
                        (Unliquidated • Excluded)
                      </span>
                    </div>
                  )}
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    Total Yearly Take-Home ({trackedMonths}{' '}
                    {trackedMonths === 1 ? 'mo' : 'mos'})
                  </div>
                  <div className="text-xl font-bold text-emerald-400">
                    ${formatMoney(yearlyNetTotal)}/yr
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <div className="text-xs text-slate-400">
                    {hasMultiplePeriods
                      ? `Monthly Salary (${currentPeriod.name || 'Period'})`
                      : 'Monthly Salary'}
                  </div>
                  <div className="text-xl font-bold text-white">
                    ${formatMoney(monthlyNetSalary)}/mo
                  </div>
                  <div className="text-[11px] text-slate-400">
                    ${formatMoney(activePeriodTax?.netSalary || 0)} net over{' '}
                    {activePeriodMonths}{' '}
                    {activePeriodMonths === 1 ? 'mo' : 'mos'}
                  </div>
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    {hasMultiplePeriods ? 'Period Net Bonus' : 'Net Bonus'}
                  </div>
                  <div className="text-xl font-bold text-amber-400">
                    $
                    {formatMoney(
                      hasMultiplePeriods
                        ? activePeriodTax?.netBonus || 0
                        : yearlyNetBonus
                    )}
                    {hasMultiplePeriods ? '' : '/yr'}
                  </div>
                  {hasMultiplePeriods && (
                    <div className="text-[11px] text-slate-400">
                      Year total: ${formatMoney(yearlyNetBonus)}/yr
                    </div>
                  )}
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    {isPeriodStockLiquidatable
                      ? hasMultiplePeriods
                        ? 'Period Net Stock'
                        : 'Net Stock (Liquidatable)'
                      : 'Stock (Current Price)'}
                  </div>
                  {isPeriodStockLiquidatable ? (
                    <div>
                      <div className="text-xl font-bold text-indigo-400">
                        $
                        {formatMoney(
                          hasMultiplePeriods
                            ? activePeriodTax?.netStock || 0
                            : yearlyNetStock
                        )}
                        {hasMultiplePeriods ? '' : '/yr'}
                      </div>
                      {hasMultiplePeriods && (
                        <div className="text-[11px] text-slate-400">
                          Year total: ${formatMoney(yearlyNetStock)}/yr
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-xl font-bold text-slate-400">
                        ${formatMoney(activePeriodTax?.grossStock || 0)}
                      </span>
                      <span className="text-[11px] font-semibold text-amber-400/90">
                        (Unliquidated • Excluded)
                      </span>
                    </div>
                  )}
                </div>

                <div className="h-8 w-px bg-slate-700 hidden sm:block" />

                <div>
                  <div className="text-xs text-slate-400">
                    {hasMultiplePeriods
                      ? `Period Take-Home (${activePeriodMonths} ${
                          activePeriodMonths === 1 ? 'mo' : 'mos'
                        })`
                      : trackedMonths < 12
                        ? `Total Take-Home (${trackedMonths} mo)`
                        : 'Total Yearly Take-Home'}
                  </div>
                  <div className="text-xl font-bold text-emerald-400">
                    $
                    {formatMoney(
                      hasMultiplePeriods
                        ? activePeriodTax?.netTotalTakeHome || 0
                        : yearlyNetTotal
                    )}
                    {hasMultiplePeriods ? '' : '/yr'}
                  </div>
                  {hasMultiplePeriods && (
                    <div className="text-[11px] text-slate-400">
                      Year total: ${formatMoney(yearlyNetTotal)}/yr
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowTaxDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 px-3 py-2 rounded-lg cursor-pointer"
            >
              Taxes
              {showTaxDetails ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
          </div>

          {showTaxDetails && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Federal Tax</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  ${formatMoney(taxBreakdown.yearly.taxes.federalIncomeTax)}/yr
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">FICA</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  ${formatMoney(taxBreakdown.yearly.taxes.totalFicaTax)}/yr
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">WA Payroll</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  ${formatMoney(taxBreakdown.yearly.taxes.totalWaTax)}/yr
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-emerald-700">WA Income Tax</div>
                <div className="text-sm font-bold text-emerald-900 mt-0.5">$0</div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* View Switcher Bar */}
        {isPlanner && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1.5 rounded-xl bg-white border border-slate-200 shadow-xs">
            <button
              type="button"
              onClick={() => setActiveTab('monthly')}
              className={`px-5 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
                isMonthly
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly View
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('yearly')}
              className={`px-5 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
                !isMonthly
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Yearly View
            </button>
          </div>
        </div>
        )}

        {/* Spend Tracker View */}
        {isSpendTracker && (
          <SpendTrackerPage
            plans={plans}
            sortedPlans={sortedPlans}
            activePlanId={activePlanId}
            onSelectPlan={setActivePlanId}
            spendEntries={spendEntries}
            onAddSpendEntry={(entry) =>
              setSpendEntries((prev) => [entry, ...prev])
            }
            onDeleteSpendEntry={(id) =>
              setSpendEntries((prev) => prev.filter((e) => e.id !== id))
            }
          />
        )}

        {/* Accounts View */}
        {isAccounts && (
          <div className="space-y-6">
            {/* Summary card */}
            <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Total Balance
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'}
                  </p>
                </div>
                <div className="text-3xl font-bold text-slate-900">
                  ${formatMoney(totalBalance(accounts))}
                </div>
              </div>
            </div>

            {/* Add account form */}
            {showAccountForm ? (
              <div className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-4">
                <h3 className="text-sm font-bold text-slate-900">Add Account</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    value={newAccountName}
                    onChange={(e) => setNewAccountName(e.target.value)}
                    placeholder="Account name (e.g. Checking)"
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                  <select
                    value={newAccountType}
                    onChange={(e) => setNewAccountType(e.target.value)}
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ACCOUNT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    value={newAccountBalance}
                    onChange={(e) => setNewAccountBalance(e.target.value)}
                    placeholder="Starting balance"
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleAddAccount({
                        name: newAccountName,
                        type: newAccountType,
                        balance: newAccountBalance,
                      });
                      setNewAccountName('');
                      setNewAccountBalance('');
                      setNewAccountType('checking');
                      setShowAccountForm(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAccountForm(false)}
                    className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAccountForm(true)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border-2 border-dashed border-slate-300 text-sm font-semibold text-slate-600 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50/50 transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Add Account</span>
              </button>
            )}

            {/* Account list */}
            {accounts.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 shadow-xs border border-slate-200/80 text-center">
                <Wallet className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <p className="text-sm text-slate-500">
                  No accounts yet. Add your checking, savings, or investment
                  accounts to track their balances here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {accounts.map((account) => (
                  <div
                    key={account.id}
                    className="bg-white rounded-2xl p-5 shadow-xs border border-slate-200/80 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: account.color }}
                        />
                        <input
                          type="text"
                          value={account.name}
                          onChange={(e) =>
                            handleUpdateAccount(account.id, { name: e.target.value })
                          }
                          aria-label="Account name"
                          className="text-base font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-blue-600 focus:outline-none focus:ring-0 px-0.5 py-0.5 min-w-0 w-full"
                        />
                        <select
                          value={account.type}
                          onChange={(e) =>
                            handleUpdateAccount(account.id, {
                              type: e.target.value,
                              color: ACCOUNT_TYPE_COLORS[e.target.value] || account.color,
                            })
                          }
                          aria-label="Account type"
                          className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 focus:outline-none focus:border-blue-600 cursor-pointer"
                        >
                          {ACCOUNT_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {ACCOUNT_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAccount(account.id)}
                        title="Delete account"
                        aria-label={`Delete ${account.name}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="text-2xl font-bold text-slate-900">
                          ${formatMoney(account.balance)}
                        </div>
                        <EditableNumberInput
                          value={account.balance}
                          prefix="$"
                          onChange={(val) =>
                            handleUpdateAccount(account.id, { balance: Math.max(0, val) })
                          }
                          className="w-40"
                          step="0.01"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          value={accountAddAmount[account.id] || ''}
                          onChange={(e) =>
                            setAccountAddAmount((prev) => ({
                              ...prev,
                              [account.id]: e.target.value,
                            }))
                          }
                          placeholder="Add $"
                          aria-label={`Add money to ${account.name}`}
                          className="w-28 border border-slate-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            handleAddMoneyToAccount(account.id, accountAddAmount[account.id]);
                            setAccountAddAmount((prev) => ({ ...prev, [account.id]: '' }));
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Add Money</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Multi-Year Savings & Investments View */}
        {isMultiYear && multiYearData && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Multi-Year Savings & Investments ({multiYearData.startYearLabel} –{' '}
                    {multiYearData.endYearLabel})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Combined savings and investments across {multiYearData.yearCount}{' '}
                    {multiYearData.yearCount === 1 ? 'year' : 'years'} (Salary + Bonus +
                    Liquidatable Stock)
                  </p>
                </div>

                {sortedPlans.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700">
                    <span className="text-slate-400 uppercase tracking-wider">
                      From
                    </span>
                    <select
                      aria-label="Start Year"
                      value={multiYearData.validStartId}
                      onChange={(e) => setRangeStartPlanId(e.target.value)}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 font-bold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                    >
                      {sortedPlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.year || '----'}
                        </option>
                      ))}
                    </select>
                    <span className="text-slate-400 uppercase tracking-wider">
                      To
                    </span>
                    <select
                      aria-label="End Year"
                      value={multiYearData.validEndId}
                      onChange={(e) => setRangeEndPlanId(e.target.value)}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 font-bold text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer"
                    >
                      {sortedPlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.year || '----'}
                        </option>
                      ))}
                    </select>
                    {(multiYearData.validStartId !== sortedPlans[0].id ||
                      multiYearData.validEndId !==
                        sortedPlans[sortedPlans.length - 1].id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setRangeStartPlanId(sortedPlans[0].id);
                          setRangeEndPlanId(
                            sortedPlans[sortedPlans.length - 1].id
                          );
                        }}
                        className="ml-1 text-blue-600 hover:underline cursor-pointer"
                      >
                        All Years
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Top Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-violet-50/80 border border-violet-200">
                  <div className="text-xs font-bold text-violet-800">
                    Total Saved & Invested ({multiYearData.overallSavingsRate.toFixed(0)}%)
                  </div>
                  <div className="text-2xl font-bold text-violet-900 mt-1">
                    ${formatMoney(multiYearData.totalSaved)}
                  </div>
                  <div className="text-[11px] text-violet-700 mt-1">
                    Across {multiYearData.yearCount}{' '}
                    {multiYearData.yearCount === 1 ? 'year' : 'years'} (
                    {multiYearData.startYearLabel}–{multiYearData.endYearLabel})
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-blue-50/80 border border-blue-200">
                  <div className="text-xs font-bold text-blue-800">
                    Total Net Worth Added
                  </div>
                  <div className="text-2xl font-bold text-blue-900 mt-1">
                    ${formatMoney(multiYearData.totalNetWorth)}
                  </div>
                  <div className="text-[11px] text-blue-700 mt-1">
                    Includes ${formatMoney(multiYearData.totalLeftover)} unallocated leftover
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs font-medium text-slate-500">
                    Average Saved / Year
                  </div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">
                    $
                    {formatMoney(
                      multiYearData.yearCount > 0
                        ? multiYearData.totalSaved / multiYearData.yearCount
                        : 0
                    )}
                    /yr
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    ~$
                    {formatMoney(
                      multiYearData.totalTrackedMonths > 0
                        ? multiYearData.totalSaved /
                            multiYearData.totalTrackedMonths
                        : 0
                    )}
                    /mo average ({multiYearData.totalTrackedMonths} mo tracked)
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-xs font-medium text-emerald-800">
                    Cumulative Net Take-Home
                  </div>
                  <div className="text-2xl font-bold text-emerald-900 mt-1">
                    ${formatMoney(multiYearData.totalTakeHome)}
                  </div>
                  <div className="text-[11px] text-emerald-700 mt-1">
                    Sal ${formatMoney(multiYearData.totalSalarySaved)} + Bon $
                    {formatMoney(multiYearData.totalBonusSaved)}
                    {multiYearData.totalLiquidStockSaved > 0
                      ? ` + Stk $${formatMoney(multiYearData.totalLiquidStockSaved)}`
                      : ''}{' '}
                    saved
                  </div>
                </div>
              </div>

              {/* Source Breakdown Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-900 text-white">
                <div className="p-3 rounded-lg bg-slate-800/80">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Salary Savings & Investments
                  </div>
                  <div className="text-lg font-bold text-white mt-0.5">
                    ${formatMoney(multiYearData.totalSalarySaved)}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {multiYearData.totalSaved > 0
                      ? (
                          (multiYearData.totalSalarySaved /
                            multiYearData.totalSaved) *
                          100
                        ).toFixed(0)
                      : 0}
                    % of total saved
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-800/80">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-400">
                    Bonus Savings & Investments
                  </div>
                  <div className="text-lg font-bold text-amber-300 mt-0.5">
                    ${formatMoney(multiYearData.totalBonusSaved)}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {multiYearData.totalSaved > 0
                      ? (
                          (multiYearData.totalBonusSaved /
                            multiYearData.totalSaved) *
                          100
                        ).toFixed(0)
                      : 0}
                    % of total saved
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-800/80">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-400">
                    Liquidatable Stock / Equity
                  </div>
                  <div className="text-lg font-bold text-indigo-300 mt-0.5">
                    ${formatMoney(multiYearData.totalLiquidStockSaved)}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {multiYearData.totalSaved > 0
                      ? (
                          (multiYearData.totalLiquidStockSaved /
                            multiYearData.totalSaved) *
                          100
                        ).toFixed(0)
                      : 0}
                    % of total saved
                    {multiYearData.totalUnliquidatedStock > 0
                      ? ` ($${formatMoney(multiYearData.totalUnliquidatedStock)} unliquidated excluded)`
                      : ''}
                  </div>
                </div>
              </div>

              {/* Year-by-Year Progression Table */}
              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                  Year-by-Year Savings & Cumulative Progression
                </div>

                {multiYearData.perYearRows.map((row) => {
                  const barPct =
                    multiYearData.totalSaved > 0
                      ? Math.min(
                          100,
                          (row.cumulativeSaved / multiYearData.totalSaved) * 100
                        )
                      : 0;
                  return (
                    <div
                      key={row.id}
                      onClick={() => {
                        setActivePlanId(row.id);
                        setActivePeriodId(null);
                        setSplitAtMonth(null);
                        setActiveMainView('planner');
                      }}
                      title={`Click to open ${row.year} in Budget Planner`}
                      className={`p-4 rounded-xl border transition cursor-pointer ${
                        row.id === currentPlan.id
                          ? 'bg-blue-50/40 border-blue-300'
                          : 'bg-slate-50 border-slate-200/80 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                              {row.year}
                            </span>
                            {row.yrTrackedMonths < 12 && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                                {row.yrTrackedMonths}{' '}
                                {row.yrTrackedMonths === 1 ? 'mo' : 'mos'} (
                                {row.yrRangeLabel})
                              </span>
                            )}
                            <span className="font-bold text-slate-900">
                              +${formatMoney(row.yrSaved)} saved
                            </span>
                            <span className="text-xs font-semibold text-violet-700 bg-violet-100 px-2 py-0.5 rounded-full">
                              {row.yrSavingsRate.toFixed(0)}% of take-home
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1.5">
                            <span>
                              Salary Saved: ${formatMoney(row.yrSalarySaved)}
                            </span>
                            <span>•</span>
                            <span>
                              Bonus Saved: ${formatMoney(row.yrBonusSaved)}
                            </span>
                            {row.yrLiquidStock > 0 && (
                              <>
                                <span>•</span>
                                <span>
                                  Liquid Stock: ${formatMoney(row.yrLiquidStock)}
                                </span>
                              </>
                            )}
                            {row.yrGrossStock > 0 && (
                              <>
                                <span>•</span>
                                <span className="text-amber-700">
                                  Unliquidated Stock ($
                                  {formatMoney(row.yrGrossStock)}) excluded
                                </span>
                              </>
                            )}
                            {row.yrLeftover > 0 && (
                              <>
                                <span>•</span>
                                <span className="text-emerald-700">
                                  Leftover: +${formatMoney(row.yrLeftover)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="sm:text-right shrink-0">
                          <div className="text-xs text-slate-500">
                            Cumulative Saved through {row.year}
                          </div>
                          <div className="text-lg font-bold text-violet-800">
                            ${formatMoney(row.cumulativeSaved)}
                          </div>
                          <div className="text-[11px] font-medium text-blue-700">
                            Cumulative Net Worth: $
                            {formatMoney(row.cumulativeNetWorth)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-violet-600 rounded-full transition-all"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Combined Savings & Investment Categories Breakdown */}
              {multiYearData.savedCategoryBreakdown.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                    Combined Savings & Investments by Category (
                    {multiYearData.startYearLabel}–{multiYearData.endYearLabel})
                  </div>

                  <BudgetPieChart
                    items={multiYearData.savedCategoryBreakdown}
                    totalBase={multiYearData.totalSaved}
                  />

                  <div className="space-y-2.5">
                    {multiYearData.savedCategoryBreakdown.map((item) => {
                      const pct =
                        multiYearData.totalSaved > 0
                          ? (item.amount / multiYearData.totalSaved) * 100
                          : 0;
                      return (
                        <div
                          key={item.id}
                          className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className="w-3.5 h-3.5 rounded-full shrink-0"
                              style={{ backgroundColor: item.color }}
                            />
                            <div>
                              <div className="font-semibold text-slate-900">
                                {item.name}
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-0.5">
                                {item.salaryAmount > 0 && (
                                  <span>
                                    From Salary: ${formatMoney(item.salaryAmount)}
                                  </span>
                                )}
                                {item.bonusAmount > 0 && (
                                  <span>
                                    From Bonus: ${formatMoney(item.bonusAmount)}
                                  </span>
                                )}
                                {item.stockAmount > 0 && (
                                  <span>
                                    From Liquid Stock: $
                                    {formatMoney(item.stockAmount)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="sm:text-right">
                            <div className="text-base font-bold text-slate-900">
                              ${formatMoney(item.amount)}
                            </div>
                            <div className="text-xs font-medium text-slate-500">
                              {pct.toFixed(1)}% of total saved
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Salary Spending Card (Monthly = Active Period; Yearly = Total Year Across All Periods) */}
        {isPlanner && (
        <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900">
                {isMonthly ? 'Monthly Salary Budget' : 'Yearly Salary Budget'}
              </h2>
              {!isMonthly ? (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  All Periods Combined · {getTrackedRangeLabel(currentPlan)} (
                  {trackedMonths} {trackedMonths === 1 ? 'mo' : 'mos'})
                </span>
              ) : (
                <span
                  style={{
                    backgroundColor: `${activePeriodColor}15`,
                    borderColor: `${activePeriodColor}45`,
                    color: activePeriodColor,
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activePeriodColor }}
                  />
                  <span>
                    {currentPeriod.name || 'Period'} ·{' '}
                    {formatPeriodRange(currentPeriod)} ({activePeriodMonths}{' '}
                    {activePeriodMonths === 1 ? 'mo' : 'mos'})
                  </span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {sortedPlans.length > 1 && (
                <button
                  type="button"
                  onClick={handleSyncSalaryCategoriesToAllYears}
                  title="Copy this salary budget mix to every period of all other budget years (scaled to each period's net salary)"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition cursor-pointer"
                >
                  {syncFeedback === 'salary' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700 font-bold">Synced!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Sync across years</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={handleResetSalaryCategories}
                title={
                  !isMonthly && hasMultiplePeriods
                    ? 'Reset all periods in this year to recommended percentages'
                    : 'Reset categories to recommended percentages'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>

          <div
            className={`grid grid-cols-1 ${
              isMonthly ? 'sm:grid-cols-3' : 'sm:grid-cols-4'
            } gap-4`}
          >
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Salary Take-Home</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                ${formatMoneyWithCents(activeSalaryTakeHome)}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">
                Spent ({activeSpentPercent.toFixed(0)}%)
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                ${formatMoneyWithCents(activeSpent)}
              </div>
            </div>

            {!isMonthly && (
              <div className="p-4 rounded-xl bg-violet-50/70 border border-violet-200">
                <div className="text-xs font-medium text-violet-700">
                  Saved ({yearlySalarySavedPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-violet-800 mt-1">
                  ${formatMoneyWithCents(yearlySalarySaved)}
                </div>
              </div>
            )}

            <div
              className={`p-4 rounded-xl border ${
                activeLeftover >= 0
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-red-50/70 border-red-200'
              }`}
            >
              <div
                className={`text-xs font-medium ${
                  activeLeftover >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {activeLeftover >= 0 ? 'Leftover' : 'Over'} (
                {Math.max(0, 100 - activeSpentPercent).toFixed(0)}%)
              </div>
              <div
                className={`text-2xl font-bold mt-1 ${
                  activeLeftover >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                ${formatMoneyWithCents(activeLeftover)}
              </div>
            </div>
          </div>

          <BudgetPieChart
            items={salaryPieItems}
            totalBase={activeSalaryTakeHome}
          />

          {!isMonthly && hasMultiplePeriods ? (
            <div className="space-y-3">
              {aggregatedSalaryCategories.map((item) => {
                const viewAmount = roundCents(item.yearlyAmount);
                const pct =
                  activeSalaryTakeHome > 0
                    ? Math.round(
                        ((item.yearlyAmount / activeSalaryTakeHome) * 100) * 10
                      ) / 10
                    : 0;
                return (
                  <div
                    key={item.key}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col gap-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-[180px]">
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) =>
                            handleCategoryNameChange(
                              item.id,
                              e.target.value,
                              item.key
                            )
                          }
                          className="font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none py-0.5 w-full"
                        />
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 flex-1 justify-end">
                        <div
                          title={`${pct.toFixed(
                            1
                          )}% of total yearly salary across all periods`}
                          className="w-full sm:w-32 h-2 rounded-full bg-slate-200 overflow-hidden"
                        >
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, Math.max(0, pct))}%`,
                              backgroundColor: item.color || '#2563eb',
                            }}
                          />
                        </div>

                        <div
                          title="Summed yearly total across all periods in this year (click a period pill below to edit monthly amounts)"
                          className="relative flex items-center w-32"
                        >
                          <span className="absolute left-3 text-slate-400 font-medium select-none">
                            $
                          </span>
                          <div className="w-full bg-white border border-slate-200 rounded-xl py-2 pl-7 pr-3 font-semibold text-slate-900">
                            {formatMoneyWithCents(viewAmount)}
                          </div>
                        </div>

                        <div
                          title="Share of total yearly net salary across all periods"
                          className="relative flex items-center w-24"
                        >
                          <div className="w-full bg-white border border-slate-200 rounded-xl py-2 pl-3 pr-8 font-semibold text-slate-900">
                            {pct}
                          </div>
                          <span className="absolute right-3 text-slate-400 text-sm font-medium select-none">
                            %
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleDeleteCategoryAcrossPlan(item.key, item.id)
                          }
                          title="Delete category across all periods in this year"
                          className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-6">
                      {item.byPeriod.map((bp) => (
                        <button
                          key={bp.periodId}
                          type="button"
                          onClick={() => handleFocusPeriod(bp.periodId)}
                          title={`Click to focus and edit ${bp.periodName} (${bp.range})`}
                          className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-600 hover:border-blue-400 hover:text-blue-700 transition cursor-pointer"
                        >
                          {bp.periodName} ({bp.range}): $
                          {formatMoneyWithCents(bp.monthlyAmount)}/mo × {bp.months} = $
                          {formatMoneyWithCents(bp.monthlyAmount * bp.months)}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {activeCategories.map((cat) => {
                const monthlyAmt = Number(cat.monthlyAmount) || 0;
                const viewAmount = roundCents(monthlyAmt * viewMultiplier);
                const pct =
                  activeSalaryTakeHome > 0
                    ? Math.round(
                        ((viewAmount / activeSalaryTakeHome) * 100) * 10
                      ) / 10
                    : 0;

                return (
                  <div
                    key={`${currentPlan.id}-${currentPeriod.id}-${cat.id}`}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-[180px]">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <input
                        type="text"
                        value={cat.name}
                        onChange={(e) =>
                          handleCategoryNameChange(cat.id, e.target.value)
                        }
                        className="font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none py-0.5 w-full"
                      />
                    </div>

                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 flex-1 justify-end">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        disabled={Boolean(cat.locked)}
                        value={Math.min(100, pct)}
                        onChange={(e) =>
                          handleCategoryPercentChange(cat.id, e.target.value)
                        }
                        className={`w-full sm:w-32 ${
                          cat.locked ? 'opacity-40 cursor-not-allowed' : ''
                        }`}
                      />

                      <EditableNumberInput
                        prefix="$"
                        step="0.01"
                        formatCents
                        disabled={Boolean(cat.locked)}
                        value={viewAmount}
                        onChange={(val) =>
                          handleCategoryAmountChange(cat.id, val)
                        }
                        className="w-32"
                      />

                      <EditableNumberInput
                        suffix="%"
                        step="1"
                        disabled={Boolean(cat.locked)}
                        value={pct}
                        onChange={(val) =>
                          handleCategoryPercentChange(cat.id, val)
                        }
                        className="w-24"
                      />

                      <button
                        type="button"
                        onClick={() => handleToggleCategoryLock(cat.id)}
                        title={
                          cat.locked ? 'Unlock category' : 'Lock category'
                        }
                        className={`p-2 rounded-lg transition cursor-pointer ${
                          cat.locked
                            ? 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                            : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                        }`}
                      >
                        {cat.locked ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(cat.id)}
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleAddCategory}
            className="pt-2 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              placeholder="New category..."
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              className="flex-1 min-w-[180px] bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
            />
            <EditableNumberInput
              suffix="%"
              value={newCategoryPercent}
              onChange={(val) => setNewCategoryPercent(String(val))}
              className="w-24"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          </form>
        </div>
        )}

        {/* Yearly Bonus Split Section (Shown in Yearly Tab Only) */}
        {isPlanner && !isMonthly && (
          <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Yearly Bonus Split
              </h2>
              <div className="flex items-center gap-2">
                {sortedPlans.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSyncBonusCategoriesToAllYears}
                    title="Copy these bonus categories to all other budget years (scaled to each year's net bonus)"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition cursor-pointer"
                  >
                    {syncFeedback === 'bonus' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700 font-bold">Synced!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sync across years</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetBonusCategories}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Bonus
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200">
                <div className="text-xs font-medium text-amber-800">
                  Bonus Take-Home
                </div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  ${formatMoneyWithCents(yearlyNetBonus)}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-medium text-slate-500">
                  Allocated ({bonusSpentPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  ${formatMoneyWithCents(totalBonusSpent)}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-violet-50/70 border border-violet-200">
                <div className="text-xs font-medium text-violet-700">
                  Saved ({yearlyBonusSavedPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-violet-800 mt-1">
                  ${formatMoneyWithCents(yearlyBonusSaved)}
                </div>
              </div>

              <div
                className={`p-4 rounded-xl border ${
                  bonusLeftover >= 0
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-red-50/70 border-red-200'
                }`}
              >
                <div
                  className={`text-xs font-medium ${
                    bonusLeftover >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {bonusLeftover >= 0 ? 'Leftover' : 'Over'} (
                  {Math.max(0, 100 - bonusSpentPercent).toFixed(0)}%)
                </div>
                <div
                  className={`text-2xl font-bold mt-1 ${
                    bonusLeftover >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  ${formatMoneyWithCents(bonusLeftover)}
                </div>
              </div>
            </div>

            <BudgetPieChart items={bonusPieItems} totalBase={yearlyNetBonus} />

            <div className="space-y-3">
              {bonusCategories.map((cat) => {
                const yearlyAmt = roundCents(Number(cat.yearlyAmount) || 0);
                const pct =
                  yearlyNetBonus > 0
                    ? Math.round(((yearlyAmt / yearlyNetBonus) * 100) * 10) / 10
                    : 0;

                return (
                  <div
                    key={cat.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-[180px]">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <input
                        type="text"
                        value={cat.name}
                        onChange={(e) =>
                          handleBonusNameChange(cat.id, e.target.value)
                        }
                        className="font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none py-0.5 w-full"
                      />
                    </div>

                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 flex-1 justify-end">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        disabled={Boolean(cat.locked)}
                        value={Math.min(100, pct)}
                        onChange={(e) =>
                          handleBonusPercentChange(cat.id, e.target.value)
                        }
                        className={`w-full sm:w-32 ${
                          cat.locked ? 'opacity-40 cursor-not-allowed' : ''
                        }`}
                      />

                      <EditableNumberInput
                        prefix="$"
                        step="0.01"
                        formatCents
                        disabled={Boolean(cat.locked)}
                        value={yearlyAmt}
                        onChange={(val) => handleBonusAmountChange(cat.id, val)}
                        className="w-32"
                      />

                      <EditableNumberInput
                        suffix="%"
                        step="1"
                        disabled={Boolean(cat.locked)}
                        value={pct}
                        onChange={(val) => handleBonusPercentChange(cat.id, val)}
                        className="w-24"
                      />

                      <button
                        type="button"
                        onClick={() => handleToggleBonusLock(cat.id)}
                        title={cat.locked ? 'Unlock category' : 'Lock category'}
                        className={`p-2 rounded-lg transition cursor-pointer ${
                          cat.locked
                            ? 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                            : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                        }`}
                      >
                        {cat.locked ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteBonusCategory(cat.id)}
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={handleAddBonusCategory}
              className="pt-2 flex flex-wrap items-center gap-3"
            >
              <input
                type="text"
                placeholder="New bonus category..."
                value={newBonusCatName}
                onChange={(e) => setNewBonusCatName(e.target.value)}
                className="flex-1 min-w-[180px] bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
              />
              <EditableNumberInput
                suffix="%"
                value={newBonusCatPercent}
                onChange={(val) => setNewBonusCatPercent(String(val))}
                className="w-24"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </form>
          </div>
        )}

        {/* Yearly Total Combined Section (Monthly + Bonus + Stock, Shown in Yearly Tab Only) */}
        {isPlanner && !isMonthly && (
          <div className="bg-white rounded-2xl p-6 shadow-xs border border-slate-200/80 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Yearly Total (Salary + Bonus + Stock Combined)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Summary combining Tracked Salary ({trackedMonths}{' '}
                  {trackedMonths === 1 ? 'month' : 'months'} ·{' '}
                  {getTrackedRangeLabel(currentPlan)}), Annual Bonus, and Stock
                  Options
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleYearStockLiquidatable}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer border ${
                    isStockLiquidatable
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  {isStockLiquidatable ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Stock: Liquidatable (Included in Total & Saved)</span>
                    </>
                  ) : hasLiquidatableStock && hasUnliquidatedStock ? (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Stock: Mixed Across Periods (Click to Liquidate All)</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>
                        Stock: Not Liquidatable (Current Price Only — Excluded)
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* 3-Source Combined Pillars (Monthly + Bonus + Stock) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-900 text-white">
              <div className="p-3 rounded-lg bg-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  1. Tracked Salary (×{trackedMonths}{' '}
                  {trackedMonths === 1 ? 'mo' : 'mos'})
                </div>
                <div className="text-lg font-bold text-white mt-0.5">
                  ${formatMoney(yearlyNetSalary)}/yr
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  {hasMultiplePeriods ? '~' : ''}$
                  {formatMoney(avgMonthlyNetSalary)}/mo net take-home
                  {hasMultiplePeriods ? ' avg' : ''}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-400">
                  2. Annual Bonus (Net)
                </div>
                <div className="text-lg font-bold text-amber-300 mt-0.5">
                  ${formatMoney(yearlyNetBonus)}/yr
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  ${formatMoney(taxBreakdown.yearly.grossBonus)} gross bonus
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-400">
                    3. Stock / Equity
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      isStockLiquidatable
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {isStockLiquidatable
                      ? 'Liquidatable'
                      : hasLiquidatableStock && hasUnliquidatedStock
                        ? 'Mixed'
                        : 'Not Liquidatable'}
                  </span>
                </div>
                {hasLiquidatableStock || isStockLiquidatable ? (
                  <>
                    <div className="text-lg font-bold text-indigo-300 mt-0.5">
                      ${formatMoney(yearlyNetStock)}/yr
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      ${formatMoney(taxBreakdown.yearly.grossLiquidStock)} gross
                      liquidatable
                      {hasUnliquidatedStock
                        ? ` • +$${formatMoney(unliquidatedStockGross)} unliq. excluded`
                        : ' • Added to Saved & Net Worth'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-lg font-bold text-slate-400 mt-0.5">
                      $0 included{' '}
                      <span className="text-xs font-normal text-amber-300">
                        (${formatMoney(unliquidatedStockGross)} current price)
                      </span>
                    </div>
                    <div className="text-xs text-amber-400/90 mt-0.5">
                      Not liquidatable — excluded from Total, Saved & Net Worth
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Combined Summary & Net Worth Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-medium text-slate-500">
                  Combined Take-Home
                </div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  ${formatMoney(yearlyNetTotal)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Salary + Bonus{yearlyNetStock > 0 ? ' + Stock' : ''}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-medium text-slate-500">
                  Total Allocated ({combinedAllocatedPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  ${formatMoney(combinedTotalAllocated)}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Expenses: ${formatMoney(combinedNonSavingsSpent)}/yr
                </div>
              </div>

              <div className="p-4 rounded-xl bg-violet-50/70 border border-violet-200">
                <div className="text-xs font-medium text-violet-700">
                  Total Saved ({combinedSavedPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-violet-800 mt-1">
                  ${formatMoney(combinedTotalSaved)}
                </div>
                <div className="text-[11px] text-violet-600 mt-1">
                  Sal ${formatMoney(yearlySalarySaved)} + Bon $
                  {formatMoney(yearlyBonusSaved)}
                  {yearlyNetStock > 0
                    ? ` + Stk $${formatMoney(yearlyNetStock)}`
                    : ''}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="text-xs font-medium text-emerald-700">
                  Total Leftover ({combinedLeftoverPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-emerald-700 mt-1">
                  ${formatMoney(combinedTotalLeftover)}
                </div>
                <div className="text-[11px] text-emerald-600 mt-1">
                  Sal ${formatMoney(yearlySalaryLeftover)} + Bon $
                  {formatMoney(bonusLeftover)}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-blue-50/80 border border-blue-200">
                <div className="text-xs font-bold text-blue-800">
                  Total Year Net Worth ({combinedNetWorthPercent.toFixed(0)}%)
                </div>
                <div className="text-2xl font-bold text-blue-900 mt-1">
                  ${formatMoney(combinedYearNetWorth)}
                </div>
                <div className="text-[11px] text-blue-700 mt-1">
                  Saved + Leftover
                  {hasUnliquidatedStock ? ' (Excl. unliquidated stock)' : ''}
                </div>
              </div>
            </div>

            <BudgetPieChart
              items={combinedPieItems}
              totalBase={yearlyNetTotal}
            />

            {/* Combined Breakdown Table */}
            <div className="space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                Combined Annual Breakdown (Salary × {trackedMonths}{' '}
                {trackedMonths === 1 ? 'mo' : 'mos'} + Bonus + Stock)
              </div>

              {combinedBreakdownItems.map((item) => {
                const pct =
                  yearlyNetTotal > 0
                    ? Math.round(((item.amount / yearlyNetTotal) * 100) * 10) /
                      10
                    : 0;
                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {item.name}
                          </span>
                          {item.isSaved && (
                            <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded-full bg-violet-100 text-violet-700">
                              Saved / Net Worth
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-0.5">
                          {item.monthlyYearlyAmount > 0 && (
                            <span>
                              Salary ({trackedMonths}{' '}
                              {trackedMonths === 1 ? 'mo' : 'mos'}): $
                              {formatMoneyWithCents(item.monthlyYearlyAmount)}/yr ($
                              {formatMoneyWithCents(
                                trackedMonths > 0
                                  ? item.monthlyYearlyAmount / trackedMonths
                                  : 0
                              )}
                              /mo avg)
                            </span>
                          )}
                          {item.bonusYearlyAmount > 0 && (
                            <span>
                              Bonus: ${formatMoneyWithCents(item.bonusYearlyAmount)}/yr
                            </span>
                          )}
                          {item.stockYearlyAmount > 0 && (
                            <span>
                              Liquidatable Stock (Net): $
                              {formatMoney(item.stockYearlyAmount)}/yr
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 sm:justify-end">
                      <div className="text-right">
                        <div className="text-base font-bold text-slate-900">
                          $
                          {item.stockYearlyAmount > 0
                            ? formatMoney(item.amount)
                            : formatMoneyWithCents(item.amount)}
                          /yr
                        </div>
                        <div className="text-xs font-medium text-slate-500">
                          {pct.toFixed(1)}% of combined take-home
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {hasUnliquidatedStock && unliquidatedStockGross > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-3.5 h-3.5 rounded-full shrink-0 bg-amber-400" />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-800">
                          Stock (Current Price — Not Liquidatable)
                        </span>
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded-full bg-amber-100 text-amber-800">
                          Excluded from Total, Saved & Net Worth
                        </span>
                      </div>
                      <div className="text-xs text-amber-800/80 mt-0.5">
                        Tracked at current price ($
                        {formatMoney(unliquidatedStockGross)} gross) — not
                        counted toward liquid take-home, savings, or year net
                        worth
                      </div>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-base font-bold text-amber-900">
                      ${formatMoney(unliquidatedStockGross)} (Current Price)
                    </div>
                    <div className="text-xs font-medium text-amber-700">
                      $0 added to yearly total
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
