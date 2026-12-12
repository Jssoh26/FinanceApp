/**
 * CSV / Excel transaction import. Files are read in the browser; nothing is uploaded.
 *
 * 1. `readDelimited` / `readXlsx` turn the file into a grid of strings.
 * 2. `detectTable` finds the header row and proposes a column mapping.
 * 3. The user can change the mapping on the import screen.
 * 4. `tableToStatement` produces the same ParseResult the PDF parsers do, so the review flow is shared.
 *
 * This module never logs anything.
 */
import { guessMerchant } from '../merchant';
import { StatementError, type ParsedRow, type ParseResult, type RowIssue } from './ocbc';
import { dateParts, detectDateOrder, parseMoneyToken, resolveToken, ZERO_DECIMAL, type DateOrder } from './generic';

export type Grid = string[][];

export const MAX_ROWS = 20000;

/** Parse delimited text (RFC 4180 quoting). Delimiter is detected from the first lines. */
export function readDelimited(text: string, delimiter?: string): Grid {
  const src = text.replace(/^﻿/, '');
  const delim = delimiter ?? detectDelimiter(src);
  const rows: Grid = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
      if (rows.length > MAX_ROWS) break;
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => splitCount(l, d));
    const nonZero = counts.filter((c) => c > 0);
    if (nonZero.length === 0) continue;
    // Prefer the delimiter that gives the same (high) count on most lines.
    const mode = [...nonZero].sort((a, b) => nonZero.filter((x) => x === b).length - nonZero.filter((x) => x === a).length)[0];
    const score = nonZero.filter((c) => c === mode).length * mode;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function splitCount(line: string, d: string): number {
  let n = 0;
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === d && !q) n++;
  }
  return n;
}

/** Read the first worksheet of an .xlsx file into a grid of strings (dates become ISO). */
export async function readXlsx(bytes: ArrayBuffer): Promise<Grid> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) return [];
  const grid: Grid = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    if (grid.length > MAX_ROWS) return;
    const out: string[] = [];
    const n = r.cellCount;
    for (let c = 1; c <= n; c++) out.push(cellText(r.getCell(c).value));
    if (out.some((x) => x !== '')) grid.push(out);
  });
  return grid;
}

function cellText(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return Number.isInteger(v * 100) ? v.toFixed(2) : String(v);
  if (typeof v === 'object') {
    const o = v as { result?: unknown; text?: string; richText?: { text: string }[] };
    if (o.result !== undefined) return cellText(o.result);
    if (o.richText) return o.richText.map((t) => t.text).join('');
    if (o.text) return o.text;
  }
  return String(v).trim();
}

// ---------------------------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------------------------

export type Field = 'date' | 'valueDate' | 'description' | 'merchant' | 'debit' | 'credit' | 'amount' | 'direction' | 'balance' | 'currency' | 'reference' | 'category';

export interface Mapping {
  date: number | null;
  valueDate: number | null;
  description: number[];
  merchant: number | null;
  debit: number | null;
  credit: number | null;
  amount: number | null;
  direction: number | null; // a column holding DR/CR, Debit/Credit, In/Out
  balance: number | null;
  currency: number | null;
  reference: number | null;
  category: number | null;
}

export const FIELD_LABELS: Record<Field, string> = {
  date: 'Date',
  valueDate: 'Value / posting date',
  description: 'Description',
  merchant: 'Merchant',
  debit: 'Money out',
  credit: 'Money in',
  amount: 'Amount (signed)',
  direction: 'Debit/credit indicator',
  balance: 'Balance',
  currency: 'Currency',
  reference: 'Reference',
  category: 'Category',
};

