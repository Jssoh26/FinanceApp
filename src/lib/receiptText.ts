/**
 * Low-level reading of receipt text: money amounts in any common number format, the currency, and
 * the purchase date. Pure functions, shared by the receipt parser and its tests.
 *
 * Amounts are returned in minor units ×100 (Cents) whatever the currency, matching how the app
 * stores money: ¥743 is 74300, Rp 96.800 is 9680000.
 */
import type { Cents } from './money';

// ---------------------------------------------------------------------------------------------
// OCR clean-up
// ---------------------------------------------------------------------------------------------

/** Fix common OCR slips inside numbers: "1O.5O" → "10.50", "5 . 50" → "5.50", "S12.30" → "$12.30". */
export function normaliseOcrLine(line: string): string {
  return line
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/(\d)[oO](?=[\d.,])/g, '$10')
    .replace(/(?<=[\d.,])[oO]\b/g, '0')
    .replace(/(?<=\d[.,])[oO](?=\d)/g, '0')
    .replace(/(?<=\d)[lI|](?=\d)/g, '1')
    .replace(/(?<![A-Za-z])S(?=\d{1,4}[.,]\d{2}\b)/g, '$')
    .replace(/(\d)\s+([.,])\s*(\d{2})\b(?![.,]?\d)/g, '$1$2$3')
    .replace(/(\d)([.,])\s+(\d{2})\b(?![.,]?\d)/g, '$1$2$3')
    .replace(/[|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------------------------

/** Currencies whose prices are printed without decimals. */
export const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'IDR', 'VND', 'CLP', 'ISK', 'HUF', 'TWD', 'UGX', 'PYG']);

const CURRENCY_MARK = String.raw`S\$|US\$|A\$|NZ\$|HK\$|NT\$|C\$|RM|Rp\.?|SGD|USD|MYR|EUR|GBP|JPY|THB|AUD|IDR|NZD|HKD|CNY|RMB|KRW|PHP|INR|VND|TWD|CAD|CHF|\$|€|£|¥|₩|฿|₫|₱|₹`;

interface CurrencyClue {
  re: RegExp;
  code: string;
  weight: number;
}

