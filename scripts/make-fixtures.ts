/**
 * Generates SYNTHETIC statement PDFs that reproduce the OCBC FRANK e-statement layout
 * (column x-positions, header repeated per page, legend page, wrapped descriptions, rotated
 * margin text, footer, BALANCE B/F / C/F and Total Withdrawals/Deposits lines).
 * All names, numbers and merchants are fictional.
 *
 *   npm run fixtures
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('fixtures');
mkdirSync(OUT, { recursive: true });

// Column geometry measured from the OCBC layout (PDF points, A4 portrait).
const X = { date: 46.2, value: 91.6, desc: 136.9, cheque: 233.3, wHdr: 331.0, dHdr: 426.4, bHdr: 512.1 };
const RIGHT = { w: 379.0, d: 468.0, b: 560.4 };
const SIZE = 7.5;
const LINE = 9.8;

export interface SynthRow {
  date: string;
  value: string;
  lines: string[];
  w?: string;
  d?: string;
  /** Override the printed balance (to simulate a misprint / misread). */
  balanceOverride?: string;
  /** Print this text in the withdrawal column instead of a number (unreadable amount). */
  garbledAmount?: string;
}

const PAGE1: SynthRow[] = [
  { date: '01 OCT', value: '01 OCT', lines: ['DEBIT PURCHASE', '29/09/26', 'xx-0000 KOPITIAM @ SAMPLE', 'POINT', 'S'], w: '5.20' },
  { date: '02 OCT', value: '02 OCT', lines: ['DEBIT PURCHASE', '30/09/26', 'xx-0000 BUS/MRT 100000001', 'S'], w: '2.17' },
  { date: '03 OCT', value: '03 OCT', lines: ['FUND TRANSFER', 'via PayNow-Mobile', 'from ALEX SAMPLE', 'OTHR - allowance'], d: '300.00' },
  { date: '05 OCT', value: '05 OCT', lines: ['FAST PAYMENT', 'via PayNow-Mobile', 'to Jamie', 'OTHR-OTHR'], w: '15.00' },
  { date: '06 OCT', value: '06 OCT', lines: ['FAST PAYMENT', 'via PayNow-UEN', 'to NANYANG TECHNOLO', 'OTHR-INV-0000000001'], w: '10.00' },
  { date: '07 OCT', value: '07 OCT', lines: ['DEBIT PURCHASE', '05/10/26', 'xx-0000 SAMPLE LAUNDRY P', 'LT', 'S'], w: '1.50' },
  { date: '07 OCT', value: '07 OCT', lines: ['DEBIT PURCHASE', '05/10/26', 'xx-0000 SAMPLE LAUNDRY P', 'LT', 'S'], w: '1.50' },
  { date: '08 OCT', value: '08 OCT', lines: ['NETS QR', '10000001', 'NETS QR PURCHASE', 'SAMPLE MINCED MEAT NDL'], w: '5.00' },
  { date: '10 OCT', value: '10 OCT', lines: ['DEBIT PURCHASE', '08/10/26', 'xx-0000 SHOPEE SINGAPORE', 'S'], w: '25.90' },
  { date: '12 OCT', value: '12 OCT', lines: ['DEBIT PURCHASE', '11/10/26', 'xx-0000 SHOPEE SINGAPORE', 'REFUND'], d: '25.90' },
];
const PAGE3: SynthRow[] = [
  { date: '14 OCT', value: '14 OCT', lines: ['FAST PAYMENT', 'via PayNow-UEN', 'to SINGTEL MOBILE', 'OTHR-BILL'], w: '42.00' },
  { date: '15 OCT', value: '15 OCT', lines: ['FUND TRANSFER', 'via PayNow-Mobile', 'to OWN ACCOUNT SAVINGS', 'OTHR - OTHR'], w: '100.00' },
  { date: '20 OCT', value: '20 OCT', lines: ['DEBIT PURCHASE', '18/10/26', 'xx-0000 NETFLIX.COM', 'S'], w: '17.98' },
  { date: '31 OCT', value: '31 OCT', lines: ['CASH REBATE'], d: '1.00' },
  { date: '01 NOV', value: '31 OCT', lines: ['INTEREST CREDIT'], d: '0.05' },
];

const OPENING = 1000.0;

