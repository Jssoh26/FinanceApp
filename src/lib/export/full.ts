/**
 * "Download all my data": CSV, JSON and Excel builders for the rows from exportMyData().
 * Text that a spreadsheet could treat as a formula is neutralised in CSV; Excel cells are written
 * as plain strings (ExcelJS never turns a JS string into a formula).
 */
import ExcelJS from 'exceljs';

type Row = Record<string, unknown>;
export interface ExportTable {
  table: string;
  label: string;
  rows: Row[];
}

/** Columns that only repeat the account owner's id on every row. */
const SKIP = new Set(['user_id']);

export function columnsOf(rows: Row[]): string[] {
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const r of rows)
    for (const k of Object.keys(r)) {
      if (seen.has(k) || SKIP.has(k)) continue;
      seen.add(k);
      cols.push(k);
    }
  return cols;
}

function plain(v: unknown): string | number | boolean | null {
  if (v == null) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

/** Prefix values a spreadsheet would run as a formula (CSV injection). */
export function csvCell(v: unknown): string {
  const p = plain(v);
  if (p == null) return '';
  let s = String(p);
  if (typeof p === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[]): string {
  const cols = columnsOf(rows);
  const lines = [cols.map(csvCell).join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function toJson(tables: ExportTable[], exportedAt: string): string {
  return JSON.stringify(
    {
      app: 'StashIt',
      exported_at: exportedAt,
      note: 'Amounts are in the currency stated on each row. Statement files and receipt photos are not included.',
      tables: Object.fromEntries(tables.map((t) => [t.table, t.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !SKIP.has(k))))])),
    },
    null,
    2,
  );
}

export async function toXlsx(tables: ExportTable[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'StashIt';
  wb.created = new Date(0);
  const used = new Set<string>();
  for (const t of tables) {
    if (!t.rows.length) continue;
    let name = t.label.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    while (used.has(name)) name = `${name.slice(0, 28)} ${used.size}`;
    used.add(name);
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const cols = columnsOf(t.rows);
    ws.addRow(cols).font = { bold: true };
    for (const r of t.rows) ws.addRow(cols.map((c) => plain(r[c])));
    cols.forEach((c, i) => (ws.getColumn(i + 1).width = Math.min(40, Math.max(10, c.length + 2))));
  }
  if (used.size === 0) wb.addWorksheet('Empty').addRow(['No data saved yet']);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export function download(bytes: Uint8Array | string, filename: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