const CLUES: CurrencyClue[] = [
  // explicit codes and symbols
  { re: /S\$|\bSGD\b/, code: 'SGD', weight: 5 },
  { re: /US\$|\bUSD\b/, code: 'USD', weight: 5 },
  { re: /A\$|\bAUD\b/, code: 'AUD', weight: 5 },
  { re: /NZ\$|\bNZD\b/, code: 'NZD', weight: 5 },
  { re: /HK\$|\bHKD\b/, code: 'HKD', weight: 5 },
  { re: /NT\$|\bTWD\b/, code: 'TWD', weight: 5 },
  { re: /C\$|\bCAD\b/, code: 'CAD', weight: 5 },
  { re: /\bRM\s?\d|\bMYR\b|\bRinggit\b/i, code: 'MYR', weight: 5 },
  { re: /€|\bEUR\b/, code: 'EUR', weight: 5 },
  { re: /£|\bGBP\b/, code: 'GBP', weight: 5 },
  { re: /\bJPY\b|円|税込|¥\s?\d{1,3}(?:,\d{3})+(?![.,]\d)|¥\s?\d+(?![.,\d])/, code: 'JPY', weight: 5 },
  { re: /\bCNY\b|\bRMB\b|元/, code: 'CNY', weight: 5 },
  { re: /₩|\bKRW\b/, code: 'KRW', weight: 5 },
  { re: /฿|\bTHB\b|\bBaht\b/i, code: 'THB', weight: 5 },
  { re: /\bRp\.?\s?\d|\bIDR\b|\bRupiah\b/i, code: 'IDR', weight: 5 },
  { re: /₱|\bPHP\b/, code: 'PHP', weight: 5 },
  { re: /₹|\bINR\b|\bRs\.?\s?\d/, code: 'INR', weight: 5 },
  { re: /₫|\bVND\b/, code: 'VND', weight: 5 },
  { re: /\bCHF\b/, code: 'CHF', weight: 5 },
  // context: where the receipt is from
  { re: /\bGST\s*Reg|\bUEN\b|\bSingapore\b|\bPayNow\b|\bNETS\b|\bPayLah\b|\bLinkPoints\b|\bS\(?\d{6}\)?|\b9\s?%\s*GST\b|\bGST\s*(?:@\s*)?9\s?%/i, code: 'SGD', weight: 2 },
  { re: /\bSdn\.? ?Bhd\b|\bSST\b|\bKuala Lumpur\b|\bMalaysia\b|\bSelangor\b|\bPenang\b|\bJohor\b|\bTunai\b.*\bBaki\b|\bBaki\b/i, code: 'MYR', weight: 2 },
  { re: /\bABN\b|\bEFTPOS\b|\b(?:NSW|VIC|QLD)\b\s*\d{4}|\bAustralia\b/, code: 'AUD', weight: 2 },
  { re: /\bMwSt\b|\bUSt\b|\bSumme\b|\bRückgeld\b|\bGegeben\b|\bTVA\b|\bIVA\b|\bBTW\b|\bDeutschland\b|\bBerlin\b|\bParis\b/i, code: 'EUR', weight: 2 },
  { re: /\bVAT\s*(?:No\.?|Reg)\s*GB|\bLondon\b|\bUnited Kingdom\b|\b[A-Z]{1,2}\d{1,2}[A-Z]? \d[A-Z]{2}\b/, code: 'GBP', weight: 2 },
  { re: /\bSales Tax\b|\b(?:CA|NY|TX|WA|MA|IL|FL|OR|NJ)\s+\d{5}\b|\b[Gg]ratuity\b|\bSuggested [Tt]ip\b|\(\d{3}\)\s?\d{3}-\d{4}/, code: 'USD', weight: 2 },
  { re: /\bTokyo\b|\bOsaka\b|\bShinjuku\b|\bShibuya\b|\bKyoto\b|\bJapan\b/i, code: 'JPY', weight: 2 },
  { re: /\bJakarta\b|\bBali\b|\bIndonesia\b|\bPB1\b|\bPPN\b|\bKembali(?:an)?\b|\bTunai\b/i, code: 'IDR', weight: 2 },
  { re: /\bBangkok\b|\bThailand\b|\bSukhumvit\b|\bPhuket\b/i, code: 'THB', weight: 2 },
  { re: /\bHong Kong\b/i, code: 'HKD', weight: 2 },
  { re: /\bManila\b|\bPhilippines\b/i, code: 'PHP', weight: 2 },
  { re: /\bSeoul\b|\bKorea\b/i, code: 'KRW', weight: 2 },
];

export interface CurrencyGuess {
  code: string;
  /** 'symbol': printed code or symbol; 'context': where the receipt is from; 'default': the user's currency. */
  basis: 'symbol' | 'context' | 'default';
  confidence: number;
}

