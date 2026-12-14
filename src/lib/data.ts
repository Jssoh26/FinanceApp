'use client';
/**
 * Data access through supabase-js with the signed-in user's session. Row Level Security in the
 * database is what enforces ownership and sharing; nothing here relies on client-side checks for
 * security. Errors are surfaced to the UI as friendly messages and never logged with contents.
 *
 * Money is numeric (dollars) in the database and integer cents in the app; the MONEY map below
 * converts in both directions for every table.
 */
import { supabaseBrowser } from './supabase/client';
import { toCentsOrNull, fromCents, type Cents } from './money';
import { addMonths, monthOf, monthStart, todayIn } from './dates';
import { paymentMethodLabel } from './labels';
import type {
  Account,
  Asset,
  BudgetSettings,
  Category,
  Challenge,
  ExpenseSplit,
  FxRate,
  Goal,
  GoalContribution,
  Household,
  HouseholdInvitation,
  HouseholdMember,
  ImportRecord,
  Liability,
  LiabilityPayment,
  ManualEntry,
  MerchantRule,
  MonthCategorySetting,
  NetWorthSnapshot,
  NotificationState,
  PendingInvitation,
  Profile,
  RecurringItem,
  Settlement,
  SharedExpense,
  SharingSettings,
  SpendSource,
  Transaction,
  Trip,
  TripBudgetLine,
  TxnKind,
  WeeklyReview,
} from './types';
import type { SavePayload } from './review';
import type { LearnedAlias } from './receiptMerchant';

export class DataError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const FRIENDLY: Record<string, string> = {
  '42501': 'You do not have permission to do that.',
  '23505': 'That already exists.',
  '23503': 'That item is linked to something that no longer exists. Refresh and try again.',
  '23514': 'Some values are not allowed. Check the form and try again.',
  PGRST116: 'That item could not be found.',
};

function fail(err: { message: string; code?: string } | null, friendly?: string): never {
  const code = err?.code;
  // Raised by our own functions with a readable message (P0001 / 22023 / 42501 with text).
  const own = err?.message && !/violates|syntax|relation|column|permission denied for/i.test(err.message) ? err.message : null;
  throw new DataError(friendly ?? own ?? (code && FRIENDLY[code]) ?? 'Something went wrong. Please try again.', code);
}

// ---------------------------------------------------------------------------------------------
// Money conversion
// ---------------------------------------------------------------------------------------------

const MONEY: Record<string, string[]> = {
  categories: ['default_target'],
  transactions: ['amount', 'original_amount'],
  manual_entries: ['amount'],
  month_category_settings: ['target', 'carryover'],
  budget_settings: ['available_balance', 'upcoming_bills', 'savings_set_aside', 'monthly_budget', 'weekly_budget', 'daily_limit'],
  goals: ['target_amount', 'planned_contribution'],
  goal_contributions: ['amount'],
  trips: ['budget'],
  trip_budget_lines: ['planned'],
  recurring_items: ['amount'],
  liabilities: ['balance', 'original_balance', 'min_payment'],
  liability_payments: ['amount'],
  assets: ['value'],
  net_worth_snapshots: ['assets', 'liabilities'],
  shared_expenses: ['amount'],
  expense_splits: ['share'],
  settlements: ['amount'],
  challenges: ['target_amount'],
  receipts: ['subtotal', 'tax', 'discount', 'total'],
  transaction_items: ['unit_price', 'amount'],
};

type Row = Record<string, unknown>;

function fromDb<T>(table: string, r: Row): T {
  const out: Row = { ...r };
  for (const k of MONEY[table] ?? []) if (k in out) out[k] = toCentsOrNull(out[k] as number | string | null);
  if (table === 'fx_rates' && out.rate != null) out.rate = Number(out.rate);
  if ('month' in out && typeof out.month === 'string') out.month = (out.month as string).slice(0, 7);
  return out as T;
}

function toDb(table: string, r: Row): Row {
  const out: Row = { ...r };
  for (const k of MONEY[table] ?? []) if (k in out) out[k] = out[k] == null ? null : fromCents(out[k] as number);
  return out;
}

const PAGE = 1000;

