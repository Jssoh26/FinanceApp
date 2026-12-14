/** Turns the app's receipt reading into the flat shape the benchmark scorer compares with the truth. */
import type { ParsedReceipt } from '@/lib/receipt';
import { paymentMethodFromReceipt } from '@/lib/labels';

const units = (c: number | null | undefined) => (c == null ? null : c / 100);

export function benchOutput(p: ParsedReceipt, extra: { ms: number; passes: number; ocrText?: string }) {
  return {
    merchant: p.merchant,
    merchantConfidence: p.merchantConfidence,
    total: units(p.total),
    currency: p.currency,
    date: p.date,
    subtotal: units(p.subtotal),
    tax: units(p.tax),
    service: units(p.serviceCharge),
    discount: units(p.discount),
    payment: paymentMethodFromReceipt(p.paymentMethod?.split(' + ')[0] ?? null) || null,
    refund: p.refund,
    items: p.items.map((i) => ({ name: i.name, total: units(i.total) })),
    categoryKey: p.categoryKey,
    confidence: p.confidence,
    fieldConfidence: Object.fromEntries(Object.entries(p.fields).map(([k, v]) => [k, v.level])),
    needsReview: p.needsReview,
    warnings: p.warnings,
    ms: extra.ms,
    passes: extra.passes,
    ocrText: extra.ocrText,
  };
}
