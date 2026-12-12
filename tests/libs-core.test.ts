import { describe, expect, it } from 'vitest';
import { breachCount, isCommonPassword, passwordRules, passwordStrength, validateNewPassword } from '@/lib/password';
import { checkPhone, countryDefaults, currencies, formatDate, isCurrencyCode } from '@/lib/locale';
import { fetchEcbRates, makeConverter, missingRates } from '@/lib/fx';
import { annualEquivalent, goalProgress, monthlyEquivalent, nextOccurrence, occurrences, planDebts, recurringDueBefore } from '@/lib/planning';
import { computeSplit, householdBalances, suggestTransfers } from '@/lib/splits';
import { formatMoney, parseAmount } from '@/lib/money';
import { addMonthsToDate, periodFor, weekStart } from '@/lib/dates';
import type { ExpenseSplit, Goal, GoalContribution, RecurringItem, Settlement, SharedExpense } from '@/lib/types';

describe('password rules', () => {
  it('requires every rule and a matching confirmation', () => {
    expect(validateNewPassword('Short1!', 'Short1!').ok).toBe(false);
    expect(validateNewPassword('alllowercase1!', 'alllowercase1!').errors).toContain('An uppercase letter (A–Z)');
    expect(validateNewPassword('Plum-Kettle-42-Harbour', 'Plum-Kettle-42-Harbor').errors).toContain('Passwords must match');
    expect(validateNewPassword('Plum-Kettle-42-Harbour', 'Plum-Kettle-42-Harbour')).toEqual({ ok: true, errors: [] });
  });

  it('rejects common and personal passwords', () => {
    expect(isCommonPassword('P@ssw0rd2024!')).toBe(true);
    expect(isCommonPassword('Plum-Kettle-42')).toBe(false);
    const rules = passwordRules('Jamie.Tan-2026!', ['jamie.tan@example.com']);
    expect(rules.find((r) => r.id === 'personal')!.ok).toBe(false);
  });

  it('scores strength and caps weak patterns', () => {
    expect(passwordStrength('').level).toBe(0);
    expect(passwordStrength('Password123!').level).toBeLessThanOrEqual(1);
    expect(passwordStrength('Plum-Kettle-42-Harbour').level).toBeGreaterThanOrEqual(3);
  });

  it('checks breaches with k-anonymity and fails open', async () => {
    let url = '';
    const fake = (async (u: string) => {
      url = u;
      // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
      return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await breachCount('password', fake)).toBe(9545824);
    expect(url).toMatch(/\/range\/5BAA6$/); // only the 5-character prefix is sent
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await breachCount('password', offline)).toBeNull();
  });
});

describe('locale', () => {
  it('validates phone numbers per country', () => {
    expect(checkPhone('9123 4567', 'SG')).toMatchObject({ ok: true, e164: '+6591234567' });
    expect(checkPhone('1234', 'SG').ok).toBe(false);
    expect(checkPhone('', 'SG')).toMatchObject({ ok: true, e164: null }); // optional
    expect(checkPhone('012-345 6789', 'MY')).toMatchObject({ ok: true, e164: '+60123456789' });
  });

  it('knows currencies and country defaults', () => {
    expect(isCurrencyCode('SGD')).toBe(true);
    expect(isCurrencyCode('XYZ1')).toBe(false);
    expect(currencies()[0].code).toBe('SGD');
    expect(countryDefaults('MY')).toEqual({ currency: 'MYR', timeZone: 'Asia/Kuala_Lumpur' });
  });

  it('formats dates in the chosen format', () => {
    expect(formatDate('2026-03-04')).toBe('04/03/2026');
    expect(formatDate('2026-03-04', 'MM/DD/YYYY')).toBe('03/04/2026');
    expect(formatDate('2026-03-04', 'D MMM YYYY')).toBe('4 Mar 2026');
  });
});

describe('money and dates', () => {
  it('parses amounts with currency symbols and decimal commas', () => {
    expect(parseAmount('S$1,234.50')).toBe(123450);
    expect(parseAmount('RM 12')).toBe(1200);
    expect(parseAmount('€3,50')).toBe(350);
    expect(parseAmount('(12.00)')).toBe(-1200);
    expect(parseAmount('abc')).toBeNull();
  });

  it('formats money in any currency', () => {
    expect(formatMoney(123450, 'SGD')).toBe('S$1,234.50');
    expect(formatMoney(1500, 'USD')).toBe('$15.00');
    expect(formatMoney(150000, 'JPY')).toBe('¥1,500');
  });

  it('builds periods with comparisons', () => {
    const m = periodFor('month', '2026-03-15');
    expect([m.start, m.end, m.previous!.start, m.previous!.end]).toEqual(['2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28']);
    const custom = periodFor('month', '2026-03-10', { monthStartDay: 25 });
    expect([custom.start, custom.end]).toEqual(['2026-02-25', '2026-03-24']);
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday → Monday
    expect(addMonthsToDate('2026-01-31', 1)).toBe('2026-02-28');
  });
});

