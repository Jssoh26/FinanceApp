/**
 * Run the receipt-reading pipeline over the benchmark images, in real Chromium, the same way the
 * scan page runs it (same image code, same Tesseract worker and model from public/ocr).
 *
 *   node scripts/receipt-bench/run.mjs <benchDir> [--entry file.ts] [--out results.json]
 *        [--variants scan,photo] [--ids sg-fuel,jp-yen] [--jobs 3]
 *
 * The entry module must set `window.bench = { analyze(url, today) }` returning the fields the
 * scorer reads (see score.mjs). Nothing here talks to the internet: the page is served from a
 * local server and any request to another host is counted and reported as a failure.
 */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Results go to stdout (lint allows only warn/error on console). */
const out = (line = '') => process.stdout.write(`${line}\n`);

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(join(root, 'package.json'));
const { chromium } = require('playwright');
const esbuild = require('esbuild');

const args = process.argv.slice(2);
const benchDir = resolve(args[0] ?? '.receipt-bench');
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const entry = resolve(opt('entry', join(here, 'entry.ts')));
const outFile = resolve(opt('out', join(benchDir, 'results.json')));
const variants = opt('variants', '')?.split(',').filter(Boolean);
const ids = opt('ids', '')?.split(',').filter(Boolean);
const jobs = Number(opt('jobs', '3'));
const today = opt('today', '2026-12-14');

if (!existsSync(join(root, 'public/ocr/worker.min.js'))) {
  console.error('public/ocr is missing: run `node scripts/copy-assets.mjs` (or npm run build) first.');
  process.exit(1);
}

// Bundle the entry for the browser. tsconfig paths (@/…) resolve relative to the entry's project.
let tsconfig = join(root, 'tsconfig.json');
for (let d = dirname(entry); d !== dirname(d); d = dirname(d)) {
  if (existsSync(join(d, 'tsconfig.json'))) {
    tsconfig = join(d, 'tsconfig.json');
    break;
  }
}
const built = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  write: false,
  tsconfig,
  nodePaths: [join(root, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'error',
});
const bundle = built.outputFiles[0].text;

const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.jpg': 'image/jpeg', '.png': 'image/png', '.html': 'text/html' };
const server = createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = null;
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end('<!doctype html><meta charset="utf-8"><title>bench</title><script src="/bench.js"></script>');
  }
  if (url === '/bench.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(bundle);
  }
  if (url.startsWith('/ocr/')) file = join(root, 'public', url);
  else if (url.startsWith('/img/')) file = join(benchDir, url);
  if (!file || !file.startsWith(root) && !file.startsWith(benchDir) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const truth = JSON.parse(readFileSync(join(benchDir, 'truth.json'), 'utf8'));
const images = readdirSync(join(benchDir, 'img'))
  .filter((f) => f.endsWith('.jpg'))
  .map((f) => {
    const [id, variant] = f.replace(/\.jpg$/, '').split('__');
    return { file: f, id, variant };
  })
  .filter((x) => (!variants?.length || variants.includes(x.variant)) && (!ids?.length || ids.includes(x.id)) && truth.some((t) => t.id === x.id))
  .sort((a, b) => (a.id + a.variant < b.id + b.variant ? -1 : 1));

const browser = await chromium.launch();
const external = [];
const results = [];
let next = 0;
const started = Date.now();
async function worker() {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('request', (r) => {
    if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url());
  });
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(base);
  await page.waitForFunction(() => !!window.bench);
  while (next < images.length) {
    const img = images[next++];
    let out;
    try {
      out = await page.evaluate(([u, t]) => window.bench.analyze(u, t), [`${base}/img/${img.file}`, today]);
    } catch (e) {
      out = { error: String(e?.message ?? e) };
    }
    results.push({ id: img.id, variant: img.variant, out });
    process.stdout.write(`\r${results.length}/${images.length}`);
  }
  await ctx.close();
}
await Promise.all(Array.from({ length: Math.min(jobs, images.length) }, worker));
await browser.close();
server.close();
results.sort((a, b) => (a.id + a.variant < b.id + b.variant ? -1 : 1));
writeFileSync(outFile, JSON.stringify({ entry: entry.replace(root, '.'), today, external, ranAt: new Date().toISOString(), wallMs: Date.now() - started, results }, null, 1));
out(`\n${results.length} images in ${((Date.now() - started) / 1000).toFixed(0)} s → ${outFile}; external requests: ${external.length}`);
