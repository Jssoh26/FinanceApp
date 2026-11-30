/**
 * Loads a small SAMPLE dataset into ONE account so the dashboard, history suggestions and export
 * have something to show: manual monthly totals for the three complete months before the current
 * Singapore month, plus a budget (S$500 balance, S$120 bills, S$80 savings, reset in 10 days).
 * Then import fixtures/ocbc-frank-synthetic.pdf in the app for transaction-level data.
 *
 *   SAMPLE_USER_EMAIL=... SAMPLE_USER_PASSWORD=... npm run seed:sample
 *   (reads NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY from .env.local)
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { addDays, addMonths, currentMonthSG, monthStart, todaySG } from '../src/lib/dates';

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const email = process.env.SAMPLE_USER_EMAIL ?? process.env.TEST_USER_A_EMAIL;
const password = process.env.SAMPLE_USER_PASSWORD ?? process.env.TEST_USER_A_PASSWORD;
if (!url || !key || !email || !password) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SAMPLE_USER_EMAIL and SAMPLE_USER_PASSWORD.');
  process.exit(2);
}

// Monthly totals (S$) for months −3, −2, −1.
const SAMPLE: Record<string, [number, number, number]> = {
  Food: [310, 285.5, 298.4],
  Transport: [62.3, 58.1, 71.0],
  'School Related': [40, 12.5, 25],
  'Shopping & Lifestyle': [85, 120.9, 64.2],
  Bills: [48, 48, 48],
  Entertainment: [30, 17.98, 22.5],
};

const sb = createClient(url, key, { auth: { persistSession: false } });
const { data: auth, error } = await sb.auth.signInWithPassword({ email, password });
if (error || !auth.user) throw new Error(`Sign-in failed: ${error?.message}`);
await sb.rpc('ensure_default_categories');
const { data: cats } = await sb.from('categories').select('id,name');
const byName = new Map((cats ?? []).map((c) => [c.name as string, c.id as string]));

const current = currentMonthSG();
const rows = Object.entries(SAMPLE).flatMap(([name, amounts]) =>
  amounts.map((amount, i) => ({ month: monthStart(addMonths(current, i - 3)), category_id: byName.get(name)!, amount, note: 'sample data' })),
);
const ins = await sb.from('manual_entries').upsert(rows, { onConflict: 'user_id,month,category_id' });
if (ins.error) throw new Error(ins.error.message);
const budget = await sb.from('budget_settings').upsert(
  { user_id: auth.user.id, available_balance: 500, upcoming_bills: 120, savings_set_aside: 80, reset_date: addDays(todaySG(), 10), use_history: true },
  { onConflict: 'user_id' },
);
if (budget.error) throw new Error(budget.error.message);
console.warn(`Seeded ${rows.length} sample monthly totals (${addMonths(current, -3)} to ${addMonths(current, -1)}) and a budget.`);