/** Which currency the receipt is in. A bare "$" is resolved by context, then by the user's currency. */
export function detectCurrency(text: string, fallback: string): CurrencyGuess {
  const score = new Map<string, number>();
  let explicit = false;
  const lines = text.split(/\r?\n/);
  for (const c of CLUES) {
    const re = new RegExp(c.re.source, c.re.flags.includes('g') ? c.re.flags : c.re.flags + 'g');
    if (c.weight < 5) {
      const n = (text.match(re) ?? []).length;
      if (n) score.set(c.code, (score.get(c.code) ?? 0) + c.weight * Math.min(3, n));
      continue;
    }
    // A printed symbol or code counts fully only next to real money ("€ 7,20", "¥1,280", "SGD 12.30");
    // a stray "€" inside logo noise is weak evidence.
    let w = 0;
    let lineHits = 0;
    const amountAfter = ZERO_DECIMAL.has(c.code) ? /^\s?-?\d/ : /^\s?-?\d{1,3}(?:[.,]?\d{3})*[.,]\d{2}(?!\d)/;
    const amountBefore = ZERO_DECIMAL.has(c.code) ? /\d\s?$/ : /\d[.,]\d{2}\s?$/;
    for (const l of lines) {
      const ms = [...l.matchAll(re)];
      if (!ms.length) continue;
      lineHits++;
      const money = ms.some((m) => {
        const at = m.index ?? 0;
        const tok = m[0];
        if (/^[A-Z]{3}$/i.test(tok.trim())) return /\d[.,]\d{2}(?!\d)|\d{3,}/.test(l);
        return /\d/.test(tok) || amountAfter.test(l.slice(at + tok.length)) || amountBefore.test(l.slice(0, at));
      });
      w += money ? c.weight : 1.5;
      if (money) explicit = true;
      if (lineHits >= 3) break;
    }
    if (w) score.set(c.code, (score.get(c.code) ?? 0) + w);
  }
  // The user's own currency is the most likely one when the receipt doesn't say otherwise.
  score.set(fallback, (score.get(fallback) ?? 0) + 1.5);
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  const [code, s] = ranked[0];
  const second = ranked[1]?.[1] ?? 0;
  if (code === fallback && s <= 1.5) {
    return { code: fallback, basis: 'default', confidence: /\$/.test(text) && /^(?:SGD|USD|AUD|NZD|HKD|CAD|TWD)$/.test(fallback) ? 0.75 : 0.6 };
  }
  const strong = s >= 5 && explicit;
  let confidence = strong ? (s - second >= 3 ? 0.95 : 0.75) : s - second >= 2 ? 0.7 : 0.55;
  // The receipt's own clues agree with the user's currency.
  if (!strong && code === fallback && s - second >= 2) confidence = 0.9;
  return { code, basis: strong ? 'symbol' : 'context', confidence };
}

const MARK_CURRENCY: [RegExp, string[]][] = [
  [/^S\$$/i, ['SGD']], [/^US\$$/i, ['USD']], [/^A\$$/i, ['AUD']], [/^NZ\$$/i, ['NZD']], [/^HK\$$/i, ['HKD']], [/^NT\$$/i, ['TWD']], [/^C\$$/i, ['CAD']],
  [/^\$$/, ['SGD', 'USD', 'AUD', 'NZD', 'HKD', 'TWD', 'CAD', 'MXN']], [/^RM$/i, ['MYR']], [/^Rp\.?$/i, ['IDR']], [/^€$/, ['EUR']], [/^£$/, ['GBP']],
  [/^¥$/, ['JPY', 'CNY']], [/^₩$/, ['KRW']], [/^฿$/, ['THB']], [/^₫$/, ['VND']], [/^₱$/, ['PHP']], [/^₹$/, ['INR']], [/^RMB$/i, ['CNY']], [/^円$/, ['JPY']], [/^원$/, ['KRW']],
];

/** Whether a printed currency mark belongs to the receipt's currency ("€" on a Singapore receipt is OCR noise). */
export function markFits(mark: string | null, currency: string): boolean {
  if (!mark) return true;
  const m = mark.trim();
  if (/^[A-Z]{3}$/i.test(m)) return m.toUpperCase() === currency;
  const hit = MARK_CURRENCY.find(([re]) => re.test(m));
  return !hit || hit[1].includes(currency);
}

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

export interface NumberStyle {
  /** Decimal separator used by this receipt. */
  decimal: '.' | ',';
  /** Digits after the decimal separator (0 for yen, rupiah, won). */
  decimals: 0 | 2;
}

/** Work out how this receipt writes numbers, from the numbers on it and the currency. */
export function detectNumberStyle(lines: string[], currency: string): NumberStyle {
  let dot = 0;
  let comma = 0;
  let grouped = 0;
  for (const l of lines) {
    for (const m of l.matchAll(/\d([.,])(\d+)(?![\d.,])/g)) {
      if (m[2].length === 2) {
        if (m[1] === '.') dot++;
        else comma++;
      } else if (m[2].length === 3) grouped++;
    }
  }
  if (ZERO_DECIMAL.has(currency) && dot + comma <= grouped) {
    // Rupiah uses "." for thousands; yen and won use ",".
    return { decimal: currency === 'IDR' || currency === 'VND' ? ',' : '.', decimals: 0 };
  }
  return { decimal: comma > dot ? ',' : '.', decimals: 2 };
}

