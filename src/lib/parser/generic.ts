/**
 * Generic statement parser for text-based (or OCR'd) PDFs from banks, card issuers and e-wallets that
 * have no dedicated parser.
 *
 * Two strategies, chosen per page:
 *  - "columns": a header row names the date / description / amount columns (Withdrawal, Deposit,
 *    Debit, Credit, Amount, Balance, Money in/out…). Amounts are assigned to the nearest column.
 *  - "text": no usable header. Each line that starts with a date is a row; trailing money tokens are
 *    the amount (and, when there are two, the running balance).
 *
 * Direction comes from the column, an explicit CR/DR marker or sign, the running-balance delta, or —
 * as a last resort — keywords. Every row gets a confidence score, and anything inferred is flagged so
 * the review screen asks the user. Nothing here is saved automatically.
 *
 * This module never logs anything: statement contents must stay out of logs.
 */
import { parseAmount, type Cents } from '../money';
import { addDays, daysBetween } from '../dates';
import { guessMerchant } from '../merchant';
import {
  cleanDescription,
  groupLines,
  lineText,
  StatementError,
  STATEMENT_ERROR_MESSAGES,
  type Line,
  type ParsedRow,
  type ParseResult,
  type PdfPage,
  type PdfTextItem,
  type RowIssue,
} from './ocbc';

export type DateOrder = 'DMY' | 'MDY';
export type DocType = NonNullable<ParseResult['docType']>;

export interface GenericOptions {
  /** Used when the statement does not say which currency it is in. */
  defaultCurrency?: string;
  /** How to read ambiguous numeric dates such as 03/04. Detected from the document when possible. */
  dateOrder?: DateOrder;
  /** ISO date used to guess the year when the statement has neither a period nor full dates. */
  today?: string;
}

// ---------------------------------------------------------------------------------------------
// Issuer, document type, currency
// ---------------------------------------------------------------------------------------------

interface IssuerDef {
  code: string;
  name: string;
  re: RegExp;
  docType?: DocType;
  currency?: string;
}

/** Order matters: more specific names first. Codes must match imports.bank (^[A-Z0-9_]{2,40}$). */
export const KNOWN_ISSUERS: IssuerDef[] = [
  { code: 'POSB', name: 'POSB', re: /\bPOSB\b/, currency: 'SGD' },
  { code: 'DBS_PAYLAH', name: 'DBS PayLah!', re: /PayLah!?/i, docType: 'wallet', currency: 'SGD' },
  { code: 'DBS', name: 'DBS', re: /\bDBS\b|Development Bank of Singapore/, currency: 'SGD' },
  { code: 'OCBC', name: 'OCBC', re: /\bOCBC\b|Oversea-Chinese Banking/i, currency: 'SGD' },
  { code: 'UOB', name: 'UOB', re: /\bUOB\b|United Overseas Bank/i, currency: 'SGD' },
  { code: 'SCB', name: 'Standard Chartered', re: /Standard Chartered/i },
  { code: 'HSBC', name: 'HSBC', re: /\bHSBC\b/ },
  { code: 'CITI', name: 'Citibank', re: /\bCiti(?:bank)?\b/i },
  { code: 'MAYBANK', name: 'Maybank', re: /\bMaybank\b|Malayan Banking/i },
  { code: 'CIMB', name: 'CIMB', re: /\bCIMB\b/ },
  { code: 'BOC', name: 'Bank of China', re: /Bank of China/i },
  { code: 'ICBC', name: 'ICBC', re: /\bICBC\b/ },
  { code: 'AMEX', name: 'American Express', re: /American Express|\bAMEX\b/i, docType: 'card' },
  { code: 'TRUST', name: 'Trust Bank', re: /\bTrust Bank\b/i, currency: 'SGD' },
  { code: 'GXS', name: 'GXS Bank', re: /\bGXS\b/, currency: 'SGD' },
  { code: 'MARIBANK', name: 'MariBank', re: /\bMari ?Bank\b/i, currency: 'SGD' },
  { code: 'GRABPAY', name: 'GrabPay', re: /\bGrabPay\b/i, docType: 'wallet' },
  { code: 'SHOPEEPAY', name: 'ShopeePay', re: /\bShopeePay\b/i, docType: 'wallet' },
  { code: 'YOUTRIP', name: 'YouTrip', re: /\bYouTrip\b/i, docType: 'wallet' },
  { code: 'REVOLUT', name: 'Revolut', re: /\bRevolut\b/i, docType: 'wallet' },
  { code: 'WISE', name: 'Wise', re: /\bWise (?:Payments|Account|statement)\b|\bTransferWise\b/i, docType: 'wallet' },
  { code: 'PAYPAL', name: 'PayPal', re: /\bPayPal\b/i, docType: 'wallet' },
  { code: 'CHASE', name: 'Chase', re: /\bJPMorgan Chase\b|\bChase\b/ },
  { code: 'BOFA', name: 'Bank of America', re: /Bank of America/i },
  { code: 'WELLS_FARGO', name: 'Wells Fargo', re: /Wells Fargo/i },
  { code: 'BARCLAYS', name: 'Barclays', re: /\bBarclays\b/i },
  { code: 'MONZO', name: 'Monzo', re: /\bMonzo\b/i },
  { code: 'COMMBANK', name: 'CommBank', re: /Commonwealth Bank|\bCommBank\b/i },
  { code: 'ANZ', name: 'ANZ', re: /\bANZ\b/ },
  { code: 'BCA', name: 'BCA', re: /Bank Central Asia|\bBCA\b/ },
];

