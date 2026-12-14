/**
 * Benchmark entry for the receipt reading as the Scan page runs it (src/lib/receiptRead.ts).
 * Bundled for the browser by run.mjs; sets window.bench.analyze(url, today).
 */
import { loadImage, NO_ADJUSTMENTS } from '@/lib/image';
import { readReceipt } from '@/lib/receiptRead';
import { categorise } from '@/lib/rules';
import { benchOutput } from './benchOutput';

// The legacy keyword rules, used by the app only when the receipt itself gives no category.
const RULE_KEY: Record<string, string> = { Food: 'food', Transport: 'transport', 'School Related': 'education', 'Shopping & Lifestyle': 'shopping', Bills: 'bills', Entertainment: 'entertainment' };

async function analyze(url: string, today: string) {
  const t0 = performance.now();
  const blob = await (await fetch(url)).blob();
  const source = await loadImage(blob);
  try {
    const r = await readReceipt(source, NO_ADJUSTMENTS, { parse: { currency: 'SGD', today, knownMerchants: [] } });
    const p = r.parsed;
    const rule = p.merchant ? categorise({ type: '', description: p.merchant, direction: 'debit' } as never, []) : null;
    const out = benchOutput(p, { ms: Math.round(performance.now() - t0), passes: r.passes, ocrText: r.text });
    return { ...out, categoryKey: p.categoryKey ?? (rule?.category ? RULE_KEY[rule.category] : null) ?? 'other' };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), ms: Math.round(performance.now() - t0) };
  }
}
(window as unknown as { bench: unknown }).bench = { analyze };