export interface AmountToken {
  cents: Cents;
  /** Index range in the (normalised) line. */
  start: number;
  end: number;
  negative: boolean;
  /** A currency code or symbol printed with the amount. */
  mark: string | null;
  /** "2.40/KG": a price per unit, not a line total. */
  perUnit: boolean;
  /** Followed by "%": a rate, not money. */
  percent: boolean;
}

const TOKEN = new RegExp(
  String.raw`(?<neg>-|\()?\s?(?<mark>${CURRENCY_MARK})?\s?(?<neg2>-)?\s?(?<num>\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d])(?<post>\s?(?:€|EUR|円|원|-(?!\d)|CR\b|\)))?(?<pct>\s?%)?(?<unit>\s?\/\s?(?:kg|g|l|ml|pc|pcs|ea|each|lb|oz|100g)\b)?`,
  'gi',
);

function numberValue(num: string, style: NumberStyle, hasMark: boolean): number | null {
  const s = num.replace(/ /g, ' ');
  const seps = [...s.matchAll(/[.,]/g)].map((m) => ({ ch: m[0], at: m.index ?? 0 }));
  if (!seps.length) {
    // A bare integer is money only on receipts without decimals, or when a currency is printed.
    if (style.decimals === 0 || hasMark) return Number(s.replace(/\s/g, ''));
    return null;
  }
  const last = seps[seps.length - 1];
  const tail = s.length - last.at - 1;
  const digitsOnly = (x: string) => x.replace(/[^\d]/g, '');
  if (tail === 2 || tail === 1) {
    // "12.30", "1,234.50", "1.234,50", "7,20" (also an OCR slip for 7.20)
    if (tail === 1 && style.decimals === 2) return null; // "1.5" is a weight or quantity
    const intPart = digitsOnly(s.slice(0, last.at));
    const frac = digitsOnly(s.slice(last.at + 1));
    // In a no-decimals receipt, ",50" is not an amount.
    if (style.decimals === 0 && !hasMark) return null;
    return Number(intPart || '0') + Number(frac) / 10 ** frac.length;
  }
  if (tail === 3) {
    // Thousands grouping ("1,000", "96.800"), unless this receipt prints three decimals (weights).
    const groupsOk = seps.every((p, i) => (i === 0 ? p.at <= 3 && p.at >= 1 : p.at - seps[i - 1].at === 4));
    if (!groupsOk) return null;
    if (style.decimals === 0 || hasMark || seps.length > 1) return Number(digitsOnly(s));
    return null;
  }
  return null;
}

