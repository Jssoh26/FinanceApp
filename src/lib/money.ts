/**
 * All money is handled as integer hundredths of the currency unit ("cents") to avoid floating-point
 * drift. Currencies without minor units (e.g. JPY) are still stored ×100; formatting rounds them.
 */
export type Cents = number;

const CURRENCY_PREFIX = /^(?:[A-Z]{3}\s*|S\$|US\$|A\$|NZ\$|HK\$|RM|Rp|₱|฿|₩|₹|€|£|¥|\$)/i;
const CURRENCY_SUFFIX = /(?:\s*[A-Z]{3}|€|₫)$/i;

/** Parses "6,834.88", "S$1,234.50", "RM 12", "-12.00", "(12.00)", "€3,50" into cents. Null when unreadable. */
export function parseAmount(input: string | null | undefined): Cents | null {
  if (input == null) return null;
  let s = String(input).trim();
  let neg = false;
  if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1).trim();
  }
  s = s.replace(CURRENCY_PREFIX, '').replace(CURRENCY_SUFFIX, '').trim();
  // "3,50" (comma decimal, no thousands) → "3.50"
  if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  s = s.replace(/,/g, '').replace(/\s+/g, '');
  if (neg) s = `-${s}`;
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return negative ? -cents : cents;
}

export function toCents(n: number | string | null | undefined): Cents {
  if (n == null || n === '') return 0;
  return Math.round(Number(n) * 100);
}

export function toCentsOrNull(n: number | string | null | undefined): Cents | null {
  if (n == null || n === '') return null;
  return Math.round(Number(n) * 100);
}

export function fromCents(c: Cents): number {
  return Math.round(c) / 100;
}

const fmt = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyFormatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: string, compact: boolean): Intl.NumberFormat {
  const key = `${currency}|${compact}`;
  let f = moneyFormatters.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat('en-SG', compact
        ? { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }
        : { style: 'currency', currency, currencyDisplay: 'narrowSymbol' });
    } catch {
      f = new Intl.NumberFormat('en-SG', { style: 'currency', currency: 'SGD' });
    }
    moneyFormatters.set(key, f);
  }
  return f;
}

/** Formats cents in any ISO currency. SGD keeps the "S$" prefix the original app used. */
export function formatMoney(c: Cents, currency = 'SGD', opts: { compact?: boolean; sign?: boolean } = {}): string {
  if (currency === 'SGD' && !opts.compact) {
    const s = formatSGD(c);
    return opts.sign && c > 0 ? `+${s}` : s;
  }
  const out = moneyFormatter(currency, !!opts.compact).format(c / 100);
  return opts.sign && c > 0 ? `+${out}` : out;
}

/** Number of minor-unit digits for a currency (JPY 0, SGD 2, KWD 3 → capped at 2). */
export function fractionDigits(currency: string): number {
  try {
    return Math.min(2, new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2);
  } catch {
    return 2;
  }
}

export function currencySymbol(currency: string): string {
  try {
    const parts = new Intl.NumberFormat('en-SG', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0);
    const sym = parts.find((p) => p.type === 'currency')?.value ?? currency;
    return currency === 'SGD' ? 'S$' : sym;
  } catch {
    return currency;
  }
}

export function formatSGD(c: Cents): string {
  const sign = c < 0 ? '-' : '';
  return `${sign}S$${fmt.format(Math.abs(c) / 100)}`;
}

/** "1234.50" without separators or currency, for form inputs. */
export function formatPlain(c: Cents | null | undefined): string {
  if (c == null) return '';
  return (c / 100).toFixed(2);
}