async function selectAll<T>(table: string, columns: string, order: string, since?: { column: string; from: string }): Promise<T[]> {
  const sb = supabaseBrowser();
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select(columns);
    if (since) q = q.gte(since.column, since.from);
    const { data, error } = await q.order(order).range(from, from + PAGE - 1);
    if (error) fail(error);
    out.push(...((data ?? []) as unknown as Row[]).map((r) => fromDb<T>(table, r)));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Generic writes (RLS decides what is allowed)
// ---------------------------------------------------------------------------------------------

async function uid(): Promise<string> {
  const { data } = await supabaseBrowser().auth.getUser();
  if (!data.user) throw new DataError('Your session has expired. Please sign in again.', 'auth');
  return data.user.id;
}

export async function insertRow<T = Row>(table: string, row: Row, opts: { withUser?: boolean } = {}): Promise<T> {
  const body = toDb(table, opts.withUser === false ? row : { user_id: await uid(), ...row });
  const { data, error } = await supabaseBrowser().from(table).insert(body).select().single();
  if (error) fail(error);
  return fromDb<T>(table, data as Row);
}

export async function updateRow(table: string, match: Record<string, string>, patch: Row): Promise<void> {
  let q = supabaseBrowser().from(table).update(toDb(table, patch));
  for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
  const { error } = await q;
  if (error) fail(error);
}

export async function upsertRow(table: string, row: Row, onConflict: string, opts: { withUser?: boolean } = {}): Promise<void> {
  const body = toDb(table, opts.withUser === false ? row : { user_id: await uid(), ...row });
  const { error } = await supabaseBrowser().from(table).upsert(body, { onConflict });
  if (error) fail(error);
}

export async function deleteRow(table: string, match: Record<string, string>): Promise<void> {
  let q = supabaseBrowser().from(table).delete();
  for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
  const { error } = await q;
  if (error) fail(error);
}

export async function rpc<T = unknown>(fn: string, args: Row = {}): Promise<T> {
  const { data, error } = await supabaseBrowser().rpc(fn, args);
  if (error) fail(error);
  return data as T;
}

// ---------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------

const TXN_COLUMNS =
  'id,user_id,import_id,txn_date,description,amount,direction,kind,category_id,needs_review,note,merchant,currency,original_amount,original_currency,reference,source,confidence,payment_method,account_id,trip_id,household_id,created_at';
const CATEGORY_COLUMNS = 'id,user_id,name,color,sort_order,covered_by_bills,default_target,icon,parent_id,kind,system_key,archived';
const PROFILE_COLUMNS =
  'user_id,first_name,last_name,display_name,phone_e164,phone_country,country,date_of_birth,language,time_zone,currency,date_format,month_start_day,default_period,dashboard_view,theme,accent,mascot_enabled,motion,receipt_retention,notification_prefs,questionnaire,onboarding_step,onboarding_completed_at';

/** Months of transaction history loaded up front; older history loads on request. */
export const HISTORY_MONTHS = 24;

export interface LoadedData {
  userId: string;
  userEmail: string | null;
  emailConfirmed: boolean;
  profile: Profile;
  categories: Category[]; // own categories
  sharedCategories: Category[]; // other members' categories visible through sharing (labels only)
  transactions: Transaction[]; // own transactions
  sharedTransactions: Transaction[]; // other members' rows visible through sharing
  historyFrom: string | null; // earliest date loaded; null = everything
  manualEntries: ManualEntry[];
  monthSettings: MonthCategorySetting[];
  budget: BudgetSettings | null;
  imports: ImportRecord[];
  rules: MerchantRule[];
  accounts: Account[];
  fxRates: FxRate[];
  goals: Goal[];
  contributions: GoalContribution[];
  trips: Trip[];
  tripLines: TripBudgetLine[];
  recurring: RecurringItem[];
  liabilities: Liability[];
  liabilityPayments: LiabilityPayment[];
  assets: Asset[];
  snapshots: NetWorthSnapshot[];
  households: Household[];
  members: HouseholdMember[];
  invitations: HouseholdInvitation[];
  pendingInvitations: PendingInvitation[];
  sharing: SharingSettings[];
  sharedExpenses: SharedExpense[];
  splits: ExpenseSplit[];
  settlements: Settlement[];
  reviews: WeeklyReview[];
  challenges: Challenge[];
  unlocks: { key: string; unlocked_at: string }[];
  notificationStates: NotificationState[];
}

export async function loadAll(opts: { allHistory?: boolean } = {}): Promise<LoadedData> {
  const sb = supabaseBrowser();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) throw new DataError('Your session has expired. Please sign in again.', 'auth');
  const userId = auth.user.id;
  const setup = await sb.rpc('ensure_user_setup');
  if (setup.error) fail(setup.error);

  const profileRes = await sb.from('profiles').select(PROFILE_COLUMNS).eq('user_id', userId).single();
  if (profileRes.error) fail(profileRes.error);
  const profile = profileRes.data as unknown as Profile;
  const today = todayIn(profile.time_zone);
  const historyFrom = opts.allHistory ? null : monthStart(addMonths(monthOf(today), -(HISTORY_MONTHS - 1)));

  const [
    cats,
    txns,
    manual,
    settings,
    budgetRes,
    imports,
    rules,
    accounts,
    fxRates,
    goals,
    contributions,
    trips,
    tripLines,
    recurring,
    liabilities,
    liabilityPayments,
    assets,
    snapshots,
    households,
    members,
    invitations,
    pending,
    sharing,
    sharedExpenses,
    splits,
    settlements,
    reviews,
    challenges,
    unlocks,
    notificationStates,
  ] = await Promise.all([
    selectAll<Category>('categories', CATEGORY_COLUMNS, 'sort_order'),
    selectAll<Transaction>('transactions', TXN_COLUMNS, 'txn_date', historyFrom ? { column: 'txn_date', from: historyFrom } : undefined),
    selectAll<ManualEntry>('manual_entries', 'id,month,category_id,amount,note', 'month'),
    selectAll<MonthCategorySetting>('month_category_settings', 'month,category_id,target,carryover,source', 'month'),
    sb.from('budget_settings').select('available_balance,upcoming_bills,savings_set_aside,reset_date,use_history,monthly_budget,weekly_budget,daily_limit,include_recurring,include_goal_plans,warn_threshold').eq('user_id', userId).maybeSingle(),
    selectAll<ImportRecord>('imports', 'id,bank,period_start,period_end,row_count,created_at,source_type,currency', 'created_at'),
    selectAll<MerchantRule>('merchant_rules', 'id,pattern,kind,category_id', 'pattern'),
    selectAll<Account>('accounts', 'id,name,kind,institution,currency,archived', 'name'),
    selectAll<FxRate>('fx_rates', 'base,quote,rate_date,rate,source', 'rate_date'),
    selectAll<Goal>('goals', '*', 'created_at'),
    selectAll<GoalContribution>('goal_contributions', '*', 'contributed_on'),
    selectAll<Trip>('trips', '*', 'start_date'),
    selectAll<TripBudgetLine>('trip_budget_lines', '*', 'sort_order'),
    selectAll<RecurringItem>('recurring_items', '*', 'next_due'),
    selectAll<Liability>('liabilities', '*', 'created_at'),
    selectAll<LiabilityPayment>('liability_payments', '*', 'paid_on'),
    selectAll<Asset>('assets', '*', 'created_at'),
    selectAll<NetWorthSnapshot>('net_worth_snapshots', 'snapshot_date,currency,assets,liabilities', 'snapshot_date'),
    selectAll<Household>('households', 'id,name,kind,created_by,created_at', 'created_at'),
    selectAll<HouseholdMember>('household_members', 'household_id,user_id,role,display_name,joined_at', 'joined_at'),
    selectAll<HouseholdInvitation>('household_invitations', 'id,household_id,email,role,invited_by,status,expires_at,created_at', 'created_at'),
    sb.rpc('my_pending_invitations'),
    selectAll<SharingSettings>('sharing_settings', 'household_id,user_id,share_scope,category_ids,share_income,share_goals,share_budget', 'updated_at'),
    selectAll<SharedExpense>('shared_expenses', '*', 'expense_date'),
    selectAll<ExpenseSplit>('expense_splits', 'shared_expense_id,user_id,share,percent', 'shared_expense_id'),
    selectAll<Settlement>('settlements', '*', 'settled_on'),
    selectAll<WeeklyReview>('weekly_reviews', 'week_start,completed_at,mood,note', 'week_start'),
    selectAll<Challenge>('challenges', '*', 'start_date'),
    selectAll<{ key: string; unlocked_at: string }>('achievement_unlocks', 'key,unlocked_at', 'unlocked_at'),
    selectAll<NotificationState>('notification_states', 'key,read_at,dismissed_at', 'key'),
  ]);
  if (budgetRes.error) fail(budgetRes.error);
  if (pending.error) fail(pending.error);

  const mine = (r: { user_id?: string | null }) => !r.user_id || r.user_id === userId;
  return {
    userId,
    userEmail: auth.user.email ?? null,
    emailConfirmed: !!auth.user.email_confirmed_at,
    profile,
    categories: cats.filter(mine),
    sharedCategories: cats.filter((c) => !mine(c)),
    transactions: txns.filter(mine),
    sharedTransactions: txns.filter((t) => !mine(t)),
    historyFrom,
    manualEntries: manual,
    monthSettings: settings,
    budget: budgetRes.data ? fromDb<BudgetSettings>('budget_settings', budgetRes.data as Row) : null,
    imports: imports.reverse(),
    rules,
    accounts,
    fxRates,
    goals,
    contributions,
    trips,
    tripLines,
    recurring,
    liabilities,
    liabilityPayments,
    assets,
    snapshots,
    households,
    members,
    invitations,
    pendingInvitations: (pending.data ?? []) as PendingInvitation[],
    sharing,
    sharedExpenses,
    splits: splits.map((s) => ({ ...s, percent: s.percent == null ? null : Number(s.percent) })),
    settlements,
    reviews,
    challenges,
    unlocks,
    notificationStates,
  };
}

