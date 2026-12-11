/**
 * Date helpers pinned to Asia/Singapore (UTC+8, no DST).
 * Days are ISO strings "YYYY-MM-DD"; months are "YYYY-MM".
 */
export const SG_TZ = 'Asia/Singapore';

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: SG_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's calendar date in Singapore. */
export function todaySG(now: Date = new Date()): string {
  return dayFmt.format(now); // en-CA formats as YYYY-MM-DD
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toUtc(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Whole calendar days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export function addDays(day: string, n: number): string {
  return new Date(toUtc(day) + n * 86_400_000).toISOString().slice(0, 10);
}

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function currentMonthSG(now: Date = new Date()): string {
  return monthOf(todaySG(now));
}

export function isMonthKey(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/** Shift a month key by n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (((idx % 12) + 12) % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

/** First day of month as ISO date, e.g. "2026-02-01" (the DB stores months this way). */
export function monthStart(month: string): string {
  return `${month}-01`;
}

export function monthEnd(month: string): string {
  return addDays(monthStart(addMonths(month, 1)), -1);
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-SG', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-SG', { month: 'long', timeZone: 'UTC' });
}

export const MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// ---------------------------------------------------------------------------
// Time-zone aware "today" and reporting periods
// ---------------------------------------------------------------------------
const tzFormatters = new Map<string, Intl.DateTimeFormat>();

/** Today's calendar date in any IANA time zone (falls back to Singapore). */
export function todayIn(timeZone: string | null | undefined, now: Date = new Date()): string {
  const tz = timeZone || SG_TZ;
  let f = tzFormatters.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      f = dayFmt;
    }
    tzFormatters.set(tz, f);
  }
  return f.format(now);
}

/** The calendar date of a timestamp in a time zone. */
export function dateInZone(ts: string, timeZone: string | null | undefined): string {
  return todayIn(timeZone, new Date(ts));
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(day: string): number {
  return new Date(toUtc(day)).getUTCDay();
}

export function isWeekend(day: string): boolean {
  const w = weekday(day);
  return w === 0 || w === 6;
}

/** Monday of the ISO week containing `day`. */
export function weekStart(day: string): string {
  const w = weekday(day);
  return addDays(day, w === 0 ? -6 : 1 - w);
}

export function daysInMonth(month: string): number {
  return Number(monthEnd(month).slice(8, 10));
}

export function quarterOf(day: string): number {
  return Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1;
}

export type PeriodKind = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'lifetime';
export const PERIOD_KINDS: PeriodKind[] = ['day', 'week', 'month', 'quarter', 'year', 'lifetime'];
export const PERIOD_LABELS: Record<PeriodKind, string> = {
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
  quarter: 'Quarterly',
  year: 'Yearly',
  lifetime: 'Lifetime',
};

export interface DateRange {
  start: string; // inclusive
  end: string; // inclusive
}

export interface Period extends DateRange {
  kind: PeriodKind;
  label: string;
  previous: DateRange | null;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayLabel(d: string): string {
  return `${Number(d.slice(8, 10))} ${SHORT_MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
}

/** Start of the budgeting month containing `day` when months start on `startDay` (1–28). */
function financialMonthStart(day: string, startDay: number): string {
  const month = monthOf(day);
  const d = Number(day.slice(8, 10));
  const m = d >= startDay ? month : addMonths(month, -1);
  return `${m}-${String(startDay).padStart(2, '0')}`;
}

/**
 * The reporting period of `kind` that contains `anchor`, plus the previous period of equal kind.
 * `monthStartDay` lets a budgeting month run e.g. 25th → 24th. Lifetime needs `firstDate`.
 */
export function periodFor(kind: PeriodKind, anchor: string, opts: { monthStartDay?: number; firstDate?: string | null } = {}): Period {
  const startDay = Math.min(28, Math.max(1, opts.monthStartDay ?? 1));
  switch (kind) {
    case 'day':
      return { kind, start: anchor, end: anchor, label: dayLabel(anchor), previous: { start: addDays(anchor, -1), end: addDays(anchor, -1) } };
    case 'week': {
      const s = weekStart(anchor);
      return { kind, start: s, end: addDays(s, 6), label: `Week of ${dayLabel(s)}`, previous: { start: addDays(s, -7), end: addDays(s, -1) } };
    }
    case 'month': {
      if (startDay === 1) {
        const m = monthOf(anchor);
        const pm = addMonths(m, -1);
        return { kind, start: monthStart(m), end: monthEnd(m), label: monthLabel(m), previous: { start: monthStart(pm), end: monthEnd(pm) } };
      }
      const s = financialMonthStart(anchor, startDay);
      const next = `${addMonths(monthOf(s), 1)}-${s.slice(8, 10)}`;
      const prevStart = `${addMonths(monthOf(s), -1)}-${s.slice(8, 10)}`;
      return { kind, start: s, end: addDays(next, -1), label: `${dayLabel(s)} – ${dayLabel(addDays(next, -1))}`, previous: { start: prevStart, end: addDays(s, -1) } };
    }
    case 'quarter': {
      const y = anchor.slice(0, 4);
      const q = quarterOf(anchor);
      const sm = `${y}-${String((q - 1) * 3 + 1).padStart(2, '0')}`;
      const em = addMonths(sm, 2);
      const pm = addMonths(sm, -3);
      return { kind, start: monthStart(sm), end: monthEnd(em), label: `Q${q} ${y}`, previous: { start: monthStart(pm), end: monthEnd(addMonths(pm, 2)) } };
    }
    case 'year': {
      const y = Number(anchor.slice(0, 4));
      return { kind, start: `${y}-01-01`, end: `${y}-12-31`, label: String(y), previous: { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` } };
    }
    case 'lifetime':
    default: {
      const first = opts.firstDate && opts.firstDate <= anchor ? opts.firstDate : anchor;
      return { kind: 'lifetime', start: first, end: anchor, label: `Since ${dayLabel(first)}`, previous: null };
    }
  }
}

export function inRange(day: string, r: DateRange): boolean {
  return day >= r.start && day <= r.end;
}

/** Every ISO date from start to end inclusive (capped at ~20 years). */
export function eachDay(r: DateRange): string[] {
  const out: string[] = [];
  const n = Math.min(daysBetween(r.start, r.end), 7400);
  for (let i = 0; i <= n; i++) out.push(addDays(r.start, i));
  return out;
}

/** Adds calendar months, clamping the day (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsToDate(day: string, n: number, anchorDay?: number): string {
  const m = addMonths(monthOf(day), n);
  const want = anchorDay ?? Number(day.slice(8, 10));
  const dim = daysInMonth(m);
  return `${m}-${String(Math.min(want, dim)).padStart(2, '0')}`;
}
