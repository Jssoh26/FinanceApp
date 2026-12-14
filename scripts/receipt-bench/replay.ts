/**
 * Re-parse cached OCR output (from an OCR experiment run) without running OCR again, so parser
 * changes can be measured in seconds.
 *   npx tsx scripts/receipt-bench/replay.ts <ocr.json> <outDir> [passIndex|all|fuse:i,j,k|adaptive:i,j,k]
 * Writes <outDir>/replay-….json in the run.mjs result format, for score.mjs.
 *   fuse:i,j,k      parse passes i, j and k and combine them (receiptFuse.ts)
 *   adaptive:i,j,k  start with pass i and add the next pass only while key fields are uncertain
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseReceiptText, type ParsedReceipt } from '@/lib/receipt';
import { fuseReadings } from '@/lib/receiptFuse';
import { benchOutput } from './benchOutput';

const [ocrPath, outDir, which = 'all'] = process.argv.slice(2);
interface CachedPass {
  kind: string;
  layout: string;
  readability: number;
  ms: number;
  rows: { text: string; confidence: number; height: number }[];
}
interface CachedRun {
  today: string;
  results: { id: string; variant: string; out: { passes?: CachedPass[] } }[];
}
const run = JSON.parse(readFileSync(ocrPath, 'utf8')) as CachedRun;
mkdirSync(outDir, { recursive: true });
const out = (line = '') => process.stdout.write(`${line}\n`);
// The experiment ran a second "clean/column" pass turned 180° when the first was unreadable: keep the better one.
const norm = (passes: CachedPass[]) =>
  passes.length > 1 && passes[0].kind === passes[1].kind && passes[0].layout === passes[1].layout
    ? [passes[0].readability >= passes[1].readability ? passes[0] : passes[1], ...passes.slice(2)]
    : passes;
for (const r of run.results) if (r.out.passes) r.out.passes = norm(r.out.passes);
const n = Math.min(...run.results.filter((r) => r.out.passes).map((r) => r.out.passes!.length));
const parse = (pass: CachedPass) => {
  const rows = pass.rows;
  return parseReceiptText(rows.map((x) => x.text).join('\n'), { currency: 'SGD', today: run.today, lines: rows.map((x) => ({ text: x.text, confidence: x.confidence, height: x.height })) });
};
/** Stop once the amount, shop and date are all sure enough to fill in without asking. */
export const settled = (p: ParsedReceipt) => ['total', 'merchant', 'date'].every((f) => p.fields[f as 'total'].level === 'high');
if (which.startsWith('fuse:') || which.startsWith('adaptive:')) {
  const adaptive = which.startsWith('adaptive:');
  const order = which.slice(which.indexOf(':') + 1).split(',').map(Number);
  const results = [];
  let used = 0;
  for (const r of run.results) {
    const passes = r.out.passes ?? [];
    const readings: ParsedReceipt[] = [];
    let ms = 0;
    let fused: ParsedReceipt | null = null;
    for (const pi of order) {
      const pass = passes[pi];
      ms += pass.ms;
      const t0 = performance.now();
      readings.push(parse(pass));
      fused = fuseReadings(readings);
      ms += performance.now() - t0;
      if (adaptive && settled(fused)) break;
    }
    used += readings.length;
    results.push({ id: r.id, variant: r.variant, out: benchOutput(fused!, { ms, passes: readings.length }) });
  }
  const file = join(outDir, `replay-${which.replace(/[:,]/g, '_')}.json`);
  writeFileSync(file, JSON.stringify({ entry: 'replay', today: run.today, external: 0, results }));
  out(`${file} average passes ${(used / run.results.length).toFixed(2)}`);
  process.exit(0);
}
const indices = which === 'all' ? [...Array(n).keys()] : which.split(',').map(Number);
for (const pi of indices) {
  const results = [];
  let label = '';
  for (const r of run.results) {
    const pass = r.out.passes?.[pi];
    if (!pass) {
      results.push({ id: r.id, variant: r.variant, out: { error: 'no pass' } });
      continue;
    }
    label = `${pass.kind}-${pass.layout}`;
    const t0 = performance.now();
    const parsed = parse(pass);
    results.push({ id: r.id, variant: r.variant, out: benchOutput(parsed, { ms: pass.ms + (performance.now() - t0), passes: 1 }) });
  }
  const file = join(outDir, `replay-${label}-${pi}.json`);
  writeFileSync(file, JSON.stringify({ entry: 'replay', today: run.today, external: 0, results }));
  out(file);
}
