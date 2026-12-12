import { describe, expect, it } from 'vitest';
import type { PdfPage, PdfTextItem } from '@/lib/parser/ocbc';
import { parseOcbcFrank, StatementError } from '@/lib/parser/ocbc';
import {
  classifyHeader,
  dateParts,
  detectCurrency,
  detectDateOrder,
  detectIssuer,
  detectPeriod,
  parseGenericStatement,
  parseMoneyToken,
  resolveToken,
  trailingAmounts,
} from '@/lib/parser/generic';
import { parseStatement } from '@/lib/parser';
import { guessMerchant } from '@/lib/merchant';
import { fixturePages } from './helpers';

/** Build a page from [y, [x, text][]] rows. Width ≈ 4.4pt per character (8pt Helvetica). */
function page(rows: [number, [number, string][]][]): PdfPage {
  const items: PdfTextItem[] = [];
  for (const [y, cells] of rows) for (const [x, str] of cells) items.push({ str, x, y, w: str.length * 4.4 });
  return items;
}
/** Right-aligned cell ending at `right`. */
const R = (right: number, s: string): [number, string] => [right - s.length * 4.4, s];

describe('generic helpers', () => {
  it('reads money tokens with signs and markers', () => {
    expect(parseMoneyToken('1,234.56')).toMatchObject({ cents: 123456, negative: false, marker: null });
    expect(parseMoneyToken('-S$12.30')).toMatchObject({ cents: 1230, negative: true });
    expect(parseMoneyToken('(12.30)')).toMatchObject({ cents: 1230, negative: true });
    expect(parseMoneyToken('500.00 CR')).toMatchObject({ cents: 50000, marker: 'CR' });
    expect(parseMoneyToken('45.00-')).toMatchObject({ cents: 4500, negative: true });
    expect(parseMoneyToken('+50.00')).toMatchObject({ cents: 5000, plus: true });
    expect(parseMoneyToken('12')).toBeNull(); // bare integers are not amounts in decimal currencies
    expect(parseMoneyToken('1,200', true)).toMatchObject({ cents: 120000 });
  });

  it('peels trailing amounts off a text line', () => {
    const { rest, tokens } = trailingAmounts('01/10/2026 COFFEE SHOP 4.50 995.50');
    expect(rest).toBe('01/10/2026 COFFEE SHOP');
    expect(tokens.map((t) => t.cents)).toEqual([450, 99550]);
  });

  it('parses date tokens and detects order', () => {
    expect(dateParts('01 Jan 2026')).toMatchObject({ y: 2026, m: 1, d: 1 });
    expect(dateParts('01-JAN-26')).toMatchObject({ y: 2026, m: 1, d: 1 });
    expect(dateParts('Jan 5, 2026')).toMatchObject({ y: 2026, m: 1, d: 5 });
    expect(dateParts('2026-03-04')).toMatchObject({ y: 2026, m: 3, d: 4 });
    expect(dateParts('03/04')?.ambiguous).toEqual({ a: 3, b: 4 });
    expect(detectDateOrder(['01/15/2026', '02/03/2026'])).toEqual({ order: 'MDY', evidence: true });
    expect(detectDateOrder(['15/01/2026'])).toEqual({ order: 'DMY', evidence: true });
    expect(detectDateOrder(['03/04/2026'])).toEqual({ order: 'DMY', evidence: false });
    expect(resolveToken('03/04/2026', 'MDY', null, 2026).date).toBe('2026-03-04');
    expect(resolveToken('28 DEC', 'DMY', { start: '2025-12-20', end: '2026-01-19' }, 2026).date).toBe('2025-12-28');
    expect(resolveToken('31 FEB', 'DMY', { start: '2026-02-01', end: '2026-02-28' }, 2026).date).toBeNull();
  });

  it('finds the statement period', () => {
    expect(detectPeriod('Statement period: 01 Jan 2026 to 31 Jan 2026', 'DMY')).toEqual({ start: '2026-01-01', end: '2026-01-31' });
    expect(detectPeriod('For the period 01/02/2026 - 28/02/2026', 'DMY')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(detectPeriod('Statement Date: 15 Feb 2026', 'DMY')).toEqual({ start: '2026-01-12', end: '2026-02-15' });
  });

  it('detects issuer and currency', () => {
    expect(detectIssuer('POSB Savings Account statement')?.code).toBe('POSB');
    expect(detectIssuer('UNITED OVERSEAS BANK LIMITED')?.code).toBe('UOB');
    expect(detectIssuer('Nothing recognisable')).toBeNull();
    expect(detectCurrency('Amount (USD) ... USD 12.00', 'SGD')).toBe('USD');
    expect(detectCurrency('Withdrawal (SGD) Deposit (SGD) ... USD 25.00 USD 3.00 USD 4.00', 'SGD')).toBe('SGD');
    expect(detectCurrency('no hints', 'MYR')).toBe('MYR');
  });

  it('classifies header words', () => {
    expect(classifyHeader('Transaction Date')).toBe('date');
    expect(classifyHeader('Withdrawal (SGD)')).toBe('debit');
    expect(classifyHeader('Deposits')).toBe('credit');
    expect(classifyHeader('Money out')).toBe('debit');
    expect(classifyHeader('Amount (SGD)')).toBe('amount');
    expect(classifyHeader('Balance')).toBe('balance');
    expect(classifyHeader('Description')).toBe('desc');
  });

  it('guesses merchant names', () => {
    expect(guessMerchant('DEBIT PURCHASE STARBUCKS @ RAFFLES SINGAPORE SG')).toBe('Starbucks @ Raffles');
    expect(guessMerchant('POS 12345678 FAIRPRICE XTRA')).toBe('Fairprice Xtra');
    expect(guessMerchant('FAST PAYMENT to SAMPLE PERSON via PayNow-Mobile')).toBe('Sample Person');
    expect(guessMerchant('')).toBeNull();
  });
});

describe('generic statement parser', () => {
  it('reads a column-layout bank statement with wrapped rows and checks balances', () => {
    const p = page([
      [800, [[50, 'POSB'], [300, 'Statement of Account']]],
      [780, [[50, 'Statement period: 01 Jan 2026 to 31 Jan 2026']]],
      [740, [[50, 'Date'], [110, 'Description'], [330, 'Withdrawal (SGD)'], [420, 'Deposit (SGD)'], [500, 'Balance (SGD)']]],
      [725, [[110, 'Balance Brought Forward'], R(560, '1,000.00')]],
      [710, [[50, '02 Jan'], [110, 'DEBIT PURCHASE'], R(400, '6.80'), R(560, '993.20')]],
      [700, [[110, 'STARBUCKS @ RAFFLES SINGAPORE SG']]],
      [690, [[110, '7-11 BEDOK']]],
      [675, [[50, '05 Jan'], [110, 'SALARY ACME PTE LTD'], R(480, '2,500.00'), R(560, '3,493.20')]],
      [660, [[50, '09 Jan'], [110, 'GIRO SINGTEL MOBILE'], R(400, '45.00'), R(560, '3,448.20')]],
      [645, [[110, 'Balance Carried Forward'], R(560, '3,448.20')]],
    ]);
    const r = parseGenericStatement([p]);
    expect(r.bank).toBe('POSB');
    expect(r.layout).toBe('columns');
    expect(r.currency).toBe('SGD');
    expect(r.periodStart).toBe('2026-01-01');
    expect(r.openingBalance).toBe(100000);
    expect(r.closingBalance).toBe(344820);
    expect(r.rows).toHaveLength(3);
    expect(r.rows.map((x) => [x.txnDate, x.debit, x.credit, x.balance])).toEqual([
      ['2026-01-02', 680, null, 99320],
      ['2026-01-05', null, 250000, 349320],
      ['2026-01-09', 4500, null, 344820],
    ]);
    expect(r.rows[0].description).toContain('STARBUCKS');
    expect(r.rows[0].description).toContain('7-11 BEDOK'); // wrapped, not a new row
    expect(r.rows.every((x) => x.issues.length === 0)).toBe(true);
    expect(r.rows.every((x) => (x.confidence ?? 0) >= 0.9)).toBe(true);
  });

  it('reads a text-layout credit card statement with CR payments and foreign amounts', () => {
    const p = page([
      [800, [[50, 'EXAMPLE CARD SERVICES  CREDIT CARD STATEMENT']]],
      [785, [[50, 'Statement Date 15 Feb 2026   Payment Due Date 08 Mar 2026']]],
      [760, [[50, 'Previous balance 120.00']]],
      [745, [[50, '18 JAN 19 JAN STARBUCKS SINGAPORE SG 6.80']]],
      [730, [[50, '25 JAN 26 JAN PAYMENT - THANK YOU 120.00 CR']]],
      [715, [[50, '01 FEB 03 FEB AMAZON.COM SEATTLE US 34.10']]],
      [705, [[50, 'USD 25.00']]],
      [690, [[50, 'Total 40.90']]],
    ]);
    const r = parseGenericStatement([p]);
    expect(r.docType).toBe('card');
    expect(r.layout).toBe('text');
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ txnDate: '2026-01-18', valueDate: '2026-01-19', debit: 680, credit: null });
    expect(r.rows[1]).toMatchObject({ credit: 12000, debit: null });
    expect(r.rows[2]).toMatchObject({ debit: 3410, originalAmount: 2500, originalCurrency: 'USD' });
    expect(r.rows[2].description).not.toMatch(/USD/);
    expect(r.openingBalance).toBeNull(); // card balances are amounts owed, not running balances
  });

  it('reads an e-wallet statement with a signed amount column', () => {
    const p = page([
      [800, [[50, 'GrabPay Wallet Statement']]],
      [785, [[50, '01 Mar 2026 - 31 Mar 2026']]],
      [760, [[50, 'Date'], [130, 'Description'], [420, 'Amount (SGD)']]],
      [745, [[50, '02 Mar 2026'], [130, 'Top up from card'], R(470, '+50.00')]],
      [730, [[50, '03 Mar 2026'], [130, 'GrabFood - Sample Kitchen'], R(470, '-12.30')]],
      [715, [[50, '04 Mar 2026'], [130, 'Refund GrabFood'], R(470, '4.00')]],
    ]);
    const r = parseGenericStatement([p]);
    expect(r.bank).toBe('GRABPAY');
    expect(r.docType).toBe('wallet');
    expect(r.rows.map((x) => [x.debit, x.credit])).toEqual([
      [null, 5000],
      [1230, null],
      [null, 400],
    ]);
    expect(r.rows.some((x) => x.issues.includes('uncertain_direction'))).toBe(false);
  });

  it('detects month/day order from a US statement', () => {
    const p = page([
      [800, [[50, 'Bank of America checking statement']]],
      [780, [[50, 'Date'], [110, 'Description'], [400, 'Amount'], [500, 'Balance']]],
      [765, [[50, 'Beginning balance'], R(540, '1,000.00')]],
      [750, [[50, '01/15/2026'], [110, 'COFFEE'], R(440, '-4.50'), R(540, '995.50')]],
      [735, [[50, '02/03/2026'], [110, 'PAYROLL'], R(440, '200.00'), R(540, '1,195.50')]],
    ]);
    const r = parseGenericStatement([p], { defaultCurrency: 'USD' });
    expect(r.dateOrder).toBe('MDY');
    expect(r.rows.map((x) => x.txnDate)).toEqual(['2026-01-15', '2026-02-03']);
    expect(r.rows.map((x) => [x.debit, x.credit])).toEqual([
      [450, null],
      [null, 20000],
    ]);
    expect(r.currency).toBe('USD');
  });

  it('uses the balance delta for unsigned text amounts and flags guesses', () => {
    const p = page([
      [800, [[50, 'Savings account statement  01/03/2026 to 31/03/2026']]],
      [780, [[50, 'Opening balance 500.00']]],
      [765, [[50, '02/03/2026 TRANSFER 100.00 400.00']]],
      [750, [[50, '05/03/2026 TRANSFER 50.00 450.00']]],
      [735, [[50, '06/03/2026 SOMETHING 10.00 999.00']]],
    ]);
    const r = parseGenericStatement([p]);
    expect(r.rows[0]).toMatchObject({ debit: 10000, credit: null });
    expect(r.rows[1]).toMatchObject({ credit: 5000, debit: null });
    expect(r.rows[2].issues).toContain('uncertain_direction');
    expect(r.rows[2].issues).toContain('balance_mismatch');
    expect(r.rows[2].confidence!).toBeLessThan(0.5);
  });

  it('keeps separate balance chains for multi-account statements', () => {
    const p = page([
      [800, [[50, 'Consolidated statement 01 Apr 2026 to 30 Apr 2026']]],
      [780, [[50, 'Date'], [110, 'Description'], [330, 'Withdrawal'], [420, 'Deposit'], [500, 'Balance']]],
      [765, [[110, 'Balance B/F'], R(540, '100.00')]],
      [750, [[50, '02 Apr'], [110, 'A'], R(370, '10.00'), R(540, '90.00')]],
      [735, [[110, 'Balance B/F'], R(540, '5,000.00')]],
      [720, [[50, '03 Apr'], [110, 'B'], R(450, '1.00'), R(540, '5,001.00')]],
    ]);
    const r = parseGenericStatement([p]);
    expect(r.rows.every((x) => !x.issues.includes('balance_mismatch'))).toBe(true);
    expect(r.warnings.some((w) => /more than one account/.test(w))).toBe(true);
  });

  it('rejects documents that are not statements', () => {
    const letter = page([[800, [[50, 'Dear customer, thank you for your letter of enquiry.']]]]);
    expect(() => parseGenericStatement([letter])).toThrow(StatementError);
    try {
      parseGenericStatement([letter]);
    } catch (e) {
      expect((e as StatementError).code).toBe('unsupported');
    }
    const empty = page([[800, [[50, 'Account statement for the month: no activity recorded']]]]);
    expect(() => parseGenericStatement([empty])).toThrow(/no transaction rows/);
  });

  it('routes receipts away from the statement importer', () => {
    const receipt = page([
      [800, [[50, 'SAMPLE CAFE TAX INVOICE']]],
      [780, [[50, '12/03/2026 Latte 5.50']]],
      [765, [[50, 'Subtotal 5.50']]],
    ]);
    expect(() => parseStatement([receipt])).toThrow(/receipt/);
  });
});

