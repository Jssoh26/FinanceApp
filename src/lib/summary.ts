/**
 * Single source of truth for "how much was spent". The dashboard, the history suggestions and the
 * Excel export all call these functions, so their totals always agree.
 *
 * Rules:
 * - expense rows add to their category; refund rows are deducted from their category;
 *   income and transfer rows never count as spending.
 * - A manual entry is a monthly category total. When a month+category has both a manual total and
 *   imported rows, only one source counts: the user's choice, or "imported" until they choose.
 */
import { monthOf } from './dates';
import type { Cents } from './money';
import type { Category, ManualEntry, MonthCategorySetting, SpendSource, Transaction } from './types';

export const UNCATEGORISED_ID = '__uncategorised__';

export interface FinanceData {
  categories: Category[];
  transactions: Transaction[];
  manualEntries: ManualEntry[];
  monthSettings: MonthCategorySetting[];
}

export interface CategorySpend {
  categoryId: string;
  imported: Cents; // net of refunds
  manual: Cents | null;
  hasImported: boolean;
  hasManual: boolean;
  overlap: boolean;
  unresolved: boolean; // overlap without an explicit user choice
  source: SpendSource | null; // which source is counted
  spent: Cents;
  importedTxnCount: number;
  manualNote: string | null;
}

function key(month: string, categoryId: string) {
  return `${month}|${categoryId}`;
}

export function settingsIndex(settings: MonthCategorySetting[]): Map<string, MonthCategorySetting> {
  return new Map(settings.map((s) => [key(s.month, s.category_id), s]));
}

/** Per-category spend for one month. */
export function categorySpendForMonth(month: string, data: FinanceData): Map<string, CategorySpend> {
  const out = new Map<string, CategorySpend>();
  const settings = settingsIndex(data.monthSettings);
  const get = (categoryId: string): CategorySpend => {
    let c = out.get(categoryId);
    if (!c) {
      c = {
        categoryId,
        imported: 0,
        manual: null,
        hasImported: false,
        hasManual: false,
        overlap: false,
        unresolved: false,
        source: null,
        spent: 0,
        importedTxnCount: 0,
        manualNote: null,
      };
      out.set(categoryId, c);
    }
    return c;
  };

  for (const t of data.transactions) {
    if (monthOf(t.txn_date) !== month) continue;
    if (t.kind !== 'expense' && t.kind !== 'refund') continue;
    const c = get(t.category_id ?? UNCATEGORISED_ID);
    c.hasImported = true;
    c.importedTxnCount += 1;
    c.imported += t.kind === 'expense' ? t.amount : -t.amount;
  }
  for (const m of data.manualEntries) {
    if (m.month !== month) continue;
    const c = get(m.category_id);
    c.hasManual = true;
    c.manual = (c.manual ?? 0) + m.amount;
    c.manualNote = m.note;
  }
  for (const c of out.values()) {
    if (c.hasImported && c.hasManual) {
      c.overlap = true;
      const chosen = settings.get(key(month, c.categoryId))?.source ?? null;
      c.unresolved = chosen == null;
      c.source = chosen ?? 'imported';
    } else {
      c.source = c.hasManual ? 'manual' : 'imported';
    }
    c.spent = c.source === 'manual' ? (c.manual ?? 0) : c.imported;
  }
  return out;
}

/** Whether a saved transaction is counted in the month's totals (used for the Transactions sheet). */
export function isTransactionCounted(t: Transaction, spend: Map<string, CategorySpend>): { counted: boolean; why: string } {
  if (t.kind === 'income') return { counted: false, why: 'Income' };
  if (t.kind === 'transfer') return { counted: false, why: 'Transfer (excluded)' };
  const c = spend.get(t.category_id ?? UNCATEGORISED_ID);
  if (c && c.source === 'manual') return { counted: false, why: 'Manual total used for this category' };
  return { counted: true, why: t.kind === 'refund' ? 'Refund (deducted)' : 'Counted' };
}

export interface CategoryRow extends CategorySpend {
  name: string;
  color: string;
  target: Cents | null;
  carryover: Cents | null;
  overUnder: Cents | null; // target − spent; positive = under budget
  coveredByBills: boolean;
}

export interface MonthSummary {
  month: string;
  rows: CategoryRow[];
  totalSpent: Cents;
  totalIncome: Cents;
  totalTransfers: Cents;
  totalRefunds: Cents;
  net: Cents; // income − spending
  overlaps: CategoryRow[];
  needsReviewCount: number;
}

export function computeMonthSummary(month: string, data: FinanceData): MonthSummary {
  const spend = categorySpendForMonth(month, data);
  const settings = settingsIndex(data.monthSettings);
  const cats = [...data.categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const rows: CategoryRow[] = cats.map((cat) => {
    const s = spend.get(cat.id) ?? {
      categoryId: cat.id,
      imported: 0,
      manual: null,
      hasImported: false,
      hasManual: false,
      overlap: false,
      unresolved: false,
      source: null,
      spent: 0,
      importedTxnCount: 0,
      manualNote: null,
    };
    const ms = settings.get(key(month, cat.id));
    const target = ms?.target ?? cat.default_target ?? null;
    return {
      ...s,
      name: cat.name,
      color: cat.color,
      target,
      carryover: ms?.carryover ?? null,
      overUnder: target == null ? null : target - s.spent,
      coveredByBills: cat.covered_by_bills,
    };
  });
  const uncategorised = spend.get(UNCATEGORISED_ID);
  if (uncategorised) {
    rows.push({ ...uncategorised, name: 'Uncategorised', color: '#D9D9D9', target: null, carryover: null, overUnder: null, coveredByBills: false });
  }

  const inMonth = data.transactions.filter((t) => monthOf(t.txn_date) === month);
  const sum = (kind: Transaction['kind']) => inMonth.filter((t) => t.kind === kind).reduce((n, t) => n + t.amount, 0);
  const totalSpent = rows.reduce((n, r) => n + r.spent, 0);
  const totalIncome = sum('income');
  return {
    month,
    rows,
    totalSpent,
    totalIncome,
    totalTransfers: sum('transfer'),
    totalRefunds: sum('refund'),
    net: totalIncome - totalSpent,
    overlaps: rows.filter((r) => r.overlap),
    needsReviewCount: inMonth.filter((t) => t.needs_review).length,
  };
}

/** Months (YYYY-MM) that have any saved data, newest first. */
export function monthsWithData(data: FinanceData): string[] {
  const set = new Set<string>();
  data.transactions.forEach((t) => set.add(monthOf(t.txn_date)));
  data.manualEntries.forEach((m) => set.add(m.month));
  return [...set].sort().reverse();
}
