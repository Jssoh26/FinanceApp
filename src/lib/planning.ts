/**
 * Goals, recurring items, debts and net worth — pure calculations shared by every page.
 */
import { addDays, addMonthsToDate, daysBetween } from './dates';
import type { Cents } from './money';
import type { Goal, GoalContribution, Liability, RecurringFrequency, RecurringItem } from './types';

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------
export interface GoalProgress {
  saved: Cents;
  remaining: Cents;
  pct: number; // 0..1
  complete: boolean;
  daysLeft: number | null;
  perDay: Cents | null;
  perWeek: Cents | null;
  perMonth: Cents | null;
  /** Average monthly saving over the last 90 days of contributions. */
  recentMonthly: Cents;
  projectedDate: string | null; // estimate, from planned or recent pace
  onTrack: boolean | null;
  milestones: { pct: number; reached: boolean }[];
}

export function goalProgress(goal: Goal, contributions: GoalContribution[], today: string): GoalProgress {
  const mine = contributions.filter((c) => c.goal_id === goal.id);
  const saved = mine.reduce((n, c) => n + c.amount, 0);
  const remaining = Math.max(0, goal.target_amount - saved);
  const pct = goal.target_amount > 0 ? Math.max(0, Math.min(1, saved / goal.target_amount)) : 0;
  const daysLeft = goal.target_date ? daysBetween(today, goal.target_date) : null;
  const ceil = (n: number) => Math.ceil(n);
  let perDay: Cents | null = null;
  let perWeek: Cents | null = null;
  let perMonth: Cents | null = null;
  if (daysLeft != null && remaining > 0) {
    const d = Math.max(1, daysLeft);
    perDay = ceil(remaining / d);
    perWeek = ceil(remaining / Math.max(1, d / 7));
    perMonth = ceil(remaining / Math.max(1, d / 30.4375));
  }
  const since = addDays(today, -90);
  const recent = mine.filter((c) => c.contributed_on > since && c.contributed_on <= today).reduce((n, c) => n + c.amount, 0);
  const recentMonthly = Math.round(Math.max(0, recent) / (90 / 30.4375));

  const plannedMonthly =
    goal.planned_contribution == null
      ? null
      : goal.frequency === 'daily'
        ? goal.planned_contribution * 30.4375
        : goal.frequency === 'weekly'
          ? goal.planned_contribution * (30.4375 / 7)
          : goal.frequency === 'monthly'
            ? goal.planned_contribution
            : null;
  const pace = plannedMonthly && plannedMonthly > 0 ? plannedMonthly : recentMonthly;
  let projectedDate: string | null = null;
  if (remaining === 0) projectedDate = today;
  else if (pace > 0) projectedDate = addDays(today, Math.ceil((remaining / pace) * 30.4375));
  const onTrack = remaining === 0 ? true : goal.target_date && projectedDate ? projectedDate <= goal.target_date : goal.target_date ? false : null;

  return {
    saved,
    remaining,
    pct,
    complete: saved >= goal.target_amount,
    daysLeft,
    perDay,
    perWeek,
    perMonth,
    recentMonthly,
    projectedDate,
    onTrack,
    milestones: [0.25, 0.5, 0.75, 1].map((p) => ({ pct: p, reached: pct >= p })),
  };
}

// ---------------------------------------------------------------------------
// Recurring items
// ---------------------------------------------------------------------------
export const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  weekly: 'Weekly',
  fortnightly: 'Every 2 weeks',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

export function nextOccurrence(day: string, freq: RecurringFrequency, anchorDay?: number): string {
  switch (freq) {
    case 'weekly':
      return addDays(day, 7);
    case 'fortnightly':
      return addDays(day, 14);
    case 'monthly':
      return addMonthsToDate(day, 1, anchorDay);
    case 'quarterly':
      return addMonthsToDate(day, 3, anchorDay);
    case 'yearly':
      return addMonthsToDate(day, 12, anchorDay);
  }
}

function prevOccurrence(day: string, freq: RecurringFrequency, anchorDay?: number): string {
  switch (freq) {
    case 'weekly':
      return addDays(day, -7);
    case 'fortnightly':
      return addDays(day, -14);
    case 'monthly':
      return addMonthsToDate(day, -1, anchorDay);
    case 'quarterly':
      return addMonthsToDate(day, -3, anchorDay);
    case 'yearly':
      return addMonthsToDate(day, -12, anchorDay);
  }
}

/** Due dates of an item within [from, to], projected from next_due in both directions. */
export function occurrences(item: Pick<RecurringItem, 'next_due' | 'frequency' | 'status' | 'cancel_by'>, from: string, to: string, max = 400): string[] {
  if (item.status === 'cancelled' || item.status === 'paused') return [];
  const anchor = Number(item.next_due.slice(8, 10));
  const out: string[] = [];
  let d = item.next_due;
  let guard = 0;
  while (d > from && guard++ < max) d = prevOccurrence(d, item.frequency, anchor);
  guard = 0;
  while (d <= to && guard++ < max) {
    if (d >= from && (!item.cancel_by || item.status !== 'cancel_planned' || d <= item.cancel_by)) out.push(d);
    d = nextOccurrence(d, item.frequency, anchor);
  }
  return out;
}

