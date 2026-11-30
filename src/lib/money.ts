/** All money is handled as integer cents (SGD) to avoid floating-point drift. */
export type Cents = number;

/** Parses "6,834.88", "S$1,234.50", "-12.00", "(12.00)" into cents. Returns null when unreadable. */
export function parseAmount(input: string | null | undefined): Cents | null {
  if (input == null) return null;
  let s = String(input).trim().replace(/^S\$|^SGD\s*/i, '').replace(/,/g, '').replace(/\s+/g, '');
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

export function formatSGD(c: Cents): string {
  const sign = c < 0 ? '-' : '';
  return `${sign}S$${fmt.format(Math.abs(c) / 100)}`;
}

/** "1234.50" without separators or currency, for form inputs. */
export function formatPlain(c: Cents | null | undefined): string {
  if (c == null) return '';
  return (c / 100).toFixed(2);
}