describe('dispatcher with PDF fixtures', () => {
  it('keeps OCBC FRANK on its dedicated parser', async () => {
    const r = parseStatement(await fixturePages('ocbc-frank-synthetic.pdf'));
    expect(r.layout).toBe('ocbc_frank');
    expect(r.rows).toHaveLength(15);
  });

  it('the generic parser agrees with the dedicated parser on the FRANK layout', async () => {
    for (const f of ['ocbc-frank-synthetic.pdf', 'ocbc-frank-synthetic-flags.pdf']) {
      const pages = await fixturePages(f);
      const strip = (issues: string[]) => issues.filter((i) => i !== 'balance_mismatch' || !issues.includes('missing_amount'));
      const a = parseOcbcFrank(pages).rows.map((x) => [x.txnDate, x.debit, x.credit, x.balance, strip(x.issues)]);
      const b = parseGenericStatement(pages).rows.map((x) => [x.txnDate, x.debit, x.credit, x.balance, strip(x.issues)]);
      expect(b).toEqual(a);
    }
  });

  it('reads another bank with the generic parser and flags the guess', async () => {
    const r = parseStatement(await fixturePages('other-bank-synthetic.pdf'));
    expect(r.bank).toBe('GENERIC');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ txnDate: '2026-10-01', debit: 450, balance: 99550 });
    expect(r.rows[0].issues).toContain('uncertain_direction');
    expect(r.warnings.some((w) => /day\/month/.test(w))).toBe(true);
  });
});
