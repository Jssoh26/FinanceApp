import { describe, expect, it } from 'vitest';
import { normaliseOcrLine, parseReceiptText } from '@/lib/receipt';
import { classifyColumn, detectDelimiter, detectTable, guessMapping, readDelimited, tableToStatement } from '@/lib/parser/csv';

const TODAY = '2026-12-11';

describe('receipt parser', () => {
  it('reads a cafe receipt with service charge and exclusive GST', () => {
    const r = parseReceiptText(
      [
        'SAMPLE CAFE PTE LTD',
        '123 Sample Road #01-01 Singapore 000000',
        'GST Reg No: M2-0000000-0',
        'TAX INVOICE',
        'Date: 12/03/2026 13:45',
        'Table 5  Cashier: 01',
        '1 Coffee 5.50',
        '1 Sandwich 8.90',
        '1 Cake 6.00',
        'Subtotal 20.40',
        'Svc Chg 10% 2.04',
        'GST 9% 2.02',
        'TOTAL 24.46',
        'VISA 24.46',
        'Thank you!',
      ].join('\n'),
      { currency: 'SGD', today: TODAY },
    );
    expect(r.merchant).toBe('Sample Cafe');
    expect(r.date).toBe('2026-03-12');
    expect(r.time).toBe('13:45');
    expect(r.items.map((i) => [i.name, i.quantity, i.total])).toEqual([
      ['Coffee', 1, 550],
      ['Sandwich', 1, 890],
      ['Cake', 1, 600],
    ]);
    expect(r).toMatchObject({ subtotal: 2040, serviceCharge: 204, tax: 202, taxLabel: 'GST', taxInclusive: false, total: 2446, paymentMethod: 'Visa' });
    expect(r.checks).toEqual({ itemsMatch: true, totalMatches: true });
    expect(r.confidence).toBeGreaterThanOrEqual(0.9);
    expect(r.warnings).toEqual([]);
  });

  it('reads a supermarket receipt with quantities, a line discount and inclusive GST', () => {
    const r = parseReceiptText(
      [
        'FAIRDEAL MART',
        'Blk 1 Example Ave #01-23',
        '05 Nov 2026 6:05 PM',
        '2 x Milk 1L @ 3.20 6.40',
        'Bread 2.50',
        'Eggs 10s 4.10',
        '  Member Disc -0.50',
        'Bananas 1.2kg 3.00',
        'SUBTOTAL 15.50',
        'TOTAL 15.50',
        'NETS 15.50',
        'GST 9% incl. 1.28',
        'Change 0.00',
      ].join('\n'),
      { currency: 'SGD', today: TODAY },
    );
    expect(r.merchant).toBe('Fairdeal Mart');
    expect(r.date).toBe('2026-11-05');
    expect(r.time).toBe('18:05');
    expect(r.items).toHaveLength(4);
    expect(r.items[0]).toMatchObject({ name: 'Milk 1L', quantity: 2, unitPrice: 320, total: 640 });
    expect(r.items[2]).toMatchObject({ name: 'Eggs 10s', discount: 50, total: 360 });
    expect(r).toMatchObject({ total: 1550, tax: 128, taxInclusive: true, paymentMethod: 'NETS' });
    expect(r.checks).toEqual({ itemsMatch: true, totalMatches: true });
  });

  it('flags receipts that do not add up and never invents a total silently', () => {
    const r = parseReceiptText(['SHOP', '01/02/2026', 'Thing 3.00', 'Other 4.00', 'Subtotal 9.00', 'Total 9.00'].join('\n'), {
      currency: 'SGD',
      today: TODAY,
    });
    expect(r.checks.itemsMatch).toBe(false);
    expect(r.warnings.some((w) => /do not add up/.test(w))).toBe(true);

    const noTotal = parseReceiptText(['KIOSK', '01/02/2026', 'Snack 2.00', 'Drink 1.50'].join('\n'), { currency: 'SGD', today: TODAY });
    expect(noTotal.total).toBe(350);
    expect(noTotal.totalEstimated).toBe(true);
    expect(noTotal.warnings.some((w) => /No total line could be read/.test(w))).toBe(true);
  });

  it('joins an item name with a quantity line below it', () => {
    const r = parseReceiptText(['MINI MART', '02/02/2026', 'Milk 1L', '2 @ 3.20 6.40', 'TOTAL 6.40'].join('\n'), { currency: 'SGD', today: TODAY });
    expect(r.items).toEqual([{ name: 'Milk 1L', quantity: 2, unitPrice: 320, total: 640, discount: 0 }]);
    expect(r.checks.totalMatches).toBe(true);
  });

  it('fixes common OCR slips in numbers', () => {
    expect(normaliseOcrLine('Coffee  1O.5O')).toBe('Coffee 10.50');
    expect(normaliseOcrLine('Tea 3 . 20')).toBe('Tea 3.20');
  });

  it('detects currency from the receipt', () => {
    const r = parseReceiptText(['KEDAI', '01/02/2026', 'Nasi RM 8.50', 'Total RM 8.50'].join('\n'), { currency: 'SGD', today: TODAY });
    expect(r.currency).toBe('MYR');
    expect(r.total).toBe(850);
  });
});

