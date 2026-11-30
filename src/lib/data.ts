'use client';
/**
 * Data access through supabase-js with the signed-in user's session. Row Level Security in the
 * database is what enforces ownership; nothing here relies on client-side checks for security.
 * Errors are surfaced to the UI as friendly messages and never logged with statement contents.
 */
import { supabaseBrowser } from './supabase/client';
import { toCents, toCentsOrNull, fromCents, type Cents } from './money';
import { monthStart } from './dates';
import type { BudgetSettings, Category, ImportRecord, ManualEntry, MerchantRule, MonthCategorySetting, SpendSource, Transaction, TxnKind } from './types';
import type { SavePayload } from './review';

export class DataError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

function fail(err: { message: string; code?: string } | null, friendly?: string): never {
  throw new DataError(friendly ?? err?.message ?? 'Something went wrong. Please try again.', err?.code);
}

const PAGE = 1000;

async function selectAll<T>(table: string, columns: string, order: string): Promise<T[]> {
  const sb = supabaseBrowser();
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from(table).select(columns).order(order).range(from, from + PAGE - 1);
    if (error) fail(error);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

type Num = number | string | null;

function mapCategory(r: { id: string; name: string; color: string; sort_order: number; covered_by_bills: boolean; default_target: Num }): Category {
  return { ...r, default_target: toCentsOrNull(r.default_target) };
}

function mapTxn(r: Omit<Transaction, 'amount'> & { amount: Num }): Transaction {
  return { ...r, amount: toCents(r.amount) };
}

export interface LoadedData {
  userEmail: string | null;
  categories: Category[];
  transactions: Transaction[];
  manualEntries: ManualEntry[];
  monthSettings: MonthCategorySetting[];
  budget: BudgetSettings | null;
  imports: ImportRecord[];
  rules: MerchantRule[];
}

export async function loadAll(): Promise<LoadedData> {
  const sb = supabaseBrowser();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) throw new DataError('Your session has expired. Please sign in again.', 'auth');
  const seeded = await sb.rpc('ensure_default_categories');
  if (seeded.error) fail(seeded.error);

  const [cats, txns, manual, settings, budgetRes, imports, rules] = await Promise.all([
    selectAll<Parameters<typeof mapCategory>[0]>('categories', 'id,name,color,sort_order,covered_by_bills,default_target', 'sort_order'),
    selectAll<Parameters<typeof mapTxn>[0]>('transactions', 'id,import_id,txn_date,description,amount,direction,kind,category_id,needs_review,note', 'txn_date'),
    selectAll<{ id: string; month: string; category_id: string; amount: Num; note: string | null }>('manual_entries', 'id,month,category_id,amount,note', 'month'),
    selectAll<{ month: string; category_id: string; target: Num; carryover: Num; source: SpendSource | null }>('month_category_settings', 'month,category_id,target,carryover,source', 'month'),
    sb.from('budget_settings').select('available_balance,upcoming_bills,savings_set_aside,reset_date,use_history').maybeSingle(),
    selectAll<ImportRecord>('imports', 'id,bank,period_start,period_end,row_count,created_at', 'created_at'),
    selectAll<MerchantRule>('merchant_rules', 'id,pattern,kind,category_id', 'pattern'),
  ]);
  if (budgetRes.error) fail(budgetRes.error);
  const b = budgetRes.data as { available_balance: Num; upcoming_bills: Num; savings_set_aside: Num; reset_date: string | null; use_history: boolean } | null;

  return {
    userEmail: auth.user.email ?? null,
    categories: cats.map(mapCategory),
    transactions: txns.map(mapTxn),
    manualEntries: manual.map((m) => ({ ...m, month: m.month.slice(0, 7), amount: toCents(m.amount) })),
    monthSettings: settings.map((s) => ({ ...s, month: s.month.slice(0, 7), target: toCentsOrNull(s.target), carryover: toCentsOrNull(s.carryover) })),
    budget: b
      ? {
          available_balance: toCents(b.available_balance),
          upcoming_bills: toCents(b.upcoming_bills),
          savings_set_aside: toCents(b.savings_set_aside),
          reset_date: b.reset_date,
          use_history: b.use_history,
        }
      : null,
    imports: imports.reverse(),
    rules,
  };
}

export async function saveBudget(b: BudgetSettings): Promise<void> {
  const sb = supabaseBrowser();
  const { data: auth } = await sb.auth.getUser();
  const { error } = await sb.from('budget_settings').upsert(
    {
      user_id: auth.user?.id,
      available_balance: fromCents(b.available_balance),
      upcoming_bills: fromCents(b.upcoming_bills),
      savings_set_aside: fromCents(b.savings_set_aside),
      reset_date: b.reset_date,
      use_history: b.use_history,
    },
    { onConflict: 'user_id' },
  );
  if (error) fail(error, error.code === '22023' ? 'The reset date must be after today (Singapore time).' : undefined);
}

