/**
 * Hazel, the in-app money assistant. It answers common questions from the user's computed
 * summaries — locally, with no external AI service. Every answer cites its figures and period.
 * It does not give investment, tax or legal advice and never invents numbers.
 */
import { addMonths, daysBetween, monthEnd, monthLabel, monthOf, monthStart } from './dates';
import { categoryChanges, forecastMonth, monthlySeries, periodStats, type LedgerRow } from './analytics';
import { goalProgress } from './planning';
import { fmt } from './insights';
import { parseAmount, type Cents } from './money';
import type { Category, Goal, GoalContribution } from './types';

export interface AssistantContext {
  rows: LedgerRow[];
  categories: Category[];
  goals: Goal[];
  contributions: GoalContribution[];
  budgets: Map<string, Cents>;
  today: string;
  currency: string;
  upcomingRecurringThisMonth: Cents;
}

export interface AssistantAnswer {
  intent: string;
  text: string;
  bullets: string[];
  basis: string;
  disclaimer?: string;
}

export const SUGGESTED_QUESTIONS = [
  'Where did my money go this month?',
  'Why did my spending increase?',
  'Which category am I overspending on?',
  'How much can I save monthly?',
  'Can I afford a holiday of 2000?',
  'How much should I put aside each week?',
  'How am I progressing towards my goals?',
  'What changed compared with last month?',
];

const ADVICE = 'This is a summary of your own records, not professional financial, investment, tax or legal advice.';

type Intent = 'where' | 'why_increase' | 'overspending' | 'save_monthly' | 'afford' | 'weekly' | 'goals' | 'changed' | 'unknown';

export function detectIntent(q: string): Intent {
  const s = q.toLowerCase();
  if (/afford|can i (buy|go|pay)|holiday|vacation|trip/.test(s)) return 'afford';
  if (/where.*(money|spend|go)|breakdown|what did i spend/.test(s)) return 'where';
  if (/why.*(increase|higher|more|up)|went up/.test(s)) return 'why_increase';
  if (/overspend|over budget|too much|over-spend|exceed/.test(s)) return 'overspending';
  if (/(put|set) aside|each week|per week|weekly/.test(s)) return 'weekly';
  if (/how much can i save|save (each|per|a) month|monthly sav/.test(s)) return 'save_monthly';
  if (/goal|progress|on track/.test(s)) return 'goals';
  if (/chang|compar|differen|last month|vs\.?/.test(s)) return 'changed';
  return 'unknown';
}

function lastCompleteMonths(ctx: AssistantContext, n: number) {
  const m = monthOf(ctx.today);
  return monthlySeries(ctx.rows, addMonths(m, -n), addMonths(m, -1), ctx.categories).filter((p) => p.spend > 0 || p.income > 0);
}

