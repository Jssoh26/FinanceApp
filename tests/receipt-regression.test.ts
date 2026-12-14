/**
 * Regression guard for the receipt engine on recorded OCR output.
 *
 * The fixture holds what the OCR read (row text, confidence, line height) from 66 benchmark photos:
 * 33 synthetic receipts, each as a good photo and as a dim one. No real receipts. The test runs the
 * same parse-and-combine steps as the scan page (receiptRead.ts) and checks two things:
 *  1. a value filled in without asking (confidence "high") is right — or, for a handful of known
 *     OCR digit slips, at least no more often wrong than today;
 *  2. accuracy doesn't drop below what it was when this was recorded.
 * If an intended change moves these numbers up, raise the floors.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReceiptText, type ParsedReceipt } from '@/lib/receipt';
import { fuseReadings } from '@/lib/receiptFuse';
import { settled } from '@/lib/receiptRead';

interface Fixture {
  today: string;
  receipts: { id: string; variant: string; truth: { merchant: string[]; total: number | null; currency: string; date: string | null }; passes: [string, number, number][][] }[];
}
// Recorded 2026-12-14 (54 of 66 amounts; the misses are dim photos where the OCR misread digits).
const TOTAL_FLOOR = 54;
const MERCHANT_FLOOR = 65;
const DATE_FLOOR = 56;
const CURRENCY_FLOOR = 66;
// sg-card-terminal-slip__dim: every pass reads "230.00" as "2306.60" the same way, so nothing disagrees.
const SURE_WRONG_TOTAL = 1;
const SURE_WRONG_MERCHANT = 0;

const fx = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/receipt-ocr-rows.json'), 'utf8')) as Fixture;

const normName = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/\b(pte|ltd|sdn|bhd|co|inc|llc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');

function readRecorded(passes: [string, number, number][][]): ParsedReceipt {
  const readings: ParsedReceipt[] = [];
  let fused: ParsedReceipt | null = null;
  for (const rows of passes) {
    readings.push(parseReceiptText(rows.map((r) => r[0]).join('\n'), { currency: 'SGD', today: fx.today, lines: rows.map(([text, confidence, height]) => ({ text, confidence, height })) }));
    fused = fuseReadings(readings);
    if (settled(fused)) break;
  }
  return fused!;
}

const results = fx.receipts.map((r) => {
  const p = readRecorded(r.passes);
  return {
    key: `${r.id}__${r.variant}`,
    p,
    merchantOk: !!p.merchant && r.truth.merchant.some((n) => normName(n) === normName(p.merchant)),
    totalOk: p.total != null && r.truth.total != null && Math.abs(p.total / 100 - r.truth.total) < 0.005,
    dateOk: p.date === r.truth.date,
    currencyOk: p.currency === r.truth.currency,
  };
});
const count = (f: (x: (typeof results)[number]) => boolean) => results.filter(f).length;

describe('receipt engine on recorded OCR (66 benchmark photos)', () => {
  it('keeps accuracy at or above the recorded level', () => {
    expect(count((x) => x.totalOk)).toBeGreaterThanOrEqual(TOTAL_FLOOR);
    expect(count((x) => x.merchantOk)).toBeGreaterThanOrEqual(MERCHANT_FLOOR);
    expect(count((x) => x.dateOk)).toBeGreaterThanOrEqual(DATE_FLOOR);
    expect(count((x) => x.currencyOk)).toBeGreaterThanOrEqual(CURRENCY_FLOOR);
  });

  it('rarely fills in a wrong value without asking', () => {
    const sureWrong = (f: 'total' | 'merchant' | 'date', ok: (x: (typeof results)[number]) => boolean) => results.filter((x) => x.p.fields[f].level === 'high' && !ok(x)).map((x) => x.key);
    expect(sureWrong('total', (x) => x.totalOk).length).toBeLessThanOrEqual(SURE_WRONG_TOTAL);
    expect(sureWrong('merchant', (x) => x.merchantOk).length).toBeLessThanOrEqual(SURE_WRONG_MERCHANT);
    expect(sureWrong('date', (x) => x.dateOk)).toEqual([]);
  });

  it('every good photo gets the final amount right', () => {
    expect(results.filter((x) => x.key.endsWith('__photo') && !x.totalOk).map((x) => x.key)).toEqual([]);
  });
});
