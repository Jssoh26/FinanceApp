/**
 * Analytics engine. Everything is computed from stored records in the user's display currency:
 *   ledger rows → period stats → comparisons, top lists, trends, correlations, forecasts.
 *
 * Counting rules (same as the monthly report):
 *   spending = expense − refund. Income, transfers, savings and debt repayments never count as
 *   spending; they are reported separately. Manual monthly totals replace imported rows for the
 *   months/categories where the user chose the manual source.
 */
import { addDays, daysBetween, eachDay, inRange, isWeekend, monthOf, monthStart, monthEnd, addMonths, weekStart, weekday, type DateRange } from './dates';
import { categorySpendForMonth, type FinanceData, UNCATEGORISED_ID } from './summary';
import { formatMoney, type Cents } from './money';
import { merchantKey } from './merchant';
import type { Category, TxnKind } from './types';

export interface LedgerRow {
  id: string;
  date: string;
  amount: Cents; // positive, display currency
  kind: TxnKind;
  categoryId: string | null;
  merchant: string;
  ownerId: string;
  householdId: string | null;
  tripId: string | null;
  estimated: boolean; // converted with a stored exchange rate
  monthLevel: boolean; // a manual monthly total (no day-level detail)
}

export function spendValue(r: Pick<LedgerRow, 'kind' | 'amount'>): Cents {
  return r.kind === 'expense' ? r.amount : r.kind === 'refund' ? -r.amount : 0;
}

