import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { buildWorkbook, workbookToBytes, MAIN_HEADERS } from '@/lib/export/workbook';
import { computeMonthSummary, type FinanceData } from '@/lib/summary';
import { computeAllowance } from '@/lib/budget';
import { suggestAllocations } from '@/lib/suggestions';
import type { Transaction } from '@/lib/types';
import { BUDGET_DEFAULTS, catId, testCategories, TXN_DEFAULTS } from './helpers';

let n = 0;
const tx = (date: string, amount: number, kind: Transaction['kind'], cat: string | null, description = `row ${n}`, note: string | null = null): Transaction => ({
  ...TXN_DEFAULTS,
  id: `t${++n}`,
  import_id: 'imp',
  txn_date: date,
  description,
  amount,
  direction: kind === 'income' || kind === 'refund' ? 'credit' : 'debit',
  kind,
  category_id: cat ? catId(cat) : null,
  needs_review: false,
  note,
});

const data: FinanceData = {
  categories: testCategories().map((c) => (c.name === 'Transport' ? { ...c, default_target: 5000 } : c)),
  transactions: [
    tx('2026-10-01', 520, 'expense', 'Food', '=HYPERLINK("http://example.test","click")', '+65 note'),
    tx('2026-10-02', 217, 'expense', 'Transport', '-cmd|calc', '@SUM(A1)'),
    tx('2026-10-03', 30000, 'income', null, 'FUND TRANSFER from SAMPLE'),
    tx('2026-10-10', 2590, 'expense', 'Shopping & Lifestyle'),
    tx('2026-10-12', 1000, 'refund', 'Shopping & Lifestyle'),
    tx('2026-10-15', 10000, 'transfer', null),
    tx('2026-10-16', 900, 'expense', 'Food'),
    tx('2026-09-05', 4000, 'expense', 'Food'),
  ],
  manualEntries: [
    { id: 'm1', month: '2026-10', category_id: catId('Food'), amount: 2500, note: '=cash meals' },
    { id: 'm2', month: '2026-10', category_id: catId('Entertainment'), amount: 1200, note: null },
  ],
  monthSettings: [
    { month: '2026-10', category_id: catId('Food'), target: 3000, carryover: -500, source: 'manual' },
  ],
};

async function build() {
  const today = '2026-10-20';
  const summary = computeMonthSummary('2026-10', data);
  const budget = { ...BUDGET_DEFAULTS, available_balance: 50000, upcoming_bills: 12000, savings_set_aside: 8000, reset_date: '2026-10-30', use_history: true };
  const allowance = computeAllowance({ available: 50000, bills: 12000, savings: 8000, resetDate: '2026-10-30', today });
  const suggestions = suggestAllocations({ enabled: true, today, data, flexible: allowance.ok ? allowance.flexible : 0, daysRemaining: 10 });
  const bytes = await workbookToBytes(buildWorkbook({ summary, data, budget, allowance, suggestions, today }));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes.buffer as ArrayBuffer);
  return { summary, allowance, bytes, wb };
}

function num(v: ExcelJS.CellValue): number {
  if (v && typeof v === 'object' && 'result' in v) return Number(v.result);
  return Number(v);
}

describe('Excel export', () => {
  it('has the main, Transactions and Budget sheets with the expected columns', async () => {
    const { wb, bytes } = await build();
    expect(wb.worksheets.map((w) => w.name)).toEqual(['October 2026', 'Transactions', 'Budget']);
    expect(wb.worksheets[0].getRow(1).values).toEqual([undefined, ...MAIN_HEADERS]);
    // Keep a copy for manual inspection in Excel / Google Sheets.
    const out = path.resolve(__dirname, '..', 'test-results');
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'sample-export-2026-10.xlsx'), bytes);
  });

  it('workbook totals match the dashboard summary for the selected month', async () => {
    const { wb, summary, allowance } = await build();
    const ws = wb.getWorksheet('October 2026')!;
    const rows = ws.getRows(2, ws.rowCount - 1)!;
    const spendRows = rows.filter((r) => r.getCell(2).value === 'Spend');
    const spendSum = spendRows.reduce((s, r) => s + Math.round(num(r.getCell(4).value) * 100), 0);
    const totalRow = rows.find((r) => r.getCell(3).value === 'Total spending')!;
    const incomeRow = rows.find((r) => r.getCell(3).value === 'Total income')!;

    expect(spendSum).toBe(summary.totalSpent);
    expect(Math.round(num(totalRow.getCell(4).value) * 100)).toBe(summary.totalSpent);
    expect(Math.round(num(incomeRow.getCell(4).value) * 100)).toBe(summary.totalIncome);
    // Food uses the manual total (user's choice) → 2500, not 520+900 and not both.
    const food = spendRows.find((r) => r.getCell(3).value === 'Food')!;
    expect(num(food.getCell(4).value)).toBe(25);
    expect(num(food.getCell(5).value)).toBe(-5); // carryover only because the user entered it
    expect(num(food.getCell(7).value)).toBe(5); // under by 5
    // Carryover blank when not entered
    const transport = spendRows.find((r) => r.getCell(3).value === 'Transport')!;
    expect(transport.getCell(5).value).toBeNull();
    expect(summary.totalSpent).toBe(2500 + 217 + (2590 - 1000) + 1200);

    const budget = wb.getWorksheet('Budget')!;
    const find = (label: string) => budget.getColumn(1).values.findIndex((v) => typeof v === 'string' && v.startsWith(label));
    expect(num(budget.getCell(`B${find('Daily allowance')}`).value)).toBe(30);
    expect(num(budget.getCell(`B${find('Amount left')}`).value)).toBe(300);
    expect(allowance).toMatchObject({ ok: true, dailyAllowance: 3000 });
  });

  it('writes descriptions and notes that start with formula characters as plain text', async () => {
    const { wb, bytes } = await build();
    const ws = wb.getWorksheet('Transactions')!;
    const values = ws.getColumn(2).values.concat(ws.getColumn(9).values);
    expect(values).toContain('=HYPERLINK("http://example.test","click")');
    expect(values).toContain('-cmd|calc');
    expect(values).toContain('+65 note');
    expect(values).toContain('@SUM(A1)');
    ws.eachRow((row) => row.eachCell((c) => expect(c.formula).toBeUndefined()));

    const zip = await JSZip.loadAsync(bytes);
    const sheetXml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(sheetXml).not.toContain('<f>');
    const shared = await zip.file('xl/sharedStrings.xml')!.async('string');
    expect(shared).toContain('=HYPERLINK(&quot;http://example.test&quot;,&quot;click&quot;)');
    const mainXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(mainXml).not.toContain('cash meals</f>');
  });
});
