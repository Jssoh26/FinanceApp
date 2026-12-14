/**
 * Row Level Security test against a THROWAWAY local PostgreSQL (15+) database.
 *
 * Each "request" runs exactly the way the Supabase Data API (PostgREST) runs one:
 *   BEGIN; SET LOCAL ROLE authenticated; set_config('request.jwt.claims', '{"sub": "<user id>", ...}', true); <query>; COMMIT
 * so it exercises the real policies, grants and foreign keys from supabase/migrations.
 *
 * Usage:  RLS_TEST_DATABASE_URL=postgres://postgres@localhost:5432/rls_test npm run test:rls
 * The database is wiped (schema public/auth dropped) before the run. Never point this at Supabase.
 */
import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const url = process.env.RLS_TEST_DATABASE_URL;
if (!url) {
  console.error('Set RLS_TEST_DATABASE_URL to a throwaway local PostgreSQL database (superuser).');
  process.exit(2);
}
if (/supabase\.(co|com|in)/i.test(url)) {
  console.error('Refusing to run: RLS_TEST_DATABASE_URL points at Supabase. Use a local throwaway database.');
  process.exit(2);
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const admin = new pg.Client({ connectionString: url });
await admin.connect();

await admin.query(`drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;`);
await admin.query(readFileSync(path.join(root, 'supabase/tests/local_auth_stub.sql'), 'utf8'));
const migrations = readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migrations) await admin.query(readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'));

const A = randomUUID();
const B = randomUUID();
await admin.query(`insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')`, [A, B]);

/** Run one API-style request as a user (or anon when userId is null). */
async function as(userId, sql, params = []) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' }),
    ]);
    const res = await c.query(sql, params);
    await c.query('commit');
    return { ok: true, rows: res.rows, rowCount: res.rowCount };
  } catch (e) {
    await c.query('rollback').catch(() => {});
    return { ok: false, code: e.code, message: e.message };
  } finally {
    await c.end();
  }
}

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

const fp = (n) => n.toString(16).padStart(64, '0');
const hash = (n) => (n + 1000).toString(16).padStart(64, 'a');

// ---------- user A creates data ----------
await as(A, 'select public.ensure_default_categories()');
await as(B, 'select public.ensure_default_categories()');
const catsA = (await as(A, 'select id, name from public.categories order by sort_order')).rows;
const catsB = (await as(B, 'select id, name from public.categories order by sort_order')).rows;
const nDefaults = (await as(A, 'select count(*)::int n from public.default_category_catalog()')).rows[0].n;
check('each user gets their own default categories', nDefaults >= 20 && catsA.length === nDefaults && catsB.length === nDefaults && catsA[0].id !== catsB[0].id);
const foodA = catsA.find((c) => c.name === 'Food & dining').id;
const foodB = catsB.find((c) => c.name === 'Food & dining').id;

const payload = (catId, n = 1) => ({
  bank: 'OCBC_FRANK',
  fingerprint: fp(n),
  period_start: '2026-10-01',
  period_end: '2026-10-31',
  transactions: [
    { txn_date: '2026-10-01', description: 'DEBIT PURCHASE KOPITIAM', amount: 5.2, direction: 'debit', kind: 'expense', category_id: catId, needs_review: false, note: '=1+1', source_hash: hash(1) },
    { txn_date: '2026-10-03', description: 'FUND TRANSFER from SAMPLE', amount: 300, direction: 'credit', kind: 'income', category_id: null, needs_review: true, note: null, source_hash: hash(2) },
  ],
});

const saveA = await as(A, 'select public.save_import($1::jsonb) as id', [JSON.stringify(payload(foodA))]);
check('A saves an import atomically via save_import', saveA.ok, saveA.message);
const importA = saveA.rows?.[0]?.id;
const txnA = (await as(A, 'select id from public.transactions order by txn_date')).rows[0].id;
const manA = await as(A, `insert into public.manual_entries (month, category_id, amount, note) values ('2026-09-01', $1, 120, 'note') returning id`, [foodA]);
check('A inserts a manual entry', manA.ok, manA.message);
const manualA = manA.rows?.[0]?.id;
check('A upserts month settings', (await as(A, `insert into public.month_category_settings (month, category_id, target, source) values ('2026-10-01', $1, 200, 'manual')`, [foodA])).ok);
check('A saves budget settings', (await as(A, `insert into public.budget_settings (available_balance, upcoming_bills, savings_set_aside, reset_date) values (500, 120, 80, ((now() at time zone 'Asia/Singapore')::date + 10))`)).ok);
check('A saves a merchant rule', (await as(A, `insert into public.merchant_rules (pattern, kind, category_id) values ('KOPITIAM', 'expense', $1)`, [foodA])).ok);
check('A saves a learned shop name', (await as(A, `insert into public.merchant_aliases (kind, key, name) values ('taxid', '201912345k', 'Kopi Corner')`)).ok);
const aliasUp = await as(A, `insert into public.merchant_aliases (kind, key, name) values ('taxid', '201912345k', 'Kopi Corner Tampines') on conflict (user_id, kind, key) do update set name = excluded.name`);
check('A corrects a learned shop name (upsert keeps one row)', aliasUp.ok && (await as(A, `select count(*)::int n from public.merchant_aliases`)).rows[0].n === 1);

