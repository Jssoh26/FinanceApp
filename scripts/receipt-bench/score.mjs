/**
 * Score a benchmark run against the ground truth.
 *   node scripts/receipt-bench/score.mjs <benchDir> <results.json> [--fails] [--json out.json]
 *
 * Fields: merchant (correct / wrong / left blank), final amount, date, currency, tax, subtotal,
 * service charge, discount, payment method, category, items (name + amount), refund flag.
 * Calibration: for merchant, amount and date, how often a value the app would fill in without
 * asking was wrong ("confident but wrong"), and how many wrong values were flagged for checking.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Results go to stdout (lint allows only warn/error on console). */
const out = (line = '') => process.stdout.write(`${line}\n`);

const [benchDir, resultsPath, ...rest] = process.argv.slice(2);
const showFails = rest.includes('--fails');
const jsonOut = rest.includes('--json') ? rest[rest.indexOf('--json') + 1] : null;
const truth = new Map(JSON.parse(readFileSync(join(benchDir, 'truth.json'), 'utf8')).map((t) => [t.id, t]));
const run = JSON.parse(readFileSync(resultsPath, 'utf8'));

export const normName = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/\b(pte|ltd|sdn|bhd|co|inc|llc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
const eq = (a, b) => a != null && b != null && Math.abs(a - b) < 0.005;
const tokens = (s) => new Set(normWords(s));
function normWords(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);
}
function nameSim(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** Was the field flagged for the user to check (not filled in silently)? */
function flagged(out, field) {
  const fc = out.fieldConfidence?.[field];
  if (fc != null) return fc !== 'high';
  // Baseline had no per-field confidence: the merchant got a "Check this" badge under 0.6, and the
  // overall reading-confidence bar turned to a warning under 0.6.
  if (field === 'merchant') return !out.merchant || (out.merchantConfidence ?? 0) < 0.6;
  return (out.confidence ?? 0) < 0.6;
}

const rows = [];
for (const r of run.results) {
  const t = truth.get(r.id);
  const o = r.out ?? {};
  if (o.error) {
    rows.push({ id: r.id, variant: r.variant, error: o.error });
    continue;
  }
  const m = o.merchant?.trim() ? (t.merchant.some((n) => normName(n) === normName(o.merchant)) ? 'correct' : 'wrong') : 'blank';
  const total = o.total == null ? 'blank' : eq(Math.abs(o.total), t.total) ? 'correct' : 'wrong';
  const row = {
    id: r.id,
    variant: r.variant,
    merchant: m,
    total,
    date: o.date === t.date,
    currency: o.currency === t.currency,
    category: t.category.includes(o.categoryKey),
    payment: t.payment ? o.payment === t.payment : null,
    ms: o.ms,
    flags: { merchant: flagged(o, 'merchant'), total: flagged(o, 'total'), date: flagged(o, 'date') },
    got: { merchant: o.merchant, total: o.total, date: o.date, currency: o.currency, category: o.categoryKey, payment: o.payment, tax: o.tax, subtotal: o.subtotal },
    want: { merchant: t.merchant[0], total: t.total, date: t.date, currency: t.currency, category: t.category.join('|'), payment: t.payment, tax: t.tax, subtotal: t.subtotal },
  };
  for (const f of ['tax', 'subtotal', 'service', 'discount']) if (t[f] != null) row[f] = eq(o[f] == null ? null : Math.abs(o[f]), Math.abs(t[f]));
  if (t.refund) row.refund = o.refund === true;
  // items: each true item matched at most once, by amount and a name that shares words
  if (t.items.length) {
    const left = [...(o.items ?? [])];
    let hit = 0;
    for (const ti of t.items) {
      const k = left.findIndex((oi) => eq(oi.total == null ? null : Math.abs(oi.total), Math.abs(ti.total)) && nameSim(oi.name, ti.name) >= 0.5);
      if (k >= 0) {
        hit++;
        left.splice(k, 1);
      }
    }
    row.itemRecall = hit / t.items.length;
    row.itemPrecision = o.items?.length ? hit / o.items.length : 0;
  }
  rows.push(row);
}

const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '—');
function summarise(rs) {
  const ok = rs.filter((r) => !r.error);
  const count = (f, v = true) => ok.filter((r) => r[f] === v).length;
  const has = (f) => ok.filter((r) => r[f] != null).length;
  const items = ok.filter((r) => r.itemRecall != null);
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
  const cal = {};
  for (const f of ['merchant', 'total', 'date']) {
    const isOk = (r) => (f === 'date' ? r.date : r[f] === 'correct');
    const auto = ok.filter((r) => !r.flags[f]);
    const wrong = ok.filter((r) => !isOk(r));
    cal[f] = {
      autoFilled: auto.length,
      confidentWrong: auto.filter((r) => !isOk(r)).length,
      wrong: wrong.length,
      wrongFlagged: wrong.filter((r) => r.flags[f]).length,
    };
  }
  return {
    n: rs.length,
    errors: rs.length - ok.length,
    merchant: { correct: count('merchant', 'correct'), wrong: count('merchant', 'wrong'), blank: count('merchant', 'blank') },
    total: { correct: count('total', 'correct'), wrong: count('total', 'wrong'), blank: count('total', 'blank') },
    date: count('date'),
    currency: count('currency'),
    category: count('category'),
    payment: [count('payment'), has('payment')],
    tax: [count('tax'), has('tax')],
    subtotal: [count('subtotal'), has('subtotal')],
    service: [count('service'), has('service')],
    discount: [count('discount'), has('discount')],
    refund: [count('refund'), has('refund')],
    itemRecall: avg(items.map((r) => r.itemRecall)),
    itemPrecision: avg(items.map((r) => r.itemPrecision)),
    msMedian: ms[Math.floor(ms.length / 2)] ?? 0,
    msP95: ms[Math.floor(ms.length * 0.95)] ?? 0,
    calibration: cal,
  };
}