/** All money amounts on a line, left to right. */
export function amountsIn(line: string, style: NumberStyle): AmountToken[] {
  const out: AmountToken[] = [];
  for (const m of line.matchAll(TOKEN)) {
    const g = m.groups ?? {};
    const num = g.num;
    if (!num) continue;
    // The pattern may start on the space before the number; measure from the first real character.
    const start = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
    const before = line.slice(Math.max(0, start - 1), start);
    // Part of a word, a code or a time ("A0821", "12:31", "#01-58").
    if (/[A-Za-z0-9#:/]/.test(before) && !g.mark && !g.neg) continue;
    const end = (m.index ?? 0) + m[0].length;
    const rest = line.slice(end);
    // "12:31", "05/12/2026": a time or date. "32.15 L", "1.2kg", "2 x": a quantity, not money.
    if (/^[:/]\d/.test(rest)) continue;
    if (!g.unit && /^\s?(?:kg|g|l|ltrs?|litres?|liters?|ml|pcs?|x\b|×)(?![a-z])/i.test(rest) && !g.mark) continue;
    if (/^\d{1,2}[.,]\d{1,2}[.,]\d{2,4}$/.test(num) || /^\d{4}[.,]\d{2}[.,]\d{2}$/.test(num)) continue; // a date
    const hasMark = !!g.mark;
    const value = numberValue(num, style, hasMark);
    if (value == null || !Number.isFinite(value)) continue;
    if (value > 1e9) continue;
    const negative = !!(g.neg === '-' || g.neg2 || g.post?.trim() === '-' || g.post?.trim() === 'CR' || (g.neg === '(' && g.post?.trim() === ')'));
    const cents = Math.round(value * 100) * (negative ? -1 : 1);
    out.push({
      cents,
      start,
      end,
      negative,
      mark: g.mark ?? (g.post && /€|EUR|円|원/.test(g.post) ? g.post.trim() : null),
      perUnit: !!g.unit,
      percent: !!g.pct,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Dates and times
// ---------------------------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  januar: 1, februar: 2, märz: 3, maerz: 3, mai: 5, juni: 6, juli: 7, okt: 10, dez: 12, mei: 5, agu: 8, ags: 8, des: 12, okto: 10,
};
const MON = String.raw`jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mei|agu|ags|des|okt|dez|mai`;

export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export interface DateGuess {
  date: string | null;
  time: string | null;
  confidence: number;
  /** Day and month could be read either way and the order came from context. */
  ambiguous: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
function valid(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const year = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));

interface DateHit {
  y: number;
  a: number; // first number (or day for word months)
  b: number;
  kind: 'ymd' | 'num' | 'word' | 'dm';
  line: number;
  labelled: boolean;
}

/**
 * The purchase date. Numeric dates whose day and month could be swapped are read in the order the
 * receipt itself proves (a day over 12 elsewhere), else the order usual for the currency.
 */
export function findReceiptDate(lines: string[], opts: { today: string; currency: string; order?: DateOrder }): DateGuess {
  const hits: DateHit[] = [];
  lines.forEach((raw, i) => {
    const l = raw;
    const labelled = /\b(?:date|dated|tgl|tanggal|datum|fecha|time|start|issued)\b/i.test(l) || /\b\d{1,2}:\d{2}\b/.test(l);
    for (const m of l.matchAll(/(?<![\d#-])(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g)) hits.push({ y: Number(m[1]), a: Number(m[2]), b: Number(m[3]), kind: 'ymd', line: i, labelled });
    for (const m of l.matchAll(/(?<![\d#.:-])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![\d.:])/g)) {
      if (/^\d{4}$/.test(m[3]) || labelled) hits.push({ y: year(m[3]), a: Number(m[1]), b: Number(m[2]), kind: 'num', line: i, labelled });
    }
    // "Date: 12/03 13:45": day and month only, on a line labelled as the date.
    if (/\b(?:date|dated|tgl|tanggal|datum|fecha)\b/i.test(l)) {
      for (const m of l.matchAll(/(?<![\d#.:/-])(\d{1,2})[./-](\d{1,2})(?![\d.:/-])/g)) hits.push({ y: Number(opts.today.slice(0, 4)), a: Number(m[1]), b: Number(m[2]), kind: 'dm', line: i, labelled });
    }
    for (const m of l.matchAll(new RegExp(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s-]?(${MON})\.?[\s,-]*(\d{4}|'?\d{2})(?!\d)`, 'gi'))) {
      hits.push({ y: year(m[3].replace("'", '')), a: Number(m[1]), b: MONTHS[m[2].toLowerCase().slice(0, 3)] ?? MONTHS[m[2].toLowerCase()], kind: 'word', line: i, labelled });
    }
    for (const m of l.matchAll(new RegExp(String.raw`\b(${MON})\.?\s(\d{1,2})(?:st|nd|rd|th)?,?\s(\d{4})(?!\d)`, 'gi'))) {
      hits.push({ y: Number(m[3]), a: Number(m[2]), b: MONTHS[m[1].toLowerCase().slice(0, 3)], kind: 'word', line: i, labelled });
    }
  });
  const time = findTime(lines);
  if (!hits.length) return { date: null, time, confidence: 0, ambiguous: false };

  // Order for numeric dates: proven by the receipt, else by context.
  let dmy = 0;
  let mdy = 0;
  for (const h of hits) {
    if (h.kind !== 'num') continue;
    if (h.a > 12 && h.b <= 12) dmy++;
    if (h.b > 12 && h.a <= 12) mdy++;
  }
  const contextOrder: DateOrder = opts.order ?? (opts.currency === 'USD' ? 'MDY' : 'DMY');
  const order: 'DMY' | 'MDY' = dmy > mdy ? 'DMY' : mdy > dmy ? 'MDY' : contextOrder === 'MDY' ? 'MDY' : 'DMY';
  const proven = dmy !== mdy;

  const today = opts.today;
  const minDate = `${Number(today.slice(0, 4)) - 10}${today.slice(4)}`;
  const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
  const candidates: { date: string; score: number; ambiguous: boolean }[] = [];
  for (const h of hits) {
    let y = h.y;
    let mo: number;
    let d: number;
    let ambiguous = false;
    if (h.kind === 'ymd') [mo, d] = [h.a, h.b];
    else if (h.kind === 'word') [mo, d] = [h.b, h.a];
    else {
      [d, mo] = order === 'DMY' ? [h.a, h.b] : [h.b, h.a];
      ambiguous = h.a <= 12 && h.b <= 12 && h.a !== h.b && !proven;
    }
    if (!valid(y, mo, d)) {
      // Maybe the other order is the only valid one.
      if ((h.kind === 'num' || h.kind === 'dm') && valid(y, d, mo)) [mo, d] = [d, mo];
      else continue;
    }
    // No year printed: this year, or last year when that would be in the future.
    if (h.kind === 'dm' && `${y}-${pad(mo)}-${pad(d)}` > tomorrow) y -= 1;
    const iso = `${y}-${pad(mo)}-${pad(d)}`;
    if (iso > tomorrow || iso < minDate) {
      y = NaN;
      continue;
    }
    let score = 0.6 + (h.labelled ? 0.2 : 0) + (h.kind === 'ymd' || h.kind === 'word' || (h.kind === 'num' && h.y >= 1000) ? 0.1 : 0) - h.line * 0.002 - (h.kind === 'dm' ? 0.15 : 0);
    if (ambiguous) score -= 0.15;
    candidates.push({ date: iso, score, ambiguous });
  }
  if (!candidates.length) return { date: null, time, confidence: 0, ambiguous: false };
  // Several dates (purchase, expiry, original receipt): the most supported, earliest-printed one.
  const byDate = new Map<string, { score: number; n: number; ambiguous: boolean }>();
  for (const c of candidates) {
    const e = byDate.get(c.date);
    if (e) {
      e.n++;
      e.score = Math.max(e.score, c.score);
    } else byDate.set(c.date, { score: c.score, n: 1, ambiguous: c.ambiguous });
  }
  const ranked = [...byDate.entries()].sort((a, b) => b[1].score + 0.05 * b[1].n - (a[1].score + 0.05 * a[1].n));
  const [date, info] = ranked[0];
  let confidence = Math.min(0.97, info.score + 0.05 * (info.n - 1));
  if (ranked.length > 1 && ranked[1][1].score >= info.score - 0.05) confidence -= 0.15;
  return { date, time, confidence: Math.max(0.3, confidence), ambiguous: info.ambiguous };
}

export function findTime(lines: string[]): string | null {
  for (const l of lines) {
    const m = /(?<![\d.])(\d{1,2}):(\d{2})(?::\d{2})?\s?([AaPp]\.?[Mm]\.?)?(?![\d])/.exec(l);
    if (!m) continue;
    let h = Number(m[1]);
    const ap = m[3]?.replace(/\./g, '').toUpperCase();
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    if (h < 24 && Number(m[2]) < 60) return `${pad(h)}:${m[2]}`;
  }
  return null;
}