// ---------------------------------------------------------------------------------------------
// Profile and settings
// ---------------------------------------------------------------------------------------------

export async function updateProfile(patch: Partial<Profile>): Promise<void> {
  const { user_id: _ignore, ...rest } = patch as Partial<Profile> & { user_id?: string };
  void _ignore;
  await updateRow('profiles', { user_id: await uid() }, rest as Row);
}

export async function saveBudget(b: BudgetSettings): Promise<void> {
  const sb = supabaseBrowser();
  const { error } = await sb.from('budget_settings').upsert(toDb('budget_settings', { user_id: await uid(), ...b }), { onConflict: 'user_id' });
  if (error) fail(error, error.code === '22023' ? 'The reset date must be after today.' : undefined);
}

export async function setUseHistory(on: boolean): Promise<void> {
  const { error } = await supabaseBrowser().from('budget_settings').upsert({ user_id: await uid(), use_history: on }, { onConflict: 'user_id' });
  if (error) fail(error);
}

// ---------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------

export async function updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'color' | 'icon' | 'covered_by_bills' | 'default_target' | 'archived' | 'sort_order' | 'parent_id'>>): Promise<void> {
  try {
    await updateRow('categories', { id }, patch as Row);
  } catch (e) {
    if (e instanceof DataError && e.code === '23505') throw new DataError('A category with that name already exists here.', e.code);
    throw e;
  }
}

