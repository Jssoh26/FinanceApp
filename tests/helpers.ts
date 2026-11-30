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
  }));
}

export function catId(name: string) {
  return `cat-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`;
}