describe('fx', () => {
  const rates = [
    { base: 'USD', quote: 'SGD', rate_date: '2026-01-01', rate: 1.3, source: 'ecb' as const },
    { base: 'USD', quote: 'SGD', rate_date: '2026-02-01', rate: 1.35, source: 'ecb' as const },
  ];
  it('converts with the latest rate on or before the date and flags estimates', () => {
    const c = makeConverter(rates, 'SGD');
    expect(c(1000, 'USD', '2026-01-15')).toEqual({ cents: 1300, estimated: true, rate: 1.3, rateDate: '2026-01-01' });
    expect(c(1000, 'USD', '2026-03-01')!.cents).toBe(1350);
    expect(c(1000, 'SGD', '2026-03-01')).toMatchObject({ cents: 1000, estimated: false });
    const back = makeConverter(rates, 'USD');
    expect(back(1300, 'SGD', '2026-01-02')!.cents).toBe(1000); // inverse pair
    expect(missingRates([{ currency: 'EUR', date: '2026-01-01' }], c)).toEqual(['EUR']);
  });

  it('fetches ECB rates with codes and a date only', async () => {
    let url = '';
    const fake = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ date: '2026-01-02', base: 'USD', rates: { SGD: 1.31 } }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await fetchEcbRates('USD', ['SGD', 'USD'], '2026-01-02', fake)).toEqual([{ base: 'USD', quote: 'SGD', rate_date: '2026-01-02', rate: 1.31, source: 'ecb' }]);
    expect(url).toBe('https://api.frankfurter.dev/v1/2026-01-02?base=USD&symbols=SGD');
  });
});

const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1',
  user_id: 'u1',
  household_id: null,
  name: 'Trip',
  kind: 'vacation',
  icon: null,
  color: null,
  target_amount: 120000,
  currency: 'SGD',
  start_date: '2026-01-01',
  target_date: '2026-12-31',
  frequency: 'monthly',
  planned_contribution: null,
  reward_title: null,
  reward_note: null,
  reward_claimed_at: null,
  status: 'active',
  completed_at: null,
  ...over,
});
const contrib = (amount: number, on: string): GoalContribution => ({ id: on, goal_id: 'g1', user_id: 'u1', amount, contributed_on: on, note: null, created_at: on });

describe('planning', () => {
  it('computes goal progress, required pace and milestones', () => {
    const p = goalProgress(goal(), [contrib(30000, '2026-10-01'), contrib(30000, '2026-11-01')], '2026-12-01');
    expect(p).toMatchObject({ saved: 60000, remaining: 60000, pct: 0.5, complete: false, daysLeft: 30 });
    expect(p.perDay).toBe(2000);
    expect(p.milestones.map((m) => m.reached)).toEqual([true, true, false, false]);
    expect(p.recentMonthly).toBeGreaterThan(0);
    expect(p.onTrack).toBe(false); // ~20k/month pace cannot reach 60k in 30 days
    const done = goalProgress(goal(), [contrib(120000, '2026-11-01')], '2026-12-01');
    expect(done).toMatchObject({ complete: true, onTrack: true, remaining: 0 });
  });

  const item = (over: Partial<RecurringItem> = {}): RecurringItem => ({
    id: 'r1',
    user_id: 'u1',
    household_id: null,
    name: 'Phone',
    kind: 'phone',
    direction: 'out',
    amount: 3000,
    currency: 'SGD',
    frequency: 'monthly',
    next_due: '2026-12-15',
    category_id: null,
    status: 'active',
    cancel_by: null,
    reminder_days: 3,
    notes: null,
    ...over,
  });

  it('projects recurring items', () => {
    expect(nextOccurrence('2026-01-31', 'monthly', 31)).toBe('2026-02-28');
    expect(occurrences(item(), '2026-12-01', '2027-02-28')).toEqual(['2026-12-15', '2027-01-15', '2027-02-15']);
    expect(occurrences(item({ status: 'paused' }), '2026-12-01', '2027-02-28')).toEqual([]);
    expect(occurrences(item({ status: 'cancel_planned', cancel_by: '2027-01-20' }), '2026-12-01', '2027-02-28')).toEqual(['2026-12-15', '2027-01-15']);
    expect(monthlyEquivalent(item({ frequency: 'yearly', amount: 12000 }))).toBe(1000);
    expect(annualEquivalent(item())).toBe(36000);
    const due = recurringDueBefore([item(), item({ id: 'r2', direction: 'in' })], '2026-12-11', '2027-01-01', (c) => c);
    expect(due.total).toBe(3000);
  });

  it('plans debts by avalanche and snowball and detects impossible plans', () => {
    const debts = [
      { id: 'a', name: 'Card', balance: 200000, apr: 26, minPayment: 6000 },
      { id: 'b', name: 'Loan', balance: 50000, apr: 6, minPayment: 2000 },
    ];
    const av = planDebts(debts, 20000, 'avalanche');
    const sb = planDebts(debts, 20000, 'snowball');
    expect(av.feasible && sb.feasible).toBe(true);
    expect(av.order[0].id).toBe('a');
    expect(sb.order[0].id).toBe('b');
    expect(av.totalInterest).toBeLessThanOrEqual(sb.totalInterest);
    const min = planDebts(debts, 20000, 'minimum');
    expect(min.months).toBeGreaterThan(av.months);
    const never = planDebts([{ id: 'c', name: 'X', balance: 1000000, apr: 30, minPayment: 1000 }], 0, 'avalanche');
    expect(never.feasible).toBe(false);
  });
});

