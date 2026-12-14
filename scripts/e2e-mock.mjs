/**
 * End-to-end UI check against scripts/dev-mock-supabase.mjs (local Postgres with the real migrations,
 * email confirmation switched on). See README "Local end-to-end check":
 *   1. MOCK_CONFIRM_EMAIL=1 MOCK_DATABASE_URL=… node scripts/dev-mock-supabase.mjs
 *   2. build + start the app with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
 *   3. E2E_DATABASE_URL=… node scripts/e2e-mock.mjs        (E2E_SWEEP=0 skips the viewport sweep)
 *
 * Uses only synthetic fixtures. Requests to the password-breach API are blocked so the run is
 * offline; sign-up must still work (the check fails open).
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const MOCK = process.env.E2E_SUPABASE_URL ?? 'http://localhost:54321';
const KEY = process.env.E2E_PUBLISHABLE_KEY ?? 'sb_publishable_localmockkey';
const DB = process.env.E2E_DATABASE_URL;
const SWEEP = process.env.E2E_SWEEP !== '0';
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
const step = (name) => console.warn(`\n== ${name}`);

const stamp = Date.now();
const A = { name: 'Alex', email: `alex${stamp}@example.test`, password: 'Tangerine-Kettle-48!' };
const B = { name: 'Sam', email: `sam${stamp}@example.test`, password: 'Marigold-Lantern-73?' };
const sgToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());

const browser = await chromium.launch();
const pageErrors = [];

async function newPage(viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ acceptDownloads: true, timezoneId: 'Asia/Singapore', locale: 'en-SG', viewport });
  await ctx.route(/api\.pwnedpasswords\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => d.accept());
  return page;
}

const confirmLink = async (email) => (await (await fetch(`${MOCK}/__mock/confirm-link?email=${encodeURIComponent(email)}`)).json()).link;

async function signUp(page, u, next) {
  await page.goto(`${BASE}/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  await page.fill('#name', u.name);
  await page.fill('#email', u.email);
  await page.fill('#new-password', u.password);
  await page.fill('#confirm-password', u.password);
  await page.check('form label.checkbox input[type=checkbox]');
  await page.click('form button[type=submit]');
  await page.waitForSelector('h1:has-text("Check your email")');
}


async function signOut(page) {
  await page.goto(`${BASE}/profile`);
  await page.click('button:has-text("Sign out")');
  await page.waitForURL('**/login**');
}

const toast = (page, text) => page.waitForSelector(`text=${text}`, { timeout: 15000 });
const choice = (page, group, label) => page.locator(`[aria-label="${group}"]`).getByRole('radio', { name: label });