export function classifyColumn(header: string): Field | null {
  const h = header.toLowerCase().replace(/[()[\]:_.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!h) return null;
  if (/balance/.test(h)) return 'balance';
  if (/^(?:value|posting|post|settlement|booking|effective) date/.test(h)) return 'valueDate';
  if (/date|^time|^when|^day$/.test(h)) return 'date';
  if (/^(?:dr ?\/ ?cr|cr ?\/ ?dr|debit ?\/ ?credit|credit ?\/ ?debit|type|direction|in ?\/ ?out|transaction type|txn type|d\/c)$/.test(h)) return 'direction';
  if (/withdraw|^debit|money out|paid out|^out$|outflow|spent|^expense/.test(h)) return 'debit';
  if (/deposit|^credit|money in|paid in|^in$|inflow|received|^income/.test(h)) return 'credit';
  if (/amount|^value$|^sum$|^total$|^net$/.test(h)) return 'amount';
  if (/merchant|payee|counterparty|^name$|beneficiary|^to$|^from$/.test(h)) return 'merchant';
  if (/desc|details|particulars|narrat|memo|remark|transaction$|^item$|^note/.test(h)) return 'description';
  if (/currency|^ccy$|^cur$/.test(h)) return 'currency';
  if (/ref|cheque|check no|transaction id|txn id|^id$/.test(h)) return 'reference';
  if (/category|^tag/.test(h)) return 'category';
  return null;
}

export function emptyMapping(): Mapping {
  return { date: null, valueDate: null, description: [], merchant: null, debit: null, credit: null, amount: null, direction: null, balance: null, currency: null, reference: null, category: null };
}

export function guessMapping(header: string[]): Mapping {
  const m = emptyMapping();
  header.forEach((h, i) => {
    const f = classifyColumn(h);
    if (!f) return;
    if (f === 'description') m.description.push(i);
    else if (m[f] == null) (m[f] as number | null) = i;
    else if (f === 'date' && m.valueDate == null) m.valueDate = i;
  });
  if (m.description.length === 0 && m.merchant != null) {
    m.description = [m.merchant];
    m.merchant = null;
  }
  return m;
}

export interface DetectedTable {
  headerRow: number; // -1 when the file has no header
  headers: string[];
  rows: Grid;
  mapping: Mapping;
}

/** Find the header row (bank exports often have a few lines of account details first). */
export function detectTable(grid: Grid): DetectedTable {
  for (let r = 0; r < Math.min(grid.length, 25); r++) {
    const m = guessMapping(grid[r]);
    const hasMoney = m.amount != null || m.debit != null || m.credit != null;
    if (m.date != null && hasMoney) {
      return { headerRow: r, headers: grid[r], rows: grid.slice(r + 1), mapping: m };
    }
  }
  // No header: infer from the data (first column that looks like dates, last numeric columns).
  const sample = grid.slice(0, 30);
  const width = Math.max(0, ...sample.map((r) => r.length));
  const m = emptyMapping();
  for (let c = 0; c < width; c++) {
    const vals = sample.map((r) => r[c] ?? '').filter(Boolean);
    if (vals.length === 0) continue;
    const dates = vals.filter((v) => dateParts(v.replace(/[T ]\d{1,2}:\d{2}.*$/, '')) != null).length;
    const nums = vals.filter((v) => parseMoneyToken(v, true) != null).length;
    if (m.date == null && dates / vals.length > 0.8) m.date = c;
    else if (nums / vals.length > 0.8) {
      if (m.amount == null) m.amount = c;
      else m.balance = c;
    } else if (m.description.length === 0) m.description.push(c);
  }
  const headers = Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  return { headerRow: -1, headers, rows: grid, mapping: m };
}

// ---------------------------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------------------------

export interface TableOptions {
  currency: string;
  dateOrder?: DateOrder;
  /** Card exports show charges as positive amounts. */
  docType?: 'bank' | 'card' | 'wallet';
  bank?: string;
  today?: string;
}

function cleanDateCell(v: string): string {
  return v.trim().replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s?[AP]M)?(?:Z|[+-]\d{2}:?\d{2})?$/i, '').trim();
}

const CREDIT_WORDS = /^(?:cr|credit|in|deposit|received|income|refund|\+)$/i;
const DEBIT_WORDS = /^(?:dr|debit|out|withdrawal|payment|purchase|spent|expense|-)$/i;