describe('CSV import', () => {
  it('reads quoted CSV with a BOM and detects the delimiter', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    const g = readDelimited('﻿Date,Description,Amount\n01/02/2026,"Coffee, large",-4.50\n02/02/2026,"Say ""hi""",10.00\n');
    expect(g).toEqual([
      ['Date', 'Description', 'Amount'],
      ['01/02/2026', 'Coffee, large', '-4.50'],
      ['02/02/2026', 'Say "hi"', '10.00'],
    ]);
  });

  it('classifies common header names', () => {
    expect(classifyColumn('Transaction Date')).toBe('date');
    expect(classifyColumn('Posting date')).toBe('valueDate');
    expect(classifyColumn('Withdrawal Amount (SGD)')).toBe('debit');
    expect(classifyColumn('Paid in')).toBe('credit');
    expect(classifyColumn('Running Balance')).toBe('balance');
    expect(classifyColumn('Dr/Cr')).toBe('direction');
    expect(guessMapping(['Date', 'Payee', 'Amount']).description).toEqual([1]);
  });

  it('skips preamble rows and maps debit/credit columns', () => {
    const grid = readDelimited(
      [
        'Account Details For:,Sample Savings',
        'Statement as at:,31 Jan 2026',
        '',
        'Transaction Date,Reference,Debit Amount,Credit Amount,Transaction Ref1',
        '05 Jan 2026,POS,12.30,,SAMPLE BAKERY',
        '06 Jan 2026,SAL,,2500.00,SALARY',
        '07 Jan 2026,ATM,,,',
      ].join('\n'),
    );
    const t = detectTable(grid);
    expect(t.headerRow).toBe(2);
    expect(t.mapping).toMatchObject({ date: 0, debit: 2, credit: 3, reference: 1 });
    t.mapping.description = [4];
    const r = tableToStatement(t, t.mapping, { currency: 'SGD', today: TODAY });
    expect(r.layout).toBe('csv');
    expect(r.rows.map((x) => [x.txnDate, x.debit, x.credit, x.description])).toEqual([
      ['2026-01-05', 1230, null, 'SAMPLE BAKERY'],
      ['2026-01-06', null, 250000, 'SALARY'],
      ['2026-01-07', null, null, ''],
    ]);
    expect(r.rows[2].issues).toContain('missing_amount');
  });

  it('handles signed amounts, indicator columns and multi-currency rows', () => {
    const t = detectTable(readDelimited('Date,Description,Amount,Currency\n2026-03-01,Top up,50.00,SGD\n2026-03-02,Cafe Paris,-4.20,EUR\n'));
    const r = tableToStatement(t, t.mapping, { currency: 'SGD', docType: 'wallet', today: TODAY });
    expect(r.rows.map((x) => [x.debit, x.credit, x.currency])).toEqual([
      [null, 5000, 'SGD'],
      [420, null, 'EUR'],
    ]);

    const t2 = detectTable(readDelimited('Date,Details,Amount,Dr/Cr\n01/03/2026,Shop,10.00,DR\n02/03/2026,Refund,3.00,CR\n'));
    const r2 = tableToStatement(t2, t2.mapping, { currency: 'SGD', today: TODAY });
    expect(r2.rows.map((x) => [x.debit, x.credit])).toEqual([
      [1000, null],
      [null, 300],
    ]);

    const t3 = detectTable(readDelimited('Date,Details,Amount\n01/03/2026,Shop,10.00\n'));
    const r3 = tableToStatement(t3, t3.mapping, { currency: 'SGD', today: TODAY });
    expect(r3.rows[0].issues).toContain('uncertain_direction');
  });

  it('infers columns when there is no header', () => {
    const t = detectTable(readDelimited('15/01/2026,COFFEE,4.50,995.50\n16/01/2026,BOOK,12.00,983.50\n'));
    expect(t.headerRow).toBe(-1);
    expect(t.mapping).toMatchObject({ date: 0, description: [1], amount: 2, balance: 3 });
  });

  it('asks for a mapping when the date or amount column is unknown', () => {
    const t = detectTable(readDelimited('Foo,Bar\nx,y\n'));
    expect(() => tableToStatement(t, t.mapping, { currency: 'SGD' })).toThrow(/date/);
  });
});
