/**
 * Points, levels, streaks, achievements and challenge progress — all derived from real records so
 * they can't drift or be gamed by editing a counter. Spending more or borrowing never earns points.
 * Streaks are forgiving: one missed day in any 7-day window does not break a daily streak.
 */
import { addDays, daysBetween, isWeekend, monthOf, weekStart, inRange } from './dates';
import { spendValue, type LedgerRow } from './analytics';
import type { Cents } from './money';
import type { Challenge, Goal, GoalContribution, Liability, WeeklyReview } from './types';

export interface GameInput {
  today: string;
  /** Calendar dates (user's time zone) on which the user recorded anything. */
  activityDays: string[];
  ledger: LedgerRow[]; // own rows only
  goals: Goal[];
  contributions: GoalContribution[]; // own contributions
  reviews: WeeklyReview[];
  challenges: Challenge[];
  liabilities: Liability[];
  /** Complete months (YYYY-MM) and whether every budgeted category stayed within target. */
  budgetMonths: { month: string; within: boolean; budgeted: number }[];
  /** Cumulative positive goal contributions, display currency. */
  totalSaved: Cents;
  savedCurrencySymbol?: string;
}

export interface Streak {
  current: number;
  best: number;
  unit: 'day' | 'week' | 'month';
  freezeUsed: boolean;
}

export interface Achievement {
  key: string;
  title: string;
  description: string;
  icon: string;
  tier: 'bronze' | 'silver' | 'gold';
  earned: boolean;
  progress: number; // 0..1
  progressLabel: string;
}

export interface ChallengeProgress {
  pct: number;
  label: string;
  done: boolean;
  failed: boolean;
}

export interface GameState {
  xp: number;
  level: number;
  levelName: string;
  levelFloor: number;
  nextLevelAt: number;
  xpBreakdown: { label: string; xp: number }[];
  streaks: { tracking: Streak; reviews: Streak; saving: Streak; budget: Streak };
  achievements: Achievement[];
}

export const LEVEL_NAMES = ['Seedling', 'Sprout', 'Sapling', 'Acorn Keeper', 'Squirrel Scout', 'Stash Builder', 'Nut Hoarder', 'Oak Guardian', 'Forest Steward', 'Golden Oak'];

/** XP needed to reach level n (1-based): 0, 100, 300, 600, 1000, … */
export function levelThreshold(level: number): number {
  return (100 * (level - 1) * level) / 2;
}

export function levelFor(xp: number): { level: number; floor: number; next: number; name: string } {
  let level = 1;
  while (levelThreshold(level + 1) <= xp && level < 99) level++;
  return { level, floor: levelThreshold(level), next: levelThreshold(level + 1), name: LEVEL_NAMES[Math.min(level, LEVEL_NAMES.length) - 1] };
}

