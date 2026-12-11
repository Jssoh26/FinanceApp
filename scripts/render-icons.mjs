/**
 * Renders the PWA PNG icons from the SVGs in public/icons with the pre-installed Chromium.
 * Run after changing the logo:  node scripts/render-icons.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/icons');
const jobs = [
  { src: 'icon.svg', out: 'icon-192.png', size: 192 },
  { src: 'icon.svg', out: 'icon-512.png', size: 512 },
  { src: 'maskable.svg', out: 'maskable-512.png', size: 512 },
  { src: 'maskable.svg', out: 'apple-touch-icon.png', size: 180 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const j of jobs) {
  const svg = readFileSync(path.join(dir, j.src), 'utf8');
  await page.setViewportSize({ width: j.size, height: j.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${j.size}" height="${j.size}" `)}</body></html>`);
  await page.locator('svg').screenshot({ path: path.join(dir, j.out), omitBackground: true });
  console.warn(`wrote ${j.out}`);
}
await browser.close();
