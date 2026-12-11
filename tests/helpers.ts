import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPdfPages, type PdfJsLike } from '@/lib/parser/extract';
import type { Category } from '@/lib/types';
import { DEFAULT_CATEGORIES } from '@/lib/categories';

export function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(path.resolve(__dirname, '..', 'fixtures', name)));
}

export async function fixturePages(name: string) {
  return extractPdfPages(pdfjs as unknown as PdfJsLike, fixtureBytes(name));
}

export const pdfjsNode = pdfjs as unknown as PdfJsLike;

/** Default categories with stable fake ids "cat-food", "cat-transport", ... */
export function testCategories(): Category[] {
  return DEFAULT_CATEGORIES.map((c, i) => ({
    id: `cat-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
    name: c.name,
    color: c.color,
    sort_order: i,
    covered_by_bills: !!c.covered_by_bills,
    default_target: null,
    icon: null,
    parent_id: null,
    kind: 'expense' as const,
    system_key: null,
    archived: false,
  }));
}

export function catId(name: string) {
  return `cat-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
}

/** Fields added to Transaction after the first release, with neutral defaults for tests. */
export const TXN_DEFAULTS = {
  user_id: 'u1',
  merchant: null,
  currency: 'SGD',
  original_amount: null,
  original_currency: null,
  reference: null,
  source: 'statement' as const,
  confidence: null,
  payment_method: null,
  account_id: null,
  trip_id: null,
  household_id: null,
  created_at: '2026-01-01T00:00:00Z',
};

export const BUDGET_DEFAULTS = {
  monthly_budget: null,
  weekly_budget: null,
  daily_limit: null,
  include_recurring: false,
  include_goal_plans: false,
  warn_threshold: 80,
};
