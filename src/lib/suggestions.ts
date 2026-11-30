/**
 * "Use previous months": suggest how to split the remaining flexible budget across categories,
 * proportionally to average spending over up to three complete months before the current
 * Singapore month. Categories covered by the upcoming-bills reserve are excluded (that money is
 * already set aside). Uses categorySpendForMonth, so manual/imported overlap choices apply.
 */
import { addMonths, monthLabel, monthOf } from './dates';
import type { Cents } from './money';
import { categorySpendForMonth, type FinanceData } from './summary';

export interface Suggestion {
  categoryId: string;
  name: string;
  color: string;
  averageMonthly: Cents;
  share: number; // 0..1
  suggested: Cents; // share of the flexible budget until the reset date
  perDay: Cents;
}

export type SuggestionResult =
  | { status: 'off' }
  | { status: 'insufficient'; reason: string; monthsChecked: string[] }
  | { status: 'ok'; monthsUsed: string[]; note: string | null; items: Suggestion[]; excluded: string[] };

export const HISTORY_MONTHS = 3;

export function suggestAllocations(params: {
  enabled: boolean;
  today: string;
  data: FinanceData;
  flexible: Cents;
  daysRemaining: number;
}): SuggestionResult {
  if (!params.enabled) return { status: 'off' };
  const current = monthOf(params.today);
  const monthsChecked = Array.from({ length: HISTORY_MONTHS }, (_, i) => addMonths(current, -(i + 1)));
  const perMonth = monthsChecked.map((m) => ({ month: m, spend: categorySpendForMonth(m, params.data) }));
  const used = perMonth.filter((p) => [...p.spend.values()].some((c) => c.spent !== 0));

  const range = `${monthLabel(monthsChecked[monthsChecked.length - 1])} – ${monthLabel(monthsChecked[0])}`;
  if (used.length === 0) {
    return {
      status: 'insufficient',
      monthsChecked,
      reason: `Not enough history: no spending is saved for ${range}. Import statements or add manual totals for complete earlier months to get suggestions. Your daily allowance above still applies.`,
    };
  }

  const eligible = params.data.categories.filter((c) => !c.covered_by_bills);
  const excluded = params.data.categories.filter((c) => c.covered_by_bills).map((c) => c.name);
  const averages = eligible.map((c) => {
    const total = used.reduce((n, p) => n + Math.max(0, p.spend.get(c.id)?.spent ?? 0), 0);
    return { cat: c, avg: Math.round(total / used.length) };
  });
  const totalAvg = averages.reduce((n, a) => n + a.avg, 0);
  if (totalAvg <= 0) {
    return {
      status: 'insufficient',
      monthsChecked,
      reason: `Not enough history: the only spending saved for ${range} is in categories covered by your upcoming bills.`,
    };
  }

  // Largest-remainder allocation so the suggestions add up exactly to the flexible budget.
  const raw = averages.map((a) => ({ ...a, exact: (params.flexible * a.avg) / totalAvg }));
  const base = raw.map((r) => Math.floor(r.exact));
  let remainder = params.flexible - base.reduce((n, b) => n + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r.exact - Math.floor(r.exact) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) {
    if (remainder <= 0) break;
    base[o.i] += 1;
    remainder -= 1;
  }

  const items: Suggestion[] = raw
    .map((r, i) => ({
      categoryId: r.cat.id,
      name: r.cat.name,
      color: r.cat.color,
      averageMonthly: r.avg,
      share: r.avg / totalAvg,
      suggested: base[i],
      perDay: params.daysRemaining > 0 ? Math.floor(base[i] / params.daysRemaining) : 0,
    }))
    .filter((s) => s.averageMonthly > 0)
    .sort((a, b) => b.suggested - a.suggested);

  return {
    status: 'ok',
    monthsUsed: used.map((u) => u.month),
    note:
      used.length < HISTORY_MONTHS
        ? `Based on ${used.length} complete month${used.length === 1 ? '' : 's'} of history (up to ${HISTORY_MONTHS} are used when available).`
        : null,
    items,
    excluded,
  };
}
