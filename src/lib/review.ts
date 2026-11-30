/**
 * Turns parsed statement rows into editable review rows and, after the user confirms, into the
 * minimal payload that is saved. Raw statement lines stay in browser memory and are never saved.
 */
import { categorise, type UserRule } from './rules';
import { findOverlaps, rowSourceHash, statementFingerprint } from './dedupe';
import type { ParseResult, RowIssue } from './parser/ocbc';
import { validateBalances } from './parser/ocbc';
import type { Cents } from './money';
import type { Category, Direction, TxnKind } from './types';

export interface ReviewRow {
  index: number;
  type: string;
  rawText: string; // original wrapped lines, shown in the preview only
  txnDate: string; // editable, '' if unreadable
  description: string;
  debit: Cents | null;
  credit: Cents | null;
  balance: Cents | null; // printed balance, read-only
  kind: TxnKind;
  categoryId: string | null;
  needsReview: boolean;
  reason: string;
  include: boolean;
  note: string;
  parserIssues: RowIssue[];
  possibleDuplicate: boolean;
  sourceHash: string;
  remember: boolean;
}

export interface ReviewState {
  bank: string;
  periodStart: string | null;
  periodEnd: string | null;
  openingBalance: Cents | null;
  fingerprint: string;
  warnings: string[];
  rows: ReviewRow[];
}

function directionOf(debit: Cents | null, credit: Cents | null): Direction | null {
  if (debit != null && credit == null) return 'debit';
  if (credit != null && debit == null) return 'credit';
  return null;
}

export async function buildReview(
  parsed: ParseResult,
  categories: Category[],
  userRules: UserRule[],
  savedHashes: string[],
): Promise<ReviewState> {
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
  const keyed = parsed.rows.map((r) => {
    const direction = directionOf(r.debit, r.credit);
    return { txnDate: r.txnDate, direction, amount: r.debit ?? r.credit, description: r.description };
  });
  const hashes = await Promise.all(keyed.map((k) => rowSourceHash(k)));
  const overlaps = findOverlaps(hashes, savedHashes);
  const fingerprint = await statementFingerprint(parsed.bank, parsed.periodStart, parsed.periodEnd, keyed);

  const rows: ReviewRow[] = parsed.rows.map((r, i) => {
    const direction = keyed[i].direction ?? 'debit';
    const rule = categorise({ type: r.type, description: r.description, direction }, userRules);
    const unreadable = r.issues.some((x) => x !== 'balance_mismatch');
    return {
      index: i,
      type: r.type,
      rawText: r.rawLines.join('\n'),
      txnDate: r.txnDate ?? '',
      description: r.description,
      debit: r.debit,
      credit: r.credit,
      balance: r.balance,
      kind: rule.kind,
      categoryId: rule.category ? (byName.get(rule.category.toLowerCase()) ?? null) : null,
      needsReview: rule.needsReview,
      reason: rule.reason,
      include: !unreadable && !overlaps.has(i),
      note: '',
      parserIssues: r.issues,
      possibleDuplicate: overlaps.has(i),
      sourceHash: hashes[i],
      remember: false,
    };
  });

  return {
    bank: parsed.bank,
    periodStart: parsed.periodStart,
    periodEnd: parsed.periodEnd,
    openingBalance: parsed.openingBalance,
    fingerprint,
    warnings: parsed.warnings,
    rows,
  };
}

/** Live running-balance check over the (possibly edited) amounts. Index → mismatch. */
export function balanceMismatches(state: ReviewState): Set<number> {
  const ok = validateBalances(
    state.rows.map((r) => ({ debit: r.debit, credit: r.credit, balance: r.balance })),
    state.openingBalance,
  );
  return new Set(ok.flatMap((v, i) => (v ? [] : [i])));
}

export interface SaveTxn {
  txn_date: string;
  description: string;
  amount: number; // dollars, 2dp (Postgres numeric)
  direction: Direction;
  kind: TxnKind;
  category_id: string | null;
  needs_review: boolean;
  note: string | null;
  source_hash: string;
}

export interface SavePayload {
  bank: string;
  fingerprint: string;
  period_start: string | null;
  period_end: string | null;
  transactions: SaveTxn[];
}

export interface RowError {
  index: number;
  message: string;
}

export function rowErrors(r: ReviewRow): string[] {
  const errs: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.txnDate)) errs.push('Enter a valid date');
  const dir = directionOf(r.debit, r.credit);
  if (dir == null) errs.push(r.debit == null && r.credit == null ? 'Enter a debit or credit amount' : 'Use either debit or credit, not both');
  if ((r.debit ?? 0) < 0 || (r.credit ?? 0) < 0) errs.push('Amounts must be positive');
  if ((r.debit ?? r.credit ?? 0) === 0 && dir) errs.push('Amount cannot be zero');
  if ((r.kind === 'expense' || r.kind === 'refund') && !r.categoryId) errs.push('Choose a category');
  if (!r.description.trim()) errs.push('Enter a description');
  return errs;
}

export function buildSavePayload(state: ReviewState): { payload: SavePayload; errors: RowError[] } {
  const errors: RowError[] = [];
  const transactions: SaveTxn[] = [];
  for (const r of state.rows) {
    if (!r.include) continue;
    const errs = rowErrors(r);
    if (errs.length) {
      errors.push(...errs.map((message) => ({ index: r.index, message })));
      continue;
    }
    const direction = directionOf(r.debit, r.credit)!;
    const cents = (r.debit ?? r.credit)!;
    transactions.push({
      txn_date: r.txnDate,
      description: r.description.trim().slice(0, 300),
      amount: cents / 100,
      direction,
      kind: r.kind,
      category_id: r.kind === 'expense' || r.kind === 'refund' ? r.categoryId : null,
      needs_review: r.needsReview,
      note: r.note.trim() ? r.note.trim().slice(0, 500) : null,
      source_hash: r.sourceHash,
    });
  }
  return {
    payload: {
      bank: state.bank,
      fingerprint: state.fingerprint,
      period_start: state.periodStart,
      period_end: state.periodEnd,
      transactions,
    },
    errors,
  };
}
