/**
 * LIVE isolation check against your real Supabase project, using two throwaway accounts and only
 * the publishable key — i.e. exactly what an attacker with their own account could do with direct
 * API requests.
 *
 *   1. Create two test users in the app (or Supabase dashboard → Authentication → Add user).
 *   2. Put NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and TEST_USER_A_/B_ email +
 *      password in .env.local
 *   3. npm run check:live
 *
 * The script creates a few rows for user A, attacks them as user B and anonymously, links B to a
 * temporary couple space through a real invitation (B must be able to sign in, i.e. confirmed),
 * checks what a member can and cannot see, then deletes everything it created.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const A = { email: process.env.TEST_USER_A_EMAIL ?? '', password: process.env.TEST_USER_A_PASSWORD ?? '' };
const B = { email: process.env.TEST_USER_B_EMAIL ?? '', password: process.env.TEST_USER_B_PASSWORD ?? '' };
if (!url || !key || !A.email || !B.email) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / TEST_USER_A_* / TEST_USER_B_* in .env.local');
  process.exit(2);
}

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.warn(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`);
};

async function signIn(creds: { email: string; password: string }): Promise<SupabaseClient> {
  const sb = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await sb.auth.signInWithPassword(creds);
  if (error) throw new Error(`sign-in failed for a test account: ${error.message}`);
  return sb;
}

const a = await signIn(A);
const b = await signIn(B);
const anon = createClient(url, key, { auth: { persistSession: false } });

await a.rpc('ensure_user_setup');
await b.rpc('ensure_user_setup');
const userA = (await a.auth.getUser()).data.user!.id;
const userB = (await b.auth.getUser()).data.user!.id;
const ownFood = async (sb: SupabaseClient, uid: string) =>
  ((await sb.from('categories').select('id').eq('user_id', uid).eq('system_key', 'food').single()).data?.id ?? null) as string | null;
const foodA = await ownFood(a, userA);
const foodB = await ownFood(b, userB);
check('both accounts have their default categories', !!foodA && !!foodB);
if (!foodA || !foodB) process.exit(1);

// ---------------------------------------------------------------- A's private rows
const fingerprint = randomBytes(32).toString('hex');
const { data: importId, error: saveErr } = await a.rpc('save_import', {
  payload: {
    bank: 'OCBC_FRANK',
    fingerprint,
    period_start: '2000-01-01',
    period_end: '2000-01-31',
    transactions: [{ txn_date: '2000-01-02', description: 'LIVE CHECK ROW', amount: 1.23, direction: 'debit', kind: 'expense', category_id: foodA, needs_review: false, note: null, source_hash: null }],
  },
});
check('A can save an import', !saveErr, saveErr?.message);
const { error: dupErr } = await a.rpc('save_import', { payload: { bank: 'OCBC_FRANK', fingerprint, period_start: null, period_end: null, transactions: [] } });
check('A cannot save the same statement twice', dupErr?.code === '23505', dupErr?.code);
const { data: txA } = await a.from('transactions').select('id,amount').eq('import_id', importId).single();
const { data: manA } = await a.from('manual_entries').insert({ month: '2000-01-01', category_id: foodA, amount: 9.99, note: 'live check' }).select('id').single();
const { data: goalA, error: goalErr } = await a.from('goals').insert({ name: 'Live check goal', kind: 'custom', target_amount: 100, currency: 'SGD' }).select('id').single();
check('A can create a goal', !goalErr, goalErr?.message);

// ---------------------------------------------------------------- B (a stranger) attacks
const r1 = await b.from('transactions').select('*').eq('id', txA!.id);
check("B cannot read A's transaction", !r1.error && r1.data!.length === 0);
const r2 = await b.from('imports').select('*').eq('id', importId);
check("B cannot read A's import", !r2.error && r2.data!.length === 0);
const r3 = await b.from('manual_entries').select('*').eq('id', manA!.id);
check("B cannot read A's manual entry", !r3.error && r3.data!.length === 0);
const r4 = await b.from('categories').select('*').eq('id', foodA);
check("B cannot read A's category", !r4.error && r4.data!.length === 0);
const r5 = await b.from('profiles').select('*').eq('user_id', userA);
check("B cannot read A's profile", !r5.error && r5.data!.length === 0);
const r6 = await b.from('goals').select('*').eq('id', goalA?.id ?? '');
check("B cannot read A's goal", !r6.error && r6.data!.length === 0);
await b.from('transactions').update({ amount: 999 }).eq('id', txA!.id);
await b.from('manual_entries').update({ amount: 999 }).eq('id', manA!.id);
await b.from('profiles').update({ first_name: 'hacked' }).eq('user_id', userA);
await b.from('imports').delete().eq('id', importId);
await b.from('transactions').delete().eq('id', txA!.id);
await b.from('categories').delete().eq('id', foodA);
const { data: stillTx } = await a.from('transactions').select('amount').eq('id', txA!.id).single();
const { data: stillMan } = await a.from('manual_entries').select('amount').eq('id', manA!.id).single();
const { data: stillImp } = await a.from('imports').select('id').eq('id', importId);
const { data: stillCat } = await a.from('categories').select('id').eq('id', foodA);
const { data: profA } = await a.from('profiles').select('first_name').eq('user_id', userA).single();
check("B's update attempts did not change A's rows", Number(stillTx?.amount) === 1.23 && Number(stillMan?.amount) === 9.99 && profA?.first_name !== 'hacked');
check("B's delete attempts did not remove A's rows", stillImp?.length === 1 && stillCat?.length === 1);
const spoof = await b.from('transactions').insert({ user_id: userA, txn_date: '2000-01-03', description: 'x', amount: 1, direction: 'debit', kind: 'expense', category_id: null });
check('B cannot insert rows owned by A', !!spoof.error, spoof.error?.code);
const refImp = await b.from('transactions').insert({ import_id: importId, txn_date: '2000-01-03', description: 'x', amount: 1, direction: 'debit', kind: 'expense', category_id: foodB });
check("B cannot attach rows to A's import", !!refImp.error, refImp.error?.code);
const refCat = await b.from('manual_entries').insert({ month: '2000-01-01', category_id: foodA, amount: 1 });
check("B cannot reference A's category", !!refCat.error, refCat.error?.code);

// ---------------------------------------------------------------- sharing: B joins A's couple space
// Needs B's email to be confirmed (it is, if B can sign in on a project with "Confirm email" on).
const { data: hh, error: hhErr } = await a.rpc('create_household', { p_name: 'Live check', p_kind: 'couple', p_display_name: 'A' });
check('A can create a shared space', !hhErr, hhErr?.message);
if (hh) {
  const bProbe = await b.from('households').select('id').eq('id', hh);
  check('B cannot see the space before being invited and accepting', !bProbe.error && bProbe.data!.length === 0);
  const selfJoin = await b.from('household_members').insert({ household_id: hh, user_id: userB, role: 'admin', display_name: 'B' });
  check('B cannot add themselves to the space', !!selfJoin.error, selfJoin.error?.code);
  const { data: token, error: invErr } = await a.rpc('create_household_invitation', { p_household: hh, p_email: B.email, p_role: 'adult' });
  check('A can invite B by email', !invErr && typeof token === 'string', invErr?.message);
  const { error: accErr } = await b.rpc('respond_to_invitation', { p_token: token, p_invitation_id: null, p_accept: true, p_display_name: 'B' });
  check('B can accept with the invitation link', !accErr, accErr?.message);
  const reuse = await b.rpc('respond_to_invitation', { p_token: token, p_invitation_id: null, p_accept: true, p_display_name: 'B' });
  check('the invitation link works only once', !!reuse.error, reuse.error?.code);
  const asMember = await b.from('transactions').select('id').eq('id', txA!.id);
  check("as a member, B still cannot read A's personal transactions", !asMember.error && asMember.data!.length === 0);
  const goalAsMember = await b.from('goals').select('id').eq('id', goalA?.id ?? '');
  check("as a member, B still cannot read A's personal goals", !goalAsMember.error && goalAsMember.data!.length === 0);
  const { data: seId, error: seErr } = await a.rpc('save_shared_expense', {
    payload: {
      household_id: hh, paid_by: userA, description: 'Live check groceries', amount: 10, currency: 'SGD', expense_date: '2000-01-05', category_label: null,
      split_method: 'equal', trip_id: null, transaction_id: null, note: null,
      splits: [{ user_id: userA, share: 5, percent: null }, { user_id: userB, share: 5, percent: null }],
    },
  });
  check('A can add a shared expense', !seErr, seErr?.message);
  const seSeen = await b.from('shared_expenses').select('id').eq('id', seId ?? '');
  check('B can see the shared expense', !seSeen.error && seSeen.data!.length === 1);
  await b.from('shared_expenses').update({ amount: 999 }).eq('id', seId ?? '');
  const { data: seAfter } = await a.from('shared_expenses').select('amount').eq('id', seId ?? '').single();
  check("B cannot rewrite A's shared expense directly", Number(seAfter?.amount) === 10);
  await b.rpc('leave_household', { p_household: hh });
  const afterLeave = await b.from('shared_expenses').select('id').eq('id', seId ?? '');
  check('after leaving, B loses access to the space', !afterLeave.error && afterLeave.data!.length === 0);
  await a.rpc('leave_household', { p_household: hh }); // last member leaving removes the space
}

const an = await anon.from('transactions').select('*').limit(1);
check('anonymous requests cannot read transactions', !!an.error || (an.data?.length ?? 0) === 0, an.error?.code);
const anRpc = await anon.rpc('clear_my_financial_data');
check('anonymous requests cannot call RPCs', !!anRpc.error, anRpc.error?.code);

// ---------------------------------------------------------------- cleanup A's test rows
if (goalA) await a.from('goals').delete().eq('id', goalA.id);
await a.from('manual_entries').delete().eq('id', manA!.id);
await a.from('imports').delete().eq('id', importId);
const { data: gone } = await a.from('transactions').select('id').eq('import_id', importId);
check('deleting the import removed its transactions (cleanup)', gone?.length === 0);

console.warn(`\nLive check: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