function cents(s: string) {
  return Math.round(Number(s.replace(/,/g, '')) * 100);
}
function fmt(c: number) {
  return (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function rightText(page: PDFPage, font: PDFFont, text: string, right: number, y: number) {
  const w = font.widthOfTextAtSize(text, SIZE);
  page.drawText(text, { x: right - w, y, size: SIZE, font });
}

function drawLetterhead(page: PDFPage, font: PDFFont, bold: PDFFont, pageNo: number, total: number, first: boolean) {
  page.drawText('OCBC Bank', { x: 405, y: 813.5, size: 8, font: bold });
  page.drawText('65 Chulia Street, OCBC Centre', { x: 405, y: 803.6, size: 7, font });
  page.drawText('Singapore 049513', { x: 405, y: 793.7, size: 7, font });
  if (first) {
    page.drawText('SAMPLE ACCOUNT HOLDER', { x: 51.9, y: 704.2, size: 8, font });
    page.drawText('1 SAMPLE STREET', { x: 51.9, y: 691.0, size: 8, font });
    page.drawText('SINGAPORE 000000', { x: 51.9, y: 681.3, size: 8, font });
    page.drawText('STATEMENT OF ACCOUNT', { x: 406.6, y: 705.1, size: 12, font: bold });
  }
  rightText(page, font, `Page ${pageNo} of ${total}`, 571.7, 692.4);
}

function drawTableHeader(page: PDFPage, font: PDFFont, bold: PDFFont) {
  page.drawText('OCBC FRANK ACCOUNT', { x: 46.2, y: 595.0, size: 9, font: bold });
  rightText(page, bold, '1 OCT 2026 TO 31 OCT 2026', 568.1, 595.6);
  page.drawText('Account No. 000000000000', { x: 46.2, y: 580.0, size: 8, font });
  page.drawText('Transaction', { x: X.date, y: 564.7, size: SIZE, font: bold });
  page.drawText('Value', { x: X.value, y: 564.7, size: SIZE, font: bold });
  for (const [label, x] of [
    ['Date', X.date],
    ['Date', X.value],
    ['Description', X.desc],
    ['Cheque', X.cheque],
    ['Withdrawal', X.wHdr],
    ['Deposit', X.dHdr],
    ['Balance', X.bHdr],
  ] as const) {
    page.drawText(label, { x, y: 551.5, size: SIZE, font: bold });
  }
}

function drawFooter(page: PDFPage, font: PDFFont, bold: PDFFont, n: number) {
  page.drawText('Deposit Insurance Scheme', { x: 18.8, y: 41.0, size: 7, font: bold });
  page.drawText('Singapore dollar deposits of non-bank depositors are insured by the Singapore Deposit Insurance Corporation (synthetic sample text).', {
    x: 19.5,
    y: 32.7,
    size: 5.5,
    font,
  });
  page.drawText(`SYNTH\\${n}`, { x: 488.4, y: 43.3, size: 6, font });
  // Rotated legal text in the right margin, as on the real statement.
  page.drawText('Oversea-Chinese Banking Corporation Limited', { x: 579.5, y: 300, size: 6, font, rotate: degrees(90) });
  page.drawText('Co. Reg. No.: 000000000X', { x: 586.7, y: 330, size: 6, font, rotate: degrees(90) });
}

function drawRows(page: PDFPage, font: PDFFont, rows: SynthRow[], startY: number, balanceRef: { value: number }, opts: { rotatedInsideRow?: boolean } = {}) {
  let y = startY;
  for (const r of rows) {
    page.drawText(r.date, { x: X.date, y, size: SIZE, font });
    page.drawText(r.value, { x: X.value, y, size: SIZE, font });
    if (r.w) balanceRef.value -= cents(r.w);
    if (r.d) balanceRef.value += cents(r.d);
    if (r.garbledAmount) rightText(page, font, r.garbledAmount, RIGHT.w, y);
    else if (r.w) rightText(page, font, r.w, RIGHT.w, y);
    if (r.d) rightText(page, font, r.d, RIGHT.d, y);
    rightText(page, font, r.balanceOverride ?? fmt(balanceRef.value), RIGHT.b, y);
    r.lines.forEach((l, i) => page.drawText(l, { x: X.desc, y: y - i * LINE, size: SIZE, font }));
    if (opts.rotatedInsideRow) {
      page.drawText('Oversea-Chinese Banking Corporation Limited', { x: 579.5, y: y - LINE, size: 6, font, rotate: degrees(90) });
    }
    y -= Math.max(r.lines.length, 1) * LINE + 6;
  }
  return y;
}

async function makeStatement(file: string, page1: SynthRow[], page3: SynthRow[]) {
  const doc = await PDFDocument.create();
  doc.setTitle('Synthetic OCBC FRANK statement');
  doc.setCreationDate(new Date('2026-11-01T00:00:00Z'));
  doc.setModificationDate(new Date('2026-11-01T00:00:00Z'));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const bal = { value: Math.round(OPENING * 100) };

  // Page 1: opening balance + first rows
  const p1 = doc.addPage([595.28, 841.89]);
  drawLetterhead(p1, font, bold, 1, 3, true);
  drawTableHeader(p1, font, bold);
  p1.drawText('BALANCE B/F', { x: X.desc, y: 535.0, size: SIZE, font });
  rightText(p1, font, fmt(bal.value), RIGHT.b, 534.5);
  drawRows(p1, font, page1, 520.3, bal, { rotatedInsideRow: true });
  drawFooter(p1, font, bold, 1);

  // Page 2: transaction-code legend (no transactions)
  const p2 = doc.addPage([595.28, 841.89]);
  drawLetterhead(p2, font, bold, 2, 3, false);
  p2.drawText('TRANSACTION CODE', { x: 51.9, y: 773.5, size: 7, font: bold });
  p2.drawText('DESCRIPTION', { x: 125.6, y: 773.5, size: 7, font: bold });
  [
    ['DR', 'Debit'],
    ['CR', 'Credit'],
    ['INT', 'Interest'],
    ['NETS', 'NETS'],
    ['10 OCT', 'Sample legend text that looks like a date'],
  ].forEach(([code, desc], i) => {
    p2.drawText(code, { x: 51.9, y: 762.1 - i * 6.6, size: 6, font });
    p2.drawText(desc, { x: 125.6, y: 762.1 - i * 6.6, size: 6, font });
  });
  drawFooter(p2, font, bold, 2);

  // Page 3: header repeated, remaining rows, closing lines
  const p3 = doc.addPage([595.28, 841.89]);
  drawLetterhead(p3, font, bold, 3, 3, false);
  drawTableHeader(p3, font, bold);
  let y = drawRows(p3, font, page3, 520.3, bal);
  y -= 4;
  p3.drawText('BALANCE C/F', { x: X.desc, y, size: SIZE, font });
  rightText(p3, font, fmt(bal.value), RIGHT.b, y);
  y -= 20;
  const all = [...page1, ...page3];
  const tw = all.reduce((n, r) => n + (r.w ? cents(r.w) : 0), 0);
  const td = all.reduce((n, r) => n + (r.d ? cents(r.d) : 0), 0);
  p3.drawText('Total Withdrawals/Deposits', { x: X.desc, y, size: SIZE, font });
  rightText(p3, font, fmt(tw), RIGHT.w, y);
  rightText(p3, font, fmt(td), RIGHT.d, y);
  p3.drawText('Total Interest Paid This Year', { x: X.desc, y: y - LINE, size: SIZE, font });
  rightText(p3, font, '0.05', RIGHT.d, y - LINE);
  drawFooter(p3, font, bold, 3);

  writeFileSync(path.join(OUT, file), await doc.save({ useObjectStreams: false }));
  return { closing: bal.value, totalWithdrawals: tw, totalDeposits: td };
}

async function makeScanned() {
  // Image-only page: shapes, no text layer.
  const doc = await PDFDocument.create();
  const p = doc.addPage([595.28, 841.89]);
  for (let i = 0; i < 30; i++) p.drawRectangle({ x: 40, y: 780 - i * 22, width: 300 + (i % 5) * 40, height: 8, color: rgb(0.2, 0.2, 0.2) });
  writeFileSync(path.join(OUT, 'scanned-synthetic.pdf'), await doc.save());
}

async function makeOtherBank() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595.28, 841.89]);
  p.drawText('EXAMPLE BANK SAVINGS ACCOUNT STATEMENT', { x: 50, y: 780, size: 12, font });
  p.drawText('Date   Description   Amount   Balance', { x: 50, y: 750, size: 9, font });
  p.drawText('01/10/2026   COFFEE SHOP   4.50   995.50', { x: 50, y: 735, size: 9, font });
  writeFileSync(path.join(OUT, 'other-bank-synthetic.pdf'), await doc.save());
}

