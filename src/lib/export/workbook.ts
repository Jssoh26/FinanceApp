/**
 * Builds the .xlsx export for one month with ExcelJS (works in the browser and in Node).
 * Every number comes from computeMonthSummary / computeAllowance / suggestAllocations — the same
 * functions the dashboard renders — so the workbook totals always match the dashboard.
 * Totals are written as formulas *with* cached results, so they show correctly before Excel or
 * Google Sheets recalculates and stay live if the user edits amounts.
 * Text from statements and notes is written as plain string cells (never formulas).
 */
import ExcelJS from 'exceljs';
import { monthLabel, monthName } from '../dates';
import { currencySymbol, fromCents, type Cents } from '../money';
import type { AllowanceResult } from '../budget';
import type { SuggestionResult } from '../suggestions';
import { categorySpendForMonth, isTransactionCounted, type FinanceData, type MonthSummary } from '../summary';
import type { BudgetSettings, Category, Transaction } from '../types';

const PURPLE = 'FF5B3F8C';
const WHITE = 'FFFFFFFF';
const EARN_FILL = 'FFCFE2F3';
const SPEND_FILL = 'FFF4CCCC';
const NET_FILL = 'FFDDE3EA';
const UNDER_FILL = 'FF93C47D';
const OVER_FILL = 'FFE06666';
const MONTH_FILLS = ['FFF4CCCC', 'FFFCE5CD', 'FFFFF2CC', 'FFD9EAD3', 'FFD0E0E3', 'FFCFE2F3', 'FFD9D2E9', 'FFEAD1DC', 'FFE6B8AF', 'FFB6D7A8', 'FFA2C4C9', 'FFB4A7D6'];
// Number formats follow the export currency (set at the start of buildWorkbook).
let SYM = 'S$';
let MONEY = '"S$"#,##0.00;-"S$"#,##0.00';
let OVER_UNDER = '"Under ""S$"#,##0.00;"Over ""S$"#,##0.00;"On target"';

