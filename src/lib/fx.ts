/**
 * Currency conversion for DISPLAY only. Saved transactions keep their original amount and
 * currency; converted figures are computed on the fly from dated rates the user fetched or typed,
 * and are always flagged as estimates.
 */
import type { Cents } from './money';
import type { FxRate } from './types';

export interface Converted {
  cents: Cents;
  estimated: boolean;
  rate: number | null;
  rateDate: string | null;
}

export type Converter = (cents: Cents, currency: string, date: string) => Converted | null;

/** Builds a converter into `display` from stored rates (direct pair or its inverse). */
export function makeConverter(rates: FxRate[], display: string): Converter {
  const byPair = new Map<string, { date: string; rate: number }[]>();
  const add = (from: string, to: string, date: string, rate: number) => {
    const k = `${from}>${to}`;
    const list = byPair.get(k) ?? [];
    list.push({ date, rate });
    byPair.set(k, list);
  };
  for (const r of rates) {
    if (!(r.rate > 0)) continue;
    add(r.base, r.quote, r.rate_date, r.rate);
    add(r.quote, r.base, r.rate_date, 1 / r.rate);
  }
  for (const list of byPair.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  return (cents, currency, date) => {
    if (currency === display) return { cents, estimated: false, rate: null, rateDate: null };
    const list = byPair.get(`${currency}>${display}`);
    if (!list?.length) return null;
    // Latest rate on or before the date; otherwise the earliest one after it.
    let pick = list[0];
    for (const r of list) {
      if (r.date <= date) pick = r;
      else break;
    }
    return { cents: Math.round(cents * pick.rate), estimated: true, rate: pick.rate, rateDate: pick.date };
  };
}

/** Currencies that need a rate to be shown in `display`. */
export function missingRates(items: { currency: string; date: string }[], convert: Converter): string[] {
  const missing = new Set<string>();
  for (const i of items) if (!convert(100, i.currency, i.date)) missing.add(i.currency);
  return [...missing].sort();
}

// ---------------------------------------------------------------------------
// Rate provider: Frankfurter (European Central Bank reference rates). Free, no key, CORS-enabled.
// Called from the browser only with currency codes and a date — never with amounts.
// ---------------------------------------------------------------------------
export const FX_PROVIDER_NAME = 'European Central Bank reference rates via Frankfurter';
const FX_ENDPOINT = 'https://api.frankfurter.dev/v1';

export async function fetchEcbRates(from: string, to: string[], date: string | 'latest' = 'latest', fetchImpl: typeof fetch = fetch): Promise<FxRate[]> {
  const symbols = to.filter((c) => c !== from);
  if (!symbols.length) return [];
  const res = await fetchImpl(`${FX_ENDPOINT}/${date}?base=${encodeURIComponent(from)}&symbols=${symbols.map(encodeURIComponent).join(',')}`);
  if (!res.ok) throw new Error(res.status === 404 || res.status === 422 ? `Rates for ${from} are not published by the ECB. Enter a rate manually.` : 'The exchange-rate service is unavailable right now. Try again or enter a rate manually.');
  const body = (await res.json()) as { date: string; base: string; rates: Record<string, number> };
  return Object.entries(body.rates).map(([quote, rate]) => ({ base: body.base, quote, rate_date: body.date, rate, source: 'ecb' as const }));
}
