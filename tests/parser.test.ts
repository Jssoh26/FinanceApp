import { describe, expect, it } from 'vitest';
import { parseOcbcFrank, StatementError, resolveDate, cleanDescription } from '@/lib/parser/ocbc';
import { extractPdfPages } from '@/lib/parser/extract';
import { fixtureBytes, fixturePages, pdfjsNode } from './helpers';
import summary from '../fixtures/synthetic-summary.json';

/** Expected rows for fixtures/ocbc-frank-synthetic.pdf (see scripts/make-fixtures.ts). */
const EXPECTED = [
  { txnDate: '2026-10-01', description: 'DEBIT PURCHASE KOPITIAM @ SAMPLE POINT S', debit: 520, credit: null, balance: 99480 },
  { txnDate: '2026-10-02', description: 'DEBIT PURCHASE BUS/MRT 100000001 S', debit: 217, credit: null, balance: 99263 },
  { txnDate: '2026-10-03', description: 'FUND TRANSFER via PayNow-Mobile from ALEX SAMPLE', debit: null, credit: 30000, balance: 129263 },
  { txnDate: '2026-10-05', description: 'FAST PAYMENT via PayNow-Mobile to Jamie', debit: 1500, credit: null, balance: 127763 },
  { txnDate: '2026-10-06', description: 'FAST PAYMENT via PayNow-UEN to NANYANG TECHNOLO', debit: 1000, credit: null, balance: 126763 },
  { txnDate: '2026-10-07', description: 'DEBIT PURCHASE SAMPLE LAUNDRY P LT S', debit: 150, credit: null, balance: 126613 },
  { txnDate: '2026-10-07', description: 'DEBIT PURCHASE SAMPLE LAUNDRY P LT S', debit: 150, credit: null, balance: 126463 },
  { txnDate: '2026-10-08', description: 'NETS QR SAMPLE MINCED MEAT NDL', debit: 500, credit: null, balance: 125963 },
  { txnDate: '2026-10-10', description: 'DEBIT PURCHASE SHOPEE SINGAPORE S', debit: 2590, credit: null, balance: 123373 },
  { txnDate: '2026-10-12', description: 'DEBIT PURCHASE SHOPEE SINGAPORE REFUND', debit: null, credit: 2590, balance: 125963 },
  { txnDate: '2026-10-14', description: 'FAST PAYMENT via PayNow-UEN to SINGTEL MOBILE', debit: 4200, credit: null, balance: 121763 },
  { txnDate: '2026-10-15', description: 'FUND TRANSFER via PayNow-Mobile to OWN ACCOUNT SAVINGS', debit: 10000, credit: null, balance: 111763 },
  { txnDate: '2026-10-20', description: 'DEBIT PURCHASE NETFLIX.COM S', debit: 1798, credit: null, balance: 109965 },
  { txnDate: '2026-10-31', description: 'CASH REBATE', debit: null, credit: 100, balance: 110065 },
  { txnDate: '2026-11-01', description: 'INTEREST CREDIT', debit: null, credit: 5, balance: 110070 },
];

describe('OCBC FRANK parser — synthetic statement', () => {
  it('matches every expected row (date, description, debit, credit, balance)', async () => {
    const r = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic.pdf'));
    expect(r.periodStart).toBe('2026-10-01');
    expect(r.periodEnd).toBe('2026-10-31');
    expect(r.openingBalance).toBe(summary.openingBalance);
    expect(r.closingBalance).toBe(summary.closing);
    expect(r.statementTotals).toEqual({ withdrawals: summary.totalWithdrawals, deposits: summary.totalDeposits });
    expect(r.warnings).toEqual([]);
    expect(r.rows.map(({ txnDate, description, debit, credit, balance }) => ({ txnDate, description, debit, credit, balance }))).toEqual(EXPECTED);
    expect(r.rows.every((row) => row.issues.length === 0)).toBe(true);
  });

  it('joins wrapped descriptions and drops card masks, date stamps and payment references', async () => {
    const r = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic.pdf'));
    const kopitiam = r.rows[0];
    expect(kopitiam.rawLines).toEqual(['DEBIT PURCHASE', '29/09/26', 'xx-0000 KOPITIAM @ SAMPLE', 'POINT', 'S']);
    expect(kopitiam.description).not.toMatch(/xx-0000|29\/09\/26/);
    const transferIn = r.rows[2];
    expect(transferIn.rawLines).toContain('OTHR - allowance');
    expect(transferIn.description).not.toMatch(/OTHR|allowance/);
  });

  it('skips the legend page and the rotated margin text; picks up the repeated header on page 3', async () => {
    const r = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic.pdf'));
    expect(r.rows.filter((x) => x.page === 2)).toHaveLength(0);
    expect(r.rows.filter((x) => x.page === 3)).toHaveLength(5);
    expect(r.rows.some((x) => /Oversea|Limited/.test(x.rawLines.join(' ')))).toBe(false);
  });

  it('assigns the next year for a January-crossing date and keeps value dates', () => {
    expect(resolveDate('01 NOV', '2026-10-01', '2026-10-31')).toBe('2026-11-01');
    expect(resolveDate('02 JAN', '2026-12-01', '2026-12-31')).toBe('2027-01-02');
    expect(resolveDate('31 DEC', '2027-01-01', '2027-01-31')).toBe('2026-12-31');
    expect(resolveDate('31 FEB', '2026-02-01', '2026-02-28')).toBeNull();
  });

  it('flags an unreadable amount and a balance mismatch', async () => {
    const r = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic-flags.pdf'));
    expect(r.rows[1].issues).toContain('missing_amount');
    expect(r.rows[4].issues).toContain('balance_mismatch');
    expect(r.warnings.some((w) => /Total Withdrawals/.test(w))).toBe(true);
  });

  it('cleanDescription keeps merchant text only', () => {
    expect(cleanDescription(['NETS QR', '23099817', 'NETS QR PURCHASE', 'SAMPLE STALL'])).toBe('NETS QR SAMPLE STALL');
  });
});

describe('PDF error handling', () => {
  it.each([
    ['encrypted-synthetic.pdf', 'encrypted'],
    ['scanned-synthetic.pdf', 'scanned'],
    ['other-bank-synthetic.pdf', 'unsupported'],
  ])('%s → %s', async (file, code) => {
    const run = async () => parseOcbcFrank(await extractPdfPages(pdfjsNode, fixtureBytes(file)));
    await expect(run()).rejects.toBeInstanceOf(StatementError);
    await expect(run()).rejects.toMatchObject({ code });
  });

  it('rejects a non-PDF file', async () => {
    const bytes = new TextEncoder().encode('this is not a pdf');
    await expect(extractPdfPages(pdfjsNode, bytes)).rejects.toMatchObject({ code: 'invalid_pdf' });
  });
});