describe('shared expenses', () => {
  it('splits exactly with every method', () => {
    expect(computeSplit(1001, 'equal', [{ userId: 'a' }, { userId: 'b' }]).shares.map((s) => s.share)).toEqual([501, 500]);
    expect(computeSplit(10000, 'percentage', [{ userId: 'a', percent: 60 }, { userId: 'b', percent: 40 }]).shares.map((s) => s.share)).toEqual([6000, 4000]);
    expect(computeSplit(10000, 'percentage', [{ userId: 'a', percent: 60 }, { userId: 'b', percent: 30 }]).ok).toBe(false);
    expect(computeSplit(9000, 'income_ratio', [{ userId: 'a', income: 600000 }, { userId: 'b', income: 300000 }]).shares.map((s) => s.share)).toEqual([6000, 3000]);
    expect(computeSplit(1000, 'custom', [{ userId: 'a', custom: 700 }, { userId: 'b', custom: 300 }]).ok).toBe(true);
    expect(computeSplit(1000, 'custom', [{ userId: 'a', custom: 700 }, { userId: 'b', custom: 200 }]).ok).toBe(false);
    const three = computeSplit(1000, 'equal', [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }]);
    expect(three.shares.reduce((n, s) => n + s.share, 0)).toBe(1000);
  });

  it('works out who owes whom, counting only confirmed settlements', () => {
    const exp = (id: string, paid: string, amount: number): SharedExpense => ({
      id,
      household_id: 'h',
      created_by: paid,
      paid_by: paid,
      description: id,
      amount,
      currency: 'SGD',
      expense_date: '2026-12-01',
      category_label: null,
      split_method: 'equal',
      trip_id: null,
      transaction_id: null,
      note: null,
      created_at: '2026-12-01',
    });
    const split = (e: string, u: string, share: number): ExpenseSplit => ({ shared_expense_id: e, user_id: u, share, percent: null });
    const expenses = [exp('dinner', 'a', 10000), exp('groceries', 'b', 4000)];
    const splits = [split('dinner', 'a', 5000), split('dinner', 'b', 5000), split('groceries', 'a', 2000), split('groceries', 'b', 2000)];
    const settle = (status: Settlement['status']): Settlement => ({ id: 's', household_id: 'h', from_user: 'b', to_user: 'a', amount: 1000, currency: 'SGD', settled_on: '2026-12-02', note: null, status, created_by: 'b' });
    const before = householdBalances(['a', 'b'], expenses, splits, [settle('pending')]);
    expect(before.find((x) => x.userId === 'a')!.net).toBe(3000);
    expect(suggestTransfers(before)).toEqual([{ from: 'b', to: 'a', amount: 3000 }]);
    const after = householdBalances(['a', 'b'], expenses, splits, [settle('confirmed')]);
    expect(after.find((x) => x.userId === 'a')!.net).toBe(2000);
  });
});
