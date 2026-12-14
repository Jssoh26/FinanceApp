/**
 * Render the synthetic receipts to clean PNGs (thermal-printer look) and write the ground truth.
 *   node scripts/receipt-bench/render.mjs [outDir] [--set holdout]
 * Then degrade them into photo-like variants with degrade.py.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkTruth, money } from './receipts.mjs';

/** Results go to stdout (lint allows only warn/error on console). */
const out = (line = '') => process.stdout.write(`${line}\n`);

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.receipt-bench';
const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : 'receipts';
const { RECEIPTS } = await import(set === 'holdout' ? './holdout.mjs' : './receipts.mjs');
mkdirSync(join(outDir, 'clean'), { recursive: true });

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function logo(text, style) {
  const base = 'text-align:center;margin:4px 0 8px;';
  switch (style) {
    case 'serif':
      return `<div style="${base}font:italic 700 31px 'DejaVu Serif',serif;letter-spacing:-0.5px">${esc(text)}</div>`;
    case 'script':
      return `<div style="${base}font:italic 400 36px 'DejaVu Serif',serif;letter-spacing:-2px;transform:skewX(-12deg)">${esc(text)}</div>`;
    case 'inverse':
      return `<div style="${base}"><span style="display:inline-block;background:#111;color:#fff;font:700 27px 'DejaVu Sans',sans-serif;padding:4px 14px;letter-spacing:1px">${esc(text)}</span></div>`;
    case 'outline':
      return `<div style="${base}font:700 34px 'DejaVu Sans',sans-serif;color:transparent;-webkit-text-stroke:1.3px #111">${esc(text)}</div>`;
    case 'wide':
      return `<div style="${base}font:300 23px 'DejaVu Sans',sans-serif;letter-spacing:7px">${esc(text)}</div>`;
    case 'emblem':
      return `<div style="${base}"><span style="display:inline-flex;align-items:center;justify-content:center;width:70px;height:70px;border:4px double #111;border-radius:50%;font:italic 700 30px 'DejaVu Serif',serif">${esc(text)}</span></div>`;
    default:
      throw new Error(`unknown logo style ${style}`);
  }
}

function row(label, amount, bold) {
  return `<div class="row${bold ? ' b' : ''}"><span>${esc(label)}</span><span>${esc(amount)}</span></div>`;
}

function html(r) {
  const s = r.style;
  const fmt = s.fmt ?? {};
  const amt = (n) => money(n, fmt);
  const body = [];
  for (const line of r.lines) {
    const [kind, ...a] = line;
    if (kind === 'logo') body.push(logo(a[0], a[1]));
    else if (kind === 'c') body.push(`<div class="c" style="${a[1] ? `font-size:${a[1]}px;font-weight:700` : ''}">${esc(a[0])}</div>`);
    else if (kind === 'l') body.push(`<div>${esc(a[0])}</div>`);
    else if (kind === 'row') body.push(row(a[0], a[1], a[2]));
    else if (kind === 'sub') body.push(`<div style="padding-left:2.5ch">${esc(a[0])}</div>`);
    else if (kind === 'rule') body.push('<div class="rule"></div>');
    else if (kind === 'blank') body.push('<div>&nbsp;</div>');
    else if (kind === 'barcode') {
      const bars = Array.from({ length: 46 }, (_, i) => `<i style="width:${1 + ((i * 7919) % 3)}px;margin-right:${1 + ((i * 104729) % 3)}px"></i>`).join('');
      body.push(`<div class="bc">${bars}</div>`);
    } else if (kind === 'item') {
      const [qty, name, total, unit] = a;
      if (s.itemStyle === 'qty-first') body.push(row(`${qty} ${name}`, amt(total)));
      else if (s.itemStyle === 'name-amount') body.push(row(qty > 1 ? `${name} x${qty}` : name, amt(total)));
      else {
        body.push(`<div>${esc(name)}</div>`);
        body.push(row(`   ${qty} x ${amt(unit ?? total / qty)}`, amt(total)));
      }
    } else throw new Error(`unknown line kind ${kind}`);
  }
  return `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;background:#fff;color:#111}
    .r{width:${s.width}px;padding:18px 16px 26px;box-sizing:border-box;font:15px/1.38 '${s.font}',monospace;white-space:pre}
    .c{text-align:center}.row{display:flex;justify-content:space-between;gap:10px}.row span:first-child{overflow:hidden}
    .b{font-weight:700;font-size:16.5px}.rule{border-top:1.5px dashed #222;margin:5px 0}
    .bc{display:flex;justify-content:center;height:38px;margin:8px 0}.bc i{display:block;background:#111;height:100%}
  </style><div class="r" id="r">${body.join('')}</div>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
const truth = [];
for (const r of RECEIPTS) {
  checkTruth(r);
  await page.setContent(html(r));
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#r').screenshot({ path: join(outDir, 'clean', `${r.id}.png`) });
  truth.push({ id: r.id, ...r.truth });
}
writeFileSync(join(outDir, 'truth.json'), JSON.stringify(truth, null, 1));
await browser.close();
out(`rendered ${RECEIPTS.length} receipts to ${outDir}/clean`);
