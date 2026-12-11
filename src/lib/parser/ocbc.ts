/**
 * Parser for the text-based OCBC FRANK account statement layout.
 *
 * Works on positioned text items (as produced by PDF.js `getTextContent`) rather than on flattened
 * text, because the statement is a fixed-column table: Transaction Date | Value Date | Description |
 * Cheque | Withdrawal | Deposit | Balance. Column positions are read from the header row on each page,
 * so small layout shifts between statements are tolerated.
 *
 * This module never logs anything: statement contents must stay out of logs.
 */
import { parseAmount, type Cents } from '../money';
import { MONTH_ABBR, daysBetween } from '../dates';

export interface PdfTextItem {
  str: string;
  x: number; // left edge, PDF points
  y: number; // baseline, PDF points (origin bottom-left, so larger = higher on page)
  w: number; // width
  rotated?: boolean;
}

export type PdfPage = PdfTextItem[];

export type RowIssue = 'unreadable_date' | 'missing_amount' | 'both_amounts' | 'balance_mismatch' | 'uncertain_direction';

export interface ParsedRow {
  index: number;
  page: number;
  txnDate: string | null; // ISO
  valueDate: string | null;
  type: string; // first description line, e.g. "DEBIT PURCHASE"
  rawLines: string[]; // original description lines (kept in browser memory only)
  description: string; // cleaned description proposed for saving
  debit: Cents | null; // Withdrawal column
  credit: Cents | null; // Deposit column
  balance: Cents | null; // Balance column
  issues: RowIssue[];
  // Optional fields filled by the generic/CSV parsers.
  confidence?: number; // 0..1
  reference?: string | null;
  originalAmount?: Cents | null;
  originalCurrency?: string | null;
  merchant?: string | null;
  currency?: string; // currency of debit/credit when it differs from the statement's (multi-currency exports)
}

export interface ParseResult {
  bank: string; // e.g. 'OCBC_FRANK', 'DBS', 'GENERIC'
  bankName?: string;
  currency?: string;
  docType?: 'bank' | 'card' | 'wallet' | 'unknown';
  layout?: 'ocbc_frank' | 'columns' | 'text' | 'csv';
  periodStart: string | null;
  periodEnd: string | null;
  openingBalance: Cents | null;
  closingBalance: Cents | null;
  statementTotals: { withdrawals: Cents; deposits: Cents } | null;
  rows: ParsedRow[];
  warnings: string[];
}

export type StatementErrorCode = 'encrypted' | 'scanned' | 'unsupported' | 'no_transactions' | 'invalid_pdf';

export class StatementError extends Error {
  constructor(
    public code: StatementErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'StatementError';
  }
}

export const STATEMENT_ERROR_MESSAGES: Record<StatementErrorCode, string> = {
  encrypted:
    'This PDF is password-protected. Open it in your PDF viewer, save an unprotected copy (Print → Save as PDF), and import that copy.',
  scanned:
    'No selectable text was found — this looks like a scanned or image-only PDF. You can run text recognition (OCR) on it in your browser, or download the e-statement from your online banking instead.',
  unsupported:
    'This does not look like a bank, card or e-wallet statement StashIt can read. Try exporting a CSV from your bank, or add the transactions manually.',
  no_transactions: 'The statement was recognised, but no transaction rows could be read from it.',
  invalid_pdf: 'The file could not be opened as a PDF. Check that it is a complete, uncorrupted PDF file.',
};

export interface Line {
  y: number;
  items: PdfTextItem[];
}

interface Columns {
  dateX: number;
  valueDateX: number;
  descX: number;
  chequeX: number;
  withdrawalC: number;
  depositC: number;
  balanceC: number;
  rightLimit: number;
}

const LINE_TOLERANCE = 2.5;
const DATE_RE = /^(\d{1,2})\s*([A-Z]{3})$/;

