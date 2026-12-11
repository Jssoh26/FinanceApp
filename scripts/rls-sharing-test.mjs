/**
 * Row Level Security test for the StashIt tables: profiles, planning, households and sharing,
 * storage, account deletion. Same harness as rls-local-test.mjs — each request runs as the
 * `authenticated` role with JWT claims set, exactly like PostgREST — against a THROWAWAY local
 * PostgreSQL database that is wiped first.
 *
 *   RLS_TEST_DATABASE_URL=postgres://postgres@localhost:5432/rls_test node scripts/rls-sharing-test.mjs
 */
import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const url = process.env.RLS_TEST_DATABASE_URL;
if (!url || /supabase\.(co|com|in)/i.test(url)) {
  console.error('Set RLS_TEST_DATABASE_URL to a throwaway LOCAL PostgreSQL database (superuser). Never Supabase.');
  process.exit(2);
}
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const admin = new pg.Client({ connectionString: url });
await admin.connect();
await admin.query('drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists storage cascade; create schema public;');
await admin.query(readFileSync(path.join(root, 'supabase/tests/local_auth_stub.sql'), 'utf8'));
for (const f of readdirSync(path.join(root, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  await admin.query(readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'));
}

const mk = (name) => ({ id: randomUUID(), email: `${name}@example.test` });
const A = mk('alex'); // couple admin, family admin
const B = mk('blair'); // A's partner
const C = mk('casey'); // outsider, later read-only family member
const D = mk('dana'); // family dependent
const L = mk('legacy'); // user from the original app version
for (const u of [A, B, C, D, L]) await admin.query('insert into auth.users (id, email) values ($1, $2)', [u.id, u.email]);

async function as(user, sql, params = []) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${user ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(user ? { sub: user.id, email: user.email, role: 'authenticated' } : { role: 'anon' })]);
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
const one = async (user, sql, params) => (await as(user, sql, params)).rows?.[0];
const count = async (user, sql, params) => Number((await one(user, `select count(*)::int n from (${sql}) q`, params))?.n ?? -1);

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

// ---------- legacy upgrade ----------
const legacyNames = ['Food', 'Transport', 'School Related', 'Shopping & Lifestyle', 'Bills', 'Entertainment', 'Other'];
for (const [i, n] of legacyNames.entries()) {
  await as(L, `insert into public.categories (name, color, sort_order) values ($1, '#B7E1A1', $2)`, [n, i]);
}
const nDefaults = Number((await one(L, 'select count(*)::int n from public.default_category_catalog()')).n);
check('legacy user: setup runs', (await as(L, 'select public.ensure_user_setup()')).ok);
check('legacy user: existing categories are kept and tagged, no duplicates', (await count(L, 'select 1 from public.categories')) === nDefaults);
check('legacy user: "Food" keeps its name and gets system key food', (await one(L, `select name from public.categories where system_key = 'food'`))?.name === 'Food');
check('legacy user: "School Related" maps to education', (await one(L, `select name from public.categories where system_key = 'education'`))?.name === 'School Related');
await as(L, `delete from public.categories where system_key = 'gifts'`);
await as(L, 'select public.ensure_user_setup()');
check('setup is versioned: a deleted default is not re-created', (await count(L, `select 1 from public.categories where system_key = 'gifts'`)) === 0);

// ---------- profiles ----------
for (const u of [A, B, C, D]) await as(u, 'select public.ensure_user_setup()');
check('A updates own profile', (await as(A, `update public.profiles set first_name = 'Alex', currency = 'USD', phone_e164 = '+6591234567', phone_country = 'SG' where user_id = $1`, [A.id])).rowCount === 1);
check("B cannot read A's profile", (await count(B, 'select 1 from public.profiles where user_id = $1', [A.id])) === 0);
check("B cannot update A's profile", (await as(B, `update public.profiles set first_name = 'x' where user_id = $1`, [A.id])).rowCount === 0);
const badTz = await as(A, `update public.profiles set time_zone = 'Mars/Olympus' where user_id = $1`, [A.id]);
check('unknown time zone is rejected', !badTz.ok && badTz.code === '22023', badTz.code);
const badPhone = await as(A, `update public.profiles set phone_e164 = '91234567' where user_id = $1`, [A.id]);
check('phone must be E.164', !badPhone.ok && badPhone.code === '23514', badPhone.code);
await as(A, `update public.profiles set time_zone = 'America/Los_Angeles' where user_id = $1`, [A.id]);
const resetLA = await as(A, `insert into public.budget_settings (available_balance, reset_date) values (100, ((now() at time zone 'America/Los_Angeles')::date + 1))`);
check("reset date uses the user's own time zone", resetLA.ok, resetLA.message);

// ---------- personal data of A ----------
const cat = async (u, key) => (await one(u, 'select id from public.categories where system_key = $1 and user_id = auth.uid()', [key])).id;
const foodA = await cat(A, 'food');
const shopA = await cat(A, 'shopping');
const salaryA = await cat(A, 'salary');
const ins = async (u, sql, params) => (await one(u, sql, params))?.id;
const txFoodA = await ins(A, `insert into public.transactions (txn_date, description, amount, direction, kind, category_id, source) values ('2026-12-01', 'Lunch', 12.5, 'debit', 'expense', $1, 'manual') returning id`, [foodA]);
const txShopA = await ins(A, `insert into public.transactions (txn_date, description, amount, direction, kind, category_id, source) values ('2026-12-02', 'Shoes', 80, 'debit', 'expense', $1, 'manual') returning id`, [shopA]);
const txIncomeA = await ins(A, `insert into public.transactions (txn_date, description, amount, direction, kind, category_id, source) values ('2026-12-03', 'Salary', 3000, 'credit', 'income', $1, 'manual') returning id`, [salaryA]);
check('A creates manual transactions with new kinds/categories', txFoodA && txShopA && txIncomeA);
const goalA = await ins(A, `insert into public.goals (name, kind, target_amount, target_date) values ('New laptop', 'gadget', 1500, current_date + 90) returning id`);
check('A creates a personal goal', !!goalA);
check('A contributes to own goal', (await as(A, 'insert into public.goal_contributions (goal_id, amount) values ($1, 100)', [goalA])).ok);
const accA = await ins(A, `insert into public.accounts (name, kind) values ('Everyday', 'bank') returning id`);
check('A creates an account label', !!accA);
const liabA = await ins(A, `insert into public.liabilities (name, kind, balance, interest_rate, min_payment) values ('Card', 'credit_card', 1000, 25.9, 50) returning id`);
await as(A, `insert into public.liability_payments (liability_id, paid_on, amount) values ($1, current_date, 200)`, [liabA]);
check('a debt payment reduces the balance', Number((await one(A, 'select balance from public.liabilities where id = $1', [liabA])).balance) === 800);

for (const [t, id] of [['goals', goalA], ['accounts', accA], ['liabilities', liabA], ['transactions', txFoodA]]) {
  check(`outsider C cannot read A's ${t}`, (await count(C, `select 1 from public.${t} where id = $1`, [id])) === 0);
}
const contribOther = await as(C, 'insert into public.goal_contributions (goal_id, amount) values ($1, 5)', [goalA]);
check("C cannot contribute to A's personal goal", !contribOther.ok && contribOther.code === '42501', contribOther.code);
const payOther = await as(C, `insert into public.liability_payments (liability_id, paid_on, amount) values ($1, current_date, 1)`, [liabA]);
check("C cannot record a payment on A's debt (composite FK)", !payOther.ok && payOther.code === '23503', payOther.code);

// ---------- couple: create, invite, consent ----------
const H = (await one(A, `select public.create_household('Alex & Blair', 'couple', 'Alex') as id`)).id;
check('A creates a couple space', !!H);
check('creating a second couple space is refused', !(await as(A, `select public.create_household('x', 'couple', 'Alex')`)).ok);
const tokenB = (await one(A, `select public.create_household_invitation($1, $2, 'adult') as t`, [H, B.email])).t;
check('A invites B by email and gets a one-time token', /^[0-9a-f]{64}$/.test(tokenB ?? ''));
const hashRead = await as(A, 'select token_hash from public.household_invitations');
check('nobody can read invitation token hashes', !hashRead.ok && hashRead.code === '42501', hashRead.code);
check('B is not a member before accepting', (await count(B, 'select 1 from public.households')) === 0);
const previewC = await one(C, 'select * from public.invitation_preview($1)', [tokenB]);
check('preview tells a different account the email does not match', previewC && previewC.email_matches === false);
const stealC = await as(C, `select public.respond_to_invitation($1, null, true, 'Casey')`, [tokenB]);
check('someone else holding the link cannot accept it', !stealC.ok && stealC.code === '42501', stealC.code);
const pendingB = await as(B, 'select * from public.my_pending_invitations()');
check('B sees the pending invitation in-app', pendingB.rows?.length === 1 && pendingB.rows[0].household_name === 'Alex & Blair');
check('B accepts with the token', (await as(B, `select public.respond_to_invitation($1, null, true, 'Blair')`, [tokenB])).ok);
check('the token cannot be used twice', !(await as(B, `select public.respond_to_invitation($1, null, true, 'Blair')`, [tokenB])).ok);
check('B is now a member with default joint-only sharing', (await one(B, 'select share_scope from public.sharing_settings where user_id = $1', [B.id]))?.share_scope === 'joint_only');
check('a couple space holds two people', !(await as(A, `select public.create_household_invitation($1, $2, 'adult')`, [H, C.email])).ok);

// ---------- what B can see of A ----------
check("joint-only: B sees none of A's personal transactions", (await count(B, 'select 1 from public.transactions where user_id = $1', [A.id])) === 0);
await as(A, 'update public.transactions set household_id = $1 where id = $2', [H, txFoodA]);
check('B sees the transaction A marked as joint', (await count(B, 'select 1 from public.transactions where id = $1', [txFoodA])) === 1);
check('B still cannot see A\'s other transactions', (await count(B, 'select 1 from public.transactions where user_id = $1', [A.id])) === 1);
check("B cannot edit A's joint transaction", (await as(B, 'update public.transactions set amount = 1 where id = $1', [txFoodA])).rowCount === 0);
await as(A, 'update public.transactions set household_id = null where id = $1', [txFoodA]);
await as(A, `update public.sharing_settings set share_scope = 'selected_categories', category_ids = array[$2::uuid] where household_id = $1 and user_id = $3`, [H, foodA, A.id]);
check('selected categories: B sees A\'s food spending', (await count(B, 'select 1 from public.transactions where id = $1', [txFoodA])) === 1);
check('selected categories: B does not see A\'s shopping', (await count(B, 'select 1 from public.transactions where id = $1', [txShopA])) === 0);
check('income stays private until A shares it', (await count(B, 'select 1 from public.transactions where id = $1', [txIncomeA])) === 0);
await as(A, 'update public.sharing_settings set share_income = true where household_id = $1 and user_id = $2', [H, A.id]);
check('B sees income after A opts in', (await count(B, 'select 1 from public.transactions where id = $1', [txIncomeA])) === 1);
check("B cannot change A's sharing settings", (await as(B, `update public.sharing_settings set share_scope = 'all' where user_id = $1`, [A.id])).rowCount === 0);
const roleSelf = await as(B, `update public.household_members set role = 'admin' where user_id = $1`, [B.id]);
check('B cannot promote themselves (column privilege)', !roleSelf.ok && roleSelf.code === '42501', roleSelf.code);
check("personal goals stay private by default", (await count(B, 'select 1 from public.goals where id = $1', [goalA])) === 0);
await as(A, 'update public.sharing_settings set share_goals = true where household_id = $1 and user_id = $2', [H, A.id]);
check('B sees personal goals after A shares goals', (await count(B, 'select 1 from public.goals where id = $1', [goalA])) === 1);
check("…but B cannot contribute to A's personal goal", !(await as(B, 'insert into public.goal_contributions (goal_id, amount) values ($1, 5)', [goalA])).ok);
check("C (outsider) sees nothing of the couple", (await count(C, 'select 1 from public.households')) + (await count(C, 'select 1 from public.household_members')) + (await count(C, 'select 1 from public.transactions where user_id = $1', [A.id])) === 0);

// ---------- joint goal, trip and shared expenses ----------
const jointGoal = await ins(A, `insert into public.goals (household_id, name, kind, target_amount, reward_title) values ($1, 'Japan', 'vacation', 4000, 'Sushi dinner') returning id`, [H]);
check('A creates a joint goal', !!jointGoal);
check('B contributes to the joint goal', (await as(B, 'insert into public.goal_contributions (goal_id, amount) values ($1, 250)', [jointGoal])).ok);
check('A sees B\'s contribution', (await count(A, 'select 1 from public.goal_contributions where goal_id = $1 and user_id = $2', [jointGoal, B.id])) === 1);
check('C cannot see the joint goal', (await count(C, 'select 1 from public.goals where id = $1', [jointGoal])) === 0);
const badHousehold = await as(C, `insert into public.goals (household_id, name, target_amount) values ($1, 'x', 1)`, [H]);
check('C cannot create a goal inside the couple space', !badHousehold.ok && badHousehold.code === '42501', badHousehold.code);

const trip = await ins(A, `insert into public.trips (household_id, name, destination, start_date, end_date, budget, goal_id) values ($1, 'Japan 2027', 'Tokyo', '2027-03-01', '2027-03-10', 4000, $2) returning id`, [H, jointGoal]);
check('A creates a joint trip', !!trip);
const foodB = await cat(B, 'food');
const txTripB = await ins(B, `insert into public.transactions (txn_date, description, amount, direction, kind, category_id, source, trip_id) values ('2027-03-02', 'Ramen', 20, 'debit', 'expense', $1, 'manual', $2) returning id`, [foodB, trip]);
check('B links a transaction to the joint trip', !!txTripB);
check('the trip transaction became joint automatically and A sees it', (await count(A, 'select 1 from public.transactions where id = $1 and household_id = $2', [txTripB, H])) === 1);
const tripOther = await as(C, `insert into public.transactions (txn_date, description, amount, direction, kind, source, trip_id) values ('2027-03-02', 'x', 1, 'debit', 'expense', 'manual', $1)`, [trip]);
check("C cannot link a transaction to the couple's trip", !tripOther.ok && tripOther.code === '42501', tripOther.code);
const hhOther = await as(C, `insert into public.transactions (txn_date, description, amount, direction, kind, source, household_id) values ('2027-03-02', 'x', 1, 'debit', 'expense', 'manual', $1)`, [H]);
check("C cannot mark a transaction as joint for someone else's household", !hhOther.ok && hhOther.code === '42501', hhOther.code);

const expense = (amount, shares) => JSON.stringify({ household_id: H, paid_by: A.id, description: 'Groceries', amount, expense_date: '2026-12-05', split_method: 'equal', splits: shares });
const se = await as(B, 'select public.save_shared_expense($1::jsonb) as id', [expense(60, [{ user_id: A.id, share: 30 }, { user_id: B.id, share: 30 }])]);
check('B records a shared expense split 50/50', se.ok, se.message);
const seBad = await as(B, 'select public.save_shared_expense($1::jsonb)', [expense(60, [{ user_id: A.id, share: 30 }, { user_id: B.id, share: 20 }])]);
check('splits that do not add up are rejected', !seBad.ok && seBad.code === '23514', seBad.code);
const seDirect = await as(B, `insert into public.shared_expenses (household_id, paid_by, description, amount, expense_date, split_method) values ($1, $2, 'x', 10, '2026-12-05', 'equal')`, [H, A.id]);
check('an expense without splits is rejected at commit', !seDirect.ok && seDirect.code === '23514', seDirect.code);
const seOutsider = await as(B, 'select public.save_shared_expense($1::jsonb)', [expense(60, [{ user_id: A.id, share: 30 }, { user_id: C.id, share: 30 }])]);
check('a non-member cannot be put in a split', !seOutsider.ok, seOutsider.code);
check('C cannot see shared expenses', (await count(C, 'select 1 from public.shared_expenses')) === 0);
const settle = await ins(B, `insert into public.settlements (household_id, from_user, to_user, amount, settled_on) values ($1, $2, $3, 30, current_date) returning id`, [H, B.id, A.id]);
check('B records paying A back', !!settle);
check('A confirms the settlement', (await as(A, `update public.settlements set status = 'confirmed' where id = $1`, [settle])).rowCount === 1);
const fakeSettle = await as(B, `insert into public.settlements (household_id, from_user, to_user, amount, settled_on) values ($1, $2, $3, 30, current_date)`, [H, A.id, C.id]);
check('a settlement between other people cannot be invented', !fakeSettle.ok);

// ---------- family roles ----------
const F = (await one(A, `select public.create_household('The Family', 'family', 'Alex') as id`)).id;
const tokC = (await one(A, `select public.create_household_invitation($1, $2, 'read_only') as t`, [F, C.email])).t;
const tokD = (await one(A, `select public.create_household_invitation($1, $2, 'dependent') as t`, [F, D.email])).t;
check('non-admins cannot invite', !(await as(B, `select public.create_household_invitation($1, 'x@example.test', 'adult')`, [F])).ok);
check('C accepts as read-only', (await as(C, `select public.respond_to_invitation($1, null, true, 'Casey')`, [tokC])).ok);
const invD = (await one(D, 'select invitation_id from public.my_pending_invitations()')).invitation_id;
check('D accepts in-app by invitation id', (await as(D, `select public.respond_to_invitation(null, $1, true, 'Dana')`, [invD])).ok && tokD);
const roFamExpense = await as(C, 'select public.save_shared_expense($1::jsonb)', [JSON.stringify({ household_id: F, paid_by: C.id, description: 'x', amount: 10, expense_date: '2026-12-05', split_method: 'equal', splits: [{ user_id: C.id, share: 10 }] })]);
check('a read-only member cannot add shared expenses', !roFamExpense.ok && roFamExpense.code === '42501', roFamExpense.code);
await as(A, `update public.sharing_settings set share_scope = 'all' where household_id = $1 and user_id = $2`, [F, A.id]);
check('read-only adult sees what A shares with the family', (await count(C, 'select 1 from public.transactions where id = $1', [txShopA])) === 1);
check('a dependent never sees personal spending, even when shared with "all"', (await count(D, 'select 1 from public.transactions where id = $1', [txShopA])) === 0);
await as(A, 'update public.transactions set household_id = $1 where id = $2', [F, txShopA]);
check('a dependent sees items marked joint for the family', (await count(D, 'select 1 from public.transactions where id = $1', [txShopA])) === 1);
check('only admins change roles', !(await as(C, `select public.set_household_member_role($1, $2, 'admin')`, [F, C.id])).ok);
check('admin removes the dependent', (await as(A, 'select public.remove_household_member($1, $2)', [F, D.id])).ok);
check('removed member immediately loses access', (await count(D, 'select 1 from public.transactions where id = $1', [txShopA])) + (await count(D, 'select 1 from public.households')) === 0);

// ---------- disconnecting a partner ----------
await as(A, 'update public.transactions set household_id = $1 where id = $2', [H, txFoodA]);
check('before leaving, B sees the joint goal and joint transaction', (await count(B, 'select 1 from public.goals where id = $1', [jointGoal])) === 1 && (await count(B, 'select 1 from public.transactions where id = $1', [txFoodA])) === 1);
check('B leaves the couple space', (await as(B, 'select public.leave_household($1)', [H])).ok);
check("after leaving, B sees none of A's data", (await count(B, 'select 1 from public.transactions where user_id = $1', [A.id])) + (await count(B, 'select 1 from public.goals where user_id = $1', [A.id])) + (await count(B, 'select 1 from public.households where id = $1', [H])) === 0);
check("after B leaves, A no longer sees B's trip transaction", (await count(A, 'select 1 from public.transactions where id = $1', [txTripB])) === 0);
check('B keeps their own data', (await count(B, 'select 1 from public.transactions where id = $1', [txTripB])) === 1);

// ---------- audit log ----------
check('A has audit entries for sharing changes', (await count(A, `select 1 from public.audit_logs where action = 'sharing.updated'`)) >= 1);
check("B cannot read A's audit log", (await count(B, 'select 1 from public.audit_logs where user_id = $1', [A.id])) === 0);
check('audit log is not writable by users', !(await as(A, `insert into public.audit_logs (user_id, action) values ($1, 'fake.entry')`, [A.id])).ok);

// ---------- storage ----------
check('A uploads into their own receipts folder', (await as(A, `insert into storage.objects (bucket_id, name, owner) values ('receipts', $1, $2)`, [`${A.id}/r1.jpg`, A.id])).ok);
const upOther = await as(B, `insert into storage.objects (bucket_id, name, owner) values ('receipts', $1, $2)`, [`${A.id}/evil.jpg`, B.id]);
check("B cannot upload into A's folder", !upOther.ok && upOther.code === '42501', upOther.code);
check("B cannot list A's receipt images", (await count(B, `select 1 from storage.objects where bucket_id = 'receipts'`)) === 0);
check("receipt rows only accept the owner's folder", !(await as(A, `insert into public.receipts (transaction_id, total, image_path) values ($1, 1, $2)`, [txFoodA, `${B.id}/x.jpg`])).ok);

// ---------- anon ----------
for (const t of ['profiles', 'goals', 'households', 'shared_expenses', 'trips', 'liabilities']) {
  const r = await as(null, `select * from public.${t}`);
  check(`anon cannot read ${t}`, !r.ok && r.code === '42501', r.code);
}
check('anon cannot create a household', !(await as(null, `select public.create_household('x', 'family', 'x')`)).ok);

// ---------- clearing and account deletion ----------
check('wrong confirmation text is refused', !(await as(C, `select public.delete_my_account('yes')`)).ok);
check('C deletes their account', (await as(C, `select public.delete_my_account('DELETE MY ACCOUNT')`)).ok);
check('C is gone from auth.users and the family', Number((await admin.query('select count(*) n from auth.users where id = $1', [C.id])).rows[0].n) === 0 && (await count(A, 'select 1 from public.household_members where user_id = $1', [C.id])) === 0);
check('B clears their financial data', (await as(B, 'select public.clear_my_financial_data()')).ok && (await count(B, 'select 1 from public.transactions')) === 0);
check("…which did not touch A's joint goal", (await count(A, 'select 1 from public.goals where id = $1', [jointGoal])) === 1);

await admin.end();
console.warn(`\nRLS sharing test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
