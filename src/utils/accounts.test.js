import { describe, it, expect } from 'vitest';
import {
  createAccount,
  normalizeAccounts,
  totalBalance,
  accountTypeCounts,
  normalizeAccountType,
} from './accounts.js';

describe('accounts', () => {
  it('creates an account with defaults', () => {
    const a = createAccount({ name: 'Checking', type: 'checking', balance: 1500 });
    expect(a.id).toBeTruthy();
    expect(a.name).toBe('Checking');
    expect(a.type).toBe('checking');
    expect(a.balance).toBe(1500);
    expect(a.color).toBe('#2563eb');
  });

  it('clamps negative balances to zero', () => {
    const a = createAccount({ name: 'X', type: 'savings', balance: -50 });
    expect(a.balance).toBe(0);
  });

  it('falls back to other for unknown types', () => {
    expect(normalizeAccountType('crypto')).toBe('other');
    const a = createAccount({ name: 'X', type: 'crypto', balance: 10 });
    expect(a.type).toBe('other');
    expect(a.color).toBe('#64748b');
  });

  it('normalizes a list and drops junk entries', () => {
    const list = normalizeAccounts([
      null,
      { id: 'a1', name: 'Checking', type: 'checking', balance: 100 },
      { name: 'No id', type: 'bogus', balance: '250' },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe('a1');
    expect(list[1].id).toBeTruthy();
    expect(list[1].balance).toBe(250);
    expect(list[1].type).toBe('other');
  });

  it('totals balances', () => {
    expect(totalBalance([{ balance: 100 }, { balance: 250 }, null])).toBe(350);
  });

  it('counts by type', () => {
    const counts = accountTypeCounts([
      { type: 'checking' },
      { type: 'checking' },
      { type: 'savings' },
    ]);
    expect(counts).toEqual({ checking: 2, savings: 1 });
  });
});