let pageA;
let pageB;
try {
  // ------------------------------------------------------------------ sign-up and verification
  step('Sign-up and email verification (A)');
  pageA = await newPage();
  await pageA.goto(`${BASE}/home`);
  check('signed-out user is sent to login', pageA.url().includes('/login?next=%2Fhome'));

  // weak password is refused before anything is sent
  await pageA.goto(`${BASE}/signup`);
  await pageA.fill('#email', A.email);
  await pageA.fill('#new-password', 'password123');
  await pageA.fill('#confirm-password', 'password123');
  check('password rules are shown live', (await pageA.locator('text=At least 12 characters').count()) > 0);
  await pageA.check('form label.checkbox input[type=checkbox]');
  await pageA.click('form button[type=submit]');
  await pageA.waitForTimeout(500);
  check('weak password does not create an account', (await pageA.locator('h1:has-text("Check your email")').count()) === 0 && (await confirmLink(A.email)) === null);
  const toggle = pageA.locator('button[aria-label="Show password"]');
  await toggle.click();
  check('show/hide reveals the password', (await pageA.getAttribute('#new-password', 'type')) === 'text');
  await toggle.click().catch(() => pageA.locator('button[aria-label="Hide password"]').click());

  await signUp(pageA, A);
  check('sign-up asks the user to confirm their email', true);
  await pageA.goto(`${BASE}/home`);
  check('unverified user cannot open app pages (no session yet)', pageA.url().includes('/login'));
  await pageA.fill('#email', A.email);
  await pageA.fill('#password', A.password);
  await pageA.click('form button[type=submit]');
  await pageA.waitForSelector('text=Please confirm your email address first');
  check('signing in before confirming is refused with a clear message', true);

  await pageA.goto(await confirmLink(A.email));
  await pageA.waitForURL('**/welcome');
  check('confirmation link signs in and opens onboarding', true);

  // ------------------------------------------------------------------ onboarding
  step('Onboarding (A) with partner invitation');
  const prefilled = await pageA.waitForFunction((n) => document.querySelector('#pf-first')?.value === n, A.name, { timeout: 5000 }).then(() => true, () => false);
  check('first name from sign-up is pre-filled', prefilled, await pageA.inputValue('#pf-first'));
  await pageA.selectOption('#pf-currency', 'SGD');
  await pageA.selectOption('#pf-tz', 'Asia/Singapore');
  await pageA.click('.onboard-foot button:has-text("Continue")');
  await choice(pageA, "I'm managing money…", 'With a partner').click();
  await choice(pageA, 'Connect with your partner now?', 'Yes, set it up').click();
  await pageA.fill('#hh-name', 'Us');
  await pageA.fill('#hh-email', B.email);
  await pageA.click('.onboard-foot button:has-text("Continue")');
  await pageA.waitForSelector('input[aria-label="Invitation link"]');
  const inviteUrl = new URL(await pageA.inputValue('input[aria-label="Invitation link"]'));
  check('household created with a private invitation link', inviteUrl.pathname === '/invite' && !!inviteUrl.searchParams.get('token'));
  await pageA.click('.onboard-foot button:has-text("Continue")');
  // work, habits, lifestyle: skip
  for (let i = 0; i < 3; i++) {
    await pageA.click('.onboard-foot button:has-text("Skip this step")');
    await pageA.waitForTimeout(300);
  }
  await pageA.getByRole('button', { name: 'Emergency fund' }).click();
  await pageA.click('.onboard-foot button:has-text("Continue")');
  await pageA.waitForSelector('text=Create your goals');
  check('plan says skipped answers have no amounts', (await pageA.locator('text=never fills in amounts').count()) === 1);
  await pageA.locator('.onboard input[placeholder^="Target ("]').first().fill('3000');
  await pageA.locator('.onboard input[placeholder^="Target ("]').first().blur();
  await pageA.click('.onboard-foot button:has-text("Finish")');
  await pageA.waitForURL('**/home', { timeout: 15000 });
  await pageA.waitForSelector('h1');
  check('onboarding finishes on Home with a personal greeting', (await pageA.locator('h1').innerText()).includes(A.name));

  // ------------------------------------------------------------------ manual transaction
  step('Quick add a transaction');
  await pageA.goto(`${BASE}/transactions?add=1`);
  await pageA.waitForSelector('#tx-amount');
  await pageA.fill('#tx-amount', '12.50');
  await pageA.fill('#tx-merchant', 'Kopi Corner');
  await pageA.fill('#tx-date', sgToday);
  await pageA.click('button:has-text("Add transaction")');
  await toast(pageA, 'Transaction added.');
  check('manual transaction listed', (await pageA.locator('button.list-button[aria-label^="Edit Kopi Corner"]').count()) === 1);

  // ------------------------------------------------------------------ statement import
  step('Statement import, review and duplicate detection');
  await pageA.goto(`${BASE}/import`);
  await pageA.setInputFiles('input[type=file]', path.join(root, 'fixtures/ocbc-frank-synthetic.pdf'));
  await pageA.waitForSelector('text=Review before saving', { timeout: 30000 });
  const rowCount = await pageA.locator('.review-table tbody tr').count();
  check('review lists the parsed rows', rowCount >= 15, `got ${rowCount}`);
  check('running balance check passes', (await pageA.locator('text=every printed balance matches').count()) === 1);
  const needsReview = await pageA.locator('.review-table .badge', { hasText: /^Check$/ }).count();
  check('uncertain rows are flagged for a check before saving', needsReview > 0 && (await pageA.locator('text=need a quick check').count()) === 1, `got ${needsReview}`);
  const saveBtn = pageA.locator('button', { hasText: /^Save \d+ transactions?$/ });
  const saveCount = Number((await saveBtn.innerText()).match(/\d+/)[0]);
  await saveBtn.click();
  await pageA.waitForSelector(`text=Saved ${saveCount} transaction`, { timeout: 20000 });
  check('confirmed rows saved; original file not stored', (await pageA.locator('text=was not uploaded or stored').count()) === 1);
  await pageA.click('button:has-text("Import another file")');
  await pageA.setInputFiles('input[type=file]', path.join(root, 'fixtures/ocbc-frank-synthetic.pdf'));
  await pageA.waitForSelector('text=Review before saving', { timeout: 30000 });
  check('re-importing the same statement is detected', (await pageA.locator('text=already saved on').count()) === 1);
  check('re-import cannot be saved', await pageA.locator('button', { hasText: /^Save \d+ transactions?$/ }).isDisabled());
  await pageA.click('button:has-text("Discard")');

  await pageA.goto(`${BASE}/transactions?review=1`);
  await pageA.selectOption('select[aria-label="Period"]', 'all');
  const queued = await pageA.locator('button.list-button').count();
  check('flagged rows stay in the review queue after saving', queued === needsReview, `queue ${queued}, flagged ${needsReview}`);
  await pageA.goto(`${BASE}/transactions`);
  await pageA.selectOption('select[aria-label="Period"]', 'all');
  const listed = await pageA.locator('button.list-button').count();
  check('imported and manual transactions appear in the list', listed >= Math.min(saveCount + 1, 25), `got ${listed}`);

  // ------------------------------------------------------------------ goals
  step('Goals');
  await pageA.goto(`${BASE}/goals`);
  await pageA.waitForSelector('article[aria-label="Emergency fund"]');
  check('goal from onboarding exists with the amount the user typed', (await pageA.locator('article[aria-label="Emergency fund"]').innerText()).includes('3,000'));
  await pageA.locator('article[aria-label="Emergency fund"] button:has-text("Add money")').click();
  await pageA.fill('#c-amt', '250');
  await pageA.click('button:has-text("Add to goal")');
  await toast(pageA, 'Added S$250.00 to Emergency fund');
  check('contribution recorded', true);

  // ------------------------------------------------------------------ receipt scan
  step('Receipt scan: read on the device, review, save, duplicate guard');
  {
    // A synthetic receipt drawn in the browser, photographed sideways. The shop name appears only
    // in the header; the address, phone, GST number, receipt number and NETS line must not
    // become the merchant, and the total must be TOTAL, not the subtotal or GST.
    const [yy, mm, dd] = sgToday.split('-');
    await pageA.goto(`${BASE}/scan`);
    const png = await pageA.evaluate((date) => {
      const lines = [
        ['TOAST BOX', 30, 'center'], ['Toast Box Pte Ltd', 20, 'center'], ['Blk 3 Temasek Blvd #01-123', 20, 'center'], ['Tel: 6333 1234', 20, 'center'],
        ['GST Reg No: 201234567K', 20, 'center'], [`Date: ${date}  Time: 12:31`, 20, 'left'], ['Receipt No: 004512', 20, 'left'],
        ['1 Kaya Toast Set|5.40', 20, 'row'], ['1 Teh C|1.80', 20, 'row'], ['2 Peanut Butter Toast|5.00', 20, 'row'],
        ['Subtotal|12.20', 20, 'row'], ['GST 9% (incl)|1.01', 20, 'row'], ['TOTAL|12.20', 24, 'row'], ['NETS|12.20', 20, 'row'], ['Thank you! Please come again', 20, 'center'],
      ];
      const c = document.createElement('canvas');
      c.width = 560;
      c.height = 40 + lines.length * 38;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#111';
      let y = 44;
      for (const [t, size, align] of lines) {
        g.font = `${size >= 24 ? 'bold ' : ''}${size}px monospace`;
        if (align === 'row') {
          const [a, b] = t.split('|');
          g.textAlign = 'left';
          g.fillText(a, 30, y);
          g.textAlign = 'right';
          g.fillText(b, 530, y);
        } else {
          g.textAlign = align;
          g.fillText(t, align === 'center' ? 280 : 30, y);
        }
        y += 38;
      }
      const o = document.createElement('canvas');
      o.width = c.height;
      o.height = c.width;
      const h = o.getContext('2d');
      h.translate(o.width / 2, o.height / 2);
      h.rotate(Math.PI / 2);
      h.drawImage(c, -c.width / 2, -c.height / 2);
      return o.toDataURL('image/png').split(',')[1];
    }, `${dd}/${mm}/${yy}`);
    const receiptFile = { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
    const scan = async () => {
      await pageA.goto(`${BASE}/scan`);
      await pageA.setInputFiles('input[type=file]', receiptFile);
      await pageA.click('button:has-text("Read receipt")');
      await pageA.waitForSelector('#rc-merchant', { timeout: 120000 });
    };
    await scan();
    check('merchant comes from the receipt header', (await pageA.inputValue('#rc-merchant')) === 'Toast Box', await pageA.inputValue('#rc-merchant'));
    check('total is the printed TOTAL', /^12\.20?$/.test(await pageA.inputValue('#rc-total')), await pageA.inputValue('#rc-total'));
    check('NETS is recorded as a debit card payment', (await pageA.inputValue('#rc-pay')) === 'debit_card', await pageA.inputValue('#rc-pay'));
    check('receipt date is read', (await pageA.inputValue('#rc-date')) === sgToday, await pageA.inputValue('#rc-date'));
    await pageA.click('button[type=submit]:has-text("Save receipt")');
    await toast(pageA, 'Receipt saved.');
    check('receipt saved as a transaction', true);
    await scan();
    const save = pageA.locator('button[type=submit]:has-text("Save receipt")');
    check('the same receipt again is flagged and cannot be saved by accident', (await pageA.locator('text=You may have saved this receipt already.').count()) === 1 && (await save.isDisabled()));
    if (DB) {
      const admin = new pg.Client({ connectionString: DB });
      await admin.connect();
      const rows = (await admin.query("select t.payment_method, r.payment_method as printed from public.transactions t join public.receipts r on r.transaction_id = t.id join auth.users u on u.id = t.user_id where u.email = $1 and t.merchant = 'Toast Box'", [A.email])).rows;
      check('one receipt row, payment saved as a valid code with the printed method kept', rows.length === 1 && rows[0].payment_method === 'debit_card' && rows[0].printed === 'NETS', JSON.stringify(rows));
      await admin.end();
    }
    // Correcting the shop name teaches the scanner (for this user only).
    await pageA.fill('#rc-merchant', 'Toast Box Raffles');
    await pageA.click('button[type=submit]:has-text("Save receipt")');
    await toast(pageA, 'Receipt saved.');
    if (DB) {
      const admin = new pg.Client({ connectionString: DB });
      await admin.connect();
      const learned = (await admin.query('select a.kind, a.name from public.merchant_aliases a join auth.users u on u.id = a.user_id where u.email = $1', [A.email])).rows;
      check('the corrected shop name is remembered for A', learned.length >= 1 && learned.every((r) => r.name === 'Toast Box Raffles'), JSON.stringify(learned));
      const others = (await admin.query('select count(*)::int n from public.merchant_aliases a join auth.users u on u.id = a.user_id where u.email <> $1', [A.email])).rows[0].n;
      check('nobody else gets that name', others === 0);
      await admin.end();
    }
    await scan();
    check('the next scan of that shop uses the corrected name', (await pageA.inputValue('#rc-merchant')) === 'Toast Box Raffles', await pageA.inputValue('#rc-merchant'));
    check('the review shows how sure the reading is', (await pageA.locator('#rc-conf').count()) === 1 && /%/.test(await pageA.locator('#rc-conf ~ p[role=status]').first().innerText()));
  }

  // ------------------------------------------------------------------ partner joins by invitation
  step('Partner (B) signs up from the invitation and accepts');
  pageB = await newPage({ width: 390, height: 844 });
  const invitePath = inviteUrl.pathname + inviteUrl.search;
  await pageB.goto(`${BASE}${invitePath}`);
  check('invitation link requires signing in', pageB.url().includes('/login?next='));
  await signUp(pageB, B, invitePath);
  await pageB.goto(await confirmLink(B.email));
  await pageB.waitForURL('**/invite?token=**');
  await pageB.waitForSelector('button:has-text("Accept and join")');
  check('invitation shows the household before anything is linked', (await pageB.locator('h1', { hasText: 'Us' }).count()) === 1);
  if (DB) {
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    const n = (await admin.query('select count(*)::int n from public.household_members m join auth.users u on u.id = m.user_id where u.email = $1', [B.email])).rows[0].n;
    check('not linked before accepting', n === 0);
    await admin.end();
  }
  await pageB.click('button:has-text("Accept and join")');
  await pageB.waitForSelector("h1:has-text(\"You're in!\")");
  await pageB.click('a:has-text("Continue")');
  await pageB.waitForURL('**/welcome');
  await pageB.click('button:has-text("Skip setup")');
  await pageB.waitForURL('**/home');
  check('partner joins and can skip setup', true);

  step('Split an expense and settle up');
  await pageA.goto(`${BASE}/together`);
  await pageA.click('button:has-text("Shared expense")');
  await pageA.fill('#se-desc', 'Groceries');
  await pageA.fill('#se-amt', '80');
  await pageA.fill('#se-date', sgToday);
  await pageA.click('button[form=se-form]');
  await toast(pageA, 'Shared expense added');
  await pageA.waitForSelector("text=You're owed S$40.00");
  check('payer sees they are owed half', true);

  await pageB.goto(`${BASE}/together`);
  await pageB.waitForSelector('text=You owe S$40.00');
  check('partner sees what they owe', true);
  check("partner sees none of A's personal transactions", (await pageB.locator('text=Kopi Corner').count()) === 0);
  await pageB.goto(`${BASE}/transactions`);
  await pageB.selectOption('select[aria-label="Period"]', 'all');
  check("partner's transaction list is empty (A's are private)", (await pageB.locator('button.list-button').count()) === 0);
  await pageB.goto(`${BASE}/together`);
  await pageB.click('button:has-text("Record payment")');
  await pageB.fill('#s-amt', '40');
  await pageB.click('form button:has-text("Record")');
  await toast(pageB, 'Recorded. It counts once the other person confirms.');
  await pageA.reload();
  await pageA.click('li button:has-text("Confirm")');
  await toast(pageA, 'Confirmed');
  await pageA.waitForSelector('text=All square');
  check('settlement confirmed by the other person; balance squared', true);

  // ------------------------------------------------------------------ API isolation
  if (DB) {
    step('Direct API requests with B’s session against A’s rows');
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    const aId = (await admin.query('select id from auth.users where email = $1', [A.email])).rows[0].id;
    const aTxn = (await admin.query('select id, amount::float8 as amount from public.transactions where user_id = $1 limit 1', [aId])).rows[0];
    const aGoal = (await admin.query('select id from public.goals where user_id = $1 limit 1', [aId])).rows[0].id;
    const sb = createClient(MOCK, KEY, { auth: { persistSession: false } });
    const signIn = await sb.auth.signInWithPassword({ email: B.email, password: B.password });
    check('API: B signs in', !signIn.error, signIn.error?.message);
    const read = await sb.from('transactions').select('id');
    check('API: B lists no transactions of A (household member)', !read.error && read.data.length === 0);
    const goals = await sb.from('goals').select('id').eq('id', aGoal);
    check('API: A’s personal goal is not visible to B', !goals.error && goals.data.length === 0);
    const prof = await sb.from('profiles').select('user_id, phone_e164').eq('user_id', aId);
    check('API: A’s profile (phone etc.) is not readable by B', !prof.error && prof.data.length === 0);
    await sb.from('transactions').update({ amount: 1 }).eq('id', aTxn.id);
    const after = (await admin.query('select amount::float8 as amount from public.transactions where id = $1', [aTxn.id])).rows[0];
    check('API: B cannot change A’s transaction', after.amount === aTxn.amount);
    const spoof = await sb.from('transactions').insert({ user_id: aId, txn_date: sgToday, description: 'x', amount: 1, direction: 'debit', kind: 'expense', currency: 'SGD' });
    check('API: B cannot insert a row owned by A', !!spoof.error);
    const anon = createClient(MOCK, KEY, { auth: { persistSession: false } });
    const anonRead = await anon.from('transactions').select('id');
    check('API: anonymous request sees nothing', !!anonRead.error || anonRead.data.length === 0);
    await admin.end();
  }

  // ------------------------------------------------------------------ export
  step('Data export (A) contains only A’s rows');
  await pageA.goto(`${BASE}/settings/privacy`);
  const [dl] = await Promise.all([pageA.waitForEvent('download'), pageA.click('button:has-text("JSON")')]);
  const jsonPath = path.join(out, 'e2e-export.json');
  await dl.saveAs(jsonPath);
  const exported = JSON.parse(readFileSync(jsonPath, 'utf8'));
  check('export is labelled StashIt', exported.app === 'StashIt');
  check('export has no user_id columns', !JSON.stringify(exported.tables).includes('"user_id"'));
  check('export has exactly one profile (A’s)', exported.tables.profiles?.length === 1);
  if (DB) {
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    const aId = (await admin.query('select id from auth.users where email = $1', [A.email])).rows[0].id;
    const ids = new Set((await admin.query('select id from public.transactions where user_id = $1', [aId])).rows.map((r) => r.id));
    const got = exported.tables.transactions ?? [];
    check('exported transactions are exactly A’s', got.length === ids.size && got.every((t) => ids.has(t.id)), `${got.length} vs ${ids.size}`);
    await admin.end();
  }

  // ------------------------------------------------------------------ sidebar collapse / expand
  step('Sidebar collapse and expand');
  {
    // Is the toggle visible and the element actually hit at its centre (not covered)?
    const sidebar = () =>
      pageA.evaluate(() => {
        const sb = document.querySelector('.sidebar');
        const btn = sb.querySelector('.collapse-btn');
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          width: Math.round(sb.getBoundingClientRect().width),
          main: Math.round(document.querySelector('.main, main').getBoundingClientRect().width),
          cls: sb.className,
          label: btn.getAttribute('aria-label'),
          reachable: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && (hit === btn || btn.contains(hit)),
          over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
    // A short viewport makes the sidebar scroll, which is where the toggle used to get covered.
    await pageA.setViewportSize({ width: 1280, height: 640 });
    await pageA.goto(`${BASE}/home`);
    await pageA.waitForSelector('.sidebar .collapse-btn');
    let sb = await sidebar();
    if (sb.cls.includes('collapsed')) {
      await pageA.click('.sidebar .collapse-btn');
      await pageA.waitForTimeout(350);
      sb = await sidebar();
    }
    const openWidth = sb.width, openMain = sb.main;
    let cycles = true;
    for (let i = 0; i < 3; i++) {
      await pageA.click('.sidebar .collapse-btn');
      await pageA.waitForTimeout(350);
      const c = await sidebar();
      await pageA.click('.sidebar .collapse-btn', { timeout: 5000 });
      await pageA.waitForTimeout(350);
      const o2 = await sidebar();
      cycles &&= c.cls.includes('collapsed') && c.width < openWidth && c.main > openMain && c.reachable && c.label === 'Expand sidebar' && !o2.cls.includes('collapsed') && o2.width === openWidth && o2.reachable;
    }
    check('desktop: sidebar collapses and expands again, 3 times, content widens and narrows', cycles);
    await pageA.click('.sidebar .collapse-btn');
    await pageA.click('.sidebar .nav-item[href="/settings"]');
    await pageA.waitForURL('**/settings');
    await pageA.reload();
    await pageA.waitForSelector('.sidebar .collapse-btn');
    sb = await sidebar();
    check('desktop: collapsed state survives navigation and reload with the toggle reachable', sb.cls.includes('collapsed') && sb.reachable);
    await pageA.click('.sidebar .collapse-btn');
    await pageA.waitForTimeout(350); // width transition
    sb = await sidebar();
    check('desktop: expands after reload without sideways scroll', !sb.cls.includes('collapsed') && sb.width === openWidth && sb.over <= 0);
    // Tablet icon rail: the same toggle expands it over the page and it closes again.
    await pageA.setViewportSize({ width: 820, height: 1180 });
    await pageA.goto(`${BASE}/home`);
    await pageA.waitForSelector('.sidebar .collapse-btn');
    sb = await sidebar();
    const railMain = sb.main;
    await pageA.click('.sidebar .collapse-btn');
    await pageA.waitForTimeout(350);
    const railOpen = await sidebar();
    await pageA.keyboard.press('Escape');
    await pageA.waitForTimeout(350);
    const railClosed = await sidebar();
    check('tablet: rail toggle is reachable, expands over the page and Escape closes it', sb.reachable && railOpen.cls.includes('rail-open') && railOpen.width > sb.width && railOpen.main === railMain && !railClosed.cls.includes('rail-open'));
    await pageA.setViewportSize({ width: 1280, height: 900 });
  }

  // ------------------------------------------------------------------ responsive sweep
  if (SWEEP) {
    step('No horizontal scroll or overflowing inputs at 9 viewports');
    const VIEWPORTS = [
      [320, 568],
      [360, 740],
      [375, 667],
      [390, 844],
      [414, 896],
      [768, 1024],
      [1024, 768],
      [1280, 800],
      [1920, 1080],
    ];
    const PAGES = ['/home', '/transactions', '/import', '/scan', '/manual', '/analytics', '/assistant', '/budget', '/dashboard', '/goals', '/trips', '/calendar', '/recurring', '/wealth', '/together', '/rewards', '/notifications', '/profile', '/settings', '/settings/account', '/settings/preferences', '/settings/appearance', '/settings/notifications', '/settings/categories', '/settings/currency', '/settings/privacy', '/data'];
    const problems = [];
    for (const [w, h] of VIEWPORTS) {
      await pageA.setViewportSize({ width: w, height: h });
      for (const p of PAGES) {
        await pageA.goto(`${BASE}${p}`);
        // Measure the loaded page, not the loading skeleton.
        const ready = await pageA
          .waitForFunction(() => !!document.querySelector('h1') && !document.querySelector('[aria-busy="true"]'), null, { timeout: 15000 })
          .then(() => true, () => false);
        if (!ready) problems.push(`${p} @${w}px did not finish loading`);
        await pageA.waitForTimeout(150);
        const r = await pageA.evaluate(() => {
          const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
          if (over <= 0) return { over };
          const vw = document.documentElement.clientWidth;
          const culprit = [...document.querySelectorAll('body *')].find((el) => el.getBoundingClientRect().right > vw + 1 && getComputedStyle(el).position !== 'fixed');
          return { over, culprit: culprit ? `${culprit.tagName.toLowerCase()}.${[...culprit.classList].join('.')}` : '?' };
        });
        if (r.over > 0) problems.push(`${p} @${w}px +${r.over}px (${r.culprit})`);
        // Form controls stay inside their card (or inside a sideways-scrolling table), and
        // date/month/time pickers are wide enough to show their whole value.
        const bad = await pageA.evaluate(() => {
          const out = [];
          const sel = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]), select, textarea';
          for (const el of document.querySelectorAll(sel)) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || el.closest('[aria-hidden="true"]')) continue;
            const name = el.id || el.getAttribute('aria-label') || el.type;
            const scroller = el.closest('.table-wrap');
            const box = scroller && scroller.scrollWidth > scroller.clientWidth ? null : el.closest('.card');
            if (box) {
              const b = box.getBoundingClientRect();
              if (r.left < b.left - 1 || r.right > b.right + 1) out.push(`${name} overflows its card`);
            } else if (scroller) {
              const left = scroller.getBoundingClientRect().left - scroller.scrollLeft;
              if (r.left < left - 1 || r.right > left + scroller.scrollWidth + 1) out.push(`${name} outside its table`);
            }
            if (/^(date|month|time|datetime-local)$/.test(el.type)) {
              const c = el.cloneNode(true);
              c.removeAttribute('id');
              c.style.cssText = 'position:absolute;visibility:hidden;left:-9999px;width:auto;min-width:0;max-width:none;field-sizing:content';
              document.body.appendChild(c);
              const need = c.getBoundingClientRect().width;
              c.remove();
              if (need > r.width + 1) out.push(`${name} clips its value (${Math.round(r.width)}px < ${Math.round(need)}px)`);
            }
          }
          return out;
        });
        for (const b of bad) problems.push(`${p} @${w}px ${b}`);
      }
      if (w === 390 || w === 1280) {
        await pageA.goto(`${BASE}/home`);
        await pageA.waitForFunction(() => !!document.querySelector('h1') && !document.querySelector('[aria-busy="true"]'));
        await pageA.screenshot({ path: path.join(out, `home-${w}.png`), fullPage: true });
      }
    }
    check(`no horizontal page scroll or overflowing/clipped inputs on ${PAGES.length} pages × ${VIEWPORTS.length} viewports`, problems.length === 0, `\n    ${problems.join('\n    ')}`);
    await pageA.setViewportSize({ width: 1280, height: 900 });
  }

  // ------------------------------------------------------------------ account deletion
  step('Account deletion (B)');
  await pageB.goto(`${BASE}/settings/privacy`);
  const del = pageB.locator('button:has-text("Delete my account permanently")');
  check('delete button disabled until the phrase is typed', await del.isDisabled());
  await pageB.fill('#pv-confirm', 'DELETE MY ACCOUNT');
  await del.click();
  await pageB.waitForURL('**/login?deleted=1', { timeout: 20000 });
  check('deleted user lands on the login page', true);
  await pageB.goto(`${BASE}/home`);
  check('deleted user is signed out', pageB.url().includes('/login'));
  if (DB) {
    const admin = new pg.Client({ connectionString: DB });
    await admin.connect();
    const users = (await admin.query('select count(*)::int n from auth.users where email = $1', [B.email])).rows[0].n;
    check('B’s auth user is gone', users === 0);
    const aId = (await admin.query('select id from auth.users where email = $1', [A.email])).rows[0].id;
    const aRows = (await admin.query('select count(*)::int n from public.transactions where user_id = $1', [aId])).rows[0].n;
    check('A’s data is untouched by B’s deletion', aRows > 0);
    await admin.end();
  }
  await pageA.goto(`${BASE}/together`);
  await pageA.click('[aria-label="Section"] button:has-text("Members")');
  await pageA.waitForSelector('text=Invite someone');
  check('household shows only A after B leaves by deleting', (await pageA.locator(`text=${B.name}`).count()) === 0);

  // ------------------------------------------------------------------ sign out
  await signOut(pageA);
  await pageA.goto(`${BASE}/goals`);
  check('signed-out user cannot open goals', pageA.url().includes('/login'));

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (e) {
  failed++;
  console.error('  FAIL  e2e aborted:', e.message);
  for (const [n, p] of [
    ['a', pageA],
    ['b', pageB],
  ])
    if (p) await p.screenshot({ path: path.join(out, `e2e-failure-${n}.png`), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}
writeFileSync(path.join(out, 'e2e-summary.txt'), `passed ${passed}, failed ${failed}\n`);
console.warn(`\nE2E (mock Supabase): ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