/** Best label for a merchant: explicit merchant, else a cleaned description. */
export function merchantLabel(merchant: string | null, description: string): string {
  if (merchant && merchant.trim()) return merchant.trim();
  return description
    .replace(/^(DEBIT PURCHASE|NETS QR PURCHASE|POS PURCHASE|CARD PURCHASE|PAYMENT TO|FAST PAYMENT|GIRO|PAYNOW TRANSFER)\s*/i, '')
    .replace(/\s+(SINGAPORE|SG|SGP)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || 'Unknown';
}

/**
 * Builds ledger rows from finance data (already converted to the display currency), applying the
 * manual-vs-imported source choice per month and category.
 */
export function buildLedger(data: FinanceData, opts: { ownerId: string }): LedgerRow[] {
  const rows: LedgerRow[] = [];
  const months = new Set<string>([...data.transactions.map((t) => monthOf(t.txn_date)), ...data.manualEntries.map((m) => m.month)]);
  const manualCounted = new Set<string>(); // month|category where manual source is used
  for (const m of months) {
    for (const [cat, s] of categorySpendForMonth(m, data)) {
      if (s.source === 'manual' && s.hasManual) manualCounted.add(`${m}|${cat}`);
    }
  }
  for (const t of data.transactions) {
    const key = `${monthOf(t.txn_date)}|${t.category_id ?? UNCATEGORISED_ID}`;
    if ((t.kind === 'expense' || t.kind === 'refund') && manualCounted.has(key)) continue;
    rows.push({
      id: t.id,
      date: t.txn_date,
      amount: t.amount,
      kind: t.kind,
      categoryId: t.category_id,
      merchant: merchantLabel(t.merchant, t.description),
      ownerId: t.user_id ?? opts.ownerId,
      householdId: t.household_id ?? null,
      tripId: t.trip_id ?? null,
      estimated: (t as { estimated?: boolean }).estimated ?? false,
      monthLevel: false,
    });
  }
  for (const m of data.manualEntries) {
    if (!manualCounted.has(`${m.month}|${m.category_id}`)) continue;
    rows.push({
      id: `manual-${m.id}`,
      date: monthStart(m.month),
      amount: m.amount,
      kind: 'expense',
      categoryId: m.category_id,
      merchant: 'Manual monthly total',
      ownerId: opts.ownerId,
      householdId: null,
      tripId: null,
      estimated: false,
      monthLevel: true,
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

export function firstDate(rows: LedgerRow[]): string | null {
  return rows.length ? rows[0].date : null;
}

// ---------------------------------------------------------------------------
// Period statistics
// ---------------------------------------------------------------------------
export interface NamedAmount {
  key: string;
  label: string;
  amount: Cents;
  count: number;
  color?: string;
}

export interface PeriodStats {
  range: DateRange;
  spend: Cents;
  income: Cents;
  savings: Cents;
  debtPaid: Cents;
  transfers: Cents;
  refunds: Cents;
  txnCount: number;
  dayCount: number; // days elapsed in range (up to today)
  avgDaily: Cents;
  highestDay: { date: string; amount: Cents } | null;
  lowestDay: { date: string; amount: Cents } | null;
  noSpendDays: number;
  byCategory: NamedAmount[];
  byMerchant: NamedAmount[]; // by amount
  frequentMerchants: NamedAmount[]; // by count
  topTransactions: LedgerRow[];
  savingsRate: number | null; // savings ÷ income
  netFlow: Cents; // income − spending − savings − debt
  hasMonthLevel: boolean;
  estimated: boolean;
}

export function periodStats(rows: LedgerRow[], range: DateRange, today: string, categories: Category[]): PeriodStats {
  const end = range.end < today ? range.end : today;
  const effective = end < range.start ? { start: range.start, end: range.start } : { start: range.start, end };
  const inR = rows.filter((r) => inRange(r.date, range) && r.date <= end);
  const catById = new Map(categories.map((c) => [c.id, c]));
  const parentOf = (id: string | null) => {
    const c = id ? catById.get(id) : undefined;
    return c?.parent_id ? (catById.get(c.parent_id) ?? c) : c;
  };

  let spend = 0, income = 0, savings = 0, debtPaid = 0, transfers = 0, refunds = 0;
  const byDay = new Map<string, Cents>();
  const cat = new Map<string, NamedAmount>();
  const merch = new Map<string, NamedAmount>();
  const labelCounts = new Map<string, Map<string, number>>();
  for (const r of inR) {
    const v = spendValue(r);
    spend += v;
    if (r.kind === 'income') income += r.amount;
    if (r.kind === 'savings') savings += r.amount;
    if (r.kind === 'debt_payment') debtPaid += r.amount;
    if (r.kind === 'transfer') transfers += r.amount;
    if (r.kind === 'refund') refunds += r.amount;
    if (v === 0) continue;
    if (!r.monthLevel) byDay.set(r.date, (byDay.get(r.date) ?? 0) + v);
    const p = parentOf(r.categoryId);
    const ck = p?.id ?? UNCATEGORISED_ID;
    const c = cat.get(ck) ?? { key: ck, label: p?.name ?? 'Uncategorised', amount: 0, count: 0, color: p?.color ?? '#D9D9D9' };
    c.amount += v;
    c.count += 1;
    cat.set(ck, c);
    if (!r.monthLevel) {
      // One shop, one row: "KOI Thé" (receipt) and "KOI THE - WESTGATE" (statement) share a key.
      const mk = merchantKey(r.merchant) || r.merchant.toUpperCase();
      const m = merch.get(mk) ?? { key: mk, label: r.merchant, amount: 0, count: 0 };
      m.amount += v;
      if (r.kind === 'expense') m.count += 1;
      merch.set(mk, m);
      const names = labelCounts.get(mk) ?? new Map<string, number>();
      names.set(r.merchant, (names.get(r.merchant) ?? 0) + 1);
      labelCounts.set(mk, names);
    }
  }
  const days = eachDay(effective);
  const dayCount = days.length;
  let highestDay: PeriodStats['highestDay'] = null;
  let lowestDay: PeriodStats['lowestDay'] = null;
  let noSpendDays = 0;
  for (const d of days) {
    const v = byDay.get(d) ?? 0;
    if (v <= 0) noSpendDays++;
    if (!highestDay || v > highestDay.amount) highestDay = { date: d, amount: v };
    if (!lowestDay || v < lowestDay.amount) lowestDay = { date: d, amount: v };
  }
  if (highestDay && highestDay.amount <= 0) highestDay = null;
  const byCategory = [...cat.values()].filter((c) => c.amount !== 0).sort((a, b) => b.amount - a.amount);
  // Show each shop under the name used most often for it.
  for (const [k, m] of merch) {
    const names = labelCounts.get(k);
    if (names) m.label = [...names.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  const merchants = [...merch.values()].filter((m) => m.amount > 0);
  return {
    range,
    spend,
    income,
    savings,
    debtPaid,
    transfers,
    refunds,
    txnCount: inR.filter((r) => !r.monthLevel).length,
    dayCount,
    avgDaily: dayCount ? Math.round(spend / dayCount) : 0,
    highestDay,
    lowestDay: inR.length ? lowestDay : null,
    noSpendDays,
    byCategory,
    byMerchant: [...merchants].sort((a, b) => b.amount - a.amount).slice(0, 10),
    frequentMerchants: [...merchants].filter((m) => m.count > 1).sort((a, b) => b.count - a.count || b.amount - a.amount).slice(0, 10),
    topTransactions: inR.filter((r) => r.kind === 'expense' && !r.monthLevel).sort((a, b) => b.amount - a.amount).slice(0, 10),
    savingsRate: income > 0 ? savings / income : null,
    netFlow: income - spend - savings - debtPaid,
    hasMonthLevel: inR.some((r) => r.monthLevel),
    estimated: inR.some((r) => r.estimated),
  };
}

export interface Change {
  current: Cents;
  previous: Cents;
  diff: Cents;
  pct: number | null; // null when previous is 0
}

export function change(current: Cents, previous: Cents): Change {
  return { current, previous, diff: current - previous, pct: previous !== 0 ? (current - previous) / Math.abs(previous) : null };
}

/** Category changes between two periods, biggest increases first. */
export function categoryChanges(curr: PeriodStats, prev: PeriodStats): (Change & { key: string; label: string; color?: string })[] {
  const keys = new Set([...curr.byCategory.map((c) => c.key), ...prev.byCategory.map((c) => c.key)]);
  const get = (s: PeriodStats, k: string) => s.byCategory.find((c) => c.key === k);
  return [...keys]
    .map((k) => {
      const c = get(curr, k);
      const p = get(prev, k);
      return { key: k, label: c?.label ?? p?.label ?? k, color: c?.color ?? p?.color, ...change(c?.amount ?? 0, p?.amount ?? 0) };
    })
    .sort((a, b) => b.diff - a.diff);
}

// ---------------------------------------------------------------------------
// Top spending across time buckets
// ---------------------------------------------------------------------------
export function spendByBucket(rows: LedgerRow[], range: DateRange, bucket: 'day' | 'week' | 'month'): { key: string; amount: Cents; count: number }[] {
  const map = new Map<string, { key: string; amount: Cents; count: number }>();
  for (const r of rows) {
    if (!inRange(r.date, range)) continue;
    if (bucket !== 'month' && r.monthLevel) continue;
    const v = spendValue(r);
    if (v === 0) continue;
    const k = bucket === 'day' ? r.date : bucket === 'week' ? weekStart(r.date) : monthOf(r.date);
    const e = map.get(k) ?? { key: k, amount: 0, count: 0 };
    e.amount += v;
    e.count += 1;
    map.set(k, e);
  }
  return [...map.values()];
}

export function topBuckets(rows: LedgerRow[], range: DateRange, bucket: 'day' | 'week' | 'month', n = 5) {
  return spendByBucket(rows, range, bucket).sort((a, b) => b.amount - a.amount).slice(0, n);
}

// ---------------------------------------------------------------------------
// Trends
// ---------------------------------------------------------------------------
export interface MonthPoint {
  month: string;
  spend: Cents;
  income: Cents;
  savings: Cents;
  debtPaid: Cents;
  byCategory: Record<string, Cents>;
}

export function monthlySeries(rows: LedgerRow[], fromMonth: string, toMonth: string, categories: Category[] = []): MonthPoint[] {
  const parent = new Map(categories.map((c) => [c.id, c.parent_id ?? c.id]));
  const out: MonthPoint[] = [];
  for (let m = fromMonth; m <= toMonth; m = addMonths(m, 1)) out.push({ month: m, spend: 0, income: 0, savings: 0, debtPaid: 0, byCategory: {} });
  const idx = new Map(out.map((p, i) => [p.month, i]));
  for (const r of rows) {
    const i = idx.get(monthOf(r.date));
    if (i == null) continue;
    const p = out[i];
    const v = spendValue(r);
    p.spend += v;
    if (r.kind === 'income') p.income += r.amount;
    if (r.kind === 'savings') p.savings += r.amount;
    if (r.kind === 'debt_payment') p.debtPaid += r.amount;
    if (v !== 0) {
      const ck = (r.categoryId && parent.get(r.categoryId)) || r.categoryId || UNCATEGORISED_ID;
      p.byCategory[ck] = (p.byCategory[ck] ?? 0) + v;
    }
  }
  return out;
}

/** Average spend per weekday (0 = Sunday) over a range, with the number of each weekday seen. */
export function weekdayProfile(rows: LedgerRow[], range: DateRange): { weekday: number; avg: Cents; days: number; total: Cents }[] {
  const totals = Array(7).fill(0) as number[];
  const counts = Array(7).fill(0) as number[];
  const byDay = new Map<string, number>();
  for (const r of rows) if (!r.monthLevel && inRange(r.date, range)) byDay.set(r.date, (byDay.get(r.date) ?? 0) + spendValue(r));
  for (const d of eachDay(range)) {
    const w = weekday(d);
    counts[w]++;
    totals[w] += byDay.get(d) ?? 0;
  }
  return totals.map((t, w) => ({ weekday: w, total: t, days: counts[w], avg: counts[w] ? Math.round(t / counts[w]) : 0 }));
}

// ---------------------------------------------------------------------------
// Correlations — only reported with enough data; always with sample sizes and date ranges.
// They describe patterns, not causes.
// ---------------------------------------------------------------------------
export interface Finding {
  id: string;
  title: string;
  detail: string;
  sample: string;
  range: DateRange;
  strength: 'strong' | 'moderate' | 'weak';
}

export interface CorrelationResult {
  findings: Finding[];
  notEnoughData: string[];
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

const fmtPct = (x: number) => `${Math.round(x * 100)}%`;
// Same formatting as the rest of the app (S$ for SGD, so it never reads as another dollar).
const money = (c: Cents, cur: string) => formatMoney(c, cur);

export function correlations(rows: LedgerRow[], today: string, categories: Category[], currency = 'SGD'): CorrelationResult {
  const findings: Finding[] = [];
  const notEnoughData: string[] = [];
  const dayRows = rows.filter((r) => !r.monthLevel && r.date <= today);
  if (!dayRows.length) return { findings, notEnoughData: ['Add some transactions to see patterns in your spending.'] };
  const start = dayRows[0].date;
  const range = { start, end: today };
  const totalDays = daysBetween(start, today) + 1;

  // 1. Weekend vs weekday, overall and by category, with week-by-week consistency.
  if (totalDays >= 28) {
    const byDay = new Map<string, number>();
    for (const r of dayRows) byDay.set(r.date, (byDay.get(r.date) ?? 0) + spendValue(r));
    const weeks = new Map<string, { we: number; wed: number; wd: number; wdd: number }>();
    let weT = 0, weN = 0, wdT = 0, wdN = 0;
    for (const d of eachDay(range)) {
      const v = byDay.get(d) ?? 0;
      const wk = weeks.get(weekStart(d)) ?? { we: 0, wed: 0, wd: 0, wdd: 0 };
      if (isWeekend(d)) {
        weT += v; weN++; wk.we += v; wk.wed++;
      } else {
        wdT += v; wdN++; wk.wd += v; wk.wdd++;
      }
      weeks.set(weekStart(d), wk);
    }
    const full = [...weeks.values()].filter((w) => w.wed === 2 && w.wdd === 5);
    const weAvg = weN ? weT / weN : 0;
    const wdAvg = wdN ? wdT / wdN : 0;
    if (full.length >= 4 && wdAvg > 0) {
      const higher = full.filter((w) => w.we / 2 > w.wd / 5).length;
      const share = higher / full.length;
      const ratio = weAvg / wdAvg;
      if (ratio >= 1.15 || ratio <= 0.85) {
        const more = ratio > 1;
        findings.push({
          id: 'weekend',
          title: more ? 'You spend more per day on weekends' : 'You spend less per day on weekends',
          detail: `Average ${money(Math.round(weAvg), currency)} per weekend day vs ${money(Math.round(wdAvg), currency)} per weekday (${fmtPct(Math.abs(ratio - 1))} ${more ? 'higher' : 'lower'}). Weekend days were higher in ${higher} of ${full.length} full weeks${share >= 0.7 || share <= 0.3 ? ' — a consistent pattern' : ''}.`,
          sample: `${weN} weekend days, ${wdN} weekdays, ${full.length} full weeks`,
          range,
          strength: share >= 0.75 || share <= 0.25 ? 'strong' : share >= 0.6 || share <= 0.4 ? 'moderate' : 'weak',
        });
      }
      // Category-level weekend effect (food/dining-like categories most often).
      const parent = new Map(categories.map((c) => [c.id, c.parent_id ?? c.id]));
      const names = new Map(categories.map((c) => [c.id, c.name]));
      const catWe = new Map<string, number>();
      const catWd = new Map<string, number>();
      for (const r of dayRows) {
        const v = spendValue(r);
        if (!v || !r.categoryId) continue;
        const k = parent.get(r.categoryId) ?? r.categoryId;
        const m = isWeekend(r.date) ? catWe : catWd;
        m.set(k, (m.get(k) ?? 0) + v);
      }
      let best: { k: string; ratio: number; we: number; wd: number } | null = null;
      for (const k of new Set([...catWe.keys(), ...catWd.keys()])) {
        const we = (catWe.get(k) ?? 0) / weN;
        const wd = (catWd.get(k) ?? 0) / wdN;
        if (we * weN + wd * wdN < 5000 || wd <= 0) continue; // ignore tiny categories (< 50 units total)
        const ratio = we / wd;
        if (ratio >= 1.5 && (!best || ratio > best.ratio)) best = { k, ratio, we, wd };
      }
      if (best) {
        findings.push({
          id: `weekend-${best.k}`,
          title: `${names.get(best.k) ?? 'One category'} spending rises on weekends`,
          detail: `${money(Math.round(best.we), currency)} per weekend day vs ${money(Math.round(best.wd), currency)} per weekday — ${best.ratio.toFixed(1)}× higher.`,
          sample: `${weN} weekend days, ${wdN} weekdays`,
          range,
          strength: best.ratio >= 2 ? 'strong' : 'moderate',
        });
      }
    } else {
      notEnoughData.push('Weekday vs weekend patterns need at least 4 full weeks of transactions.');
    }
  } else {
    notEnoughData.push('Weekday vs weekend patterns need at least 4 weeks of transactions.');
  }

  // 2. Payday effect: spending in the 7 days after a large income credit vs other days.
  const incomes = dayRows.filter((r) => r.kind === 'income');
  const maxIncome = Math.max(0, ...incomes.map((r) => r.amount));
  const paydays = [...new Set(incomes.filter((r) => r.amount >= maxIncome * 0.5).map((r) => r.date))].sort();
  if (paydays.length >= 2 && totalDays >= 45) {
    const after = new Set<string>();
    for (const p of paydays) for (let i = 0; i < 7; i++) after.add(addDays(p, i));
    const byDay = new Map<string, number>();
    for (const r of dayRows) byDay.set(r.date, (byDay.get(r.date) ?? 0) + spendValue(r));
    let aT = 0, aN = 0, oT = 0, oN = 0;
    for (const d of eachDay(range)) {
      const v = byDay.get(d) ?? 0;
      if (after.has(d)) { aT += v; aN++; } else { oT += v; oN++; }
    }
    const aAvg = aN ? aT / aN : 0;
    const oAvg = oN ? oT / oN : 0;
    if (oAvg > 0 && aAvg / oAvg >= 1.2) {
      findings.push({
        id: 'payday',
        title: 'Spending is higher in the week after income arrives',
        detail: `${money(Math.round(aAvg), currency)} per day in the 7 days after each large income credit vs ${money(Math.round(oAvg), currency)} on other days (${fmtPct(aAvg / oAvg - 1)} higher).`,
        sample: `${paydays.length} income dates, ${aN} post-income days, ${oN} other days`,
        range,
        strength: aAvg / oAvg >= 1.5 ? 'strong' : 'moderate',
      });
    }
  } else {
    notEnoughData.push('Income-timing patterns need at least two income credits over 6+ weeks.');
  }

  // 3. Seasonal months: a calendar month that is high in more than one year.
  const months = monthlySeries(rows, monthOf(start), monthOf(today), categories).filter((p) => p.month < monthOf(today));
  if (months.length >= 13) {
    const avg = months.reduce((n, p) => n + p.spend, 0) / months.length;
    const byCal = new Map<string, number[]>();
    for (const p of months) byCal.set(p.month.slice(5), [...(byCal.get(p.month.slice(5)) ?? []), p.spend]);
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    for (const [cal, vals] of byCal) {
      if (vals.length < 2) continue;
      const m = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (avg > 0 && m / avg >= 1.25 && vals.every((v) => v > avg)) {
        findings.push({
          id: `season-${cal}`,
          title: `${MONTHS[Number(cal) - 1]} is usually a high-spending month`,
          detail: `Average ${money(Math.round(m), currency)} in ${MONTHS[Number(cal) - 1]} vs ${money(Math.round(avg), currency)} across all months (${fmtPct(m / avg - 1)} higher), in each of ${vals.length} years.`,
          sample: `${vals.length} × ${MONTHS[Number(cal) - 1]}, ${months.length} months total`,
          range: { start: monthStart(months[0].month), end: monthEnd(months[months.length - 1].month) },
          strength: vals.length >= 3 ? 'strong' : 'moderate',
        });
      }
    }
  } else {
    notEnoughData.push('Seasonal patterns need more than a year of complete months.');
  }

  // 4. Discretionary spending vs savings rate across complete months.
  const withIncome = months.filter((p) => p.income > 0);
  if (withIncome.length >= 6) {
    const r = pearson(withIncome.map((p) => p.spend), withIncome.map((p) => (p.savings + Math.max(0, p.income - p.spend - p.savings - p.debtPaid)) / p.income));
    if (r != null && r <= -0.5) {
      findings.push({
        id: 'spend-vs-savings',
        title: 'Months with more spending had lower savings rates',
        detail: `Across ${withIncome.length} months, spending and savings rate moved in opposite directions (correlation ${r.toFixed(2)}). This shows they move together, not that one causes the other.`,
        sample: `${withIncome.length} complete months with income`,
        range: { start: monthStart(withIncome[0].month), end: monthEnd(withIncome[withIncome.length - 1].month) },
        strength: r <= -0.7 ? 'strong' : 'moderate',
      });
    }
  } else {
    notEnoughData.push('Spending vs savings-rate patterns need 6 complete months with income recorded.');
  }

  return { findings, notEnoughData };
}

// ---------------------------------------------------------------------------
// Forecast for the current month (estimates, clearly labelled in the UI)
// ---------------------------------------------------------------------------
export interface MonthForecast {
  month: string;
  spentSoFar: Cents;
  daysElapsed: number;
  daysInMonth: number;
  runRateDaily: Cents;
  historicalDaily: Cents | null; // average daily spend over the previous 3 complete months
  blendedDaily: Cents;
  upcomingRecurring: Cents; // known bills still to come this month
  projected: Cents;
  method: string;
}

export function forecastMonth(rows: LedgerRow[], today: string, upcomingRecurring: Cents): MonthForecast {
  const month = monthOf(today);
  const start = monthStart(month);
  const end = monthEnd(month);
  const daysInMonth = daysBetween(start, end) + 1;
  const daysElapsed = daysBetween(start, today) + 1;
  const spentSoFar = rows.filter((r) => r.date >= start && r.date <= today).reduce((n, r) => n + spendValue(r), 0);
  const runRateDaily = Math.round(spentSoFar / daysElapsed);
  const prev = monthlySeries(rows, addMonths(month, -3), addMonths(month, -1));
  const prevWithData = prev.filter((p) => p.spend > 0);
  const historicalDaily = prevWithData.length ? Math.round(prevWithData.reduce((n, p) => n + p.spend / (daysBetween(monthStart(p.month), monthEnd(p.month)) + 1), 0) / prevWithData.length) : null;
  // Early in the month the run-rate is noisy, so lean on history; by month-end it is all run-rate.
  const w = Math.min(1, daysElapsed / daysInMonth + 0.25);
  const blendedDaily = historicalDaily == null ? runRateDaily : Math.round(w * runRateDaily + (1 - w) * historicalDaily);
  const remainingDays = daysInMonth - daysElapsed;
  // Usual daily pace already contains typical bills, so known bills still due set a floor for the
  // rest of the month instead of being added on top (which would count them twice).
  const projected = spentSoFar + Math.max(blendedDaily * remainingDays, upcomingRecurring);
  return {
    month,
    spentSoFar,
    daysElapsed,
    daysInMonth,
    runRateDaily,
    historicalDaily,
    blendedDaily,
    upcomingRecurring,
    projected,
    method:
      historicalDaily == null
        ? `Spent so far + current daily pace × ${remainingDays} days left (at least the known bills still due).`
        : `Spent so far + a blend of this month's pace and your last ${prevWithData.length} month(s) × ${remainingDays} days left (at least the known bills still due).`,
  };
}

/** Category ids (top-level) that have any spending, used for filters. */
export function categoriesWithSpend(rows: LedgerRow[]): Set<string> {
  return new Set(rows.filter((r) => spendValue(r) !== 0).map((r) => r.categoryId ?? UNCATEGORISED_ID));
}
