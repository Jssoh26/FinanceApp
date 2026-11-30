import type { Cents } from './money';

export type TxnKind = 'expense' | 'income' | 'transfer' | 'refund';
export type Direction = 'debit' | 'credit';
export type SpendSource = 'imported' | 'manual';

export const TXN_KINDS: TxnKind[] = ['expense', 'income', 'transfer', 'refund'];

export interface Category {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  covered_by_bills: boolean;
  default_target: Cents | null;
}

/** A saved transaction. Amount is positive cents; direction records which statement column it came from. */
export interface Transaction {
  id: string;
  import_id: string | null;
  txn_date: string;
  description: string;
  amount: Cents;
  direction: Direction;
  kind: TxnKind;
  category_id: string | null;
  needs_review: boolean;
  note: string | null;
}

export interface ManualEntry {
  id: string;
  month: string; // YYYY-MM
  category_id: string;
  amount: Cents;
  note: string | null;
}

export interface MonthCategorySetting {
  month: string; // YYYY-MM
  category_id: string;
  target: Cents | null;
  carryover: Cents | null;
  source: SpendSource | null;
}

export interface BudgetSettings {
  available_balance: Cents;
  upcoming_bills: Cents;
  savings_set_aside: Cents;
  reset_date: string | null;
  use_history: boolean;
}

export interface ImportRecord {
  id: string;
  bank: string;
  period_start: string | null;
  period_end: string | null;
  row_count: number;
  created_at: string;
}

export interface MerchantRule {
  id: string;
  pattern: string;
  kind: TxnKind;
  category_id: string | null;
}