function setCurrency(currency: string) {
  SYM = currencySymbol(currency).replace(/"/g, '');
  MONEY = `"${SYM}"#,##0.00;-"${SYM}"#,##0.00`;
  OVER_UNDER = `"Under ""${SYM}"#,##0.00;"Over ""${SYM}"#,##0.00;"On target"`;
}

export const MAIN_HEADERS = ['Month', 'Earn/Spend', 'Category', 'Amount', 'Carryover', 'Target', 'Over/Under', 'Notes'] as const;

function argb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase()}`;
}

function fill(cell: ExcelJS.Cell, color: string) {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
}

function money(c: Cents | null): number | null {
  return c == null ? null : fromCents(c);
}

/**
 * Text cell. ExcelJS stores a JS string as a shared-string cell (t="s"), never a formula, so
 * descriptions such as "=HYPERLINK(...)" or "+65..." stay literal text in Excel and Google Sheets.
 * (tests/export.test.ts checks the raw sheet XML for this.)
 */
function text(cell: ExcelJS.Cell, value: string | null | undefined) {
  cell.value = value == null || value === '' ? null : String(value);
}

export interface ExportInput {
  summary: MonthSummary;
  data: FinanceData; // full data set (transactions are filtered to the month here)
  budget: BudgetSettings | null;
  allowance: AllowanceResult | null;
  suggestions: SuggestionResult;
  today: string;
  /** Display currency of the amounts (default SGD). */
  currency?: string;
}

export function buildWorkbook(input: ExportInput): ExcelJS.Workbook {
  const { summary } = input;
  setCurrency(input.currency ?? 'SGD');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'StashIt';
  wb.created = new Date(0); // deterministic; no personal metadata

  addMainSheet(wb, input);
  addTransactionsSheet(wb, input);
  addBudgetSheet(wb, input);
  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
  void summary;
  return wb;
}

function addMainSheet(wb: ExcelJS.Workbook, { summary }: ExportInput) {
  const ws = wb.addWorksheet(monthLabel(summary.month).slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 1 }],
    properties: { defaultRowHeight: 18 },
  });
  ws.columns = [
    { key: 'month', width: 14 },
    { key: 'type', width: 16 },
    { key: 'category', width: 24 },
    { key: 'amount', width: 14 },
    { key: 'carry', width: 13 },
    { key: 'target', width: 13 },
    { key: 'overunder', width: 18 },
    { key: 'notes', width: 46 },
  ];
  const header = ws.addRow([...MAIN_HEADERS]);
  header.height = 22;
  header.eachCell((c) => {
    fill(c, PURPLE);
    c.font = { bold: true, color: { argb: WHITE } };
    c.alignment = { vertical: 'middle' };
  });

  const [, mm] = summary.month.split('-').map(Number);
  const monthFill = MONTH_FILLS[(mm - 1) % 12];
  const monthText = monthName(summary.month);

  const styleRow = (row: ExcelJS.Row, typeFill: string, catFill: string | null) => {
    fill(row.getCell(1), monthFill);
    fill(row.getCell(2), typeFill);
    if (catFill) fill(row.getCell(3), catFill);
    for (const col of [4, 5, 6]) row.getCell(col).numFmt = MONEY;
    row.getCell(7).numFmt = OVER_UNDER;
    row.eachCell({ includeEmpty: true }, (c) => {
      c.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0D0' } } };
    });
  };

  // Earn
  const earn = ws.addRow([]);
  text(earn.getCell(1), monthText);
  text(earn.getCell(2), 'Earn');
  text(earn.getCell(3), 'Income');
  earn.getCell(4).value = money(summary.totalIncome);
  text(earn.getCell(8), 'Income from imported statements (transfers excluded)');
  styleRow(earn, EARN_FILL, 'FFB7E1A1');
  const earnRow = earn.number;

  // Spend rows, one per category
  const firstSpend = earnRow + 1;
  for (const r of summary.rows) {
    const row = ws.addRow([]);
    text(row.getCell(1), monthText);
    text(row.getCell(2), 'Spend');
    text(row.getCell(3), r.name);
    row.getCell(4).value = money(r.spent);
    row.getCell(5).value = money(r.carryover);
    row.getCell(6).value = money(r.target);
    if (r.target != null) {
      row.getCell(7).value = { formula: `F${row.number}-D${row.number}`, result: money(r.overUnder)! };
      fill(row.getCell(7), (r.overUnder ?? 0) >= 0 ? UNDER_FILL : OVER_FILL);
    }
    const notes: string[] = [];
    if (r.overlap) {
      notes.push(
        r.source === 'manual'
          ? `Manual total used; imported ${fmt(r.imported)} not counted`
          : `Imported total used; manual ${fmt(r.manual ?? 0)} not counted${r.unresolved ? ' (choose a source in the app)' : ''}`,
      );
    } else if (r.source === 'manual') notes.push('Manual monthly total');
    if (r.manualNote) notes.push(r.manualNote);
    if (r.coveredByBills) notes.push('Covered by upcoming bills reserve');
    text(row.getCell(8), notes.join(' · ') || null);
    styleRow(row, SPEND_FILL, argb(r.color));
  }
  const lastSpend = ws.lastRow!.number;

  // Net rows
  const net = (label: string, formula: string, result: Cents, note: string) => {
    const row = ws.addRow([]);
    text(row.getCell(1), monthText);
    text(row.getCell(2), 'Net');
    text(row.getCell(3), label);
    row.getCell(4).value = { formula, result: fromCents(result) };
    text(row.getCell(8), note);
    styleRow(row, NET_FILL, null);
    row.getCell(3).font = { bold: true };
    row.getCell(4).font = { bold: true };
    return row.number;
  };
  const incomeRow = net('Total income', `D${earnRow}`, summary.totalIncome, '');
  const spendRow = net('Total spending', `SUM(D${firstSpend}:D${lastSpend})`, summary.totalSpent, 'Same total as the dashboard');
  net('Net (income − spending)', `D${incomeRow}-D${spendRow}`, summary.net, '');

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: MAIN_HEADERS.length } };
  for (let r = 2; r <= ws.lastRow!.number; r++) {
    ws.getCell(`B${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Earn,Spend,Net"'] };
  }
}

function fmt(c: Cents) {
  return `${SYM}${(c / 100).toFixed(2)}`;
}

function addTransactionsSheet(wb: ExcelJS.Workbook, { summary, data }: ExportInput) {
  const ws = wb.addWorksheet('Transactions', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Date', key: 'date', width: 13 },
    { header: 'Description', key: 'desc', width: 48 },
    { header: 'Type', key: 'kind', width: 11 },
    { header: 'Category', key: 'cat', width: 22 },
    { header: 'Debit', key: 'debit', width: 12 },
    { header: 'Credit', key: 'credit', width: 12 },
    { header: 'Counted in spending', key: 'counted', width: 34 },
    { header: 'Needs review', key: 'review', width: 13 },
    { header: 'Note', key: 'note', width: 36 },
  ];
  ws.getRow(1).eachCell((c) => {
    fill(c, PURPLE);
    c.font = { bold: true, color: { argb: WHITE } };
  });
  const cats = new Map<string, Category>(data.categories.map((c) => [c.id, c]));
  const spend = categorySpendForMonth(summary.month, data);
  const txns = data.transactions.filter((t) => t.txn_date.startsWith(summary.month)).sort((a, b) => a.txn_date.localeCompare(b.txn_date));
  for (const t of txns) {
    const row = ws.addRow([]);
    const [y, m, d] = t.txn_date.split('-').map(Number);
    row.getCell(1).value = new Date(Date.UTC(y, m - 1, d));
    row.getCell(1).numFmt = 'dd mmm yyyy';
    text(row.getCell(2), t.description);
    text(row.getCell(3), t.kind);
    text(row.getCell(4), t.category_id ? (cats.get(t.category_id)?.name ?? 'Uncategorised') : t.kind === 'expense' || t.kind === 'refund' ? 'Uncategorised' : '');
    if (t.category_id && cats.get(t.category_id)) fill(row.getCell(4), argb(cats.get(t.category_id)!.color));
    row.getCell(5).value = t.direction === 'debit' ? fromCents(t.amount) : null;
    row.getCell(6).value = t.direction === 'credit' ? fromCents(t.amount) : null;
    row.getCell(5).numFmt = MONEY;
    row.getCell(6).numFmt = MONEY;
    const c = isTransactionCounted(t as Transaction, spend);
    text(row.getCell(7), c.counted ? (t.kind === 'refund' ? 'Yes — refund deducted' : 'Yes') : `No — ${c.why}`);
    text(row.getCell(8), t.needs_review ? 'Yes' : '');
    text(row.getCell(9), t.note);
  }
  if (txns.length === 0) text(ws.getCell('B2'), 'No imported transactions for this month.');
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 9 } };
}