export function detectIssuer(text: string): IssuerDef | null {
  // Look at the first part of the document first: the issuer's own name is in the letterhead,
  // while other bank names can appear inside transaction descriptions.
  const head = text.slice(0, 1500);
  return KNOWN_ISSUERS.find((b) => b.re.test(head)) ?? KNOWN_ISSUERS.find((b) => b.re.test(text)) ?? null;
}

export function detectDocType(text: string, issuer: IssuerDef | null): DocType {
  const card = /credit card|card statement|card account|minimum (?:amount|payment)|payment due date|credit limit|statement balance|card number/i.test(text);
  const bank = /statement of account|account statement|savings account|current account|consolidated statement|balance (?:b\/f|brought forward)|opening balance|account no/i.test(text);
  const wallet = /e-?wallet|wallet (?:balance|statement)|top[- ]?up/i.test(text);
  if (issuer?.docType === 'card' || (card && !bank)) return 'card';
  if (issuer?.docType === 'wallet' || (wallet && !bank && !card)) return 'wallet';
  if (bank || issuer) return 'bank';
  return 'unknown';
}

const COMMON_CODES = ['SGD', 'USD', 'MYR', 'EUR', 'GBP', 'JPY', 'CNY', 'AUD', 'HKD', 'IDR', 'THB', 'PHP', 'INR', 'KRW', 'TWD', 'NZD', 'CAD', 'CHF', 'VND'];
const SYMBOLS: [RegExp, string][] = [
  [/S\$/g, 'SGD'],
  [/US\$/g, 'USD'],
  [/HK\$/g, 'HKD'],
  [/A\$/g, 'AUD'],
  [/NZ\$/g, 'NZD'],
  [/\bRM\s?\d/g, 'MYR'],
  [/€/g, 'EUR'],
  [/£/g, 'GBP'],
  [/₹/g, 'INR'],
  [/₱/g, 'PHP'],
  [/฿/g, 'THB'],
  [/₩/g, 'KRW'],
];

export const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'IDR', 'CLP', 'ISK', 'UGX']);

/** The statement's own currency. Header phrases such as "Amount (SGD)" count far more than mentions. */
export function detectCurrency(text: string, fallback = 'SGD', issuerCurrency?: string): string {
  const score = new Map<string, number>();
  const add = (c: string, n: number) => score.set(c, (score.get(c) ?? 0) + n);
  for (const c of COMMON_CODES) {
    const strong = new RegExp(`(?:\\(\\s*${c}\\s*\\)|in ${c}\\b|currency[:\\s]+${c}\\b|${c}\\s+(?:account|savings|current|statement))`, 'gi');
    add(c, (text.match(strong)?.length ?? 0) * 10);
    add(c, text.match(new RegExp(`\\b${c}\\b`, 'g'))?.length ?? 0);
  }
  for (const [re, c] of SYMBOLS) add(c, (text.match(re)?.length ?? 0) * 2);
  add(fallback, 1.5); // a stray "USD 25.00" in a description must not outweigh the user's own currency
  if (issuerCurrency) add(issuerCurrency, 3);
  const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : fallback;
}

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

const MONTH_WORDS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11,
  november: 11, dec: 12, december: 12,
};
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// 01 JAN · 01-Jan-2026 · 01 Jan 2026 · 01JAN26 · 1 January 2026
const D_MON_Y = `\\d{1,2}(?:\\s?|-)${MON}\\.?(?:(?:\\s|,\\s?)\\d{4}|-\\d{2,4}|\\d{2}(?!\\d))?`;
// Jan 01 · Jan 1, 2026
const MON_D_Y = `${MON}\\.?\\s\\d{1,2}(?:,?\\s\\d{4})?`;
// 01/01/2026 · 01-01-26 · 01/01 · 01.01.2026 (dots need a year so "12.30" is never a date)
const NUM = `\\d{1,2}[/-]\\d{1,2}(?:[/-](?:\\d{4}|\\d{2}))?|\\d{1,2}\\.\\d{1,2}\\.(?:\\d{4}|\\d{2})`;
const ISO_D = `\\d{4}[-/]\\d{2}[-/]\\d{2}`;
export const DATE_TOKEN = `(?:${ISO_D}|${D_MON_Y}|${MON_D_Y}|${NUM})`;
const ROW_START = new RegExp(`^(${DATE_TOKEN})(?![\\d.,])(?:\\s+(${DATE_TOKEN})(?![\\d.,]))?(?:\\s+|$)(.*)$`, 'i');
const FULL_DATE = new RegExp(`(${ISO_D}|${D_MON_Y}|${MON_D_Y}|${NUM})`, 'gi');

export interface DateParts {
  y: number | null;
  m: number;
  d: number;
  /** For numeric dates: both orders are possible. */
  ambiguous?: { a: number; b: number };
}

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function fullYear(y: string): number {
  return y.length === 2 ? 2000 + Number(y) : Number(y);
}