export async function createCategory(c: { name: string; color: string; icon: string | null; parent_id: string | null; kind: Category['kind']; sort_order: number }): Promise<Category> {
  try {
    return await insertRow<Category>('categories', { ...c, covered_by_bills: false });
  } catch (e) {
    if (e instanceof DataError && e.code === '23505') throw new DataError('A category with that name already exists here.', e.code);
    throw e;
  }
}

export async function deleteCategory(id: string): Promise<void> {
  try {
    await deleteRow('categories', { id });
  } catch (e) {
    if (e instanceof DataError && e.code === '23503') {
      throw new DataError('This category is used by saved transactions or totals. Archive it instead, or move those items first.', e.code);
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Month settings, manual totals (unchanged behaviour)
// ---------------------------------------------------------------------------------------------

export async function upsertMonthSetting(month: string, categoryId: string, patch: { target?: Cents | null; carryover?: Cents | null; source?: SpendSource | null }, current?: MonthCategorySetting): Promise<void> {
  const merged = { target: current?.target ?? null, carryover: current?.carryover ?? null, source: current?.source ?? null, ...patch };
  await upsertRow('month_category_settings', { month: monthStart(month), category_id: categoryId, ...merged }, 'user_id,month,category_id');
}

export async function saveManualEntry(entry: { id?: string; month: string; category_id: string; amount: Cents; note: string | null }): Promise<void> {
  const sb = supabaseBrowser();
  const row = { month: monthStart(entry.month), category_id: entry.category_id, amount: fromCents(entry.amount), note: entry.note };
  const { error } = entry.id ? await sb.from('manual_entries').update(row).eq('id', entry.id) : await sb.from('manual_entries').insert(row);
  if (error) fail(error, error.code === '23505' ? 'There is already a manual total for that month and category. Edit the existing entry instead.' : undefined);
}

export async function deleteManualEntry(id: string): Promise<void> {
  await deleteRow('manual_entries', { id });
}

// ---------------------------------------------------------------------------------------------
// Imports and transactions
// ---------------------------------------------------------------------------------------------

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
    fail(error, error.code === '23505' ? 'This statement has already been saved. Delete the earlier import under Settings → Data if you want to import it again.' : undefined);
  }
  return data as string;
}

export async function addMerchantRules(rules: { pattern: string; kind: TxnKind; category_id: string | null }[]): Promise<void> {
  if (!rules.length) return;
  const { error } = await supabaseBrowser().from('merchant_rules').upsert(rules, { ignoreDuplicates: true });
  if (error && error.code !== '23505') fail(error);
}

// ---------------------------------------------------------------------------------------------
// Shop names learned from receipt corrections (merchant_aliases, owner-only RLS)
// ---------------------------------------------------------------------------------------------

/** The table is added by migration 20261214000100; until it is applied, learning is just off. */
const missingTable = (code?: string) => code === '42P01' || code === 'PGRST205' || code === 'PGRST204';

/** What this user taught the scanner before. Empty (not an error) when the feature isn't set up yet. */
export async function loadMerchantAliases(): Promise<LearnedAlias[]> {
  const { data, error } = await supabaseBrowser().from('merchant_aliases').select('kind,key,name').order('updated_at', { ascending: false }).limit(500);
  if (error) {
    if (missingTable(error.code)) return [];
    fail(error);
  }
  return (data ?? []) as LearnedAlias[];
}

/**
 * Remember that this tax number / shop-name line means `name` for this user. Returns false when
 * the table isn't there yet (the receipt itself is saved either way).
 */
export async function rememberMerchantAliases(aliases: LearnedAlias[]): Promise<boolean> {
  const valid = aliases.filter((a) => a.key.length >= 3 && a.key.length <= 60 && a.name.trim());
  if (!valid.length) return true;
  const user = await uid();
  const rows = valid.map((a) => ({ user_id: user, kind: a.kind, key: a.key, name: a.name.trim().slice(0, 120) }));
  const { error } = await supabaseBrowser().from('merchant_aliases').upsert(rows, { onConflict: 'user_id,kind,key' });
  if (error) {
    if (missingTable(error.code)) return false;
    fail(error);
  }
  return true;
}

export async function deleteMerchantRule(id: string): Promise<void> {
  await deleteRow('merchant_rules', { id });
}

export type TxnPatch = Partial<
  Pick<Transaction, 'kind' | 'category_id' | 'needs_review' | 'note' | 'description' | 'merchant' | 'txn_date' | 'amount' | 'direction' | 'currency' | 'payment_method' | 'account_id' | 'trip_id' | 'household_id'>
>;

export async function updateTransaction(id: string, patch: TxnPatch): Promise<void> {
  const row: Row = { ...patch };
  if (row.kind === 'transfer') row.category_id = null;
  await updateRow('transactions', { id }, row);
}

/** A transaction typed in by hand (Quick add). */
export async function createTransaction(t: {
  txn_date: string;
  description: string;
  merchant: string | null;
  amount: Cents;
  currency: string;
  kind: TxnKind;
  category_id: string | null;
  note: string | null;
  payment_method: string | null;
  account_id: string | null;
  trip_id: string | null;
  household_id: string | null;
}): Promise<Transaction> {
  const direction = t.kind === 'income' || t.kind === 'refund' ? 'credit' : 'debit';
  return insertRow<Transaction>('transactions', { ...t, direction, source: 'manual', needs_review: false, category_id: t.kind === 'transfer' ? null : t.category_id });
}

export async function deleteTransaction(id: string): Promise<void> {
  await deleteRow('transactions', { id });
}

export async function deleteImport(id: string): Promise<void> {
  await deleteRow('imports', { id });
}

export async function clearAllData(): Promise<void> {
  await rpc('clear_my_financial_data');
}

// ---------------------------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------------------------

export interface ReceiptPayload {
  txn_date: string;
  merchant: string;
  description: string;
  amount: Cents;
  currency: string;
  kind: 'expense' | 'refund';
  category_id: string | null;
  payment_method: string | null;
  /** Payment as printed on the receipt ("NETS QR", "Visa"), stored on the receipt row only. */
  receipt_payment?: string | null;
  note: string | null;
  trip_id: string | null;
  household_id: string | null;
  subtotal: Cents | null;
  tax: Cents | null;
  discount: Cents | null;
  ocr_confidence: number | null;
  image_path: string | null;
  items: { name: string; quantity: number; unit_price: Cents | null; amount: Cents; line_type: 'item' | 'discount' | 'tax' | 'service' | 'other'; category_id: string | null }[];
}

export async function saveReceipt(p: ReceiptPayload): Promise<string> {
  const d = (c: Cents | null) => (c == null ? null : fromCents(c));
  return rpc<string>('save_receipt', {
    payload: {
      transaction: {
        txn_date: p.txn_date,
        description: p.description,
        amount: d(p.amount),
        direction: p.kind === 'refund' ? 'credit' : 'debit',
        kind: p.kind,
        category_id: p.category_id,
        note: p.note,
        merchant: p.merchant,
        currency: p.currency,
        confidence: p.ocr_confidence,
        payment_method: p.payment_method,
        trip_id: p.trip_id,
        household_id: p.household_id,
      },
      ...receiptMeta(p),
    },
  });
}

function receiptMeta(p: ReceiptPayload) {
  const d = (c: Cents | null) => (c == null ? null : fromCents(c));
  return {
    receipt: {
      merchant: p.merchant,
      purchase_date: p.txn_date,
      currency: p.currency,
      subtotal: d(p.subtotal),
      tax: d(p.tax),
      discount: d(p.discount),
      total: d(p.amount),
      payment_method: p.receipt_payment || paymentMethodLabel(p.payment_method),
      ocr_confidence: p.ocr_confidence,
      image_path: p.image_path,
    },
    items: p.items.map((i) => ({ ...i, unit_price: d(i.unit_price), amount: d(i.amount) })),
  };
}

/** Attach a scanned receipt to a transaction that already exists (e.g. imported from a statement). */
export async function attachReceipt(transactionId: string, p: ReceiptPayload): Promise<string> {
  try {
    return await rpc<string>('attach_receipt', { p_transaction_id: transactionId, payload: receiptMeta(p) });
  } catch (e) {
    if (e instanceof DataError && e.code === '23505') throw new DataError('That transaction already has a receipt. Save this one as a new transaction instead.', e.code);
    if (e instanceof DataError && e.code === 'P0002') throw new DataError('That transaction no longer exists. Save this receipt as a new transaction instead.', e.code);
    throw e;
  }
}

/** Remove one stored receipt image (e.g. when saving the receipt failed after the upload). */
export async function removeReceiptImage(path: string): Promise<void> {
  await supabaseBrowser().storage.from('receipts').remove([path]);
}

/** Upload a receipt image to the private bucket (only when the user chose to keep originals). */
export async function uploadReceiptImage(blob: Blob): Promise<string> {
  const path = `${await uid()}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabaseBrowser().storage.from('receipts').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new DataError('The receipt image could not be stored. The receipt itself can still be saved without it.');
  return path;
}

export async function receiptImageUrl(path: string): Promise<string | null> {
  const { data, error } = await supabaseBrowser().storage.from('receipts').createSignedUrl(path, 60);
  if (error) return null;
  return data.signedUrl;
}

/** Remove every stored receipt image (used before deleting the account). */
export async function deleteAllReceiptImages(): Promise<void> {
  const sb = supabaseBrowser();
  const folder = await uid();
  for (;;) {
    const { data, error } = await sb.storage.from('receipts').list(folder, { limit: 100 });
    if (error || !data || data.length === 0) return;
    const { error: rmErr } = await sb.storage.from('receipts').remove(data.map((f) => `${folder}/${f.name}`));
    if (rmErr) throw new DataError('Stored receipt images could not be removed. Try again.');
    if (data.length < 100) return;
  }
}

/**
 * Everything the signed-in user owns, straight from the database (full history, amounts in their
 * stored decimal form). Other members' rows are never included, except settlements and splits that
 * name this user. Used only to build a download in the browser.
 */
export const EXPORT_TABLES: { table: string; label: string; filter: 'user_id' | 'trips' | 'settlements' | 'shared' }[] = [
  { table: 'profiles', label: 'Profile', filter: 'user_id' },
  { table: 'categories', label: 'Categories', filter: 'user_id' },
  { table: 'transactions', label: 'Transactions', filter: 'user_id' },
  { table: 'receipts', label: 'Receipts', filter: 'user_id' },
  { table: 'transaction_items', label: 'Receipt items', filter: 'user_id' },
  { table: 'manual_entries', label: 'Monthly totals', filter: 'user_id' },
  { table: 'month_category_settings', label: 'Category targets', filter: 'user_id' },
  { table: 'budget_settings', label: 'Budget settings', filter: 'user_id' },
  { table: 'goals', label: 'Goals', filter: 'user_id' },
  { table: 'goal_contributions', label: 'Goal contributions', filter: 'user_id' },
  { table: 'trips', label: 'Trips', filter: 'user_id' },
  { table: 'trip_budget_lines', label: 'Trip budget lines', filter: 'trips' },
  { table: 'recurring_items', label: 'Bills & income', filter: 'user_id' },
  { table: 'liabilities', label: 'Debts', filter: 'user_id' },
  { table: 'liability_payments', label: 'Debt payments', filter: 'user_id' },
  { table: 'assets', label: 'Assets', filter: 'user_id' },
  { table: 'net_worth_snapshots', label: 'Net worth history', filter: 'user_id' },
  { table: 'accounts', label: 'Accounts', filter: 'user_id' },
  { table: 'imports', label: 'Imports', filter: 'user_id' },
  { table: 'merchant_rules', label: 'Merchant rules', filter: 'user_id' },
  { table: 'fx_rates', label: 'Exchange rates', filter: 'user_id' },
  { table: 'household_members', label: 'Shared spaces', filter: 'user_id' },
  { table: 'sharing_settings', label: 'Sharing settings', filter: 'user_id' },
  { table: 'shared_expenses', label: 'Shared expenses', filter: 'shared' },
  { table: 'expense_splits', label: 'Expense splits', filter: 'user_id' },
  { table: 'settlements', label: 'Settlements', filter: 'settlements' },
  { table: 'challenges', label: 'Challenges', filter: 'user_id' },
  { table: 'weekly_reviews', label: 'Weekly reviews', filter: 'user_id' },
  { table: 'achievement_unlocks', label: 'Badges', filter: 'user_id' },
];

export async function exportMyData(onProgress?: (done: number, total: number) => void): Promise<{ table: string; label: string; rows: Row[] }[]> {
  const sb = supabaseBrowser();
  const me = await uid();
  const out: { table: string; label: string; rows: Row[] }[] = [];
  let tripIds: string[] = [];
  for (const [i, t] of EXPORT_TABLES.entries()) {
    onProgress?.(i, EXPORT_TABLES.length);
    const rows: Row[] = [];
    if (t.filter === 'trips' && tripIds.length === 0) {
      out.push({ ...t, rows });
      continue;
    }
    for (let from = 0; ; from += PAGE) {
      let q = sb.from(t.table).select('*');
      if (t.filter === 'user_id') q = q.eq('user_id', me);
      else if (t.filter === 'trips') q = q.in('trip_id', tripIds);
      else if (t.filter === 'settlements') q = q.or(`from_user.eq.${me},to_user.eq.${me}`);
      else q = q.or(`paid_by.eq.${me},created_by.eq.${me}`);
      const { data, error } = await q.range(from, from + PAGE - 1);
      if (error) fail(error);
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < PAGE) break;
    }
    if (t.table === 'trips') tripIds = rows.map((r) => String(r.id));
    out.push({ ...t, rows });
  }
  onProgress?.(EXPORT_TABLES.length, EXPORT_TABLES.length);
  return out;
}

/** Save exchange rates (fetched or typed). The same pair and date is replaced. */
export async function saveFxRates(rates: FxRate[]): Promise<void> {
  if (!rates.length) return;
  const me = await uid();
  const { error } = await supabaseBrowser()
    .from('fx_rates')
    .upsert(
      rates.map((r) => ({ user_id: me, base: r.base, quote: r.quote, rate_date: r.rate_date, rate: r.rate, source: r.source, fetched_at: new Date().toISOString() })),
      { onConflict: 'user_id,base,quote,rate_date' },
    );
  if (error) fail(error);
}

export async function deleteFxRate(r: Pick<FxRate, 'base' | 'quote' | 'rate_date'>): Promise<void> {
  await deleteRow('fx_rates', { base: r.base, quote: r.quote, rate_date: r.rate_date });
}

/** Clear stored photo references after the photos themselves were removed. */
export async function clearReceiptImagePaths(): Promise<void> {
  const { error } = await supabaseBrowser().from('receipts').update({ image_path: null }).eq('user_id', await uid()).not('image_path', 'is', null);
  if (error) fail(error);
}

/** First name given at sign-up (or by Google), kept on the auth user. Only used to pre-fill forms. */
export async function authFirstName(): Promise<string | null> {
  const { data } = await supabaseBrowser().auth.getUser();
  const meta = (data.user?.user_metadata ?? {}) as Record<string, unknown>;
  const v = [meta.first_name, meta.given_name].find((x): x is string => typeof x === 'string' && x.trim() !== '');
  return v ? v.trim().slice(0, 60) : null;
}

export async function deleteAccount(): Promise<void> {
  await deleteAllReceiptImages();
  await rpc('delete_my_account', { p_confirm: 'DELETE MY ACCOUNT' });
}

// ---------------------------------------------------------------------------------------------
// Households
// ---------------------------------------------------------------------------------------------

export async function createHousehold(name: string, kind: 'couple' | 'family', displayName: string): Promise<string> {
  return rpc<string>('create_household', { p_name: name, p_kind: kind, p_display_name: displayName });
}

/** Returns the one-time invitation token; only its hash is stored. */
export async function inviteToHousehold(householdId: string, email: string, role: string): Promise<string> {
  return rpc<string>('create_household_invitation', { p_household: householdId, p_email: email, p_role: role });
}

export interface InvitationPreview {
  invitation_id: string;
  household_name: string;
  household_kind: 'couple' | 'family';
  invited_by_name: string | null;
  role: string;
  expires_at: string;
  status: string;
  email_matches: boolean;
}

export async function previewInvitation(token: string): Promise<InvitationPreview | null> {
  const res = await rpc<InvitationPreview[]>('invitation_preview', { p_token: token });
  return res?.[0] ?? null;
}

export async function respondToInvitation(args: { token?: string; invitationId?: string; accept: boolean; displayName: string }): Promise<void> {
  await rpc('respond_to_invitation', { p_token: args.token ?? null, p_invitation_id: args.invitationId ?? null, p_accept: args.accept, p_display_name: args.displayName });
}

export async function saveSharedExpense(e: {
  id?: string;
  household_id: string;
  paid_by: string | null;
  description: string;
  amount: Cents;
  currency: string;
  expense_date: string;
  category_label: string | null;
  split_method: string;
  trip_id: string | null;
  transaction_id: string | null;
  note: string | null;
  splits: { user_id: string; share: Cents; percent: number | null }[];
}): Promise<string> {
  return rpc<string>('save_shared_expense', {
    payload: { ...e, amount: fromCents(e.amount), splits: e.splits.map((s) => ({ ...s, share: fromCents(s.share) })) },
  });
}

