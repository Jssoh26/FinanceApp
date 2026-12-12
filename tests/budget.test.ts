import { describe, expect, it } from 'vitest';
import { computeAllowance } from '@/lib/budget';
import { daysBetween, todaySG, addMonths } from '@/lib/dates';
import { suggestAllocations } from '@/lib/suggestions';
import { computeMonthSummary, type FinanceData } from '@/lib/summary';
import type { Transaction } from '@/lib/types';
import { catId, testCategories, TXN_DEFAULTS } from './helpers';

describe('Singapore dates', () => {
  it('uses the Singapore calendar date, not UTC', () => {
    // 2026-11-30 17:30 UTC is already 1 Dec 01:30 in Singapore.
    expect(todaySG(new Date('2026-11-30T17:30:00Z'))).toBe('2026-12-01');
    expect(todaySG(new Date('2026-11-30T15:59:00Z'))).toBe('2026-11-30');
  });
  it('counts days including today and excluding the reset date', () => {
    expect(daysBetween('2026-11-30', '2026-12-10')).toBe(10);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });
});

describe('daily allowance', () => {
  const today = '2026-11-30';
  it('S$500 − S$120 − S$80 = S$300 left, S$30/day over 10 days', () => {
    const r = computeAllowance({ available: 50000, bills: 12000, savings: 8000, resetDate: '2026-12-10', today });
    expect(r).toEqual({ ok: true, daysRemaining: 10, amountLeft: 30000, flexible: 30000, dailyAllowance: 3000, shortfall: 0 });
  });
  it('shows a shortfall separately and a zero allowance', () => {
    const r = computeAllowance({ available: 10000, bills: 12000, savings: 8000, resetDate: '2026-12-10', today });
    expect(r).toEqual({ ok: true, daysRemaining: 10, amountLeft: -10000, flexible: 0, dailyAllowance: 0, shortfall: 10000 });
  });
  it('requires a future reset date', () => {
    expect(computeAllowance({ available: 1, bills: 0, savings: 0, resetDate: today, today })).toMatchObject({ ok: false });
    expect(computeAllowance({ available: 1, bills: 0, savings: 0, resetDate: '2026-11-01', today })).toMatchObject({ ok: false });
    expect(computeAllowance({ available: 1, bills: 0, savings: 0, resetDate: null, today })).toMatchObject({ ok: false });
  });
  it('rounds the daily allowance down to the cent', () => {
    const r = computeAllowance({ available: 10000, bills: 0, savings: 0, resetDate: '2026-12-03', today });
    expect(r).toMatchObject({ daysRemaining: 3, dailyAllowance: 3333 });
  });
});

let n = 0;
function tx(date: string, amount: number, kind: Transaction['kind'], cat: string | null, importId = 'imp-1'): Transaction {
  return {
    ...TXN_DEFAULTS,
    id: `t${++n}`,
    import_id: importId,
    txn_date: date,
    description: `row ${n}`,
    amount,
    direction: kind === 'income' || kind === 'refund' ? 'credit' : 'debit',
    kind,
    category_id: cat ? catId(cat) : null,
    needs_review: false,
    note: null,
  };
}

function data(partial: Partial<FinanceData> = {}): FinanceData {
  return { categories: testCategories(), transactions: [], manualEntries: [], monthSettings: [], ...partial };
}

