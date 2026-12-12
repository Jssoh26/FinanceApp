/**
 * Plain-language insights. Every insight is derived from stored records and carries the figures
 * and comparison periods it is based on. Nothing is shown when there is too little data.
 */
import { addDays, addMonths, daysBetween, monthEnd, monthOf, monthStart, monthLabel } from './dates';
import { categoryChanges, correlations, forecastMonth, periodStats, type LedgerRow } from './analytics';
import { monthlyEquivalent } from './planning';
import type { Cents } from './money';
import type { Category, RecurringItem } from './types';

export interface Insight {
  id: string;
  tone: 'positive' | 'neutral' | 'warning';
  icon: string;
  title: string;
  detail: string;
  figures: { label: string; value: string }[];
  basis: string; // comparison periods / sample
  href?: string;
}

export interface InsightInput {
  rows: LedgerRow[];
  categories: Category[];
  today: string;
  currency: string;
  budgets: Map<string, Cents>; // top-level category id → this month's target
  warnThreshold: number; // percent
  recurring: RecurringItem[];
  upcomingRecurringThisMonth: Cents;
  convert: (c: Cents, currency: string) => Cents | null;
}

export function fmt(c: Cents, cur: string): string {
  try {
    return new Intl.NumberFormat('en-SG', { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol' }).format(c / 100).replace(/^\$/, cur === 'SGD' ? 'S$' : '$');
  } catch {
    return (c / 100).toFixed(2);
  }
}
const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;

export function buildInsights(input: InsightInput): Insight[] {
  const { rows, categories, today, currency: cur } = input;
  const out: Insight[] = [];
  const month = monthOf(today);
  const mStart = monthStart(month);
  const dayOfMonth = daysBetween(mStart, today) + 1;
  const daysLeft = daysBetween(today, monthEnd(month));

  // Month-to-date vs the same days of last month (a fair comparison).
  const prevMonth = addMonths(month, -1);
  const prevStart = monthStart(prevMonth);
  const prevSameDay = addDays(prevStart, Math.min(dayOfMonth, daysBetween(prevStart, monthEnd(prevMonth)) + 1) - 1);
  const cur0 = periodStats(rows, { start: mStart, end: today }, today, categories);
  const prev0 = periodStats(rows, { start: prevStart, end: prevSameDay }, today, categories);
  const basisMtd = `${monthLabel(month)} 1–${dayOfMonth} vs ${monthLabel(prevMonth)} 1–${Number(prevSameDay.slice(8))}`;

  if (prev0.spend > 0 && cur0.spend > 0) {
    const ch = (cur0.spend - prev0.spend) / prev0.spend;
    if (Math.abs(ch) >= 0.1) {
      out.push({
        id: 'mtd-total',
        tone: ch > 0 ? 'warning' : 'positive',
        icon: ch > 0 ? 'trending-up' : 'trending-down',
        title: `You've spent ${pct(ch)} ${ch > 0 ? 'more' : 'less'} so far this month`,
        detail: `${fmt(cur0.spend, cur)} this month vs ${fmt(prev0.spend, cur)} by the same day last month.`,
        figures: [
          { label: 'This month', value: fmt(cur0.spend, cur) },
          { label: 'Same days last month', value: fmt(prev0.spend, cur) },
        ],
        basis: basisMtd,
        href: '/analytics',
      });
    }
  }
  for (const c of categoryChanges(cur0, prev0)) {
    if (c.previous < 2000 || c.current < 2000 || c.pct == null || Math.abs(c.pct) < 0.15) continue;
    out.push({
      id: `mtd-cat-${c.key}`,
      tone: c.pct > 0 ? 'warning' : 'positive',
      icon: c.pct > 0 ? 'arrow-up-right' : 'arrow-down-right',
      title: `You spent ${pct(c.pct)} ${c.pct > 0 ? 'more' : 'less'} on ${c.label.toLowerCase()} this month compared with last month`,
      detail: `${fmt(c.current, cur)} vs ${fmt(c.previous, cur)} over the same days.`,
      figures: [
        { label: 'This month', value: fmt(c.current, cur) },
        { label: 'Last month (same days)', value: fmt(c.previous, cur) },
      ],
      basis: basisMtd,
      href: '/analytics',
    });
    if (out.filter((i) => i.id.startsWith('mtd-cat-')).length >= 3) break;
  }

  // Budget usage.
  for (const c of cur0.byCategory) {
    const target = input.budgets.get(c.key);
    if (!target || target <= 0) continue;
    const used = c.amount / target;
    if (used * 100 < input.warnThreshold) continue;
    out.push({
      id: `budget-${c.key}`,
      tone: 'warning',
      icon: used >= 1 ? 'alert-triangle' : 'gauge',
      title: used >= 1 ? `You're over your ${c.label.toLowerCase()} budget` : `You've used ${pct(used)} of your ${c.label.toLowerCase()} budget, with ${daysLeft} day${daysLeft === 1 ? '' : 's'} remaining`,
      detail: `${fmt(c.amount, cur)} of ${fmt(target, cur)}${used >= 1 ? ` — ${fmt(c.amount - target, cur)} over` : ''}.`,
      figures: [
        { label: 'Spent', value: fmt(c.amount, cur) },
        { label: 'Budget', value: fmt(target, cur) },
      ],
      basis: `${monthLabel(month)} to date`,
      href: '/budget',
    });
  }

  // Potential savings: dining-type categories above their 3-month average + subscriptions marked to cancel.
  const hist = [1, 2, 3].map((i) => {
    const m = addMonths(month, -i);
    return periodStats(rows, { start: monthStart(m), end: monthEnd(m) }, today, categories);
  });
  const completeHist = hist.filter((h) => h.spend > 0);
  if (completeHist.length >= 2) {
    const foodKeys = new Set(categories.filter((c) => c.system_key === 'food' || /dining|food|restaurant/i.test(c.name)).map((c) => c.id));
    const avgFood = completeHist.reduce((n, h) => n + h.byCategory.filter((c) => foodKeys.has(c.key)).reduce((a, c) => a + c.amount, 0), 0) / completeHist.length;
    const lastFood = hist[0].byCategory.filter((c) => foodKeys.has(c.key)).reduce((a, c) => a + c.amount, 0);
    const cancelSubs = input.recurring.filter((r) => r.direction === 'out' && r.status === 'cancel_planned');
    const subsSaving = cancelSubs.reduce((n, r) => n + (input.convert(monthlyEquivalent(r), r.currency) ?? 0), 0);
    const foodSaving = Math.max(0, Math.round(lastFood - avgFood));
    const total = foodSaving + subsSaving;
    if (total >= 1000) {
      const parts = [
        foodSaving > 0 ? `bringing dining back to your ${completeHist.length}-month average (${fmt(Math.round(avgFood), cur)}) would save ${fmt(foodSaving, cur)}` : null,
        subsSaving > 0 ? `cancelling the ${cancelSubs.length} subscription${cancelSubs.length === 1 ? '' : 's'} you marked would save ${fmt(subsSaving, cur)}` : null,
      ].filter(Boolean);
      out.push({
        id: 'potential-savings',
        tone: 'neutral',
        icon: 'piggy-bank',
        title: `You could potentially save an additional ${fmt(total, cur)} a month`,
        detail: `Based on last month: ${parts.join('; ')}.`,
        figures: [
          { label: 'Dining last month', value: fmt(lastFood, cur) },
          { label: `Dining ${completeHist.length}-month average`, value: fmt(Math.round(avgFood), cur) },
          ...(subsSaving ? [{ label: 'Subscriptions to cancel', value: `${fmt(subsSaving, cur)}/month` }] : []),
        ],
        basis: `${monthLabel(addMonths(month, -completeHist.length))} – ${monthLabel(addMonths(month, -1))}`,
        href: '/recurring',
      });
    }
  }

  // Savings rate last complete month.
  const last = hist[0];
  if (last.income > 0) {
    const kept = last.income - last.spend - last.debtPaid;
    const rate = kept / last.income;
    out.push({
      id: 'savings-rate',
      tone: rate >= 0.2 ? 'positive' : rate >= 0 ? 'neutral' : 'warning',
      icon: 'percent',
      title: rate >= 0 ? `You kept ${pct(rate)} of your income last month` : `You spent ${fmt(-kept, cur)} more than you earned last month`,
      detail: `Income ${fmt(last.income, cur)}, spending ${fmt(last.spend, cur)}${last.debtPaid ? `, debt repayments ${fmt(last.debtPaid, cur)}` : ''}.`,
      figures: [
        { label: 'Income', value: fmt(last.income, cur) },
        { label: 'Spending', value: fmt(last.spend, cur) },
      ],
      basis: monthLabel(addMonths(month, -1)),
      href: '/analytics',
    });
  }

  // Forecast.
  if (cur0.spend > 0 && dayOfMonth >= 5) {
    const f = forecastMonth(rows, today, input.upcomingRecurringThisMonth);
    out.push({
      id: 'forecast',
      tone: 'neutral',
      icon: 'line-chart',
      title: `Estimated month-end spending: ${fmt(f.projected, cur)}`,
      detail: `${f.method} This is an estimate, not a guarantee.`,
      figures: [
        { label: 'Spent so far', value: fmt(f.spentSoFar, cur) },
        { label: 'Daily pace used', value: fmt(f.blendedDaily, cur) },
        { label: 'Known bills still due', value: fmt(f.upcomingRecurring, cur) },
      ],
      basis: `${monthLabel(month)}, day ${dayOfMonth} of ${f.daysInMonth}`,
      href: '/analytics',
    });
  }

  // Patterns (with sample sizes).
  for (const f of correlations(rows, today, categories, cur).findings.slice(0, 2)) {
    out.push({ id: `pattern-${f.id}`, tone: 'neutral', icon: 'sparkles', title: f.title, detail: f.detail, figures: [], basis: `${f.sample}; ${f.range.start} to ${f.range.end}`, href: '/analytics' });
  }

  return out;
}
