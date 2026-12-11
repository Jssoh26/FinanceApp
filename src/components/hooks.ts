'use client';

/**
 * Derived views shared by several pages. Everything is computed from loaded records each time;
 * nothing here is stored.
 */
import { useMemo } from 'react';
import { addMonths, dateInZone, monthEnd, monthOf } from '@/lib/dates';
import { computeMonthSummary } from '@/lib/summary';
import { spendValue } from '@/lib/analytics';
import { recurringDueBefore } from '@/lib/planning';
import { computeAllowance } from '@/lib/budget';
import { buildNotifications, type AppNotification } from '@/lib/notifications';
import { computeGame, type GameState } from '@/lib/gamification';
import { buildInsights, type Insight } from '@/lib/insights';
import type { AssistantContext } from '@/lib/assistant';
import type { Cents } from '@/lib/money';
import type { Category } from '@/lib/types';
import { useFinance } from './FinanceProvider';

export interface CategoryUsage {
  id: string;
  name: string;
  color: string;
  icon: string | null;
  spent: Cents;
  target: Cents | null;
  sortOrder: number;
}

/** Top-level expense categories with spending (subcategories rolled up) and budget targets for a month. */
export function useCategoryUsage(month?: string): CategoryUsage[] {
  const { finance, month: current, catById } = useFinance();
  const m = month ?? current;
  return useMemo(() => {
    const summary = computeMonthSummary(m, finance);
    const top = new Map<string, CategoryUsage>();
    const tops = finance.categories.filter((c) => !c.parent_id && c.kind === 'expense');
    for (const c of tops) {
      const row = summary.rows.find((r) => r.categoryId === c.id);
      if (c.archived && !row?.spent) continue;
      top.set(c.id, { id: c.id, name: c.name, color: c.color, icon: c.icon, spent: row?.spent ?? 0, target: row?.target ?? null, sortOrder: c.sort_order });
    }
    for (const r of summary.rows) {
      const cat = catById.get(r.categoryId);
      if (!cat?.parent_id) continue;
      const parent = top.get(cat.parent_id);
      if (parent) parent.spent += r.spent;
    }
    const unc = summary.rows.find((r) => r.categoryId === '__uncategorised__');
    const list = [...top.values()];
    if (unc && unc.spent) list.push({ id: unc.categoryId, name: 'Uncategorised', color: '#D9D9D9', icon: 'circle-ellipsis', spent: unc.spent, target: null, sortOrder: 999 });
    return list.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [finance, m, catById]);
}

/** Known outgoing bills still due between today and the end of this month (display currency). */
export function useUpcomingBills(until?: string) {
  const { data, today, toDisplay } = useFinance();
  const end = until ?? monthEnd(monthOf(today));
  return useMemo(() => recurringDueBefore(data.recurring.filter((r) => r.direction === 'out'), today, end, (c, cur) => toDisplay(c, cur, today)), [data.recurring, today, end, toDisplay]);
}

/** Categories well above their recent average this month (needs at least 2 earlier months). */
function useUnusual() {
  const { ledger, today, topOf, catById } = useFinance();
  return useMemo(() => {
    const month = monthOf(today);
    const byMonthCat = new Map<string, Cents>();
    for (const r of ledger) {
      const v = spendValue(r);
      if (!v) continue;
      const k = `${monthOf(r.date)}|${topOf(r.categoryId) ?? '__uncategorised__'}`;
      byMonthCat.set(k, (byMonthCat.get(k) ?? 0) + v);
    }
    const out: { categoryId: string; name: string; current: Cents; average: Cents; months: number }[] = [];
    const cats = new Set([...byMonthCat.keys()].filter((k) => k.startsWith(month)).map((k) => k.split('|')[1]));
    for (const id of cats) {
      const prev = [1, 2, 3].map((i) => byMonthCat.get(`${addMonths(month, -i)}|${id}`)).filter((v): v is Cents => v != null && v > 0);
      if (prev.length < 2) continue;
      const avg = Math.round(prev.reduce((a, b) => a + b, 0) / prev.length);
      const cur = byMonthCat.get(`${month}|${id}`) ?? 0;
      if (avg > 0 && cur > avg * 1.5 && cur - avg > 2000) out.push({ categoryId: id, name: catById.get(id)?.name ?? 'Uncategorised', current: cur, average: avg, months: prev.length });
    }
    return out;
  }, [ledger, today, topOf, catById]);
}

export function useNotifications(): AppNotification[] {
  const f = useFinance();
  const usage = useCategoryUsage(monthOf(f.today));
  const unusual = useUnusual();
  return useMemo(
    () =>
      buildNotifications(
        {
          today: f.today,
          userId: f.data.userId,
          currencyFmt: (c, cur) => f.fmt(c, cur ?? f.currency),
          categoryUsage: usage.map((u) => ({ id: u.id, name: u.name, spent: u.spent, target: u.target })),
          warnThreshold: f.data.budget?.warn_threshold ?? 80,
          recurring: f.data.recurring.filter((r) => r.status === 'active' || r.status === 'cancel_planned'),
          goals: f.data.goals,
          contributions: f.data.contributions,
          invitations: f.data.pendingInvitations,
          sharedExpenses: f.data.sharedExpenses,
          settlements: f.data.settlements,
          memberNames: new Map(f.data.members.map((m) => [m.user_id, m.display_name])),
          imports: f.data.imports,
          unusual,
          states: f.data.notificationStates,
        },
        f.data.profile.notification_prefs ?? {},
      ),
    [f, usage, unusual],
  );
}

export function useBudgetMap(month?: string): Map<string, Cents> {
  const usage = useCategoryUsage(month);
  return useMemo(() => new Map(usage.filter((u) => u.target != null).map((u) => [u.id, u.target as Cents])), [usage]);
}

export function useGame(): GameState {
  const f = useFinance();
  return useMemo(() => {
    const tz = f.data.profile.time_zone;
    const activity = [
      ...f.data.transactions.map((t) => dateInZone(t.created_at, tz)),
      ...f.data.contributions.filter((c) => c.user_id === f.data.userId).map((c) => dateInZone(c.created_at, tz)),
      ...f.data.reviews.map((r) => dateInZone(r.completed_at, tz)),
    ];
    // Complete months in the last year, and whether every budgeted category stayed within target.
    const thisMonth = monthOf(f.today);
    const budgetMonths = [];
    for (let i = 1; i <= 12; i++) {
      const m = addMonths(thisMonth, -i);
      const s = computeMonthSummary(m, f.finance);
      const budgeted = s.rows.filter((r) => r.target != null && r.target > 0);
      if (!budgeted.length || !s.rows.some((r) => r.spent)) continue;
      budgetMonths.push({ month: m, budgeted: budgeted.length, within: budgeted.every((r) => r.spent <= (r.target ?? 0)) });
    }
    const own = f.data.contributions.filter((c) => c.user_id === f.data.userId);
    const goalCur = new Map(f.data.goals.map((g) => [g.id, g.currency]));
    const totalSaved = own.filter((c) => c.amount > 0).reduce((n, c) => n + (f.toDisplay(c.amount, goalCur.get(c.goal_id) ?? f.currency, c.contributed_on) ?? 0), 0);
    return computeGame({
      today: f.today,
      activityDays: activity,
      ledger: f.ledger,
      goals: f.data.goals.filter((g) => g.user_id === f.data.userId),
      contributions: own,
      reviews: f.data.reviews,
      challenges: f.data.challenges.filter((c) => c.user_id === f.data.userId),
      liabilities: f.data.liabilities,
      budgetMonths,
      totalSaved,
    });
  }, [f]);
}

export function useInsights(): Insight[] {
  const f = useFinance();
  const budgets = useBudgetMap(monthOf(f.today));
  const bills = useUpcomingBills();
  return useMemo(
    () =>
      buildInsights({
        rows: rollUp(f.ledger, f.topOf),
        categories: topLevel(f.finance.categories),
        today: f.today,
        currency: f.currency,
        budgets,
        warnThreshold: f.data.budget?.warn_threshold ?? 80,
        recurring: f.data.recurring.filter((r) => r.status === 'active'),
        upcomingRecurringThisMonth: bills.total,
        convert: (c, cur) => f.toDisplay(c, cur),
      }),
    [f, budgets, bills.total],
  );
}

export function useAssistantContext(): AssistantContext {
  const f = useFinance();
  const budgets = useBudgetMap(monthOf(f.today));
  const bills = useUpcomingBills();
  return useMemo(
    () => ({
      rows: rollUp(f.ledger, f.topOf),
      categories: topLevel(f.finance.categories),
      goals: f.data.goals,
      contributions: f.data.contributions,
      budgets,
      today: f.today,
      currency: f.currency,
      upcomingRecurringThisMonth: bills.total,
    }),
    [f, budgets, bills.total],
  );
}

export function topLevel(categories: Category[]): Category[] {
  return categories.filter((c) => !c.parent_id);
}

/** Ledger rows with subcategories mapped onto their parent, for category-level summaries. */
export function rollUp<T extends { categoryId: string | null }>(rows: T[], topOf: (id: string | null) => string | null): T[] {
  return rows.map((r) => {
    const t = topOf(r.categoryId);
    return t === r.categoryId ? r : { ...r, categoryId: t };
  });
}

/** Planned goal contributions due from today up to (not including) `until`, display currency. Labelled as planned. */
export function useGoalPlansBefore(until: string | null): Cents {
  const { data, today, toDisplay } = useFinance();
  return useMemo(() => {
    if (!until || until <= today) return 0;
    let total = 0;
    for (const g of data.goals) {
      if (g.status !== 'active' || g.user_id !== data.userId || !g.planned_contribution || g.frequency === 'none') continue;
      const days = Math.max(0, Math.round((Date.parse(until) - Date.parse(today)) / 86400000));
      const times = g.frequency === 'daily' ? days : g.frequency === 'weekly' ? Math.ceil(days / 7) : Math.ceil(days / 30);
      total += (toDisplay(g.planned_contribution, g.currency) ?? 0) * times;
    }
    return total;
  }, [data.goals, data.userId, until, today, toDisplay]);
}

/** The saved budget's daily allowance, including recurring bills / goal plans when the user opted in. */
export function useSavedAllowance() {
  const { data, today } = useFinance();
  const b = data.budget;
  const until = b?.reset_date && b.reset_date > today ? b.reset_date : addMonths(monthOf(today), 1) + '-01';
  const bills = useUpcomingBills(until);
  const goalPlans = useGoalPlansBefore(b?.reset_date ?? null);
  return useMemo(() => {
    if (!b) return { budget: null, allowance: null, recurring: undefined, goalPlans: undefined };
    const recurring = b.include_recurring ? bills.total : undefined;
    const plans = b.include_goal_plans ? goalPlans : undefined;
    const allowance = computeAllowance({ available: b.available_balance, bills: b.upcoming_bills, savings: b.savings_set_aside, resetDate: b.reset_date, today, recurring, goalPlans: plans });
    return { budget: b, allowance, recurring, goalPlans: plans };
  }, [b, bills.total, goalPlans, today]);
}