/** Group items into visual lines (top to bottom), each sorted left to right. */
export function groupLines(items: PdfTextItem[]): Line[] {
  const sorted = items.filter((i) => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= LINE_TOLERANCE);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

export function lineText(items: PdfTextItem[]): string {
  return items
    .map((i) => i.str.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function center(i: PdfTextItem): number {
  return i.x + i.w / 2;
}

function findColumns(line: Line): Columns | null {
  const find = (re: RegExp, nth = 0) => line.items.filter((i) => re.test(i.str.trim()))[nth];
  const withdrawal = find(/^Withdrawals?$/i);
  const deposit = find(/^Deposits?$/i);
  const balance = find(/^Balance$/i);
  const desc = find(/^Description$/i);
  const date1 = find(/^Date$/i, 0);
  const date2 = find(/^Date$/i, 1);
  const cheque = find(/^Cheque$/i);
  if (!withdrawal || !deposit || !balance || !desc || !date1) return null;
  return {
    dateX: date1.x,
    valueDateX: date2 ? date2.x : (date1.x + desc.x) / 2,
    descX: desc.x,
    chequeX: cheque ? cheque.x : withdrawal.x - 60,
    withdrawalC: center(withdrawal),
    depositC: center(deposit),
    balanceC: center(balance),
    rightLimit: balance.x + balance.w + 30,
  };
}

const MONTHS: Record<string, number> = Object.fromEntries(MONTH_ABBR.map((m, i) => [m, i + 1]));

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function validDay(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Resolve "01 FEB" to a full date, choosing the year that places it closest to the statement period. */
export function resolveDate(text: string, periodStart: string | null, periodEnd: string | null): string | null {
  const m = DATE_RE.exec(text.trim().toUpperCase());
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTHS[m[2]];
  if (!month) return null;
  if (!periodStart || !periodEnd) return null;
  const y0 = Number(periodStart.slice(0, 4));
  const y1 = Number(periodEnd.slice(0, 4));
  let best: string | null = null;
  let bestDist = Infinity;
  for (let y = y0 - 1; y <= y1 + 1; y++) {
    if (!validDay(y, month, day)) continue;
    const cand = iso(y, month, day);
    const dist = cand < periodStart ? daysBetween(cand, periodStart) : cand > periodEnd ? daysBetween(periodEnd, cand) : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return bestDist <= 45 ? best : null;
}

function parsePeriod(text: string): { start: string; end: string } | null {
  const m = /(\d{1,2})\s+([A-Z]{3})\s+(\d{4})\s+TO\s+(\d{1,2})\s+([A-Z]{3})\s+(\d{4})/i.exec(text);
  if (!m) return null;
  const sm = MONTHS[m[2].toUpperCase()];
  const em = MONTHS[m[5].toUpperCase()];
  if (!sm || !em) return null;
  return { start: iso(Number(m[3]), sm, Number(m[1])), end: iso(Number(m[6]), em, Number(m[4])) };
}

const CARD_MASK_RE = /\b(?:xx|XX|\*{2,})-?\d{4}\b\s*/g;

/**
 * Build the description proposed for saving. Removes masked card numbers, purchase-date stamps,
 * terminal IDs and free-text payment references ("OTHR ..."), which can contain personal messages.
 */
export function cleanDescription(lines: string[]): string {
  if (lines.length === 0) return '';
  const [type, ...rest] = lines;
  const kept: string[] = [];
  for (const raw of rest) {
    const l = raw.replace(CARD_MASK_RE, '').trim();
    if (!l) continue;
    if (/^\d{2}\/\d{2}\/\d{2,4}$/.test(l)) continue; // purchase date stamp
    if (/^\d{6,}$/.test(l)) continue; // terminal / reference numbers
    if (/^OTHR\b/i.test(l)) continue; // payment reference / message
    if (l.toUpperCase() === type.toUpperCase()) continue;
    if (/^NETS QR PURCHASE$/i.test(l) && /^NETS/i.test(type)) continue;
    kept.push(l);
  }
  return [type, ...kept].join(' ').replace(/\s+/g, ' ').trim();
}

function isFooter(text: string): boolean {
  return /^Deposit Insurance Scheme/i.test(text) || /^Singapore dollar deposits of non-bank/i.test(text);
}

/** Parse the positioned text of every page. Throws StatementError for unsupported input. */
export function parseOcbcFrank(pages: PdfPage[]): ParseResult {
  const totalChars = pages.reduce((n, p) => n + p.reduce((m, i) => m + i.str.trim().length, 0), 0);
  if (totalChars < 20) throw new StatementError('scanned', STATEMENT_ERROR_MESSAGES.scanned);

  const pageLines = pages.map((p) => groupLines(p.filter((i) => !i.rotated)));
  const allText = pageLines.map((ls) => ls.map((l) => lineText(l.items)).join('\n')).join('\n');
  if (!/OCBC/i.test(allText) || !/FRANK\s+ACCOUNT/i.test(allText)) {
    throw new StatementError('unsupported', STATEMENT_ERROR_MESSAGES.unsupported);
  }

  const period = parsePeriod(allText);
  const result: ParseResult = {
    bank: 'OCBC_FRANK',
    bankName: 'OCBC FRANK',
    currency: 'SGD',
    docType: 'bank',
    layout: 'ocbc_frank',
    periodStart: period?.start ?? null,
    periodEnd: period?.end ?? null,
    openingBalance: null,
    closingBalance: null,
    statementTotals: null,
    rows: [],
    warnings: [],
  };
  if (!period) result.warnings.push('Statement period not found; transaction years could not be confirmed.');

  let current: (ParsedRow & { dateText: string }) | null = null;
  let done = false;
  let sawHeader = false;

  const finish = () => {
    if (!current) return;
    const { dateText, ...row } = current;
    row.description = cleanDescription(row.rawLines);
    row.type = row.rawLines[0] ?? '';
    if (!row.txnDate) row.issues.push('unreadable_date');
    if (row.debit == null && row.credit == null) row.issues.push('missing_amount');
    if (row.debit != null && row.credit != null) row.issues.push('both_amounts');
    void dateText;
    result.rows.push(row);
    current = null;
  };

  pageLines.forEach((lines, pageIdx) => {
    if (done) return;
    const headerIdx = lines.findIndex((l) => findColumns(l) !== null);
    if (headerIdx < 0) return; // legend or information page
    sawHeader = true;
    const cols = findColumns(lines[headerIdx])!;

    for (const line of lines.slice(headerIdx + 1)) {
      const text = lineText(line.items);
      if (isFooter(text)) break;
      const items = line.items.filter((i) => i.x < cols.rightLimit);
      if (items.length === 0) continue;

      const dateItems = items.filter((i) => i.x >= cols.dateX - 4 && i.x < cols.valueDateX - 4);
      const valueItems = items.filter((i) => i.x >= cols.valueDateX - 4 && i.x < cols.descX - 4);
      const descItems = items.filter((i) => i.x >= cols.descX - 4 && i.x < cols.chequeX - 4);
      const amounts: { col: 'w' | 'd' | 'b'; cents: Cents; raw: string }[] = [];
      const strayNumeric: string[] = [];
      for (const i of items.filter((it) => it.x >= cols.chequeX - 4)) {
        const cents = parseAmount(i.str);
        const c = center(i);
        const dists = [
          ['w', Math.abs(c - cols.withdrawalC)],
          ['d', Math.abs(c - cols.depositC)],
          ['b', Math.abs(c - cols.balanceC)],
        ] as const;
        const nearest = [...dists].sort((a, b) => a[1] - b[1])[0];
        const chequeDist = Math.abs(i.x - cols.chequeX);
        if (cents == null || chequeDist < nearest[1]) {
          strayNumeric.push(i.str.trim());
          continue;
        }
        amounts.push({ col: nearest[0], cents, raw: i.str });
      }

      const dateText = lineText(dateItems);
      const descText = lineText(descItems);
      const balanceAmt = amounts.find((a) => a.col === 'b')?.cents ?? null;

      if (/^BALANCE B\/F$/i.test(descText)) {
        if (result.openingBalance == null) result.openingBalance = balanceAmt;
        continue;
      }
      if (/^BALANCE C\/F$/i.test(descText)) {
        finish();
        result.closingBalance = balanceAmt;
        continue;
      }
      if (/^Total Withdrawals\/Deposits/i.test(descText)) {
        finish();
        const w = amounts.find((a) => a.col === 'w')?.cents;
        const d = amounts.find((a) => a.col === 'd')?.cents;
        if (w != null && d != null) result.statementTotals = { withdrawals: w, deposits: d };
        done = true;
        break;
      }
      if (/^(Total Interest Paid|Average Balance)/i.test(descText)) continue;

      const startsRow = dateText !== '' && DATE_RE.test(dateText.toUpperCase());
      if (startsRow || (dateText !== '' && amounts.length > 0)) {
        finish();
        current = {
          index: result.rows.length,
          page: pageIdx + 1,
          dateText,
          txnDate: resolveDate(dateText, result.periodStart, result.periodEnd),
          valueDate: resolveDate(lineText(valueItems), result.periodStart, result.periodEnd),
          type: '',
          rawLines: descText ? [descText] : [],
          description: '',
          debit: null,
          credit: null,
          balance: null,
          issues: [],
        };
        for (const a of amounts) {
          if (a.col === 'w') current.debit = a.cents;
          if (a.col === 'd') current.credit = a.cents;
          if (a.col === 'b') current.balance = a.cents;
        }
        continue;
      }

      if (current && (descText || amounts.length > 0)) {
        // Wrapped description line (possibly continuing after a page break).
        if (descText) current.rawLines.push(descText);
        for (const a of amounts) {
          if (a.col === 'w' && current.debit == null) current.debit = a.cents;
          if (a.col === 'd' && current.credit == null) current.credit = a.cents;
          if (a.col === 'b' && current.balance == null) current.balance = a.cents;
        }
      }
    }
  });
  finish();

  if (!sawHeader) throw new StatementError('unsupported', STATEMENT_ERROR_MESSAGES.unsupported);
  if (result.rows.length === 0) throw new StatementError('no_transactions', STATEMENT_ERROR_MESSAGES.no_transactions);

  if (result.openingBalance == null) result.warnings.push('Opening balance (BALANCE B/F) not found; balance checks start from the first row.');
  const check = validateBalances(
    result.rows.map((r) => ({ debit: r.debit, credit: r.credit, balance: r.balance })),
    result.openingBalance,
  );
  check.forEach((ok, i) => {
    if (!ok) result.rows[i].issues.push('balance_mismatch');
  });

  if (result.statementTotals) {
    const w = result.rows.reduce((s, r) => s + (r.debit ?? 0), 0);
    const d = result.rows.reduce((s, r) => s + (r.credit ?? 0), 0);
    if (w !== result.statementTotals.withdrawals || d !== result.statementTotals.deposits) {
      result.warnings.push("Row totals do not match the statement's Total Withdrawals/Deposits line. Some rows may be missing or misread.");
    }
  }
  if (result.closingBalance != null) {
    const last = [...result.rows].reverse().find((r) => r.balance != null);
    if (last && last.balance !== result.closingBalance) {
      result.warnings.push('The last row balance does not match BALANCE C/F.');
    }
  }
  return result;
}

/**
 * Running-balance check. For each row, expected = previous balance − debit + credit.
 * Returns true when the row agrees (or has no printed balance to compare with).
 * Used by the parser and live in the review table when the user edits amounts.
 */
export function validateBalances(
  rows: { debit: Cents | null; credit: Cents | null; balance: Cents | null }[],
  opening: Cents | null,
): boolean[] {
  let prev: Cents | null = opening;
  return rows.map((r) => {
    const delta = (r.credit ?? 0) - (r.debit ?? 0);
    let ok = true;
    if (prev != null && r.balance != null) ok = prev + delta === r.balance;
    prev = r.balance ?? (prev != null ? prev + delta : null);
    return ok;
  });
}
