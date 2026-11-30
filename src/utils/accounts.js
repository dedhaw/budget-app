// Account helpers.
//
// Accounts are simple, user-managed balances (checking, savings, investments,
// etc.) that are independent of the budget planner. They are stored alongside
// the year plans in data/budget-data.json under the top-level `accounts` key.

export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'investment',
  'retirement',
  'other',
];

export const ACCOUNT_TYPE_LABELS = {
  checking: 'Checking',
  savings: 'Savings',
  investment: 'Investment',
  retirement: 'Retirement',
  other: 'Other',
};

export const ACCOUNT_TYPE_COLORS = {
  checking: '#2563eb', // blue-600
  savings: '#059669', // emerald-600
  investment: '#7c3aed', // violet-600
  retirement: '#ea580c', // orange-600
  other: '#64748b', // slate-500
};

let idCounter = 0;

export function generateAccountId() {
  idCounter += 1;
  return `acc-${Date.now()}-${idCounter}`;
}

export function normalizeAccountType(type) {
  const t = String(type || '').trim().toLowerCase();
  return ACCOUNT_TYPES.includes(t) ? t : 'other';
}

export function createAccount({ name, type, balance, id, color } = {}) {
  const t = normalizeAccountType(type);
  return {
    id: id || generateAccountId(),
    name: String(name || '').trim() || 'New Account',
    type: t,
    balance: Math.max(0, Number(balance) || 0),
    color: color || ACCOUNT_TYPE_COLORS[t],
    updatedAt: Date.now(),
  };
}

export function normalizeAccounts(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(Boolean)
    .map((a) => {
      const t = normalizeAccountType(a.type);
      return {
        id: a.id || generateAccountId(),
        name: String(a.name || '').trim() || 'Account',
        type: t,
        balance: Math.max(0, Number(a.balance) || 0),
        color: a.color || ACCOUNT_TYPE_COLORS[t],
        updatedAt: a.updatedAt || Date.now(),
      };
    });
}

export function totalBalance(accounts) {
  if (!Array.isArray(accounts)) return 0;
  return accounts.reduce((sum, a) => sum + (Number(a?.balance) || 0), 0);
}

export function accountTypeCounts(accounts) {
  const counts = {};
  if (!Array.isArray(accounts)) return counts;
  for (const a of accounts) {
    const t = normalizeAccountType(a?.type);
    counts[t] = (counts[t] || 0) + 1;
  }
  return counts;
}
