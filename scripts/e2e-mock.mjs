/**
 * End-to-end UI check against scripts/dev-mock-supabase.mjs (local Postgres with the real migrations).
 *   1. start the mock (see README "Local end-to-end check")
 *   2. build + start the app with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
 *   3. E2E_DATABASE_URL=postgres://postgres@localhost:54329/finance_e2e node scripts/e2e-mock.mjs
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = await import('playwright'));
}

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const MOCK = process.env.E2E_SUPABASE_URL ?? 'http://localhost:54321';
const KEY = process.env.E2E_PUBLISHABLE_KEY ?? 'sb_publishable_localmockkey';
const DB = process.env.E2E_DATABASE_URL;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'test-results');
mkdirSync(out, { recursive: true });

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.warn(`  PASS  ${name}`);
  } else {
    failed++;
    console.error(`  FAIL  ${name} ${detail}`);
  }
}

const sgToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());
const plusDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const stamp = Date.now();
const A = { email: `a${stamp}@example.test`, password: 'correct-horse-1' };
const B = { email: `b${stamp}@example.test`, password: 'battery-staple-2' };

const browser = await chromium.launch();
const ctx = await browser.newContext({ acceptDownloads: true, timezoneId: 'Asia/Singapore', viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => d.accept());

async function signUp(u) {
  await page.goto(`${BASE}/signup`);
  await page.fill('#email', u.email);
  await page.fill('#password', u.password);
  await page.fill('#confirm', u.password);
  await page.click('button[type=submit]');
  await page.waitForURL('**/budget');
}

async function statValue(label) {
  return page.locator('.stat', { has: page.locator('.label', { hasText: label }) }).locator('.value').innerText();
}