/** Split a date token into parts. Numeric day/month order is applied later, per document. */
export function dateParts(token: string): DateParts | null {
  const t = token.trim();
  let m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(t);
  if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  m = new RegExp(`^(\\d{1,2})(?:\\s?|-)(${MON})\\.?(?:(?:\\s|,\\s?|-)?(\\d{4}|\\d{2}))?$`, 'i').exec(t);
  if (m) return { y: m[3] ? fullYear(m[3]) : null, m: MONTH_WORDS[m[2].toLowerCase()], d: Number(m[1]) };
  m = new RegExp(`^(${MON})\\.?\\s(\\d{1,2})(?:,?\\s(\\d{4}))?$`, 'i').exec(t);
  if (m) return { y: m[3] ? Number(m[3]) : null, m: MONTH_WORDS[m[1].toLowerCase()], d: Number(m[2]) };
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return { y: m[3] ? fullYear(m[3]) : null, m: b, d: a, ambiguous: { a, b } };
  }
  return null;
}

/** DMY unless the document proves otherwise (a first part above 12 → DMY; a second part above 12 → MDY). */
export function detectDateOrder(tokens: string[], fallback: DateOrder = 'DMY'): { order: DateOrder; evidence: boolean } {
  let dmy = 0;
  let mdy = 0;
  for (const t of tokens) {
    const p = dateParts(t);
    if (!p?.ambiguous) continue;
    if (p.ambiguous.a > 12 && p.ambiguous.b <= 12) dmy++;
    if (p.ambiguous.b > 12 && p.ambiguous.a <= 12) mdy++;
  }
  if (dmy > mdy) return { order: 'DMY', evidence: true };
  if (mdy > dmy) return { order: 'MDY', evidence: true };
  return { order: fallback, evidence: false };
}

function applyOrder(p: DateParts, order: DateOrder): { y: number | null; m: number; d: number } {
  if (!p.ambiguous) return p;
  return order === 'DMY' ? { y: p.y, m: p.ambiguous.b, d: p.ambiguous.a } : { y: p.y, m: p.ambiguous.a, d: p.ambiguous.b };
}

/** Full ISO date. Year-less dates take the year that puts them closest to the statement period. */
export function resolveToken(
  token: string,
  order: DateOrder,
  period: { start: string; end: string } | null,
  fallbackYear: number,
): { date: string | null; yearInferred: boolean } {
  const raw = dateParts(token);
  if (!raw) return { date: null, yearInferred: false };
  const p = applyOrder(raw, order);
  if (p.y != null) return { date: validDay(p.y, p.m, p.d) ? iso(p.y, p.m, p.d) : null, yearInferred: false };
  if (period) {
    const y0 = Number(period.start.slice(0, 4));
    const y1 = Number(period.end.slice(0, 4));
    let best: string | null = null;
    let bestDist = Infinity;
    for (let y = y0 - 1; y <= y1 + 1; y++) {
      if (!validDay(y, p.m, p.d)) continue;
      const cand = iso(y, p.m, p.d);
      const dist = cand < period.start ? daysBetween(cand, period.start) : cand > period.end ? daysBetween(period.end, cand) : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = cand;
      }
    }
    return { date: bestDist <= 45 ? best : null, yearInferred: false };
  }
  return { date: validDay(fallbackYear, p.m, p.d) ? iso(fallbackYear, p.m, p.d) : null, yearInferred: true };
}