describe('month summary', () => {
  it('excludes income and transfers, deducts refunds from their category', () => {
    const s = computeMonthSummary(
      '2026-10',
      data({
        transactions: [
          tx('2026-10-01', 2590, 'expense', 'Shopping & Lifestyle'),
          tx('2026-10-12', 2590, 'refund', 'Shopping & Lifestyle'),
          tx('2026-10-02', 520, 'expense', 'Food'),
          tx('2026-10-03', 30000, 'income', null),
          tx('2026-10-15', 10000, 'transfer', null),
          tx('2026-11-01', 999, 'expense', 'Food'), // other month
        ],
      }),
    );
    expect(s.rows.find((r) => r.name === 'Shopping & Lifestyle')!.spent).toBe(0);
    expect(s.rows.find((r) => r.name === 'Food')!.spent).toBe(520);
    expect(s.totalSpent).toBe(520);
    expect(s.totalIncome).toBe(30000);
    expect(s.totalTransfers).toBe(10000);
  });

  it('resolves a manual/imported overlap without double counting, following the user choice', () => {
    const base = data({
      transactions: [tx('2026-10-02', 520, 'expense', 'Food'), tx('2026-10-05', 480, 'expense', 'Food')],
      manualEntries: [{ id: 'm1', month: '2026-10', category_id: catId('Food'), amount: 1500, note: 'cash meals' }],
    });
    const unresolved = computeMonthSummary('2026-10', base);
    const food = unresolved.rows.find((r) => r.name === 'Food')!;
    expect(food).toMatchObject({ overlap: true, unresolved: true, source: 'imported', spent: 1000, imported: 1000, manual: 1500 });
    expect(unresolved.totalSpent).toBe(1000); // never 2500

    const manual = computeMonthSummary('2026-10', {
      ...base,
      monthSettings: [{ month: '2026-10', category_id: catId('Food'), target: 2000, carryover: null, source: 'manual' }],
    });
    expect(manual.rows.find((r) => r.name === 'Food')).toMatchObject({ unresolved: false, source: 'manual', spent: 1500, target: 2000, overUnder: 500 });
    expect(manual.totalSpent).toBe(1500);
  });

  it('re-importing the same statement does not change totals (duplicate save is blocked upstream)', () => {
    const rows = [tx('2026-10-02', 520, 'expense', 'Food'), tx('2026-10-03', 217, 'expense', 'Transport')];
    const once = computeMonthSummary('2026-10', data({ transactions: rows }));
    // The DB rejects the second save (unique fingerprint), so the data set is identical.
    const again = computeMonthSummary('2026-10', data({ transactions: rows }));
    expect(again.totalSpent).toBe(once.totalSpent);
  });
});

describe('history suggestions (Use previous months)', () => {
  const today = '2026-11-30';
  const history = data({
    transactions: [
      tx('2026-08-03', 30000, 'expense', 'Food'),
      tx('2026-09-03', 30000, 'expense', 'Food'),
      tx('2026-09-04', 10000, 'expense', 'Transport'),
      tx('2026-10-03', 30000, 'expense', 'Food'),
      tx('2026-10-04', 20000, 'expense', 'Transport'),
      tx('2026-10-05', 50000, 'expense', 'Bills'), // covered by bill reserve → excluded
      tx('2026-11-05', 99999, 'expense', 'Entertainment'), // current month → not "complete", ignored
    ],
  });

  it('is hidden when the toggle is off', () => {
    expect(suggestAllocations({ enabled: false, today, data: history, flexible: 30000, daysRemaining: 10 })).toEqual({ status: 'off' });
  });

  it('allocates the flexible budget across non-bill categories using up to 3 complete prior months', () => {
    const r = suggestAllocations({ enabled: true, today, data: history, flexible: 30000, daysRemaining: 10 });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.monthsUsed).toEqual(['2026-10', '2026-09', '2026-08']);
    expect(r.excluded).toEqual(['Bills']);
    // Food avg 300, Transport avg 100 → 75% / 25% of S$300.
    expect(r.items.map((i) => [i.name, i.suggested, i.perDay])).toEqual([
      ['Food', 22500, 2250],
      ['Transport', 7500, 750],
    ]);
    expect(r.items.reduce((s, i) => s + i.suggested, 0)).toBe(30000);
  });

  it('explains insufficient history', () => {
    const r = suggestAllocations({ enabled: true, today, data: data(), flexible: 30000, daysRemaining: 10 });
    expect(r.status).toBe('insufficient');
    if (r.status === 'insufficient') expect(r.reason).toMatch(/Not enough history/);
  });

  it('uses the manual source when the user chose it for an overlap', () => {
    const d = data({
      transactions: [tx('2026-10-02', 1000, 'expense', 'Food')],
      manualEntries: [{ id: 'm', month: '2026-10', category_id: catId('Food'), amount: 3000, note: null }, { id: 'm2', month: '2026-10', category_id: catId('Transport'), amount: 1000, note: null }],
      monthSettings: [{ month: '2026-10', category_id: catId('Food'), target: null, carryover: null, source: 'manual' }],
    });
    const r = suggestAllocations({ enabled: true, today, data: d, flexible: 4000, daysRemaining: 10 });
    expect(r.status === 'ok' && r.items.map((i) => [i.name, i.averageMonthly])).toEqual([
      ['Food', 3000],
      ['Transport', 1000],
    ]);
    expect(r.status === 'ok' && r.note).toMatch(/1 complete month/);
  });
});