const dup = await as(A, 'select public.save_import($1::jsonb)', [JSON.stringify(payload(foodA))]);
check('re-saving the same statement is rejected (unique fingerprint)', !dup.ok && dup.code === '23505', dup.code);
check('the rejected re-save left no extra rows', (await as(A, 'select count(*)::int n from public.transactions')).rows[0].n === 2);

const past = await as(A, `update public.budget_settings set reset_date = (now() at time zone 'Asia/Singapore')::date`);
check('reset date of today (not future) is rejected', !past.ok && past.code === '22023', past.code);

// ---------- user B attacks A's data through direct API-style requests ----------
const tables = {
  categories: foodA,
  imports: importA,
  transactions: txnA,
  manual_entries: manualA,
};
for (const [t, id] of Object.entries(tables)) {
  const r = await as(B, `select * from public.${t} where id = $1`, [id]);
  check(`B cannot read A's ${t} by id`, r.ok && r.rowCount === 0);
}
for (const t of ['month_category_settings', 'budget_settings', 'merchant_rules', 'merchant_aliases']) {
  const r = await as(B, `select * from public.${t} where user_id = $1`, [A]);
  check(`B cannot read A's ${t}`, r.ok && r.rowCount === 0);
}
const aliasSteal = await as(B, `update public.merchant_aliases set name = 'hacked' where user_id = $1`, [A]);
check("B cannot change A's learned shop names", aliasSteal.ok && aliasSteal.rowCount === 0);
const aliasPlant = await as(B, `insert into public.merchant_aliases (user_id, kind, key, name) values ($1, 'header', 'kopi corner', 'Planted')`, [A]);
check("B cannot plant a shop name in A's account", !aliasPlant.ok && aliasPlant.code === '42501', aliasPlant.code);
const listAll = await as(B, 'select count(*)::int n from public.transactions');
check('B listing all transactions sees none of A\'s', listAll.rows[0].n === 0);

const upd = await as(B, `update public.transactions set amount = 9999 where id = $1`, [txnA]);
check("B cannot edit A's transaction (0 rows affected)", upd.ok && upd.rowCount === 0);
const updCat = await as(B, `update public.categories set name = 'hacked' where id = $1`, [foodA]);
check("B cannot edit A's category", updCat.ok && updCat.rowCount === 0);
const updBudget = await as(B, `update public.budget_settings set available_balance = 0 where user_id = $1`, [A]);
check("B cannot edit A's budget settings", updBudget.ok && updBudget.rowCount === 0);

const del = await as(B, `delete from public.imports where id = $1`, [importA]);
check("B cannot delete A's import", del.ok && del.rowCount === 0);
const delM = await as(B, `delete from public.manual_entries where id = $1`, [manualA]);
check("B cannot delete A's manual entry", delM.ok && delM.rowCount === 0);

const spoof = await as(B, `insert into public.transactions (user_id, txn_date, description, amount, direction, kind) values ($1, '2026-10-01', 'x', 1, 'debit', 'expense')`, [A]);
check('B cannot insert a row owned by A (RLS with check)', !spoof.ok && spoof.code === '42501', spoof.code);

const refImport = await as(B, `insert into public.transactions (import_id, txn_date, description, amount, direction, kind, category_id) values ($1, '2026-10-01', 'x', 1, 'debit', 'expense', $2)`, [importA, foodB]);
check("B cannot attach a transaction to A's import (composite FK)", !refImport.ok && refImport.code === '23503', refImport.code);

const refCat = await as(B, `insert into public.manual_entries (month, category_id, amount) values ('2026-10-01', $1, 10)`, [foodA]);
check("B cannot reference A's category in a manual entry", !refCat.ok && refCat.code === '23503', refCat.code);

const refRule = await as(B, `insert into public.merchant_rules (pattern, kind, category_id) values ('ABC', 'expense', $1)`, [foodA]);
check("B cannot reference A's category in a merchant rule", !refRule.ok && refRule.code === '23503', refRule.code);

