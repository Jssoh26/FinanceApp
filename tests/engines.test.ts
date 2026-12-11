import { describe, expect, it } from 'vitest';
import { buildLedger, change, correlations, forecastMonth, periodStats, topBuckets, weekdayProfile, type LedgerRow } from '@/lib/analytics';
import { buildInsights } from '@/lib/insights';
import { computeGame, dailyStreak, levelFor } from '@/lib/gamification';
import { buildNotifications } from '@/lib/notifications';
import { buildStarterPlan, questionnaireCompletion } from '@/lib/personalise';
import { answer, detectIntent, summaryForModel } from '@/lib/assistant';
import { budgetUsage, computeAllowance } from '@/lib/budget';
import { addDays, eachDay, isWeekend } from '@/lib/dates';
import type { FinanceData } from '@/lib/summary';
import type { Category, Goal, RecurringItem, Transaction } from '@/lib/types';
import { TXN_DEFAULTS } from './helpers';

const cat = (id: string, name: string, parent: string | null = null): Category => ({
  id,
  name,
  color: '#cccccc',
  sort_order: 0,
  covered_by_bills: false,
  default_target: null,
  icon: null,
  parent_id: parent,
  kind: 'expense',
  system_key: null,
  archived: false,
});
const CATS = [cat('food', 'Food & dining'), cat('coffee', 'Coffee', 'food'), cat('shop', 'Shopping'), cat('subs', 'Subscriptions')];

let id = 0;
const row = (date: string, amount: number, kind: LedgerRow['kind'] = 'expense', categoryId: string | null = 'food', merchant = 'Kopitiam'): LedgerRow => ({
  id: `r${++id}`,
  date,
  amount,
  kind,
  categoryId,
  merchant,
  ownerId: 'u1',
  householdId: null,
  tripId: null,
  estimated: false,
  monthLevel: false,
});