function addBudgetSheet(wb: ExcelJS.Workbook, { summary, budget, allowance, suggestions, today }: ExportInput) {
  const ws = wb.addWorksheet('Budget');
  ws.columns = [{ width: 34 }, { width: 18 }, { width: 14 }, { width: 16 }, { width: 14 }];
  const title = ws.addRow(['Budget and daily allowance']);
  title.font = { bold: true, size: 13 };
  ws.addRow([]);

  const label = (r: number, s: string) => text(ws.getCell(`A${r}`), s);
  const rows: Record<string, number> = {};
  const put = (key: string, name: string, value: ExcelJS.CellValue, numFmt?: string) => {
    const row = ws.addRow([]);
    label(row.number, name);
    row.getCell(2).value = value;
    if (numFmt) row.getCell(2).numFmt = numFmt;
    rows[key] = row.number;
  };

  put('month', 'Month shown in this workbook', monthLabel(summary.month));
  put('today', 'Today', today);
  put('reset', 'Budget reset date', budget?.reset_date ?? 'Not set');
  if (allowance?.ok) put('days', 'Days remaining (today included, reset date excluded)', allowance.daysRemaining);
  put('avail', 'Current available balance', money(budget?.available_balance ?? 0), MONEY);
  put('bills', 'Upcoming bills still unpaid', money(budget?.upcoming_bills ?? 0), MONEY);
  put('savings', 'Savings still to set aside', money(budget?.savings_set_aside ?? 0), MONEY);
  if (allowance?.ok) {
    put('left', 'Amount left (balance − bills − savings)', { formula: `B${rows.avail}-B${rows.bills}-B${rows.savings}`, result: fromCents(allowance.amountLeft) }, MONEY);
    put('daily', 'Daily allowance = max(0, amount left) ÷ days', { formula: `ROUNDDOWN(MAX(0,B${rows.left})/B${rows.days},2)`, result: fromCents(allowance.dailyAllowance) }, MONEY);
    put('short', 'Shortfall', { formula: `MAX(0,-B${rows.left})`, result: fromCents(allowance.shortfall) }, MONEY);
    ws.getCell(`B${rows.daily}`).font = { bold: true };
  } else {
    put('err', 'Daily allowance', allowance && !allowance.ok ? allowance.error : 'Set up your budget in the app.');
  }
  ws.addRow([]);
  put('spent', `Total spending in ${monthLabel(summary.month)}`, fromCents(summary.totalSpent), MONEY);
  put('income', `Total income in ${monthLabel(summary.month)}`, fromCents(summary.totalIncome), MONEY);

  ws.addRow([]);
  const h = ws.addRow(['Suggested category allowances (Use previous months)']);
  h.font = { bold: true };
  if (suggestions.status === 'off') {
    text(ws.getCell(`A${ws.addRow([]).number}`), 'Use previous months is off.');
  } else if (suggestions.status === 'insufficient') {
    text(ws.getCell(`A${ws.addRow([]).number}`), suggestions.reason);
  } else {
    const hdr = ws.addRow(['Category', 'Avg per month', 'Share', 'Until reset', 'Per day']);
    hdr.eachCell((c) => {
      fill(c, PURPLE);
      c.font = { bold: true, color: { argb: WHITE } };
    });
    for (const s of suggestions.items) {
      const row = ws.addRow([]);
      text(row.getCell(1), s.name);
      fill(row.getCell(1), argb(s.color));
      row.getCell(2).value = fromCents(s.averageMonthly);
      row.getCell(3).value = s.share;
      row.getCell(4).value = fromCents(s.suggested);
      row.getCell(5).value = fromCents(s.perDay);
      row.getCell(2).numFmt = MONEY;
      row.getCell(3).numFmt = '0%';
      row.getCell(4).numFmt = MONEY;
      row.getCell(5).numFmt = MONEY;
    }
    const note = `Based on ${suggestions.monthsUsed.map(monthLabel).join(', ')}.${suggestions.excluded.length ? ` Excluded (covered by bills): ${suggestions.excluded.join(', ')}.` : ''}`;
    text(ws.getCell(`A${ws.addRow([]).number}`), note);
  }
}

export async function workbookToBytes(wb: ExcelJS.Workbook): Promise<Uint8Array> {
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export function exportFileName(month: string): string {
  return `budget-${month}.xlsx`;
}