export async function setUseHistory(on: boolean): Promise<void> {
  const sb = supabaseBrowser();
  const { data: auth } = await sb.auth.getUser();
  const { error } = await sb.from('budget_settings').upsert({ user_id: auth.user?.id, use_history: on }, { onConflict: 'user_id' });
  if (error) fail(error);
}

export async function updateCategory(id: string, patch: { covered_by_bills?: boolean; default_target?: Cents | null }): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.covered_by_bills !== undefined) row.covered_by_bills = patch.covered_by_bills;
  if (patch.default_target !== undefined) row.default_target = patch.default_target == null ? null : fromCents(patch.default_target);
  const { error } = await supabaseBrowser().from('categories').update(row).eq('id', id);
  if (error) fail(error);
}

export async function upsertMonthSetting(month: string, categoryId: string, patch: { target?: Cents | null; carryover?: Cents | null; source?: SpendSource | null }, current?: MonthCategorySetting): Promise<void> {
  const sb = supabaseBrowser();
  const { data: auth } = await sb.auth.getUser();
  const merged = { target: current?.target ?? null, carryover: current?.carryover ?? null, source: current?.source ?? null, ...patch };
  const { error } = await sb.from('month_category_settings').upsert(
    {
      user_id: auth.user?.id,
      month: monthStart(month),
      category_id: categoryId,
      target: merged.target == null ? null : fromCents(merged.target),
      carryover: merged.carryover == null ? null : fromCents(merged.carryover),
      source: merged.source,
    },
    { onConflict: 'user_id,month,category_id' },
  );
  if (error) fail(error);
}

export async function saveManualEntry(entry: { id?: string; month: string; category_id: string; amount: Cents; note: string | null }): Promise<void> {
  const sb = supabaseBrowser();
  const row = { month: monthStart(entry.month), category_id: entry.category_id, amount: fromCents(entry.amount), note: entry.note };
  const { error } = entry.id ? await sb.from('manual_entries').update(row).eq('id', entry.id) : await sb.from('manual_entries').insert(row);
  if (error) fail(error, error.code === '23505' ? 'There is already a manual total for that month and category. Edit the existing entry instead.' : undefined);
}

export async function deleteManualEntry(id: string): Promise<void> {
  const { error } = await supabaseBrowser().from('manual_entries').delete().eq('id', id);
  if (error) fail(error);
}

/** Source hashes of saved rows in a date range, used to flag overlaps with a new statement. */
export async function savedSourceHashes(from: string | null, to: string | null): Promise<string[]> {
  let q = supabaseBrowser().from('transactions').select('source_hash').not('source_hash', 'is', null);
  if (from) q = q.gte('txn_date', from);
  if (to) q = q.lte('txn_date', to);
  const { data, error } = await q.limit(5000);
  if (error) fail(error);
  return (data ?? []).map((r: { source_hash: string }) => r.source_hash);
}

export async function findImportByFingerprint(fingerprint: string): Promise<{ id: string; created_at: string } | null> {
  const { data, error } = await supabaseBrowser().from('imports').select('id,created_at').eq('fingerprint', fingerprint).maybeSingle();
  if (error) fail(error);
  return data as { id: string; created_at: string } | null;
}

export async function saveImport(payload: SavePayload): Promise<string> {
  const { data, error } = await supabaseBrowser().rpc('save_import', { payload });
  if (error) {
    fail(error, error.code === '23505' ? 'This statement has already been saved. Delete the earlier import on the Data page if you want to import it again.' : undefined);
  }
  return data as string;
}

export async function addMerchantRules(rules: { pattern: string; kind: TxnKind; category_id: string | null }[]): Promise<void> {
  if (!rules.length) return;
  const { error } = await supabaseBrowser().from('merchant_rules').upsert(rules, { ignoreDuplicates: true });
  if (error && error.code !== '23505') fail(error);
}

export async function deleteMerchantRule(id: string): Promise<void> {
  const { error } = await supabaseBrowser().from('merchant_rules').delete().eq('id', id);
  if (error) fail(error);
}

export async function updateTransaction(id: string, patch: Partial<Pick<Transaction, 'kind' | 'category_id' | 'needs_review' | 'note' | 'description'>>): Promise<void> {
  const row = { ...patch };
  if (row.kind === 'income' || row.kind === 'transfer') row.category_id = null;
  const { error } = await supabaseBrowser().from('transactions').update(row).eq('id', id);
  if (error) fail(error);
}

export async function deleteTransaction(id: string): Promise<void> {
  const { error } = await supabaseBrowser().from('transactions').delete().eq('id', id);
  if (error) fail(error);
}

export async function deleteImport(id: string): Promise<void> {
  const { error } = await supabaseBrowser().from('imports').delete().eq('id', id);
  if (error) fail(error);
}

export async function clearAllData(): Promise<void> {
  const { error } = await supabaseBrowser().rpc('clear_my_financial_data');
  if (error) fail(error);
}
