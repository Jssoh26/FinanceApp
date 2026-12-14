/**
 * Combines several readings of the same receipt (different image clean-ups and OCR layouts) into
 * one. Each field is voted on separately: a value read the same way by several passes is more
 * likely right, and when passes disagree on something important the field is flagged instead of a
 * guess being presented as certain. The money fields (subtotal, tax, items…) are always taken
 * together from one reading, the one whose total won, so they stay consistent with each other.
 */
import { merchantKey } from './merchant';
import { field, overallConfidence, reviewList, type ParsedReceipt, type ReceiptField } from './receipt';

interface Vote<T> {
  value: T;
  /** Highest confidence among the readings that gave this value. */
  best: number;
  n: number;
  from: number[];
}

function vote<T>(readings: ParsedReceipt[], get: (r: ParsedReceipt) => T | null, weight: (r: ParsedReceipt) => number, key: (v: T) => string = (v) => String(v)) {
  const votes = new Map<string, Vote<T>>();
  readings.forEach((r, i) => {
    const v = get(r);
    if (v == null) return;
    const k = key(v);
    if (!k) return;
    const w = weight(r);
    const e = votes.get(k);
    if (e) {
      e.n++;
      e.from.push(i);
      if (w > e.best) {
        e.best = w;
        e.value = v;
      }
    } else votes.set(k, { value: v, best: w, n: 1, from: [i] });
  });
  const ranked = [...votes.values()].sort((a, b) => score(b) - score(a));
  return ranked;
}

const score = (v: Vote<unknown>) => v.best + 0.08 * (v.n - 1);

/** Confidence for a voted field: agreement raises it, a strong different reading lowers it. */
function agreed<T>(ranked: Vote<T>[], readings: number): { confidence: number; disputed: boolean } {
  const [top, second] = ranked;
  if (!top) return { confidence: 0, disputed: false };
  let c = Math.min(0.97, top.best + 0.05 * (top.n - 1));
  // Another value read by as many passes, or nearly as confidently, means the passes disagree.
  const disputed = !!second && (second.n >= top.n || score(second) > score(top) - 0.3) && (second.best >= 0.5 || second.n > 1);
  if (disputed) c = Math.min(c, 0.7);
  return { confidence: c, disputed };
}

export function fuseReadings(readings: ParsedReceipt[]): ParsedReceipt {
  if (readings.length <= 1) return readings[0];
  const n = readings.length;

  // 1. The final amount, and the reading whose figures go with it.
  const totals = vote(readings, (r) => r.total, (r) => r.fields.total.confidence);
  const totalAgree = agreed(totals, n);
  const winners = totals[0]?.from ?? readings.map((_, i) => i);
  const fin = winners
    .map((i) => readings[i])
    .sort((a, b) => {
      const ka = (a.checks.totalMatches ? 2 : 0) + (a.checks.itemsMatch ? 1 : 0) + a.fields.items.confidence;
      const kb = (b.checks.totalMatches ? 2 : 0) + (b.checks.itemsMatch ? 1 : 0) + b.fields.items.confidence;
      return kb - ka || b.confidence - a.confidence;
    })[0];

  // 2. Everything else, voted field by field.
  const merchants = vote(readings, (r) => r.merchant, (r) => r.merchantConfidence, merchantKey);
  const merchantAgree = agreed(merchants, n);
  const mReading = merchants[0] ? readings[merchants[0].from.find((i) => readings[i].merchantConfidence === merchants[0].best) ?? merchants[0].from[0]] : fin;
  const dates = vote(readings, (r) => r.date, (r) => r.fields.date.confidence);
  const dateAgree = agreed(dates, n);
  const dReading = dates[0] ? readings[dates[0].from[0]] : fin;
  const currencies = vote(readings, (r) => r.currency, (r) => r.fields.currency.confidence);
  const curAgree = agreed(currencies, n);
  const payments = vote(readings, (r) => r.paymentMethod, (r) => r.fields.payment.confidence);
  const cats = vote(readings, (r) => r.categoryKey, (r) => r.categoryConfidence);
  const catAgree = agreed(cats, n);
  const cReading = cats[0] ? readings[cats[0].from[0]] : fin;

  const merchant = merchants[0]?.value ?? null;
  const alternatives = new Map<string, string>();
  for (const v of merchants.slice(1)) alternatives.set(merchantKey(v.value), v.value);
  for (const r of readings) for (const a of r.merchantAlternatives) if (!alternatives.has(merchantKey(a))) alternatives.set(merchantKey(a), a);
  if (merchant) alternatives.delete(merchantKey(merchant));

  const disputeNote = 'Read differently from two angles. Check this.';
  const fields: Record<ReceiptField, ReturnType<typeof field>> = {
    ...fin.fields,
    total: fin.total == null ? fin.fields.total : field(Math.min(totalAgree.confidence, fin.checks.totalMatches === false ? 0.7 : 1), totalAgree.disputed ? disputeNote : totalAgree.confidence >= 0.8 ? undefined : fin.fields.total.note),
    merchant: merchant ? field(merchantAgree.confidence, merchantAgree.disputed ? disputeNote : merchantAgree.confidence >= 0.8 ? undefined : mReading.fields.merchant.note) : mReading.fields.merchant,
    date: dates[0] ? field(Math.min(dateAgree.confidence, dReading.fields.date.confidence + 0.1), dateAgree.disputed ? disputeNote : dReading.fields.date.note) : fin.fields.date,
    currency: currencies[0] ? field(curAgree.confidence, currencies[0].value !== fin.currency ? 'Check the currency.' : fin.fields.currency.note) : fin.fields.currency,
    category: cats[0] ? field(catAgree.confidence, cReading.categoryReason ?? undefined) : fin.fields.category,
  };
  const paymentMethod = fin.paymentMethod ?? payments[0]?.value ?? null;
  const out: ParsedReceipt = {
    ...fin,
    merchant,
    merchantConfidence: merchant ? fields.merchant.confidence : mReading.merchantConfidence,
    merchantSource: mReading.merchantSource,
    merchantAlternatives: [...alternatives.values()].slice(0, 3),
    outlet: fin.outlet ?? readings.find((r) => r.outlet)?.outlet ?? null,
    taxId: fin.taxId ?? readings.find((r) => r.taxId)?.taxId ?? null,
    date: dates[0]?.value ?? null,
    time: dReading.time ?? fin.time,
    currency: currencies[0]?.value ?? fin.currency,
    paymentMethod,
    reference: fin.reference ?? readings.find((r) => r.reference)?.reference ?? null,
    categoryKey: cats[0]?.value ?? null,
    categoryConfidence: fields.category.confidence,
    categoryReason: cReading.categoryReason,
    fields,
    needsReview: [],
    warnings: [],
  };
  out.needsReview = reviewList(fields, { tax: out.tax != null, items: out.items.length > 0, payment: !!paymentMethod });
  out.confidence = overallConfidence(fields, out.checks, out.items.length > 0);
  // Warnings: the money ones from the reading the figures came from, the rest re-checked.
  out.warnings = fin.warnings.filter((w) => !/No date was found|shop name/i.test(w));
  if (!out.date) out.warnings.push('No date was found. Choose the date of purchase.');
  if (!out.merchant) out.warnings.push("The shop name couldn't be read. Pick a suggestion or type it in.");
  else if (fields.merchant.level === 'low') out.warnings.push('The shop name was hard to read. Check it.');
  if (totalAgree.disputed) out.warnings.unshift('The amount was read differently from two angles. Check it against the receipt.');
  return out;
}