export function tableToStatement(table: DetectedTable, mapping: Mapping, opts: TableOptions): ParseResult {
  if (mapping.date == null) throw new StatementError('unsupported', 'Choose which column holds the date.');
  if (mapping.amount == null && mapping.debit == null && mapping.credit == null) {
    throw new StatementError('unsupported', 'Choose which column holds the amount (or the money in / money out columns).');
  }
  const zero = ZERO_DECIMAL.has(opts.currency);
  const dateCol = mapping.date;
  const tokens = table.rows.map((r) => cleanDateCell(r[dateCol] ?? '')).filter(Boolean);
  const order = detectDateOrder(tokens, opts.dateOrder ?? 'DMY');
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const fallbackYear = Number(today.slice(0, 4));
  const docType = opts.docType ?? 'bank';
  const cell = (r: string[], c: number | null) => (c == null ? '' : (r[c] ?? '').trim());

  const signedValues = mapping.amount == null ? [] : table.rows.map((r) => parseMoneyToken(cell(r, mapping.amount), zero)).filter(Boolean);
  const anyNegative = signedValues.some((t) => t!.negative);

  const rows: ParsedRow[] = [];
  let skipped = 0;
  table.rows.forEach((r) => {
    const dateText = cleanDateCell(cell(r, mapping.date));
    const description = mapping.description.map((c) => cell(r, c)).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const deb = parseMoneyToken(cell(r, mapping.debit), zero);
    const cre = parseMoneyToken(cell(r, mapping.credit), zero);
    const amt = parseMoneyToken(cell(r, mapping.amount), zero);
    if (!dateText && !deb && !cre && !amt) {
      skipped++;
      return;
    }
    if (/^(?:total|opening|closing|balance b\/f|balance c\/f)/i.test(description) && !dateText) {
      skipped++;
      return;
    }
    const issues: RowIssue[] = [];
    const resolved = resolveToken(dateText, order.order, null, fallbackYear);
    let confidence = 0.95;
    if (!resolved.date) {
      issues.push('unreadable_date');
      confidence = 0.2;
    } else if (resolved.yearInferred) confidence -= 0.15;

    let debit: number | null = deb && deb.cents !== 0 ? deb.cents : null;
    let credit: number | null = cre && cre.cents !== 0 ? cre.cents : null;
    if (debit == null && credit == null && amt) {
      const dirWord = cell(r, mapping.direction);
      let dir: 'debit' | 'credit';
      if (CREDIT_WORDS.test(dirWord) || amt.marker === 'CR') dir = 'credit';
      else if (DEBIT_WORDS.test(dirWord) || amt.marker === 'DR') dir = 'debit';
      else if (amt.negative) dir = docType === 'card' ? 'credit' : 'debit';
      else if (amt.plus) dir = docType === 'card' ? 'debit' : 'credit';
      else if (docType === 'card') dir = 'debit';
      else if (anyNegative) dir = 'credit';
      else {
        dir = 'debit';
        issues.push('uncertain_direction');
        confidence -= 0.35;
      }
      if (dir === 'debit') debit = amt.cents;
      else credit = amt.cents;
    }
    if (deb && cre && deb.cents !== 0 && cre.cents !== 0) issues.push('both_amounts');
    if (debit == null && credit == null) {
      issues.push('missing_amount');
      confidence = 0.1;
    }
    const bal = parseMoneyToken(cell(r, mapping.balance), zero);
    const rowCurrency = cell(r, mapping.currency).toUpperCase();
    rows.push({
      index: rows.length,
      page: 1,
      txnDate: resolved.date,
      valueDate: mapping.valueDate != null ? resolveToken(cleanDateCell(cell(r, mapping.valueDate)), order.order, null, fallbackYear).date : null,
      type: '',
      rawLines: [description],
      description,
      debit,
      credit,
      balance: bal ? (bal.negative ? -bal.cents : bal.cents) : null,
      issues,
      confidence: Math.round(Math.max(0.05, Math.min(0.99, confidence)) * 100) / 100,
      reference: cell(r, mapping.reference) || null,
      originalAmount: null,
      originalCurrency: null,
      merchant: cell(r, mapping.merchant) || guessMerchant(description),
      // Multi-currency exports (e.g. wallets): each row keeps its own currency.
      currency: /^[A-Z]{3}$/.test(rowCurrency) ? rowCurrency : undefined,
    });
  });

  if (rows.length === 0) throw new StatementError('no_transactions', 'No transaction rows were found in this file.');

  const dates = rows.map((r) => r.txnDate).filter((d): d is string => !!d).sort();
  const warnings: string[] = [];
  if (!order.evidence && tokens.some((t) => dateParts(t)?.ambiguous)) {
    warnings.push(`Dates such as 03/04 were read as ${order.order === 'DMY' ? 'day/month' : 'month/day'}. Check a few rows; you can switch the date order.`);
  }
  if (rows.some((r) => r.issues.includes('uncertain_direction'))) {
    warnings.push('For some rows it was not clear whether money came in or went out. They are flagged for you to check.');
  }
  if (skipped > 0) warnings.push(`${skipped} empty or summary row${skipped === 1 ? ' was' : 's were'} skipped.`);

  return {
    bank: opts.bank ?? 'CSV',
    bankName: 'Spreadsheet import',
    currency: opts.currency,
    docType,
    layout: 'csv',
    periodStart: dates[0] ?? null,
    periodEnd: dates[dates.length - 1] ?? null,
    openingBalance: null,
    closingBalance: null,
    statementTotals: null,
    rows,
    warnings,
  };
}