const variants = [...new Set(rows.map((r) => r.variant))].sort();
const all = summarise(rows);
const byVariant = Object.fromEntries(variants.map((v) => [v, summarise(rows.filter((r) => r.variant === v))]));

function line(name, s) {
  const n = s.n - s.errors;
  return `| ${name} | ${s.n} | ${pct(s.merchant.correct, n)} (${s.merchant.wrong} wrong) | ${pct(s.total.correct, n)} (${s.total.wrong} wrong) | ${pct(s.date, n)} | ${pct(s.currency, n)} | ${pct(s.tax[0], s.tax[1])} | ${pct(s.category, n)} | ${pct(s.payment[0], s.payment[1])} | ${(s.itemRecall * 100).toFixed(0)}% / ${(s.itemPrecision * 100).toFixed(0)}% | ${s.msMedian} |`;
}
out(`Run: ${run.entry}  (${run.ranAt}, external requests: ${run.external.length})\n`);
out('| set | n | merchant | final amount | date | currency | tax | category | payment | items R/P | median ms |');
out('|---|---|---|---|---|---|---|---|---|---|---|');
out(line('all', all));
for (const v of variants) out(line(v, byVariant[v]));
const c = all.calibration;
out('\nCalibration (all images):');
for (const f of ['merchant', 'total', 'date']) {
  out(`  ${f}: filled without asking ${c[f].autoFilled}, of which wrong ${c[f].confidentWrong} (${pct(c[f].confidentWrong, c[f].autoFilled)}); wrong values flagged for checking ${c[f].wrongFlagged}/${c[f].wrong}`);
}
out(`  subtotal ${pct(...all.subtotal)}, service ${pct(...all.service)}, discount ${pct(...all.discount)}, refund flag ${pct(...all.refund)}, errors ${all.errors}`);

if (showFails) {
  out('\nFailures:');
  for (const r of rows) {
    if (r.error) {
      out(`  ${r.id}__${r.variant}: ERROR ${r.error}`);
      continue;
    }
    const bad = [];
    if (r.merchant !== 'correct') bad.push(`merchant ${JSON.stringify(r.got.merchant)}≠${JSON.stringify(r.want.merchant)}${r.flags.merchant ? ' (flagged)' : ''}`);
    if (r.total !== 'correct') bad.push(`total ${r.got.total}≠${r.want.total}${r.flags.total ? ' (flagged)' : ''}`);
    if (!r.date) bad.push(`date ${r.got.date}≠${r.want.date}`);
    if (!r.currency) bad.push(`cur ${r.got.currency}≠${r.want.currency}`);
    if (!r.category) bad.push(`cat ${r.got.category}≠${r.want.category}`);
    if (r.tax === false) bad.push(`tax ${r.got.tax}≠${r.want.tax}`);
    if (r.payment === false) bad.push(`pay ${r.got.payment}≠${r.want.payment}`);
    if (bad.length) out(`  ${r.id}__${r.variant}: ${bad.join('; ')}`);
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ all, byVariant, rows }, null, 1));