/** Future-only occurrences (from today) — what is still to be paid. */
export function upcoming(item: RecurringItem, today: string, to: string): string[] {
  return occurrences(item, today, to).filter((d) => d >= item.next_due || d >= today);
}

const MONTHLY_FACTOR: Record<RecurringFrequency, number> = {
  weekly: 52 / 12,
  fortnightly: 26 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

export function monthlyEquivalent(item: Pick<RecurringItem, 'amount' | 'frequency'>): Cents {
  return Math.round(item.amount * MONTHLY_FACTOR[item.frequency]);
}

export function annualEquivalent(item: Pick<RecurringItem, 'amount' | 'frequency'>): Cents {
  return Math.round(item.amount * MONTHLY_FACTOR[item.frequency] * 12);
}

/** Total of outgoing items due from today up to (but excluding) `until`. */
export function recurringDueBefore(items: RecurringItem[], today: string, until: string, convert: (c: Cents, cur: string) => Cents | null): { total: Cents; lines: { item: RecurringItem; date: string; amount: Cents }[] } {
  const lines: { item: RecurringItem; date: string; amount: Cents }[] = [];
  for (const it of items) {
    if (it.direction !== 'out') continue;
    for (const d of occurrences(it, today, addDays(until, -1))) {
      if (d < it.next_due) continue; // already paid
      const amt = convert(it.amount, it.currency);
      if (amt != null) lines.push({ item: it, date: d, amount: amt });
    }
  }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  return { total: lines.reduce((n, l) => n + l.amount, 0), lines };
}

// ---------------------------------------------------------------------------
// Debt repayment strategies
// ---------------------------------------------------------------------------
export type DebtStrategy = 'avalanche' | 'snowball' | 'minimum';

export interface DebtPlanInput {
  id: string;
  name: string;
  balance: Cents;
  apr: number; // percent
  minPayment: Cents;
}

export interface DebtPlan {
  feasible: boolean;
  months: number;
  totalInterest: Cents;
  totalPaid: Cents;
  order: { id: string; name: string; paidOffMonth: number }[];
  reason?: string;
}

/**
 * Month-by-month simulation. Every debt gets its minimum; the extra amount (plus minimums freed by
 * paid-off debts) goes to the target: highest APR first (avalanche) or smallest balance (snowball).
 */
export function planDebts(debts: DebtPlanInput[], extra: Cents, strategy: DebtStrategy, maxMonths = 600): DebtPlan {
  const live = debts.filter((d) => d.balance > 0).map((d) => ({ ...d, bal: d.balance }));
  if (!live.length) return { feasible: true, months: 0, totalInterest: 0, totalPaid: 0, order: [] };
  const budget = live.reduce((n, d) => n + d.minPayment, 0) + Math.max(0, strategy === 'minimum' ? 0 : extra);
  const order: DebtPlan['order'] = [];
  let totalInterest = 0;
  let totalPaid = 0;
  for (let month = 1; month <= maxMonths; month++) {
    for (const d of live) {
      if (d.bal <= 0) continue;
      const interest = Math.round((d.bal * d.apr) / 1200);
      d.bal += interest;
      totalInterest += interest;
    }
    let pool = budget;
    for (const d of live) {
      if (d.bal <= 0) continue;
      const pay = Math.min(d.minPayment, d.bal, pool);
      d.bal -= pay;
      pool -= pay;
      totalPaid += pay;
    }
    if (strategy !== 'minimum') {
      const targets = live
        .filter((d) => d.bal > 0)
        .sort((a, b) => (strategy === 'avalanche' ? b.apr - a.apr || a.bal - b.bal : a.bal - b.bal || b.apr - a.apr));
      for (const d of targets) {
        if (pool <= 0) break;
        const pay = Math.min(pool, d.bal);
        d.bal -= pay;
        pool -= pay;
        totalPaid += pay;
      }
    }
    for (const d of live) {
      if (d.bal <= 0 && !order.find((o) => o.id === d.id)) order.push({ id: d.id, name: d.name, paidOffMonth: month });
    }
    if (live.every((d) => d.bal <= 0)) return { feasible: true, months: month, totalInterest, totalPaid, order };
  }
  return {
    feasible: false,
    months: maxMonths,
    totalInterest,
    totalPaid,
    order,
    reason: 'At these payments the balance never reaches zero — the interest is larger than what is paid. Increase the payment.',
  };
}

export function liabilityToPlanInput(l: Liability): DebtPlanInput {
  return { id: l.id, name: l.name, balance: l.balance, apr: l.interest_rate ?? 0, minPayment: l.min_payment ?? Math.max(2500, Math.round(l.balance * 0.03)) };
}