const saveBwithA = await as(B, 'select public.save_import($1::jsonb)', [JSON.stringify(payload(foodA, 2))]);
check("B's save_import using A's category fails…", !saveBwithA.ok && saveBwithA.code === '23503', saveBwithA.code);
check('…and leaves no partial import behind', (await as(B, 'select count(*)::int n from public.imports')).rows[0].n === 0);

const saveB = await as(B, 'select public.save_import($1::jsonb) as id', [JSON.stringify(payload(foodB, 1))]);
check('B can save a statement with the same fingerprint as A (per-user uniqueness)', saveB.ok, saveB.message);
const txnB = (await as(B, 'select id from public.transactions limit 1')).rows[0].id;
const moveCat = await as(B, `update public.transactions set category_id = $1 where id = $2`, [foodA, txnB]);
check("B cannot re-point their transaction at A's category", !moveCat.ok && moveCat.code === '23503', moveCat.code);
const steal = await as(B, `update public.transactions set user_id = $1 where id = $2`, [A, txnB]);
check('B cannot hand a row over to A (update with check)', !steal.ok && steal.code === '42501', steal.code);

// ---------- receipts attached to an existing transaction ----------
const receiptPayload = (cat) =>
  JSON.stringify({ receipt: { merchant: 'Cafe', purchase_date: '2026-11-03', currency: 'SGD', total: 5.2 }, items: [{ name: 'Latte', amount: 5.2, line_type: 'item', category_id: cat }] });
const attachBtoA = await as(B, 'select public.attach_receipt($1, $2::jsonb)', [txnA, receiptPayload(null)]);
check("B cannot attach a receipt to A's transaction", !attachBtoA.ok && attachBtoA.code === 'P0002', attachBtoA.code);
const attachBwithACat = await as(B, 'select public.attach_receipt($1, $2::jsonb)', [txnB, receiptPayload(foodA)]);
check("B cannot attach receipt items that use A's category", !attachBwithACat.ok && attachBwithACat.code === '23503', attachBwithACat.code);
const attachB = await as(B, 'select public.attach_receipt($1, $2::jsonb)', [txnB, receiptPayload(foodB)]);
check('B can attach a receipt to their own transaction', attachB.ok, attachB.message);
const attachAgain = await as(B, 'select public.attach_receipt($1, $2::jsonb)', [txnB, receiptPayload(foodB)]);
check('A transaction takes only one receipt', !attachAgain.ok && attachAgain.code === '23505', attachAgain.code);
check("A sees none of B's receipts or items", (await as(A, 'select (select count(*) from public.receipts) + (select count(*) from public.transaction_items) as n')).rows[0].n === '0');
const anonAttach = await as(null, 'select public.attach_receipt($1, $2::jsonb)', [txnB, receiptPayload(null)]);
check('anon cannot call attach_receipt', !anonAttach.ok && anonAttach.code === '42501', anonAttach.code);

const clearB = await as(B, 'select public.clear_my_financial_data()');
check('B clears their own data', clearB.ok && (await as(B, 'select count(*)::int n from public.transactions')).rows[0].n === 0);

// ---------- A's data is intact after all of that ----------
const aTx = await as(A, 'select amount::float8 a from public.transactions order by txn_date');
check("A's transactions are unchanged", aTx.rows.length === 2 && aTx.rows[0].a === 5.2);
check("A's category name is unchanged", (await as(A, 'select name from public.categories where id = $1', [foodA])).rows[0].name === 'Food & dining');
check("A's note was stored as plain text", (await as(A, 'select note from public.transactions where id = $1', [txnA])).rows[0].note === '=1+1');

// ---------- anonymous requests ----------
for (const t of ['transactions', 'imports', 'categories', 'manual_entries', 'budget_settings', 'merchant_aliases']) {
  const r = await as(null, `select * from public.${t}`);
  check(`anon cannot read ${t}`, !r.ok && r.code === '42501', r.code);
}
const anonRpc = await as(null, 'select public.save_import($1::jsonb)', [JSON.stringify(payload(foodA, 3))]);
check('anon cannot call save_import', !anonRpc.ok && anonRpc.code === '42501', anonRpc.code);

// ---------- deletion ----------
const delA = await as(A, 'delete from public.imports where id = $1', [importA]);
check("A deletes their import and its transactions cascade", delA.ok && delA.rowCount === 1 && (await as(A, 'select count(*)::int n from public.transactions')).rows[0].n === 0);
const clearA = await as(A, 'select public.clear_my_financial_data()');
const left = await as(A, `select (select count(*) from public.manual_entries) + (select count(*) from public.budget_settings) + (select count(*) from public.month_category_settings) + (select count(*) from public.merchant_rules) + (select count(*) from public.merchant_aliases) as n`);
check('A clears all saved financial data', clearA.ok && Number(left.rows[0].n) === 0);

await admin.end();
console.warn(`\nRLS local test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