async function main() {
  const main = await makeStatement('ocbc-frank-synthetic.pdf', PAGE1, PAGE3);

  // Variant with an unreadable amount and a misprinted balance, to exercise review flags.
  const flagged1 = PAGE1.map((r) => ({ ...r }));
  flagged1[1] = { ...flagged1[1], garbledAmount: '2.1?' }; // BUS/MRT amount unreadable
  flagged1[4] = { ...flagged1[4], balanceOverride: '999.99' }; // NTU row balance misprinted
  await makeStatement('ocbc-frank-synthetic-flags.pdf', flagged1, PAGE3);

  await makeScanned();
  await makeOtherBank();

  try {
    execFileSync('python3', ['-I', '-c', [
      'import sys',
      'from pypdf import PdfReader, PdfWriter',
      'r = PdfReader(sys.argv[1]); w = PdfWriter()',
      '[w.add_page(p) for p in r.pages]',
      'w.encrypt(user_password="sample-password", owner_password="owner-sample", algorithm="AES-128")',
      'w.write(sys.argv[2])',
    ].join('\n'), path.join(OUT, 'ocbc-frank-synthetic.pdf'), path.join(OUT, 'encrypted-synthetic.pdf')]);
  } catch {
    console.warn('pypdf not available: encrypted-synthetic.pdf not regenerated');
  }

  writeFileSync(path.join(OUT, 'synthetic-summary.json'), JSON.stringify({ openingBalance: 100000, ...main }, null, 2) + '\n');
  console.warn('Fixtures written to', OUT);
}

main();
