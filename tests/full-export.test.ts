import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { columnsOf, csvCell, toCsv, toJson, toXlsx } from '@/lib/export/full';

describe('full data export', () => {
  it('neutralises formula-like text in CSV and quotes special characters', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+65 9123')).toBe("'+65 9123");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell(-12.5)).toBe('-12.5');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });

  it('drops the owner id column and keeps every other column', () => {
    const rows = [
      { id: '1', user_id: 'me', amount: 5.2 },
      { id: '2', user_id: 'me', note: 'x' },
    ];
    expect(columnsOf(rows)).toEqual(['id', 'amount', 'note']);
    const csv = toCsv(rows);
    expect(csv.startsWith('﻿id,amount,note\r\n1,5.2,\r\n2,,x')).toBe(true);
    expect(csv).not.toContain('me');
    const json = JSON.parse(toJson([{ table: 'transactions', label: 'Transactions', rows }], '2026-12-11T00:00:00Z'));
    expect(json.tables.transactions[0]).toEqual({ id: '1', amount: 5.2 });
  });

  it('writes one sheet per non-empty table with text never stored as a formula', async () => {
    const bytes = await toXlsx([
      { table: 'transactions', label: 'Transactions', rows: [{ id: '1', user_id: 'me', description: '=1+1', amount: 3 }] },
      { table: 'goals', label: 'Goals', rows: [] },
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Transactions']);
    const cell = wb.getWorksheet('Transactions')!.getCell('B2');
    expect(cell.value).toBe('=1+1');
    expect(cell.formula).toBeUndefined();
  });
});
