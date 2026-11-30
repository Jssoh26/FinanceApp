/**
 * Duplicate protection.
 * - Statement fingerprint: SHA-256 over the statement period and every parsed row as originally read.
 *   Saved with the import under a unique constraint, so the same statement cannot be saved twice
 *   (even if the user excluded or edited different rows the second time).
 * - Row source hash: SHA-256 of (date, direction, amount, normalised description) for each saved row.
 *   Used to flag rows in a new statement that overlap rows saved from another statement. Matching is
 *   multiset-based, so legitimate repeated purchases (same merchant, same amount, same day) are kept.
 * Hashes are one-way, so they do not store descriptions in another form.
 */
import type { Cents } from './money';
import type { Direction } from './types';

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function normalizeDescription(d: string): string {
  return d.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface KeyedRow {
  txnDate: string | null;
  direction: Direction | null;
  amount: Cents | null;
  description: string;
}

export function rowKey(r: KeyedRow): string {
  return [r.txnDate ?? '?', r.direction ?? '?', r.amount ?? '?', normalizeDescription(r.description)].join('|');
}

export async function rowSourceHash(r: KeyedRow): Promise<string> {
  return sha256Hex(`row|${rowKey(r)}`);
}

export async function statementFingerprint(bank: string, periodStart: string | null, periodEnd: string | null, rows: KeyedRow[]): Promise<string> {
  return sha256Hex([`stmt|${bank}|${periodStart ?? ''}|${periodEnd ?? ''}`, ...rows.map(rowKey)].join('\n'));
}

/**
 * Given hashes of the new statement's rows (in order) and hashes already saved, return the indices
 * of new rows that may duplicate saved rows. Each saved hash can absorb only one new row.
 */
export function findOverlaps(newHashes: string[], savedHashes: string[]): Set<number> {
  const remaining = new Map<string, number>();
  for (const h of savedHashes) remaining.set(h, (remaining.get(h) ?? 0) + 1);
  const flagged = new Set<number>();
  newHashes.forEach((h, i) => {
    const n = remaining.get(h) ?? 0;
    if (n > 0) {
      flagged.add(i);
      remaining.set(h, n - 1);
    }
  });
  return flagged;
}
