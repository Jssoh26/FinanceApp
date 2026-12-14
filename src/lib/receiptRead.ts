'use client';
/**
 * The whole receipt reading on this device: prepare the photo, run text recognition on one or more
 * cleaned-up versions, parse each reading and combine them.
 *
 * Passes are added only while the amount, the shop or the date is still uncertain, so a clear photo
 * takes one pass and a faded thermal slip up to three ("Read again more carefully" runs five).
 * Nothing leaves the browser; recognised text is not logged.
 *
 * Measured on the synthetic benchmark: see scripts/receipt-bench/README.md for the numbers and how
 * to re-run them. Change the pass order only together with a benchmark run.
 */
import { parseReceiptText, type ParsedReceipt, type ReceiptOptions } from './receipt';
import { fuseReadings } from './receiptFuse';
import { prepareReceipt, runPass, type OcrPass, type PassKind } from './receiptScan';
import type { Adjustments, ImageSource } from './image';
import type { OcrOptions } from './ocr';

export interface ReadProgress {
  /** 0..1 */
  fraction: number;
  status: string;
}

export interface ReceiptReading {
  parsed: ParsedReceipt;
  /** The adjusted photo, for showing next to the details. */
  photo: HTMLCanvasElement;
  /** What was done to the photo and how many readings were combined, in plain words. */
  steps: string[];
  passes: number;
  /** Text of the clearest reading (shown under "Recognised text"). */
  text: string;
  /** Average OCR engine confidence, 0..1. */
  ocrConfidence: number;
  ms: number;
}

type PassPlan = [PassKind, NonNullable<OcrOptions['layout']>];

/**
 * Order chosen on the benchmark: block layout on the evened-out image reads most totals; the
 * dot-matrix clean-up rescues faded thermal print and logos; plain thresholding breaks ties.
 */
const QUICK: PassPlan[] = [
  ['clean', 'block'],
  ['dots', 'column'],
  ['binary', 'column'],
];
const CAREFUL: PassPlan[] = [...QUICK, ['clean', 'column'], ['binary', 'auto']];

const STATUS: Record<PassKind, string> = {
  clean: 'Reading the text',
  dots: 'Reading faint print again',
  binary: 'Checking the figures once more',
  plain: 'Reading the original photo',
};

/** The amount, shop and date are sure enough to fill in without asking. */
export function settled(p: ParsedReceipt): boolean {
  return p.fields.total.level === 'high' && p.fields.merchant.level === 'high' && p.fields.date.level === 'high';
}

export class UnreadableReceiptError extends Error {
  constructor() {
    super('unreadable');
  }
}

export async function readReceipt(
  source: ImageSource,
  adj: Adjustments,
  opts: { parse: Omit<ReceiptOptions, 'lines'>; careful?: boolean; onProgress?: (p: ReadProgress) => void },
): Promise<ReceiptReading> {
  const t0 = performance.now();
  const report = (fraction: number, status: string) => opts.onProgress?.({ fraction: Math.max(0, Math.min(1, fraction)), status });
  report(0.02, 'Finding the receipt in the photo');
  // Let the status paint before the synchronous image work starts.
  await new Promise((r) => setTimeout(r, 0));
  const prepared = prepareReceipt(source, adj);
  const plan = opts.careful ? CAREFUL : QUICK;
  const share = 0.9 / plan.length;
  const passes: OcrPass[] = [];
  const readings: ParsedReceipt[] = [];
  const parse = (pass: OcrPass) =>
    parseReceiptText(pass.result.rows.map((r) => r.text).join('\n'), {
      ...opts.parse,
      lines: pass.result.rows.map((r) => ({ text: r.text, confidence: r.confidence, height: r.height })),
    });

  let turn: 0 | 180 = 0;
  for (let i = 0; i < plan.length; i++) {
    const [kind, layout] = plan[i];
    const base = 0.08 + i * share;
    report(base, STATUS[kind]);
    let pass = await runPass(prepared, kind, { layout, turn, onProgress: (f) => report(base + f * share * 0.9, STATUS[kind]) });
    if (i === 0 && (prepared.quarterTurned || pass.readability < 6)) {
      // Sideways photos are turned a quarter before reading; whether it is now upright or upside
      // down only shows once the text is read.
      report(base + share * 0.5, 'Checking which way up the receipt is');
      const flipped = await runPass(prepared, kind, { layout, turn: 180 });
      if (flipped.readability > pass.readability) {
        pass = flipped;
        turn = 180;
      }
    }
    passes.push(pass);
    readings.push(parse(pass));
    if (i === 0 && pass.readability < 4) {
      // Still almost nothing: maybe the clean-up hurt. Try the photo as it was.
      const plain = await runPass(prepared, 'plain', { layout: 'auto' });
      if (plain.readability > pass.readability) {
        passes.push(plain);
        readings.push(parse(plain));
      }
    }
    const fused = fuseReadings(readings);
    if (!opts.careful && settled(fused)) break;
  }

  const best = passes.reduce((a, b) => (b.readability > a.readability ? b : a));
  if (best.readability < 1.5 && readings.every((r) => r.total == null && !r.merchant)) throw new UnreadableReceiptError();
  const parsed = fuseReadings(readings);
  report(1, 'Done');
  const steps = [...prepared.steps];
  if (turn) steps.push('turned it the right way up');
  if (readings.length > 1) steps.push(`compared ${readings.length} readings of the photo`);
  return {
    parsed,
    photo: prepared.plain,
    steps,
    passes: readings.length,
    text: best.result.rows.map((r) => r.text).join('\n'),
    ocrConfidence: passes.reduce((s, p) => s + p.result.confidence, 0) / passes.length / 100,
    ms: Math.round(performance.now() - t0),
  };
}