export function answer(question: string, ctx: AssistantContext): AssistantAnswer {
  const intent = detectIntent(question);
  const cur = ctx.currency;
  const month = monthOf(ctx.today);
  const mtd = { start: monthStart(month), end: ctx.today };
  const stats = periodStats(ctx.rows, mtd, ctx.today, ctx.categories);
  const prevMonth = addMonths(month, -1);
  const prev = periodStats(ctx.rows, { start: monthStart(prevMonth), end: monthEnd(prevMonth) }, ctx.today, ctx.categories);

  switch (intent) {
    case 'where': {
      if (stats.spend <= 0) return { intent, text: `No spending recorded yet in ${monthLabel(month)}.`, bullets: [], basis: `${monthLabel(month)} to date` };
      return {
        intent,
        text: `You've spent ${fmt(stats.spend, cur)} in ${monthLabel(month)} so far. Your top categories:`,
        bullets: stats.byCategory.slice(0, 5).map((c) => `${c.label}: ${fmt(c.amount, cur)} (${Math.round((c.amount / stats.spend) * 100)}%)`),
        basis: `${stats.txnCount} transactions, ${monthLabel(month)} 1–${Number(ctx.today.slice(8))}`,
      };
    }
    case 'why_increase':
    case 'changed': {
      const day = Number(ctx.today.slice(8));
      const prevSame = periodStats(ctx.rows, { start: monthStart(prevMonth), end: `${prevMonth}-${String(Math.min(day, Number(monthEnd(prevMonth).slice(8)))).padStart(2, '0')}` }, ctx.today, ctx.categories);
      const changes = categoryChanges(stats, prevSame).filter((c) => c.diff !== 0);
      const diff = stats.spend - prevSame.spend;
      const ups = changes.filter((c) => c.diff > 0).slice(0, 3);
      const downs = changes.filter((c) => c.diff < 0).slice(-3).reverse();
      const text =
        prevSame.spend === 0
          ? `There's no spending recorded for the same days last month, so there's nothing to compare yet.`
          : diff > 0
            ? `Spending is up ${fmt(diff, cur)} (${Math.round((diff / prevSame.spend) * 100)}%) compared with the same days last month. The biggest increases:`
            : `Spending is down ${fmt(-diff, cur)} compared with the same days last month.${ups.length ? ' Some categories still went up:' : ''}`;
      const bullets = [
        ...ups.map((c) => `${c.label}: +${fmt(c.diff, cur)} (${fmt(c.previous, cur)} → ${fmt(c.current, cur)})`),
        ...(intent === 'changed' ? downs.map((c) => `${c.label}: ${fmt(c.diff, cur)} (${fmt(c.previous, cur)} → ${fmt(c.current, cur)})`) : []),
      ];
      if (intent === 'changed' && prevSame.income + stats.income > 0) bullets.push(`Income: ${fmt(prevSame.income, cur)} → ${fmt(stats.income, cur)}`);
      return { intent, text, bullets, basis: `${monthLabel(month)} 1–${day} vs ${monthLabel(prevMonth)} 1–${day}` };
    }
    case 'overspending': {
      const over = stats.byCategory
        .map((c) => ({ ...c, target: ctx.budgets.get(c.key) ?? null }))
        .filter((c) => c.target && c.target > 0)
        .map((c) => ({ ...c, used: c.amount / (c.target as number) }))
        .sort((a, b) => b.used - a.used);
      if (over.length) {
        const top = over.filter((c) => c.used >= 0.8);
        return {
          intent,
          text: top.length ? `These categories are at or near their budget this month:` : `You're within every category budget so far this month.`,
          bullets: (top.length ? top : over.slice(0, 3)).map((c) => `${c.label}: ${fmt(c.amount, cur)} of ${fmt(c.target as number, cur)} (${Math.round(c.used * 100)}%)`),
          basis: `${monthLabel(month)} to date, ${daysBetween(ctx.today, monthEnd(month))} days left`,
        };
      }
      const hist = lastCompleteMonths(ctx, 3);
      if (!hist.length) return { intent, text: 'Set category budgets on the Budget page, or record a few months of spending, and I can compare against them.', bullets: [], basis: 'No budgets or history yet' };
      const avg = new Map<string, number>();
      for (const p of hist) for (const [k, v] of Object.entries(p.byCategory)) avg.set(k, (avg.get(k) ?? 0) + v / hist.length);
      const ranked = stats.byCategory.map((c) => ({ ...c, avg: avg.get(c.key) ?? 0 })).filter((c) => c.avg > 0).sort((a, b) => b.amount / b.avg - a.amount / a.avg);
      return {
        intent,
        text: "You haven't set category budgets, so here's this month compared with your recent average:",
        bullets: ranked.slice(0, 3).map((c) => `${c.label}: ${fmt(c.amount, cur)} so far vs ${fmt(Math.round(c.avg), cur)} a month on average`),
        basis: `${monthLabel(month)} to date vs average of ${hist.length} previous month(s)`,
      };
    }
    case 'save_monthly': {
      const hist = lastCompleteMonths(ctx, 3);
      const withIncome = hist.filter((p) => p.income > 0);
      if (!withIncome.length) return { intent, text: "I need at least one month with income recorded to work this out. Add income as a transaction (or import a statement) and ask again.", bullets: [], basis: 'No income recorded in the last 3 months' };
      const inc = withIncome.reduce((n, p) => n + p.income, 0) / withIncome.length;
      const sp = withIncome.reduce((n, p) => n + p.spend + p.debtPaid, 0) / withIncome.length;
      const left = Math.round(inc - sp);
      return {
        intent,
        text: left > 0 ? `On average you have about ${fmt(left, cur)} a month left after spending and debt repayments.` : `On average your spending and repayments were ${fmt(-left, cur)} a month more than your income.`,
        bullets: [`Average income: ${fmt(Math.round(inc), cur)}`, `Average spending + repayments: ${fmt(Math.round(sp), cur)}`, left > 0 ? `Saving 80% of the surplus (${fmt(Math.round(left * 0.8), cur)}) leaves a buffer for surprises.` : 'Reducing your top category or a subscription is the quickest way to free up money.'],
        basis: `${withIncome.length} complete month(s): ${withIncome.map((p) => monthLabel(p.month)).join(', ')}`,
        disclaimer: ADVICE,
      };
    }
    case 'afford': {
      const amt = parseAmount((question.match(/(?:[A-Z]{3}\s?|S?\$|RM|€|£|¥)?\s?\d[\d,]*(?:\.\d{1,2})?/) ?? [''])[0]);
      const hist = lastCompleteMonths(ctx, 3).filter((p) => p.income > 0);
      const surplus = hist.length ? Math.round(hist.reduce((n, p) => n + p.income - p.spend - p.debtPaid, 0) / hist.length) : null;
      const holidayGoals = ctx.goals.filter((g) => g.kind === 'vacation' && g.status !== 'archived');
      const saved = holidayGoals.reduce((n, g) => n + goalProgress(g, ctx.contributions, ctx.today).saved, 0);
      const bullets: string[] = [];
      if (holidayGoals.length) bullets.push(`Saved in holiday goals: ${fmt(saved, cur)}`);
      if (surplus != null) bullets.push(`Average monthly surplus: ${fmt(surplus, cur)}`);
      if (!amt || amt <= 0) {
        return { intent, text: 'Tell me the cost (e.g. "Can I afford a holiday of 2000?") and I can estimate how long it would take.', bullets, basis: 'Your goals and recent months', disclaimer: ADVICE };
      }
      const gap = Math.max(0, amt - saved);
      let text: string;
      if (gap === 0) text = `Yes — you've already saved ${fmt(saved, cur)} towards holidays, which covers ${fmt(amt, cur)}.`;
      else if (surplus && surplus > 0) text = `You'd need ${fmt(gap, cur)} more. At your recent surplus that's about ${Math.ceil(gap / surplus)} month(s) of saving, if spending stays the same.`;
      else text = `You'd need ${fmt(gap, cur)} more, and your recent months didn't leave a surplus. Cutting back or a dedicated goal would be needed first.`;
      return { intent, text, bullets, basis: hist.length ? `${hist.length} complete month(s) with income` : 'No income history yet', disclaimer: ADVICE };
    }
    case 'weekly': {
      const active = ctx.goals.filter((g) => g.status === 'active');
      const lines = active.map((g) => ({ g, p: goalProgress(g, ctx.contributions, ctx.today) })).filter((x) => x.p.perWeek);
      if (!lines.length) return { intent, text: 'Add a target date to a goal and I can work out a weekly amount.', bullets: [], basis: `${active.length} active goal(s), none with a target date` };
      const total = lines.reduce((n, x) => n + (x.p.perWeek ?? 0), 0);
      return {
        intent,
        text: `To hit every goal on time, put aside about ${fmt(total, cur)} a week.`,
        bullets: lines.map((x) => `${x.g.name}: ${fmt(x.p.perWeek!, x.g.currency)}/week until ${x.g.target_date}`),
        basis: 'Remaining amount ÷ weeks until each target date',
      };
    }
    case 'goals': {
      if (!ctx.goals.length) return { intent, text: "You haven't set any goals yet. Create one on the Goals page.", bullets: [], basis: 'No goals' };
      return {
        intent,
        text: `Here's where your ${ctx.goals.length} goal${ctx.goals.length === 1 ? ' stands' : 's stand'}:`,
        bullets: ctx.goals.map((g) => {
          const p = goalProgress(g, ctx.contributions, ctx.today);
          const pace = p.onTrack == null ? '' : p.onTrack ? ' — on track' : ' — behind pace';
          return `${g.name}: ${fmt(p.saved, g.currency)} of ${fmt(g.target_amount, g.currency)} (${Math.round(p.pct * 100)}%)${pace}`;
        }),
        basis: 'Contributions recorded so far; pace from your plan or the last 90 days',
      };
    }
    default: {
      const f = forecastMonth(ctx.rows, ctx.today, ctx.upcomingRecurringThisMonth);
      return {
        intent,
        text: "I'm not sure how to answer that yet. Here's a quick snapshot, and some questions I can help with:",
        bullets: [`Spent this month: ${fmt(stats.spend, cur)}`, `Last month: ${fmt(prev.spend, cur)}`, `Estimated month-end: ${fmt(f.projected, cur)} (estimate)`, ...SUGGESTED_QUESTIONS.slice(0, 4).map((q) => `Try: “${q}”`)],
        basis: `${monthLabel(month)} to date`,
      };
    }
  }
}

/** The aggregate-only summary an optional external model would receive (never raw transactions). */
export function summaryForModel(ctx: AssistantContext) {
  const month = monthOf(ctx.today);
  const months = monthlySeries(ctx.rows, addMonths(month, -3), month, ctx.categories);
  const names = new Map(ctx.categories.map((c) => [c.id, c.name]));
  return {
    currency: ctx.currency,
    today: ctx.today,
    months: months.map((p) => ({
      month: p.month,
      spend: p.spend / 100,
      income: p.income / 100,
      savings: p.savings / 100,
      debtPaid: p.debtPaid / 100,
      byCategory: Object.fromEntries(Object.entries(p.byCategory).map(([k, v]) => [(names.get(k) ?? 'Uncategorised').slice(0, 60), v / 100])),
    })),
    goals: ctx.goals
      .filter((g) => g.status !== 'archived')
      .slice(0, 20)
      .map((g) => {
        const p = goalProgress(g, ctx.contributions, ctx.today);
        return { name: g.name.slice(0, 60), currency: g.currency, target: g.target_amount / 100, saved: p.saved / 100, targetDate: g.target_date };
      }),
  };
}