/** Daily streak ending today/yesterday; at most one gap day per rolling 7 days is forgiven. */
export function dailyStreak(days: string[], today: string): Streak {
  const set = new Set(days);
  const sorted = [...set].sort();
  // Best streak (no freezes) for display.
  let best = 0, run = 0, prev: string | null = null;
  for (const d of sorted) {
    run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  let current = 0;
  let freezeUsed = false;
  let lastFreeze: string | null = null;
  let cursor = set.has(today) ? today : addDays(today, -1);
  if (!set.has(cursor)) return { current: 0, best, unit: 'day', freezeUsed: false };
  while (true) {
    if (set.has(cursor)) {
      current++;
      cursor = addDays(cursor, -1);
      continue;
    }
    // One missed day, if the day before it was active and no freeze in the last 7 days.
    const before = addDays(cursor, -1);
    if (set.has(before) && (!lastFreeze || daysBetween(cursor, lastFreeze) >= 7)) {
      freezeUsed = true;
      lastFreeze = cursor;
      cursor = before;
      continue;
    }
    break;
  }
  return { current, best: Math.max(best, current), unit: 'day', freezeUsed };
}

function consecutive<T extends string>(keys: Set<T>, start: T, step: (k: T) => T, allowCurrentGap: boolean): number {
  let k = start;
  if (!keys.has(k) && allowCurrentGap) k = step(k);
  let n = 0;
  while (keys.has(k)) {
    n++;
    k = step(k);
  }
  return n;
}

function bestRun(keys: string[], prev: (k: string) => string, next: (k: string) => string): number {
  const set = new Set(keys);
  let best = 0;
  for (const k of set) {
    if (set.has(next(k))) continue; // count each run once, from its newest end
    let n = 0;
    let c = k;
    while (set.has(c)) {
      n++;
      c = prev(c);
    }
    best = Math.max(best, n);
  }
  return best;
}
const nextWeek = (k: string) => addDays(k, 7);
const nextMonth = (k: string) => {
  const [y, m] = k.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const prevMonth = (k: string) => {
  const [y, m] = k.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

export function computeGame(input: GameInput): GameState {
  const { today } = input;
  const breakdown: { label: string; xp: number }[] = [];
  const add = (label: string, xp: number) => xp > 0 && breakdown.push({ label, xp });

  const activity = [...new Set(input.activityDays)].filter((d) => d <= today);
  add(`Tracked on ${activity.length} day${activity.length === 1 ? '' : 's'}`, activity.length * 10);
  add(`${input.reviews.length} weekly review${input.reviews.length === 1 ? '' : 's'}`, input.reviews.length * 50);
  const goodMonths = input.budgetMonths.filter((m) => m.within && m.budgeted > 0);
  add(`${goodMonths.length} month${goodMonths.length === 1 ? '' : 's'} within budget`, goodMonths.length * 100);
  const deposits = input.contributions.filter((c) => c.amount > 0);
  const perDay = new Map<string, number>();
  for (const c of deposits) perDay.set(c.contributed_on, Math.min(3, (perDay.get(c.contributed_on) ?? 0) + 1));
  const contribXp = [...perDay.values()].reduce((a, b) => a + b, 0) * 5;
  add(`${deposits.length} savings contribution${deposits.length === 1 ? '' : 's'}`, contribXp);
  const completed = input.goals.filter((g) => g.status === 'completed');
  add(`${completed.length} goal${completed.length === 1 ? '' : 's'} completed`, completed.length * 200);
  const milestones = [10000, 50000, 100000, 500000].filter((m) => input.totalSaved >= m).length;
  add('Savings milestones', milestones * 25);
  const doneChallenges = input.challenges.filter((c) => c.status === 'completed');
  add(`${doneChallenges.length} challenge${doneChallenges.length === 1 ? '' : 's'} completed`, doneChallenges.length * 150);
  const debtMilestones = input.liabilities.reduce((n, l) => (l.original_balance && l.original_balance > 0 ? n + Math.floor(Math.max(0, 1 - l.balance / l.original_balance) * 10) : n), 0);
  add('Debt paid down (per 10%)', debtMilestones * 30);

  const xp = breakdown.reduce((n, b) => n + b.xp, 0);
  const lv = levelFor(xp);

  // Streaks
  const tracking = dailyStreak(activity, today);
  const reviewWeeks = new Set(input.reviews.map((r) => r.week_start));
  const thisWeek = weekStart(today);
  const reviews: Streak = {
    current: consecutive(reviewWeeks, thisWeek, (k) => addDays(k, -7), true),
    best: bestRun([...reviewWeeks], (k) => addDays(k, -7), nextWeek),
    unit: 'week',
    freezeUsed: false,
  };
  const saveWeeks = new Set(deposits.map((c) => weekStart(c.contributed_on)));
  const saving: Streak = { current: consecutive(saveWeeks, thisWeek, (k) => addDays(k, -7), true), best: bestRun([...saveWeeks], (k) => addDays(k, -7), nextWeek), unit: 'week', freezeUsed: false };
  const withinMonths = new Set(goodMonths.map((m) => m.month));
  const lastComplete = prevMonth(monthOf(today));
  const budget: Streak = { current: consecutive(withinMonths, lastComplete, prevMonth, false), best: bestRun([...withinMonths], prevMonth, nextMonth), unit: 'month', freezeUsed: false };

  // Achievements
  const expenseRows = input.ledger.filter((r) => r.kind === 'expense');
  const a = (key: string, title: string, description: string, icon: string, tier: Achievement['tier'], value: number, target: number, unit = ''): Achievement => ({
    key,
    title,
    description,
    icon,
    tier,
    earned: value >= target,
    progress: Math.max(0, Math.min(1, target ? value / target : 0)),
    progressLabel: `${Math.min(value, target).toLocaleString('en-SG')}${unit} / ${target.toLocaleString('en-SG')}${unit}`,
  });
  const anyDebtCut = input.liabilities.some((l) => l.original_balance && l.original_balance > 0 && l.balance <= l.original_balance * 0.75);
  const tripGoalDone = input.goals.some((g) => g.kind === 'vacation' && g.status === 'completed');
  const consistentMonths = (() => {
    const months = new Set(activity.map(monthOf));
    return consecutive(months, monthOf(today), prevMonth, true);
  })();
  const achievements: Achievement[] = [
    a('first_transaction', 'First Transaction', 'Record or import your first transaction.', 'receipt', 'bronze', Math.min(1, expenseRows.length + input.ledger.length), 1),
    a('first_goal', 'First Savings Goal', 'Create a savings goal.', 'target', 'bronze', Math.min(1, input.goals.length), 1),
    a('seven_day_tracker', 'Seven-Day Tracker', 'Track your money 7 days in a row.', 'calendar-check', 'bronze', Math.max(tracking.current, tracking.best), 7, ' days'),
    a('first_100_saved', 'First 100 Saved', 'Put a total of 100 into your goals.', 'piggy-bank', 'bronze', Math.floor(input.totalSaved / 100), 100),
    a('budget_master', 'Budget Master', 'Finish 3 months within every category budget.', 'shield-check', 'gold', goodMonths.length, 3, ' months'),
    a('savings_streak', 'Savings Streak', 'Save something 4 weeks in a row.', 'flame', 'silver', Math.max(saving.current, saving.best), 4, ' weeks'),
    a('weekly_reviewer', 'Reflective Saver', 'Complete 4 weekly reviews.', 'clipboard-check', 'silver', input.reviews.length, 4),
    a('debt_reducer', 'Debt Reduction Milestone', 'Pay down 25% of a debt you track.', 'landmark', 'silver', anyDebtCut ? 1 : 0, 1),
    a('travel_fund', 'Travel Fund Completed', 'Complete a vacation goal.', 'plane', 'gold', tripGoalDone ? 1 : 0, 1),
    a('financially_consistent', 'Financially Consistent', 'Track your money in 3 consecutive months.', 'badge-check', 'gold', consistentMonths, 3, ' months'),
    a('challenge_champ', 'Challenge Champion', 'Complete a savings challenge.', 'trophy', 'silver', doneChallenges.length, 1),
  ];

  return {
    xp,
    level: lv.level,
    levelName: lv.name,
    levelFloor: lv.floor,
    nextLevelAt: lv.next,
    xpBreakdown: breakdown,
    streaks: { tracking, reviews, saving, budget },
    achievements,
  };
}

/** Progress of one challenge from real data. */
export function challengeProgress(c: Challenge, ledger: LedgerRow[], contributions: GoalContribution[], today: string): ChallengeProgress {
  const range = { start: c.start_date, end: c.end_date };
  const ended = today > c.end_date;
  const inR = (d: string) => inRange(d, range) && d <= today;
  const deposits = contributions.filter((x) => x.amount > 0 && inR(x.contributed_on) && (!c.goal_id || x.goal_id === c.goal_id));
  switch (c.template) {
    case 'save_days_7':
    case 'save_days_30': {
      const need = c.template === 'save_days_7' ? 7 : 30;
      const days = new Set(deposits.map((x) => x.contributed_on)).size;
      return { pct: Math.min(1, days / need), label: `${days} of ${need} days with a deposit`, done: days >= need, failed: ended && days < need };
    }
    case 'no_spend_weekend': {
      const spent = ledger.filter((r) => inR(r.date) && isWeekend(r.date) && r.kind === 'expense').length;
      const weekendDays = Array.from({ length: daysBetween(c.start_date, c.end_date) + 1 }, (_, i) => addDays(c.start_date, i)).filter(isWeekend);
      const passed = weekendDays.filter((d) => d <= today).length;
      return {
        pct: weekendDays.length ? passed / weekendDays.length : 0,
        label: spent ? `${spent} purchase${spent === 1 ? '' : 's'} on the weekend` : `${passed} of ${weekendDays.length} weekend days spend-free`,
        done: ended && spent === 0,
        failed: spent > 0,
      };
    }
    case 'reduce_category': {
      const spent = ledger.filter((r) => inR(r.date) && (!c.category_id || r.categoryId === c.category_id)).reduce((n, r) => n + spendValue(r), 0);
      const target = c.target_amount ?? 0;
      return { pct: target ? Math.min(1, spent / target) : 0, label: `${(spent / 100).toFixed(2)} of ${(target / 100).toFixed(2)} limit`, done: ended && spent <= target, failed: spent > target };
    }
    case 'save_amount':
    case 'couples_save':
    case 'holiday_save': {
      const saved = deposits.reduce((n, x) => n + x.amount, 0);
      const target = c.target_amount ?? 0;
      return { pct: target ? Math.min(1, saved / target) : 0, label: `${(saved / 100).toFixed(2)} of ${(target / 100).toFixed(2)} saved`, done: target > 0 && saved >= target, failed: ended && saved < target };
    }
    default:
      return { pct: c.status === 'completed' ? 1 : 0, label: c.status === 'completed' ? 'Marked complete' : 'Mark complete when you finish', done: c.status === 'completed', failed: false };
  }
}

export const CHALLENGE_TEMPLATES: { template: Challenge['template']; title: string; description: string; days: number; needsAmount?: boolean; needsCategory?: boolean; couples?: boolean }[] = [
  { template: 'save_days_7', title: '7-Day Savings Challenge', description: 'Add something to a goal every day for a week — any amount counts.', days: 7 },
  { template: 'save_days_30', title: '30-Day Savings Challenge', description: 'A deposit on 30 different days within the month.', days: 30 },
  { template: 'no_spend_weekend', title: 'No-Spend Weekend', description: 'No purchases on Saturday and Sunday.', days: 2 },
  { template: 'reduce_category', title: 'Reduce Dining Expenses', description: 'Keep a category under a limit you choose.', days: 30, needsAmount: true, needsCategory: true },
  { template: 'save_amount', title: 'Save 500 Challenge', description: 'Save a set amount before the end date.', days: 60, needsAmount: true },
  { template: 'couples_save', title: 'Couples Savings Challenge', description: 'Save together towards a joint goal.', days: 30, needsAmount: true, couples: true },
  { template: 'holiday_save', title: 'Holiday Savings Challenge', description: 'Build your holiday fund by a date.', days: 90, needsAmount: true },
];