describe('period statistics', () => {
  const rows = [
    row('2026-12-01', 1000),
    row('2026-12-01', 500, 'expense', 'coffee', 'Starbucks'),
    row('2026-12-02', 300, 'refund', 'food'),
    row('2026-12-03', 400000, 'income', null, 'Employer'),
    row('2026-12-03', 50000, 'savings', null, 'Savings'),
    row('2026-12-04', 20000, 'transfer', null, 'Own account'),
    row('2026-12-04', 30000, 'debt_payment', null, 'Loan'),
    row('2026-12-05', 8000, 'expense', 'shop', 'Uniqlo'),
  ];
  const s = periodStats(rows, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-05', CATS);

  it('counts only expenses minus refunds as spending', () => {
    expect(s.spend).toBe(1000 + 500 - 300 + 8000);
    expect([s.income, s.savings, s.transfers, s.debtPaid, s.refunds]).toEqual([400000, 50000, 20000, 30000, 300]);
    expect(s.savingsRate).toBeCloseTo(0.125);
    expect(s.netFlow).toBe(400000 - 9200 - 50000 - 30000);
  });

  it('reports days, averages and highs/lows up to today only', () => {
    expect(s.dayCount).toBe(5);
    expect(s.avgDaily).toBe(Math.round(9200 / 5));
    expect(s.highestDay).toEqual({ date: '2026-12-05', amount: 8000 });
    expect(s.noSpendDays).toBe(3); // 2nd (only a refund), 3rd and 4th
  });

  it('rolls subcategories up to their parent and ranks merchants', () => {
    expect(s.byCategory.map((c) => [c.key, c.amount])).toEqual([
      ['shop', 8000],
      ['food', 1200],
    ]);
    expect(s.byMerchant[0]).toMatchObject({ label: 'Uniqlo', amount: 8000 });
    expect(s.topTransactions[0].amount).toBe(8000);
    expect(change(150, 100).pct).toBeCloseTo(0.5);
    expect(change(150, 0).pct).toBeNull();
    expect(topBuckets(rows, { start: '2026-12-01', end: '2026-12-31' }, 'day', 1)).toEqual([{ key: '2026-12-05', amount: 8000, count: 1 }]);
  });

  it('applies manual monthly totals instead of imported rows where chosen', () => {
    const t = (date: string, amount: number, category_id: string): Transaction => ({
      ...TXN_DEFAULTS,
      id: `t${date}${amount}`,
      import_id: 'i',
      txn_date: date,
      description: 'X',
      amount,
      direction: 'debit',
      kind: 'expense',
      category_id,
      needs_review: false,
      note: null,
    });
    const data: FinanceData = {
      categories: CATS,
      transactions: [t('2026-11-03', 1000, 'food'), t('2026-11-04', 2000, 'shop')],
      manualEntries: [{ id: 'm1', month: '2026-11', category_id: 'food', amount: 5000, note: null }],
      monthSettings: [{ month: '2026-11', category_id: 'food', target: null, carryover: null, source: 'manual' }],
    };
    const ledger = buildLedger(data, { ownerId: 'u1' });
    expect(ledger.map((r) => [r.categoryId, r.amount, r.monthLevel])).toEqual([
      ['food', 5000, true],
      ['shop', 2000, false],
    ]);
  });
});

describe('patterns and forecasts', () => {
  it('needs enough data before claiming a pattern', () => {
    const res = correlations([row('2026-12-01', 100)], '2026-12-05', CATS);
    expect(res.findings).toEqual([]);
    expect(res.notEnoughData.length).toBeGreaterThan(0);
  });

  it('finds a consistent weekend effect with sample sizes', () => {
    const days = eachDay({ start: '2026-09-07', end: '2026-11-29' }); // 12 full weeks, Monday start
    const rows = days.map((d) => row(d, isWeekend(d) ? 3000 : 1000));
    const res = correlations(rows, '2026-11-29', CATS);
    const weekend = res.findings.find((f) => f.id === 'weekend');
    expect(weekend).toBeDefined();
    expect(weekend!.sample).toMatch(/24 weekend days, 60 weekdays, 12 full weeks/);
    expect(weekend!.strength).toBe('strong');
    expect(weekend!.detail).toMatch(/12 of 12 full weeks/);
    const profile = weekdayProfile(rows, { start: '2026-09-07', end: '2026-11-29' });
    expect(profile[0].avg).toBe(3000); // Sunday
  });

  it('forecasts the month without double counting known bills', () => {
    const rows = [row('2026-12-01', 3000), row('2026-12-02', 3000)];
    const f = forecastMonth(rows, '2026-12-02', 5000);
    expect(f.runRateDaily).toBe(3000);
    expect(f.projected).toBe(6000 + 3000 * 29);
    const g = forecastMonth(rows, '2026-12-30', 50000);
    expect(g.projected).toBe(6000 + 50000); // bills still due exceed the usual pace for 1 day
  });
});

describe('budget helpers', () => {
  it('classifies budget usage', () => {
    expect(budgetUsage(5000, null).status).toBe('none');
    expect(budgetUsage(5000, 10000).status).toBe('ok');
    expect(budgetUsage(8500, 10000, 80).status).toBe('near');
    expect(budgetUsage(10001, 10000).status).toBe('over');
  });

  it('subtracts upcoming recurring bills and goal plans from the allowance', () => {
    const r = computeAllowance({ available: 100000, bills: 0, savings: 0, recurring: 20000, goalPlans: 10000, resetDate: '2026-12-20', today: '2026-12-11' });
    expect(r.ok && r.flexible).toBe(70000);
  });
});

describe('insights', () => {
  it('warns about a category near its budget and shows the figures', () => {
    const rows = [row('2026-12-02', 9000, 'expense', 'shop', 'Uniqlo')];
    const list = buildInsights({
      rows,
      categories: CATS,
      today: '2026-12-11',
      currency: 'SGD',
      budgets: new Map([['shop', 10000]]),
      warnThreshold: 80,
      recurring: [],
      upcomingRecurringThisMonth: 0,
      convert: (c) => c,
    });
    const b = list.find((i) => /shopping budget/i.test(i.title));
    expect(b).toBeDefined();
    expect(b!.tone).toBe('warning');
    expect(b!.figures.length).toBeGreaterThan(0);
    expect(b!.basis).not.toBe('');
  });

  it('says nothing about trends with no history', () => {
    const list = buildInsights({ rows: [], categories: CATS, today: '2026-12-11', currency: 'SGD', budgets: new Map(), warnThreshold: 80, recurring: [], upcomingRecurringThisMonth: 0, convert: (c) => c });
    expect(list.every((i) => !/increase|decrease|more than/i.test(i.title))).toBe(true);
  });
});

const goal = (over: Partial<Goal> = {}): Goal => ({
  id: 'g1',
  user_id: 'u1',
  household_id: null,
  name: 'Japan trip',
  kind: 'vacation',
  icon: null,
  color: null,
  target_amount: 100000,
  currency: 'SGD',
  start_date: '2026-01-01',
  target_date: '2026-12-20',
  frequency: 'monthly',
  planned_contribution: null,
  reward_title: 'Sushi dinner',
  reward_note: null,
  reward_claimed_at: null,
  status: 'active',
  completed_at: null,
  ...over,
});

describe('gamification', () => {
  const base = {
    today: '2026-12-11',
    activityDays: ['2026-12-09', '2026-12-10', '2026-12-11'],
    ledger: [row('2026-12-10', 500)],
    goals: [],
    contributions: [],
    reviews: [],
    challenges: [],
    liabilities: [],
    budgetMonths: [],
    totalSaved: 0,
  };

  it('never awards points for spending more', () => {
    const a = computeGame(base);
    const b = computeGame({ ...base, ledger: [...base.ledger, row('2026-12-10', 500000), row('2026-12-11', 900000)] });
    expect(b.xp).toBe(a.xp);
  });

  it('levels up from real activity', () => {
    expect(levelFor(0).name).toBe('Seedling');
    const g = computeGame({ ...base, reviews: Array.from({ length: 4 }, (_, i) => ({ id: `w${i}`, week_start: '2026-11-02', completed_at: '2026-11-08', notes: null }) as never) });
    expect(g.xp).toBe(30 + 200);
    expect(g.xpBreakdown.map((x) => x.label)).toContain('4 weekly reviews');
  });

  it('keeps a daily streak through one missed day a week', () => {
    const days = ['2026-12-05', '2026-12-06', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
    const s = dailyStreak(days, '2026-12-11');
    expect(s.current).toBe(6); // recorded days; the missed day is bridged, not counted
    expect(s.freezeUsed).toBe(true);
    const broken = dailyStreak(['2026-12-01', '2026-12-04', '2026-12-11'], '2026-12-11');
    expect(broken.current).toBe(1);
  });
});

describe('notifications', () => {
  const recurring: RecurringItem = {
    id: 'r1',
    user_id: 'u1',
    household_id: null,
    name: 'Netflix',
    kind: 'subscription',
    direction: 'out',
    amount: 1798,
    currency: 'SGD',
    frequency: 'monthly',
    next_due: '2026-12-12',
    category_id: null,
    status: 'active',
    cancel_by: null,
    reminder_days: 3,
    notes: null,
  };
  const input = {
    today: '2026-12-11',
    userId: 'u1',
    currencyFmt: (c: number) => `$${(c / 100).toFixed(2)}`,
    categoryUsage: [
      { id: 'shop', name: 'Shopping', spent: 12000, target: 10000 },
      { id: 'food', name: 'Food', spent: 8500, target: 10000 },
      { id: 'subs', name: 'Subscriptions', spent: 100, target: 10000 },
    ],
    warnThreshold: 80,
    recurring: [recurring],
    goals: [goal()],
    contributions: [{ id: 'c', goal_id: 'g1', user_id: 'u1', amount: 50000, contributed_on: '2026-12-01', note: null, created_at: '2026-12-01' }],
    invitations: [],
    sharedExpenses: [],
    settlements: [],
    memberNames: new Map<string, string>(),
    imports: [],
    unusual: [],
    states: [],
  };

  it('builds budget, bill and goal notifications with stable keys', () => {
    const list = buildNotifications(input);
    const keys = list.map((n) => n.key);
    expect(keys).toContain('budget-over:2026-12:shop');
    expect(keys).toContain('budget-near:2026-12:food');
    expect(keys).not.toContain('budget-near:2026-12:subs');
    expect(keys).toContain('bill:r1:2026-12-12');
    expect(keys).toContain('goal-milestone:g1:0.5');
    expect(keys).toContain('goal-deadline:g1:2026-12-20');
    expect(list.find((n) => n.key === 'bill:r1:2026-12-12')!.title).toBe('Netflix renews tomorrow');
  });

  it('respects preferences and dismissed state', () => {
    const imp = buildNotifications(input, { frequency: 'important', goals: false });
    expect(imp.every((n) => n.important && n.topic !== 'goals')).toBe(true);
    const dismissed = buildNotifications({ ...input, states: [{ key: 'budget-over:2026-12:shop', read_at: null, dismissed_at: '2026-12-11' }] as never });
    expect(dismissed.map((n) => n.key)).not.toContain('budget-over:2026-12:shop');
    expect(buildNotifications(input, { in_app: false })).toEqual([]);
  });
});

describe('personalisation', () => {
  it('labels suggestions and never invents figures for skipped answers', () => {
    const plan = buildStarterPlan({ employment: 'student', savingsHabit: 'not_yet' });
    expect(plan.structure.name).toBe('60 / 30 / 10');
    expect(plan.unknowns).toEqual(expect.arrayContaining(['income', 'typical spending']));
    expect(JSON.stringify(plan)).not.toMatch(/\d{3,}/); // no amounts without data
    expect(questionnaireCompletion({})).toBe(0);
  });

  it('uses stated ranges as the basis for suggested figures', () => {
    const plan = buildStarterPlan({ employment: 'freelancer', incomeRange: '3k_5k', spendingRange: '1k_3k', emergencyFund: 'none' });
    expect(plan.structure.name).toBe('Pay yourself first');
    expect(plan.emergency?.basis).toMatch(/× 6 months/);
    expect(plan.suggestedGoals[0].kind).toBe('emergency');
  });
});

describe('assistant', () => {
  const rows = [
    row('2026-11-03', 20000, 'expense', 'food'),
    row('2026-11-04', 5000, 'expense', 'shop', 'Uniqlo'),
    row('2026-11-25', 400000, 'income', null, 'Employer'),
    row('2026-12-03', 35000, 'expense', 'food'),
    row('2026-12-04', 6000, 'expense', 'shop', 'Secret Boutique'),
  ];
  const ctx = { rows, categories: CATS, goals: [goal()], contributions: [], budgets: new Map(), today: '2026-12-11', currency: 'SGD', upcomingRecurringThisMonth: 0 };

  it('detects intents', () => {
    expect(detectIntent('Where did my money go this month?')).toBe('where');
    expect(detectIntent('Why did my spending increase?')).toBe('why_increase');
    expect(detectIntent('Can I afford a holiday of 2000?')).toBe('afford');
    expect(detectIntent('How much should I put aside each week?')).toBe('weekly');
  });

  it('answers from the user’s own figures with the period stated', () => {
    const a = answer('Where did my money go this month?', ctx);
    expect(a.text + a.bullets.join(' ')).toMatch(/350\.00/);
    expect(a.basis).not.toBe('');
    const w = answer('Why did my spending increase?', ctx);
    expect(w.bullets.join(' ')).toMatch(/Food & dining/);
  });

  it('sends only aggregates to an external model', () => {
    const s = JSON.stringify(summaryForModel(ctx));
    expect(s).not.toMatch(/Secret Boutique|Uniqlo|Kopitiam|Employer/);
    expect(s).toMatch(/Food & dining/);
  });
});

describe('date helpers used by engines', () => {
  it('adds days across months', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});