try {
  // ---------- account A ----------
  await page.goto(`${BASE}/dashboard`);
  check('signed-out user is sent to login', page.url().includes('/login?next=%2Fdashboard'));
  await signUp(A);
  check('sign-up lands on the budget page', page.url().endsWith('/budget'));

  // Budget: 500 − 120 − 80 = 300 over 10 days
  await page.fill('#available', '500');
  await page.fill('#bills', '120');
  await page.fill('#savings', '80');
  await page.fill('#reset', plusDays(sgToday, 10));
  const calc = await page.locator('[aria-label="Daily allowance calculation"]').innerText();
  check('budget preview: S$300.00 left', calc.includes('S$300.00'), calc);
  check('budget preview: 10 days and S$30.00 per day', /Days remaining[\s\S]*10/.test(calc) && calc.includes('S$30.00'), calc);
  await page.fill('#reset', sgToday);
  check('reset date of today is rejected', (await page.locator('text=must be in the future').count()) > 0);
  await page.fill('#reset', plusDays(sgToday, 10));
  await page.click('button:has-text("Save budget")');
  await page.waitForSelector('text=Budget saved.');

  // shortfall preview
  await page.fill('#available', '100');
  check('shortfall shown separately', (await page.locator('text=Shortfall: S$100.00').count()) === 1);
  await page.reload();

  await page.goto(`${BASE}/dashboard`);
  await page.waitForSelector('text=Left per day');
  check('dashboard daily allowance S$30.00', (await statValue('Left per day')) === 'S$30.00');

  // ---------- import ----------
  await page.goto(`${BASE}/import`);
  await page.setInputFiles('input[type=file]', path.join(root, 'fixtures/ocbc-frank-synthetic.pdf'));
  await page.waitForSelector('text=Review before saving');
  check('review shows 15 parsed rows', (await page.locator('.review-table tbody tr').count()) === 15);
  check('running balance check passes', (await page.locator('text=every printed balance matches').count()) === 1);
  const needsReview = await page.locator('.review-table .badge', { hasText: 'Needs review' }).count();
  check('ambiguous rows flagged Needs review (PayNow in, PayNow out, own-account transfer)', needsReview === 3, `got ${needsReview}`);
  // Classify the generic PayNow to a person as Food and remember the rule
  await page.selectOption('select[aria-label="Row 4 category"]', { label: 'Food' });
  await page.check('.review-table tbody tr:nth-child(4) input[type=checkbox] >> nth=-1');
  check('edited row no longer needs review', (await page.locator('.review-table tbody tr:nth-child(4) .badge', { hasText: 'Needs review' }).count()) === 0);
  await page.screenshot({ path: path.join(out, 'import-review.png'), fullPage: true });
  await page.click('button:has-text("Save 15 transactions")');
  await page.waitForSelector('text=Saved 15 transactions');
  check('import saved', true);

  // Re-import the same statement → blocked
  await page.click('button:has-text("Import another statement")');
  await page.setInputFiles('input[type=file]', path.join(root, 'fixtures/ocbc-frank-synthetic.pdf'));
  await page.waitForSelector('text=Review before saving');
  check('re-import is detected as already saved', (await page.locator('text=already saved on').count()) === 1);
  check('re-import save button disabled', await page.locator('button:has-text("Save")').first().isDisabled());
  const dupBadges = await page.locator('.review-table .badge', { hasText: 'Possible duplicate' }).count();
  check('all re-imported rows flagged as possible duplicates', dupBadges === 15, `got ${dupBadges}`);
  await page.click('button:has-text("Discard")');

  // Scanned + encrypted errors in the UI
  await page.setInputFiles('input[type=file]', path.join(root, 'fixtures/scanned-synthetic.pdf'));
  await page.waitForSelector('.alert.error:has-text("scanned")');
  check('scanned PDF shows a clear error', true);
  await page.setInputFiles('input[type=file]', path.join(root, 'fixtures/encrypted-synthetic.pdf'));
  await page.waitForSelector('.alert.error:has-text("password-protected")');
  check('encrypted PDF shows a clear error', true);

  // ---------- manual entry overlapping imported Food (Oct 2026) ----------
  await page.goto(`${BASE}/manual`);
  await page.fill('#month', '2026-10');
  await page.selectOption('#category', { label: 'Food' });
  await page.fill('#amount', '40');
  await page.fill('#note', '=cash meals');
  await page.click('button:has-text("Save")');
  await page.waitForSelector('text=Saved S$40.00');
  check('manual entry shows overlap with imported rows', (await page.locator('text=Overlap — choose one').count()) === 1);
  await page.fill('#month', '2026-10');
  await page.selectOption('#category', { label: 'Entertainment' });
  await page.fill('#amount', '5');
  await page.click('button:has-text("Save")');
  await page.waitForSelector('text=Saved S$5.00');
  // edit + delete
  await page.locator('tr', { hasText: 'Entertainment' }).locator('button:has-text("Edit")').click();
  await page.fill('#amount', '6');
  await page.click('button:has-text("Update")');
  await page.waitForSelector('text=Entry updated.');
  check('manual entry edited', (await page.locator('tr', { hasText: 'Entertainment' }).innerText()).includes('S$6.00'));
  await page.locator('tr', { hasText: 'Entertainment' }).locator('button:has-text("Delete")').click();
  await page.waitForFunction(() => !document.body.innerText.includes('S$6.00'));
  check('manual entry deleted', true);

  // ---------- dashboard for Oct 2026 ----------
  await page.goto(`${BASE}/dashboard`);
  await page.selectOption('select[aria-label="Month"]', '2026-10');
  await page.waitForSelector('text=Categories — October 2026');
  // Imported Oct: Food 5.20+15.00+5.00, Transport 2.17, School 10, Shopping 1.5+1.5+25.9−25.9, Bills 42, Ent 17.98
  check('Oct total spending (imported counted while unresolved) = S$100.35', (await statValue('Total spending')) === 'S$100.35', await statValue('Total spending'));
  check('overlap warning shown', (await page.locator('text=both a manual total and imported transactions exist').count()) === 1);
  await page.locator('tr', { hasText: 'Food' }).locator('input[type=radio]').nth(1).click();
  await page.waitForFunction(() => document.body.innerText.includes('S$115.15'));
  check('choosing the manual source replaces (not adds) Food: total S$115.15', (await statValue('Total spending')) === 'S$115.15');
  await page.fill('input[aria-label="Food target for October 2026"]', '50');
  await page.press('input[aria-label="Food target for October 2026"]', 'Enter');
  await page.waitForSelector('text=Under S$10.00');
  check('monthly target saves on Enter and shows Over/Under', true);
  await page.fill('input[aria-label="Transport carryover for October 2026"]', '-3.5');
  await page.press('input[aria-label="Transport carryover for October 2026"]', 'Enter');
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.selectOption('select[aria-label="Month"]', '2026-10');
  await page.waitForSelector('input[aria-label="Transport carryover for October 2026"]');
  check('negative carryover is saved and reloaded', (await page.inputValue('input[aria-label="Transport carryover for October 2026"]')) === '-3.50');
  check('income excludes transfers: S$301.00', (await statValue('Income')) === 'S$301.00', await statValue('Income'));
  check('pie chart rendered', (await page.locator('.recharts-pie-sector').count()) >= 5);

  // History toggle
  check('history off: no suggestion column', (await page.locator('th:has-text("Suggested until reset")').count()) === 0);
  await page.locator('label.toggle input').click();
  await page.waitForSelector('th:has-text("Suggested until reset")');
  check('history on: suggestions use October 2026 and exclude Bills', (await page.locator('text=Suggestions use October 2026; excluded (covered by bills): Bills').count()) === 1);
  check('daily allowance still visible with history on', (await statValue('Left per day')) === 'S$30.00');
  await page.screenshot({ path: path.join(out, 'dashboard.png'), fullPage: true });

  // Excel export matches dashboard
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download Excel")')]);
  const xlsxPath = path.join(out, 'e2e-export-2026-10.xlsx');
  await download.saveAs(xlsxPath);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsxPath);
  const main = wb.worksheets[0];
  let total = null;
  main.eachRow((r) => {
    if (r.getCell(3).value === 'Total spending') total = r.getCell(4).value.result;
  });
  check('Excel "Total spending" equals dashboard (115.15)', Math.abs(total - 115.15) < 0.001, String(total));
  check('Excel has Transactions and Budget sheets', !!wb.getWorksheet('Transactions') && !!wb.getWorksheet('Budget'));
  const budgetSheet = wb.getWorksheet('Budget');
  let daily = null;
  budgetSheet.eachRow((r) => {
    if (String(r.getCell(1).value).startsWith('Daily allowance')) daily = r.getCell(2).value.result;
  });
  check('Excel daily allowance equals dashboard (30)', daily === 30, String(daily));

  await page.locator('label.toggle input').click();
  await page.waitForSelector('th:has-text("Suggested until reset")', { state: 'detached' });
  check('history off again: suggestions hidden, allowance kept', (await statValue('Left per day')) === 'S$30.00');

  // Phone width: no horizontal page scroll
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.waitForSelector('text=Left per day');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('dashboard has no horizontal page scroll at 390px', overflow <= 0, `overflow ${overflow}px`);
  await page.screenshot({ path: path.join(out, 'dashboard-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Transactions page: review queue
  await page.goto(`${BASE}/transactions?review=1`);
  await page.selectOption('select[aria-label="Month"]', '2026-10');
  const reviewRows = await page.locator('.review-table tbody tr').count();
  check('transactions page lists rows still needing review', reviewRows === 2, `got ${reviewRows}`);
  await page.locator('.review-table tbody tr').first().locator('button:has-text("Looks right")').click();
  await page.waitForFunction(() => document.querySelectorAll('.review-table tbody tr').length === 1);
  check('marking a row reviewed removes it from the queue', true);

  // ---------- password reset ----------
  await page.click('button:has-text("Sign out")');
  await page.waitForURL('**/login**');
  check('sign out returns to login', true);
  await page.goto(`${BASE}/forgot-password`);
  await page.fill('#email', A.email);
  await page.click('button:has-text("Send reset link")');
  await page.waitForSelector('text=reset link is on its way');
  const { link } = await (await fetch(`${MOCK}/__mock/recovery-link?email=${encodeURIComponent(A.email)}`)).json();
  await page.goto(link);
  await page.waitForURL('**/update-password');
  await page.fill('#password', 'new-password-3');
  await page.fill('#confirm', 'new-password-3');
  await page.click('button:has-text("Update password")');
  await page.waitForURL('**/login?reset=ok');
  await page.fill('#email', A.email);
  await page.fill('#password', 'new-password-3');
  await page.click('button[type=submit]');
  await page.waitForURL('**/dashboard');
  check('password reset and sign-in with the new password', true);
  A.password = 'new-password-3';
  await page.click('button:has-text("Sign out")');
  await page.waitForURL('**/login**');

  // ---------- account B ----------
  await signUp(B);
  await page.goto(`${BASE}/dashboard`);
  await page.selectOption('select[aria-label="Month"]', '2026-10').catch(() => {});
  await page.locator('input[type=month]').fill('2026-10');
  await page.waitForSelector('text=Categories — October 2026');
  check("B's dashboard shows none of A's spending", (await statValue('Total spending')) === 'S$0.00');
  await page.goto(`${BASE}/data`);
  check("B's data page lists no imports", await page.waitForSelector('text=No statements imported.', { timeout: 10000 }).then(() => true, () => false));

  // Direct API requests with B's session against A's rows
  if (DB) {
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    const aId = (await admin.query('select id from auth.users where email = $1', [A.email])).rows[0].id;
    const aTxn = (await admin.query('select id, amount::float8 as amount from public.transactions where user_id = $1 limit 1', [aId])).rows[0];
    const aImport = (await admin.query('select id from public.imports where user_id = $1', [aId])).rows[0].id;
    const aCat = (await admin.query("select id from public.categories where user_id = $1 and name = 'Food'", [aId])).rows[0].id;

    const sb = createClient(MOCK, KEY, { auth: { persistSession: false } });
    await sb.auth.signInWithPassword(B);
    const read = await sb.from('transactions').select('*').eq('id', aTxn.id);
    check('API: B cannot read A’s transaction', !read.error && read.data.length === 0);
    const all = await sb.from('transactions').select('id');
    check('API: B listing transactions gets none of A’s', !all.error && all.data.length === 0);
    await sb.from('transactions').update({ amount: 1 }).eq('id', aTxn.id);
    await sb.from('imports').delete().eq('id', aImport);
    await sb.from('categories').delete().eq('id', aCat);
    const ins = await sb.from('transactions').insert({ import_id: aImport, txn_date: '2026-10-01', description: 'x', amount: 1, direction: 'debit', kind: 'expense' });
    check('API: B cannot attach a row to A’s import', !!ins.error, JSON.stringify(ins.error));
    const spoof = await sb.from('transactions').insert({ user_id: aId, txn_date: '2026-10-01', description: 'x', amount: 1, direction: 'debit', kind: 'expense' });
    check('API: B cannot insert a row owned by A', !!spoof.error);
    const after = (await admin.query('select amount::float8 as amount from public.transactions where id = $1', [aTxn.id])).rows[0];
    const impStill = (await admin.query('select count(*)::int n from public.imports where id = $1', [aImport])).rows[0].n;
    const catStill = (await admin.query('select count(*)::int n from public.categories where id = $1', [aCat])).rows[0].n;
    check('API: A’s transaction unchanged after B’s update attempt', after.amount === aTxn.amount);
    check('API: A’s import and category survive B’s delete attempts', impStill === 1 && catStill === 1);
    const anon = createClient(MOCK, KEY, { auth: { persistSession: false } });
    const anonRead = await anon.from('transactions').select('*');
    check('API: anonymous request is refused', !!anonRead.error);
    await admin.end();
  }

  // ---------- A deletes the import, then clears everything ----------
  await page.click('button:has-text("Sign out")');
  await page.waitForURL('**/login**');
  await page.fill('#email', A.email);
  await page.fill('#password', A.password);
  await page.click('button[type=submit]');
  await page.waitForURL('**/dashboard');
  await page.goto(`${BASE}/data`);
  await page.waitForSelector('text=Merchant rules');
  check('remembered merchant rule listed', (await page.locator('td', { hasText: 'Jamie' }).count()) === 1);
  await page.click('button:has-text("Delete import")');
  await page.waitForSelector('text=Import and its transactions deleted.');
  await page.goto(`${BASE}/dashboard`);
  await page.selectOption('select[aria-label="Month"]', '2026-10');
  await page.waitForFunction(() => document.body.innerText.includes('Categories — October 2026'));
  check('after deleting the import, only the manual total remains (S$40.00)', (await statValue('Total spending')) === 'S$40.00', await statValue('Total spending'));
  await page.goto(`${BASE}/data`);
  await page.fill('#confirm', 'DELETE');
  await page.click('button:has-text("Delete everything")');
  await page.waitForSelector('text=All saved financial data was deleted.');
  await page.goto(`${BASE}/manual`);
  check('clear all data removes manual totals', await page.waitForSelector('text=No manual totals yet.', { timeout: 10000 }).then(() => true, () => false));

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (e) {
  failed++;
  console.error('  FAIL  e2e aborted:', e.message);
  await page.screenshot({ path: path.join(out, 'e2e-failure.png'), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}
writeFileSync(path.join(out, 'e2e-summary.txt'), `passed ${passed}, failed ${failed}\n`);
console.warn(`\nE2E (mock Supabase): ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
