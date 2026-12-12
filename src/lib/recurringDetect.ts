/**
 * Spot merchants that look like repeating bills or subscriptions in saved transactions.
 * Suggestions only: nothing is created until the user confirms it.
 */
import { daysBetween } from './dates';
import type { Cents } from './money';
import type { RecurringFrequency } from './types';

export interface DetectInput {
  date: string;
  merchant: string; // normalised display label
  amount: Cents; // positive, in `currency`
  currency: string;
  kind: string;
  categoryId: string | null;
}

export interface RecurringCandidate {
  merchant: string;
  amount: Cents; // most recent charge
  currency: string;
  frequency: RecurringFrequency;
  occurrences: number;
  lastDate: string;
  nextDue: string;
  categoryId: string | null;
  /** How consistent the amounts were (max deviation from the median, as a fraction). */
  amountSpread: number;
}

const BANDS: { freq: RecurringFrequency; min: number; max: number; step: number }[] = [
  { freq: 'weekly', min: 6, max: 8, step: 7 },
  { freq: 'fortnightly', min: 13, max: 16, step: 14 },
  { freq: 'monthly', min: 27, max: 33, step: 30 },
  { freq: 'quarterly', min: 85, max: 98, step: 91 },
  { freq: 'yearly', min: 350, max: 380, step: 365 },
];

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function addDaysIso(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * A merchant qualifies when it has at least 3 charges (2 for yearly) at a steady interval and
 * the amounts stay within 15% of the median.
 */
export function detectRecurring(rows: DetectInput[], known: string[], today: string): RecurringCandidate[] {
  const knownSet = new Set(known.map((k) => k.trim().toLowerCase()));
  const groups = new Map<string, DetectInput[]>();
  for (const r of rows) {
    if (r.kind !== 'expense' || r.amount <= 0 || !r.merchant.trim()) continue;
    const key = `${r.merchant.trim().toLowerCase()}|${r.currency}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const out: RecurringCandidate[] = [];
  for (const list of groups.values()) {
    const name = list[0].merchant.trim();
    if (knownSet.has(name.toLowerCase())) continue;
    // One charge per date.
    const byDate = new Map<string, DetectInput>();
    for (const r of list) if (!byDate.has(r.date)) byDate.set(r.date, r);
    const charges = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (charges.length < 2) continue;
    const gaps = charges.slice(1).map((c, i) => daysBetween(charges[i].date, c.date));
    const gap = median(gaps);
    const band = BANDS.find((b) => gap >= b.min && gap <= b.max);
    if (!band) continue;
    const need = band.freq === 'yearly' ? 2 : 3;
    if (charges.length < need) continue;
    if (gaps.filter((g) => g >= band.min && g <= band.max).length < Math.ceil(gaps.length * 0.75)) continue;
    const amounts = charges.map((c) => c.amount);
    const med = median(amounts);
    const spread = Math.max(...amounts.map((a) => Math.abs(a - med) / med));
    if (spread > 0.15) continue;
    const last = charges[charges.length - 1];
    // Stale: the next charge should already have happened well before today.
    if (daysBetween(last.date, today) > band.max * 1.5) continue;
    let next = addDaysIso(last.date, band.step);
    if (band.freq === 'monthly' || band.freq === 'quarterly' || band.freq === 'yearly') {
      const months = band.freq === 'monthly' ? 1 : band.freq === 'quarterly' ? 3 : 12;
      const d = new Date(last.date + 'T00:00:00Z');
      const lastDim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      // A charge on the last day of a short month keeps the usual (later) day, e.g. the 31st.
      const day = d.getUTCDate() === lastDim ? Math.max(...charges.slice(-3).map((c) => Number(c.date.slice(8, 10)))) : d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + months);
      const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, dim));
      next = d.toISOString().slice(0, 10);
    }
    const cats = charges.map((c) => c.categoryId).filter(Boolean) as string[];
    const category = cats.length ? cats.sort((a, b) => cats.filter((x) => x === b).length - cats.filter((x) => x === a).length)[0] : null;
    out.push({ merchant: name, amount: last.amount, currency: last.currency, frequency: band.freq, occurrences: charges.length, lastDate: last.date, nextDue: next, categoryId: category, amountSpread: spread });
  }
  return out.sort((a, b) => b.occurrences - a.occurrences || a.merchant.localeCompare(b.merchant));
}