/** "01 Jan 2026 to 31 Jan 2026", "Statement period: 01/01/2026 - 31/01/2026", or "Statement Date 31 Jan 2026". */
export function detectPeriod(text: string, order: DateOrder): { start: string; end: string } | null {
  const range = new RegExp(`(${DATE_TOKEN})\\s*(?:to|-|–|—|until|through|thru)\\s*(${DATE_TOKEN})`, 'gi');
  const candidates: { start: string; end: string; score: number }[] = [];
  for (const m of text.matchAll(range)) {
    const a = dateParts(m[1]);
    const b = dateParts(m[2]);
    if (!a || !b || b.y == null) continue;
    const pa = applyOrder(a, order);
    const pb = applyOrder(b, order);
    const yb = b.y;
    const ya = pa.y ?? (pa.m > pb.m ? yb - 1 : yb);
    if (!validDay(ya, pa.m, pa.d) || !validDay(yb, pb.m, pb.d)) continue;
    const start = iso(ya, pa.m, pa.d);
    const end = iso(yb, pb.m, pb.d);
    const span = daysBetween(start, end);
    if (span < 0 || span > 400) continue;
    const before = text.slice(Math.max(0, (m.index ?? 0) - 60), m.index ?? 0);
    const score = (/period|statement|from|for/i.test(before) ? 2 : 0) + (span >= 25 && span <= 35 ? 1 : 0);
    candidates.push({ start, end, score });
  }
  if (candidates.length) {
    const best = candidates.sort((x, y) => y.score - x.score)[0];
    return { start: best.start, end: best.end };
  }
  const single = new RegExp(`statement\\s+date\\s*:?\\s*(${DATE_TOKEN})`, 'i').exec(text);
  if (single) {
    const p = dateParts(single[1]);
    if (p && p.y != null) {
      const q = applyOrder(p, order);
      if (validDay(q.y!, q.m, q.d)) {
        const end = iso(q.y!, q.m, q.d);
        return { start: addDays(end, -34), end };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------------

export interface MoneyToken {
  cents: Cents; // absolute value
  negative: boolean; // leading minus, trailing minus or parentheses
  plus: boolean; // explicit leading "+"
  marker: 'CR' | 'DR' | null;
  raw: string;
}

function amountPattern(zeroDecimal: boolean): string {
  const num = zeroDecimal ? `\\d{1,3}(?:,\\d{3})+(?:\\.\\d{2})?|\\d+\\.\\d{2}|\\d{1,6}` : `\\d{1,3}(?:,\\d{3})*\\.\\d{2}|\\d+\\.\\d{2}`;
  const cur = `(?:[A-Z]{3}\\s?|S\\$|US\\$|HK\\$|A\\$|\\$|RM\\s?|€|£|¥|₹)`;
  return `[-–+]?\\s?\\(?${cur}?\\s?[-–+]?(?:${num})\\)?(?:\\s?(?:CR|DR|Cr|Dr)\\b|-)?`;
}

/** Parse one money token such as "1,234.56", "-S$12.30", "(12.30)", "12.30 CR", "45.00-". */
export function parseMoneyToken(raw: string, zeroDecimal = false): MoneyToken | null {
  let s = raw.trim().replace(/–/g, '-');
  if (!new RegExp(`^${amountPattern(zeroDecimal)}$`).test(s)) return null;
  let marker: MoneyToken['marker'] = null;
  const mk = /\s?(CR|DR)$/i.exec(s);
  if (mk) {
    marker = mk[1].toUpperCase() as 'CR' | 'DR';
    s = s.slice(0, mk.index).trim();
  }
  let negative = false;
  let plus = false;
  s = s.replace(/^\+\s*/, () => {
    plus = true;
    return '';
  });
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  if (/^\(.*\)$/.test(s)) {
    negative = !negative;
    s = s.slice(1, -1);
  }
  s = s.replace(/^-\s*/, () => {
    negative = !negative;
    return '';
  });
  s = s.replace(/^(?:[A-Z]{3}\s?|S\$|US\$|HK\$|A\$|\$|RM\s?|€|£|¥|₹)\s*/i, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    plus = true;
    s = s.slice(1);
  }
  const cents = parseAmount(s);
  if (cents == null) return null;
  const neg = negative !== cents < 0;
  return { cents: Math.abs(cents), negative: neg, plus: plus && !neg, marker, raw };
}

/** Peel up to three money tokens off the end of a line of text. */
export function trailingAmounts(text: string, zeroDecimal = false): { rest: string; tokens: MoneyToken[] } {
  const re = new RegExp(`(?:^|\\s)(${amountPattern(zeroDecimal)})\\s*$`);
  let rest = text.trim();
  const tokens: MoneyToken[] = [];
  while (tokens.length < 3) {
    const m = re.exec(rest);
    if (!m) break;
    const tok = parseMoneyToken(m[1], zeroDecimal);
    if (!tok) break;
    tokens.unshift(tok);
    rest = rest.slice(0, m.index).trim();
  }
  return { rest, tokens };
}

// ---------------------------------------------------------------------------------------------
// Line classification
// ---------------------------------------------------------------------------------------------

const OPENING_RE = /\b(?:balance\s*b\/?f|balance brought forward|brought forward|opening balance|beginning balance|previous (?:statement )?balance|balance from previous statement|last statement balance)\b/i;
const CLOSING_RE = /\b(?:balance\s*c\/?f|balance carried forward|carried forward|closing balance|ending balance|new balance|statement balance|current balance)\b/i;
const SUMMARY_RE = /^(?:total|sub-?total|grand total|minimum (?:amount|payment)|payment due|credit limit|available (?:credit|balance|limit)|total (?:debits?|credits?|withdrawals?|deposits?)|interest (?:rate|earned this year)|average (?:daily )?balance|reward points?|points? (?:earned|balance))\b/i;
const NOISE_RE = /^(?:page\s*\d+(?:\s*of\s*\d+)?|continued|continued on next page|\(continued\)|important (?:notes?|information)|please (?:note|examine|check)|for enquiries|this statement|deposit insurance|if you (?:have|find)|e\.?\s?&\s?o\.?\s?e)/i;

// ---------------------------------------------------------------------------------------------
// Column layout
// ---------------------------------------------------------------------------------------------

type ColKind = 'date' | 'desc' | 'debit' | 'credit' | 'amount' | 'balance' | 'other';

interface Phrase {
  text: string;
  x: number;
  right: number;
  items: PdfTextItem[];
}

export interface Column {
  kind: ColKind;
  x: number;
  right: number;
  center: number;
}

/** Merge items that are visually one phrase (small gaps). */
export function phrases(line: Line, gap = 4.5): Phrase[] {
  const out: Phrase[] = [];
  for (const it of line.items) {
    const t = it.str.trim();
    if (!t) continue;
    const last = out[out.length - 1];
    if (last && it.x - last.right <= gap) {
      last.text = `${last.text} ${t}`.replace(/\s+/g, ' ');
      last.right = Math.max(last.right, it.x + it.w);
      last.items.push(it);
    } else {
      out.push({ text: t, x: it.x, right: it.x + it.w, items: [it] });
    }
  }
  return out;
}

export function classifyHeader(text: string): ColKind {
  const t = text.trim().toLowerCase().replace(/[():]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/\bbalance\b/.test(t)) return 'balance';
  if (/^(?:(?:txn|trans(?:action)?|posting|post|value|effective|booking|purchase)\.?\s*)?date$|^date(?:\s+\w+)?$/.test(t)) return 'date';
  if (/debit\s*\/\s*credit|dr\s*\/\s*cr|^amount|amount$|^sgd$|^[a-z]{3} amount$/.test(t)) return 'amount';
  if (/withdraw|^debits?\b|paid out|money out|^out$|^spent$|^charges?$|^outflow/.test(t)) return 'debit';
  if (/deposit|^credits?\b|paid in|money in|^in$|^received$|payments?\s*(?:&|and|\/)\s*credits?|^inflow/.test(t)) return 'credit';
  if (/description|details|particulars|narrative|merchant|^transactions?$|remarks|payee|^reference/.test(t)) return 'desc';
  return 'other';
}

function findHeader(line: Line): Column[] | null {
  const ps = phrases(line);
  if (ps.length < 3 || ps.length > 12) return null;
  if (ps.some((p) => parseAmount(p.text) != null)) return null;
  const cols = ps.map((p) => {
    const kind = classifyHeader(p.text);
    return { kind, x: p.x, right: p.right, center: (p.x + p.right) / 2 } as Column;
  });
  const hasDate = cols.some((c) => c.kind === 'date');
  const money = cols.filter((c) => c.kind === 'debit' || c.kind === 'credit' || c.kind === 'amount');
  if (!hasDate || money.length === 0) return null;
  if (cols.filter((c) => c.kind !== 'other').length < 3) return null;
  return cols;
}

/**
 * Assign money tokens (left to right) to money columns (left to right) keeping their order and
 * minimising the total distance, so two amounts never land in the same column even when the
 * header is slightly misaligned with the data.
 */
interface PlacedToken {
  tok: MoneyToken;
  centre: number;
  right: number;
}

export function assignColumns(tokens: PlacedToken[], cols: Column[]): { col: Column; tok: MoneyToken }[] {
  const ts = [...tokens].sort((a, b) => a.centre - b.centre);
  const cs = [...cols].sort((a, b) => a.center - b.center);
  const k = ts.length;
  const n = cs.length;
  if (k === 0) return [];
  const dist = (t: PlacedToken, c: Column) => Math.min(Math.abs(t.centre - c.center), Math.abs(t.right - c.right));
  if (k > n) {
    // More amounts than columns: keep the rightmost ones (the left ones are probably reference numbers).
    return assignColumns(ts.slice(k - n), cols);
  }
  // dp[i][j]: best cost placing the first i tokens in the first j columns.
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(INF));
  for (let j = 0; j <= n; j++) dp[0][j] = 0;
  for (let i = 1; i <= k; i++) {
    for (let j = i; j <= n; j++) {
      dp[i][j] = Math.min(dp[i][j - 1], dp[i - 1][j - 1] + dist(ts[i - 1], cs[j - 1]));
    }
  }
  const out: { col: Column; tok: MoneyToken }[] = [];
  let j = n;
  for (let i = k; i >= 1; i--) {
    while (j > i && dp[i][j] === dp[i][j - 1]) j--;
    out.unshift({ col: cs[j - 1], tok: ts[i - 1].tok });
    j--;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Row building
// ---------------------------------------------------------------------------------------------

interface Draft {
  page: number;
  section: number;
  dates: string[];
  lines: string[];
  debit: Cents | null;
  credit: Cents | null;
  signed: MoneyToken | null; // single "amount" column / text-mode amount
  balance: Cents | null;
  balanceNegative: boolean;
  mode: 'columns' | 'text';
}

export interface GenericParseResult extends ParseResult {
  dateOrder: DateOrder;
  dateOrderDetected: boolean;
}

const FX_RE = /\b([A-Z]{3})\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\b|\b(\d{1,3}(?:,\d{3})*\.\d{2})\s?([A-Z]{3})\b/;
const FX_LINE_RE = /^(?:(?:foreign (?:currency|amount)|fcy|amount in)\s*:?\s*)?([A-Z]{3})\s?[\d,]+(?:\.\d{1,2})?$/i;
const REF_RE = /\b(?:ref(?:erence)?(?:\s*no)?|txn id|transaction id)\s*[.:#]?\s*([A-Z0-9-]{4,})\b/i;

function credKeyword(desc: string): boolean {
  return /\b(?:salary|payroll|interest|refund|reversal|rebate|cash ?back|dividend|deposit|received|incoming|inward|giro credit|credit (?:interest|adjustment)|payment received|thank you|top ?up received|from)\b/i.test(desc);
}

/** Parse the positioned text of every page with the generic strategies. */
export function parseGenericStatement(pages: PdfPage[], opts: GenericOptions = {}): GenericParseResult {
  const totalChars = pages.reduce((n, p) => n + p.reduce((m, i) => m + i.str.trim().length, 0), 0);
  if (totalChars < 20) throw new StatementError('scanned', STATEMENT_ERROR_MESSAGES.scanned);

  const pageLines = pages.map((p) => groupLines(p.filter((i) => !i.rotated)));
  const texts = pageLines.map((ls) => ls.map((l) => lineText(l.items)));
  const allText = texts.map((t) => t.join('\n')).join('\n');

  const issuer = detectIssuer(allText);
  const docType = detectDocType(allText, issuer);
  const currency = detectCurrency(allText, opts.defaultCurrency ?? 'SGD', issuer?.currency);
  const zeroDecimal = ZERO_DECIMAL.has(currency);

  const rowStartTokens = texts.flat().flatMap((t) => {
    const m = ROW_START.exec(t);
    return m ? [m[1], ...(m[2] ? [m[2]] : [])] : [];
  });
  const allDateTokens = [...allText.matchAll(FULL_DATE)].map((m) => m[1]);
  const orderInfo = detectDateOrder([...rowStartTokens, ...allDateTokens], opts.dateOrder ?? 'DMY');
  const order = orderInfo.order;
  let period = detectPeriod(allText, order);

  const result: GenericParseResult = {
    bank: issuer?.code ?? 'GENERIC',
    bankName: issuer?.name ?? 'Statement',
    currency,
    docType,
    layout: 'text',
    periodStart: null,
    periodEnd: null,
    openingBalance: null,
    closingBalance: null,
    statementTotals: null,
    rows: [],
    warnings: [],
    dateOrder: order,
    dateOrderDetected: orderInfo.evidence,
  };

  const drafts: Draft[] = [];
  const sectionOpenings = new Map<number, Cents>();
  let section = 0;
  let current: Draft | null = null;
  let continuation = 0;
  let pending: { page: number; dates: string[]; text: string } | null = null;
  let usedColumns = false;
  let lastCols: Column[] | null = null;

  const push = (d: Draft) => {
    drafts.push(d);
    current = d;
    continuation = 0;
  };

  pageLines.forEach((lines, pageIdx) => {
    let cols: Column[] | null = null;
    let headerSeen = false;
    for (const line of lines) {
      const text = lineText(line.items);
      if (!text) continue;

      const header = findHeader(line);
      if (header) {
        cols = header;
        lastCols = header;
        headerSeen = true;
        current = null;
        pending = null;
        usedColumns = true;
        continue;
      }
      // Continuation pages often repeat no header; reuse the previous page's columns once rows appear.
      // Only lines that carry an amount count, so legend or notes pages are not read as rows.
      if (!headerSeen && !cols && lastCols && ROW_START.test(text) && trailingAmounts(text, zeroDecimal).tokens.length > 0) cols = lastCols;

      if (NOISE_RE.test(text)) {
        current = null;
        continue;
      }

      // Split the line into the left text (dates + description) and money tokens.
      let left: string;
      let debit: Cents | null = null;
      let credit: Cents | null = null;
      let signed: MoneyToken | null = null;
      let balance: Cents | null = null;
      let balanceNegative = false;
      let moneyCount = 0;

      if (cols) {
        const moneyCols = cols.filter((c) => c.kind === 'debit' || c.kind === 'credit' || c.kind === 'amount' || c.kind === 'balance');
        const zoneStart = Math.min(...moneyCols.map((c) => c.x)) - 30;
        const ps = phrases(line, 2.5);
        const leftParts: string[] = [];
        const found: PlacedToken[] = [];
        for (let i = 0; i < ps.length; i++) {
          const p = ps[i];
          let raw = p.text;
          // A separate "CR"/"DR" item right after an amount belongs to it.
          const next = ps[i + 1];
          if (next && /^(CR|DR)$/i.test(next.text) && next.x - p.right < 12) {
            raw = `${raw} ${next.text}`;
            i++;
          }
          const tok = p.right > zoneStart ? parseMoneyToken(raw, zeroDecimal) : null;
          if (tok) found.push({ tok, centre: (p.x + p.right) / 2, right: p.right });
          else leftParts.push(p.text);
        }
        moneyCount = found.length;
        for (const { tok, col } of assignColumns(found, moneyCols)) {
          if (col.kind === 'debit') debit = tok.cents;
          else if (col.kind === 'credit') credit = tok.cents;
          else if (col.kind === 'balance') {
            balance = tok.cents;
            balanceNegative = tok.negative || tok.marker === 'DR';
          } else signed = tok;
        }
        left = leftParts.join(' ').replace(/\s+/g, ' ').trim();
      } else if (FX_LINE_RE.test(text) && !ROW_START.test(text) && (FX_LINE_RE.exec(text)?.[1] ?? '').toUpperCase() !== currency) {
        left = text; // "USD 25.00" on its own line: the original foreign amount, not a new amount.
      } else {
        const { rest, tokens } = trailingAmounts(text, zeroDecimal);
        left = rest;
        moneyCount = tokens.length;
        if (tokens.length >= 2) {
          const bal = tokens[tokens.length - 1];
          balance = bal.cents;
          balanceNegative = bal.negative || bal.marker === 'DR';
          signed = tokens[tokens.length - 2];
          if (tokens.length === 3) {
            // "debit credit balance" with both columns printed: keep the non-zero one.
            const [a, b] = tokens;
            if (a.cents > 0 && b.cents === 0) debit = a.cents;
            else if (b.cents > 0 && a.cents === 0) credit = b.cents;
            if (debit != null || credit != null) signed = null;
          }
        } else if (tokens.length === 1) {
          signed = tokens[0];
        }
      }

      let m = ROW_START.exec(left);
      if (m && cols) {
        // In a column layout the date must sit in the date column; "7-11 BEDOK" in the description
        // column is a wrapped description, not a new row.
        const descCol = cols.find((c) => c.kind === 'desc');
        const firstX = line.items[0]?.x ?? 0;
        const dateCol = cols.find((c) => c.kind === 'date');
        if (descCol && dateCol && firstX >= descCol.x - 2 && descCol.x > dateCol.x) m = null;
      }
      const dates = m ? [m[1], ...(m[2] ? [m[2]] : [])] : [];
      const desc = (m ? m[3] : left).trim();

      // Opening / closing balance and summary lines.
      if (OPENING_RE.test(desc) || OPENING_RE.test(text)) {
        const amt = balance ?? signed?.cents ?? credit ?? debit;
        const neg = balance != null ? balanceNegative : !!(signed?.negative || signed?.marker === 'DR');
        if (drafts.some((d) => d.section === section)) section++;
        if (amt != null) sectionOpenings.set(section, neg ? -amt : amt);
        current = null;
        pending = null;
        continue;
      }
      if (CLOSING_RE.test(desc) || CLOSING_RE.test(text)) {
        const amt = balance ?? signed?.cents ?? credit ?? debit;
        const neg = balance != null ? balanceNegative : !!(signed?.negative || signed?.marker === 'DR');
        if (amt != null) result.closingBalance = neg ? -amt : amt;
        current = null;
        pending = null;
        continue;
      }
      if (SUMMARY_RE.test(desc) || SUMMARY_RE.test(text)) {
        current = null;
        pending = null;
        continue;
      }

      const hasMoney = debit != null || credit != null || signed != null;
      if (dates.length > 0) {
        if (!hasMoney && cols && !headerSeen) {
          current = null; // header-less continuation page: a dated line without an amount is not a row
          continue;
        }
        if (!hasMoney && !cols) {
          // Text layout: amounts may be on the next line.
          pending = { page: pageIdx + 1, dates, text: desc };
          current = null;
          continue;
        }
        pending = null;
        push({
          page: pageIdx + 1,
          section,
          dates,
          lines: desc ? [desc] : [],
          debit,
          credit,
          signed,
          balance,
          balanceNegative,
          mode: cols ? 'columns' : 'text',
        });
        continue;
      }

      // No date: a pending dated line picking up its amounts, a wrapped description, or wrapped amounts.
      const pend = pending as { page: number; dates: string[]; text: string } | null;
      if (pend && hasMoney) {
        push({
          page: pend.page,
          section,
          dates: pend.dates,
          lines: [pend.text, desc].filter(Boolean),
          debit,
          credit,
          signed,
          balance,
          balanceNegative,
          mode: 'text',
        });
        pending = null;
        continue;
      }
      const cur = current as Draft | null;
      if (cur && continuation < 4) {
        if (desc && desc.length <= 90 && !/^[A-Z][a-z]+(?: [a-z]+){5,}/.test(desc)) {
          cur.lines.push(desc);
          continuation++;
        }
        if (cur.mode === 'columns' && moneyCount > 0) {
          if (cur.debit == null && debit != null) cur.debit = debit;
          if (cur.credit == null && credit != null) cur.credit = credit;
          if (cur.signed == null && signed != null) cur.signed = signed;
          if (cur.balance == null && balance != null) {
            cur.balance = balance;
            cur.balanceNegative = balanceNegative;
          }
        } else if (moneyCount > 0) {
          current = null; // an undated line with money in text mode is something else (a summary).
        }
        continue;
      }
    }
  });

  result.layout = usedColumns ? 'columns' : 'text';

  if (drafts.length === 0) {
    const looksLikeStatement = /statement|account|transaction|balance|card/i.test(allText);
    if (!looksLikeStatement) throw new StatementError('unsupported', STATEMENT_ERROR_MESSAGES.unsupported);
    throw new StatementError('no_transactions', STATEMENT_ERROR_MESSAGES.no_transactions);
  }

  // Period: from the document, or from the rows' own full dates.
  const fullDates = drafts
    .map((d) => (d.dates[0] ? resolveToken(d.dates[0], order, null, 1970) : null))
    .filter((r): r is { date: string; yearInferred: boolean } => !!r && !!r.date && !r.yearInferred)
    .map((r) => r.date)
    .sort();
  if (!period && fullDates.length) period = { start: fullDates[0], end: fullDates[fullDates.length - 1] };
  result.periodStart = period?.start ?? null;
  result.periodEnd = period?.end ?? null;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const fallbackYear = Number(today.slice(0, 4));

  // Resolve rows.
  const isCard = docType === 'card';
  const prevBySection = new Map<number, Cents | null>();
  let anyYearInferred = false;
  let anyKeywordDirection = false;
  // Bank/wallet statements with a single signed amount column: if any amount is negative, the
  // document uses "minus = money out", which makes unsigned amounts money in.
  const signedConvention = !isCard && drafts.some((d) => d.signed && (d.signed.negative || d.signed.plus) && !d.signed.marker);

  drafts.forEach((d, i) => {
    const first = d.dates[0] ? resolveToken(d.dates[0], order, period, fallbackYear) : { date: null, yearInferred: false };
    const second = d.dates[1] ? resolveToken(d.dates[1], order, period, fallbackYear) : null;
    if (first.yearInferred) anyYearInferred = true;
    // Year-less dates later than today belong to last year.
    let txnDate = first.date;
    if (txnDate && first.yearInferred && txnDate > today) txnDate = `${Number(txnDate.slice(0, 4)) - 1}${txnDate.slice(4)}`;

    const issues: RowIssue[] = [];
    let confidence = d.mode === 'columns' ? 0.9 : 0.8;
    if (!txnDate) {
      issues.push('unreadable_date');
      confidence = 0.2;
    } else if (first.yearInferred) confidence -= 0.15;

    // Foreign-currency original amounts and references.
    let originalAmount: Cents | null = null;
    let originalCurrency: string | null = null;
    let reference: string | null = null;
    const lines = d.lines
      .map((l) => {
        let out = l;
        const fx = FX_RE.exec(out);
        if (fx) {
          const code = fx[1] ?? fx[4];
          const amt = fx[2] ?? fx[3];
          if (COMMON_CODES.includes(code) && code !== currency && originalAmount == null) {
            originalAmount = parseAmount(amt);
            originalCurrency = code;
            out = out.replace(fx[0], '').replace(/\b(?:foreign (?:currency|amount)|fcy|amount in)\b:?/gi, '');
          }
        }
        const ref = REF_RE.exec(out);
        if (ref && !reference) {
          reference = ref[1].slice(0, 40);
          out = out.replace(ref[0], '');
        }
        return out.replace(/\s+/g, ' ').trim();
      })
      .filter(Boolean);

    let debit = d.debit;
    let credit = d.credit;
    let direction: 'debit' | 'credit' | null = null;
    let how: 'column' | 'marker' | 'sign' | 'balance' | 'doc' | 'keyword' | 'default' = 'column';
    if (debit != null && credit == null) direction = 'debit';
    else if (credit != null && debit == null) direction = 'credit';
    else if (debit != null && credit != null) issues.push('both_amounts');

    const balance = d.balance == null ? null : d.balanceNegative ? -d.balance : d.balance;
    const prev = prevBySection.has(d.section) ? prevBySection.get(d.section)! : (sectionOpenings.get(d.section) ?? null);

    if (direction == null && d.signed && !issues.includes('both_amounts')) {
      const s = d.signed;
      const amt = s.cents;
      if (s.marker) {
        direction = s.marker === 'CR' ? 'credit' : 'debit';
        how = 'marker';
      } else if (balance != null && prev != null && (prev - amt === balance || prev + amt === balance) && amt !== 0) {
        const down = prev - amt === balance;
        // On a card the printed balance is what you owe, so it goes up with a charge.
        direction = isCard ? (down ? 'credit' : 'debit') : down ? 'debit' : 'credit';
        how = 'balance';
      } else if (s.negative) {
        direction = isCard ? 'credit' : 'debit';
        how = 'sign';
      } else if (s.plus) {
        direction = isCard ? 'debit' : 'credit';
        how = 'sign';
      } else if (isCard) {
        direction = 'debit';
        how = 'doc';
      } else if (signedConvention) {
        // The statement shows money out as negative, so an unsigned amount is money in.
        direction = 'credit';
        how = 'sign';
      } else {
        const kw = credKeyword(lines.join(' '));
        direction = kw ? 'credit' : 'debit';
        how = kw ? 'keyword' : 'default';
      }
      if (direction === 'debit') debit = amt;
      else credit = amt;
    }
    if (debit == null && credit == null) {
      issues.push('missing_amount');
      confidence = Math.min(confidence, 0.1);
    }

    if (how === 'marker' || how === 'balance') confidence += 0.05;
    if (how === 'doc') confidence -= 0.05;
    if (how === 'keyword') {
      confidence -= 0.25;
      issues.push('uncertain_direction');
      anyKeywordDirection = true;
    }
    if (how === 'default') {
      confidence -= 0.35;
      issues.push('uncertain_direction');
      anyKeywordDirection = true;
    }

    // Running balance (bank and wallet statements only).
    const rowBalance = isCard ? null : balance;
    if (rowBalance != null && prev != null && (debit != null || credit != null) && !issues.includes('both_amounts')) {
      const expected = prev - (debit ?? 0) + (credit ?? 0);
      if (expected === rowBalance) confidence += 0.05;
      else {
        issues.push('balance_mismatch');
        confidence -= 0.3;
      }
    }
    const nextPrev = rowBalance ?? (prev != null ? prev - (debit ?? 0) + (credit ?? 0) : null);
    prevBySection.set(d.section, nextPrev);

    const description = cleanDescription(lines);
    const row: ParsedRow = {
      index: i,
      page: d.page,
      txnDate,
      valueDate: second?.date ?? null,
      type: lines[0] ?? '',
      rawLines: d.lines,
      description,
      debit,
      credit,
      balance: rowBalance,
      issues,
      confidence: Math.round(Math.max(0.05, Math.min(0.99, confidence)) * 100) / 100,
      reference,
      originalAmount,
      originalCurrency,
      merchant: guessMerchant(description),
    };
    result.rows.push(row);
  });

  result.openingBalance = isCard ? null : (sectionOpenings.get(0) ?? null);
  if (isCard) result.closingBalance = null;

  if (!orderInfo.evidence && drafts.some((d) => d.dates.some((t) => dateParts(t)?.ambiguous))) {
    result.warnings.push(
      `Dates such as 03/04 were read as ${order === 'DMY' ? 'day/month' : 'month/day'}. Check a few rows; you can switch the date order and re-read.`,
    );
  }
  if (!period) result.warnings.push('Statement period not found; transaction years were guessed. Check the dates.');
  else if (anyYearInferred) result.warnings.push('Some years were guessed. Check the dates.');
  if (anyKeywordDirection) {
    result.warnings.push('For some rows it was not clear whether money came in or went out. They are flagged for you to check.');
  }
  if (section > 0) {
    result.warnings.push('This statement has more than one account section. Untick rows from accounts you do not want to import.');
  }
  if (docType === 'unknown') {
    result.warnings.push('The statement type was not recognised, so rows were read with general rules. Check them carefully.');
  }
  return result;
}
