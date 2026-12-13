import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReceiptText } from '@/lib/receipt';
import { identifyMerchant, isNotAName, nameQuality, type OcrLine } from '@/lib/receiptMerchant';
import { cleanMerchantName, matchKnownName, merchantKey } from '@/lib/merchant';
import { paymentMethodFromReceipt } from '@/lib/labels';
import { readability } from '@/lib/ocr';

const TODAY = '2026-12-12';
const SGD = { currency: 'SGD', today: TODAY };

/** Plain text lines (as from a PDF receipt). */
const text = (...lines: string[]) => lines.join('\n');
/** OCR-style lines: [text, confidence, height]. */
const ocr = (rows: [string, number, number][]): OcrLine[] => rows.map(([t, confidence, height]) => ({ text: t, confidence, height }));
const parseOcr = (rows: [string, number, number][], known: string[] = []) => {
  const lines = ocr(rows);
  return parseReceiptText(lines.map((l) => l.text).join('\n'), { ...SGD, lines, knownMerchants: known });
};

const koi = JSON.parse(readFileSync(path.resolve(__dirname, '..', 'fixtures', 'receipt-ocr-koi.json'), 'utf8')) as {
  large: [string, number, number][];
  small: [string, number, number][];
};

describe('merchant identification — the KOI receipt that was misread', () => {
  it('reads KOI Thé from the real OCR output despite the logo turning into noise', () => {
    const r = parseOcr(koi.large);
    expect(r.merchant).toBe('KOI Thé');
    expect(r.merchantConfidence).toBeGreaterThanOrEqual(0.9);
    expect(r.merchantAlternatives).toEqual([]); // no junk suggestions when it is sure
  });

  it('still finds KOI Thé when the lower-resolution OCR reads "foi The"', () => {
    expect(koi.small.some(([t]) => t === 'foi The')).toBe(true);
    expect(parseOcr(koi.small).merchant).toBe('KOI Thé');
  });

  it('reads the rest of that receipt honestly: free drink, 0.00 total, NETS QR, bill number, no invented date', () => {
    const r = parseOcr(koi.large);
    expect(r.total).toBe(0);
    expect(r.zeroTotal).toBe(true);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ name: 'M-Golden Bubble', total: 0, discount: 630 }); // "Member Treat - 1 Free" cancels it
    expect(r.tax).toBe(0);
    expect(r.taxInclusive).toBe(true);
    expect(r.paymentMethod).toBe('NETS QR');
    expect(r.reference).toBe('517');
    expect(r.date).toBeNull(); // the date line was unreadable; nothing is made up
    expect(r.warnings.join(' ')).toMatch(/comes to 0\.00/);
    expect(r.warnings.join(' ')).toMatch(/No date/);
  });

  it('joins a logo split over two lines', () => {
    const g = identifyMerchant(ocr([
      ['KOI', 71, 90],
      ['Thé', 64, 60],
      ['3 Sunvale Road #B1-K12', 88, 30],
      ['Tel: 6000 0000', 90, 30],
    ]));
    expect(g.name).toBe('KOI Thé');
  });
});

describe('merchant identification — Singapore receipts', () => {
  it.each([
    ['Starbucks', ['STARBUCKS COFFEE', 'Starbucks Coffee Singapore Pte Ltd', 'Raffles City #01-23', 'GST Reg No: 200000000X'], 'Starbucks'],
    ["McDonald's", ["McDonald's", 'Restaurant 123 Jurong Point', 'TAX INVOICE', 'Order 45'], "McDonald's"],
    ['Toast Box with outlet', ['TOAST BOX - BUGIS JUNCTION', 'Toast Box Pte Ltd', '200 Victoria Street #02-10'], 'Toast Box'],
    ['Ya Kun', ['YA KUN KAYA TOAST', 'Far East Square', 'Tel 6438 3638'], 'Ya Kun Kaya Toast'],
    ['FairPrice Finest', ['FAIRPRICE FINEST', 'NTUC FairPrice Co-operative Ltd', 'Bukit Timah Plaza'], 'NTUC FairPrice'],
    ['Don Don Donki', ['DON DON DONKI', 'Pan Pacific Retail Management (Singapore) Pte Ltd', 'Orchard Central'], 'Don Don Donki'],
    ['OCR slip in a known name', ['STARBUCKE COFFEE', 'Plaza Singapura'], 'Starbucks'],
  ])('%s', (_label, header, expected) => {
    const r = parseReceiptText(text(...header, 'Date: 01/12/2026 10:15', '1 Item 5.00', 'TOTAL 5.00'), SGD);
    expect(r.merchant).toBe(expected);
    expect(r.merchantConfidence).toBeGreaterThanOrEqual(0.6);
  });

  it('finds an unfamiliar shop from the layout: larger print near the top, real words', () => {
    const r = parseOcr([
      ['~ @ \\', 20, 80], // logo
      ['Ah Hock Fishball Noodles', 91, 64],
      ['Blk 123 Toa Payoh Lor 1 #01-23', 88, 34],
      ['Tel: 6250 0000', 90, 33],
      ['12/12/2026 12:31', 92, 33],
      ['1 Fishball Noodle (Dry) 5.50', 90, 34],
      ['TOTAL 5.50', 93, 36],
    ]);
    expect(r.merchant).toBe('Ah Hock Fishball Noodles');
    expect(r.merchantConfidence).toBeGreaterThanOrEqual(0.6);
    expect(r.date).toBe('2026-12-12');
    expect(r.time).toBe('12:31');
    expect(r.total).toBe(550);
  });

  it('skips an address printed above the name', () => {
    const r = parseReceiptText(text('Blk 123 Toa Payoh Lor 1 #01-23', 'Chuan Kee Kitchen', 'Singapore 310123', 'Date 12/12/2026', 'Chicken Rice 4.50', 'Total 4.50'), SGD);
    expect(r.merchant).toBe('Chuan Kee Kitchen');
  });

  it('never takes a payment provider, terminal or card slip line for the shop', () => {
    const r = parseReceiptText(
      text('VISA', 'CREDIT SALE', 'MID: 000012345678', 'TID: 12345678', 'LITTLE FARMS', 'Valley Point #01-01', 'Date 12/12/2026 18:02', 'Groceries 42.10', 'TOTAL 42.10', 'VISA 42.10', 'APPROVED'),
      SGD,
    );
    expect(r.merchant).toBe('Little Farms');
    expect(r.paymentMethod).toBe('Visa');
    for (const line of ['NETS QR (Online):', 'VISA', 'PayNow', 'GrabPay', 'Mastercard 12.30', 'TERMINAL : SGC012A', 'Cashier: Mary', 'TAX INVOICE', 'GST Reg No: M2-0000000-0', 'Tel: 6000 0000', '3 Sunvale Rd', '#B1-K12 Sunvale']) {
      expect(isNotAName(line), line).toBe(true);
    }
  });

  it('uses "Welcome to …" and "Thank you for dining at …"', () => {
    expect(parseReceiptText(text('Welcome to Sunny Bakes', 'Date 12/12/2026', 'Croissant 3.20', 'Total 3.20'), SGD).merchant).toBe('Sunny Bakes');
    const r = parseOcr([
      ['@#~', 10, 70],
      ['Rx', 15, 70],
      ['Date 12/12/2026 19:40', 90, 30],
      ['Laksa 6.80', 90, 30],
      ['TOTAL 6.80', 92, 30],
      ['Thank you for dining at Toast Box', 88, 30],
    ]);
    expect(r.merchant).toBe('Toast Box');
  });

  it('a web address that spells the faint header name confirms it', () => {
    const lines: [string, number, number][] = [
      ['Bakery Foo', 55, 60],
      ['Holland Village', 60, 30],
      ['Bun 2.00', 90, 30],
      ['TOTAL 2.00', 90, 30],
      ['www.bakeryfoo.com.sg', 80, 30],
    ];
    const withDomain = parseOcr(lines);
    const without = parseOcr(lines.slice(0, 4));
    expect(withDomain.merchant).toBe('Bakery Foo');
    expect(withDomain.merchantConfidence).toBeGreaterThan(without.merchantConfidence);
  });

  it("prefers the user's own name for a shop they have saved before", () => {
    const r = parseReceiptText(text('UNCLE LIMS CHICKEN RICE', 'Maxwell Food Centre #01-23', 'Date 12/12/2026', 'Chicken Rice 5.00', 'Total 5.00'), { ...SGD, knownMerchants: ["Uncle Lim's Chicken Rice"] });
    expect(r.merchant).toBe("Uncle Lim's Chicken Rice");
    expect(r.merchantSource).toBe('history');
  });

  it('leaves the name empty and offers choices when nothing reads like a name', () => {
    const g = identifyMerchant(ocr([
      ['{ ig .', 30, 110],
      ['Th', 12, 77],
      ['fi€ 9', 0, 20],
      ['#B1-K12', 50, 30],
      ['1 Thing 3.00', 80, 30],
    ]));
    expect(g.name).toBeNull();
    expect(g.confidence).toBeLessThan(0.35);
  });

  it('marks a hard-to-read name for checking instead of presenting it as certain', () => {
    const r = parseOcr([
      ['Mlnty Brw', 41, 40],
      ['Date 12/12/2026', 85, 30],
      ['Latte 6.00', 85, 30],
      ['TOTAL 6.00', 85, 30],
    ]);
    expect(r.merchantConfidence).toBeLessThan(0.6);
    expect(r.warnings.join(' ')).toMatch(/shop name/);
  });
});

describe('totals and lines', () => {
  it('does not confuse the total with subtotal, service charge, GST or cash tendered', () => {
    const r = parseReceiptText(
      text('Fish & Co', 'Date 12/12/2026', 'Fish & Chips 18.00', 'Iced Lemon Tea 2.00', 'Subtotal 20.00', 'Service Charge 10% 2.00', 'GST 9% 1.98', 'TOTAL 23.98', 'CASH 50.00', 'CHANGE 26.02'),
      SGD,
    );
    expect(r).toMatchObject({ subtotal: 2000, serviceCharge: 200, tax: 198, total: 2398, paymentMethod: 'Cash' });
    expect(r.checks).toEqual({ itemsMatch: true, totalMatches: true });
  });

  it('works out the spend from cash and change when no total is printed', () => {
    const r = parseReceiptText(text('Corner Provision Shop', 'Date 12/12/2026', 'Eggs 3.10', 'Bread 2.80', 'CASH 10.00', 'CHANGE 4.10'), SGD);
    expect(r.total).toBe(590);
    expect(r.totalFromPayment).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/payment line/);
  });

  it('takes the card amount when there is no total line', () => {
    const r = parseReceiptText(text('Hair Studio 88', 'Date 12/12/2026', 'Haircut 25.00', 'VISA 25.00'), SGD);
    expect(r.total).toBe(2500);
  });

  it('keeps "Sugar Free" products as items, not discounts', () => {
    const r = parseReceiptText(text('Mart 99', 'Date 12/12/2026', 'Sugar Free Cola 2.50', 'Chips 1.80', 'TOTAL 4.30'), SGD);
    expect(r.items.map((i) => [i.name, i.total, i.discount])).toEqual([
      ['Sugar Free Cola', 250, 0],
      ['Chips', 180, 0],
    ]);
  });

  it('ignores 0.00 option lines and trailing OCR noise after an amount', () => {
    const r = parseReceiptText(text('Tea Shop', 'Date 12/12/2026', '1 Milk Tea $4.80 ha', '  50% @ $0.00', '  Less Ice @ $0.00', 'TOTAL 4.80'), SGD);
    expect(r.items.map((i) => [i.name, i.total])).toEqual([['Milk Tea', 480]]);
    expect(r.checks.totalMatches).toBe(true);
  });

  it('only trusts a day-month date without a year on a date line', () => {
    expect(parseReceiptText(text('Shop A', 'Mr £-1£4-4U40 PM', 'Item 1.00', 'TOTAL 1.00'), SGD).date).toBeNull();
    expect(parseReceiptText(text('Shop A', 'Date: 12/03 13:45', 'Item 1.00', 'TOTAL 1.00'), SGD).date).toBe('2026-03-12');
  });
});

describe('merchant names stay consistent', () => {
  it('cleans legal suffixes, outlet tails and all-caps', () => {
    expect(cleanMerchantName('TOAST BOX PTE LTD')).toBe('Toast Box');
    expect(cleanMerchantName('KOI Thé - Sunvale')).toBe('KOI Thé');
    expect(cleanMerchantName('Ya Kun Kaya Toast (Far East Square)')).toBe('Ya Kun Kaya Toast');
    expect(cleanMerchantName('McDonald’s')).toBe('McDonald’s');
  });

  it('gives one key to spellings of the same shop', () => {
    expect(merchantKey('KOI Thé')).toBe(merchantKey('KOI THE - SUNVALE'));
    expect(merchantKey('Koi The Pte Ltd')).toBe('koithe');
    expect(merchantKey('Starbucks')).not.toBe(merchantKey('Starbucks Reserve'));
  });

  it('matches a new name to an existing one, forgiving OCR slips but not different shops', () => {
    expect(matchKnownName('KOI THE', ['KOI Thé', 'Toast Box'])).toBe('KOI Thé');
    expect(matchKnownName('Toast B0x', ['KOI Thé', 'Toast Box'])).toBe('Toast Box');
    expect(matchKnownName('Toast Bistro', ['Toast Box'])).toBeNull();
    expect(matchKnownName('Ya Kun', ['Ya Kun Kaya Toast'])).toBeNull();
  });

  it('scores names above noise', () => {
    expect(nameQuality('Ah Hock Fishball Noodles')).toBeGreaterThan(0.8);
    expect(nameQuality('LN 4) SLT Aa Ade 4')).toBeLessThan(0.5);
    expect(nameQuality('Th')).toBeLessThan(0.4);
    expect(nameQuality('Cafe')).toBeLessThan(0.7);
  });
});

describe('payment methods', () => {
  it('maps what the receipt printed to a stored value', () => {
    expect(paymentMethodFromReceipt('NETS QR')).toBe('debit_card');
    expect(paymentMethodFromReceipt('PayNow')).toBe('paynow');
    expect(paymentMethodFromReceipt('GrabPay')).toBe('ewallet');
    expect(paymentMethodFromReceipt('Visa')).toBe('credit_card');
    expect(paymentMethodFromReceipt('Cash')).toBe('cash');
    expect(paymentMethodFromReceipt(null)).toBe('');
  });
});

describe('analytics groups one shop under one name', () => {
  it('merges receipt and statement spellings of the same merchant', async () => {
    const { periodStats } = await import('@/lib/analytics');
    const row = (id: string, merchant: string, amount: number) => ({ id, date: '2026-12-05', amount, kind: 'expense' as const, categoryId: null, merchant, ownerId: 'u', householdId: null, tripId: null, estimated: false, monthLevel: false });
    const s = periodStats([row('1', 'KOI Thé', 630), row('2', 'KOI THE - SUNVALE', 520), row('3', 'KOI Thé', 480), row('4', 'Toast Box', 300)], { start: '2026-12-01', end: '2026-12-31' }, '2026-12-12', []);
    expect(s.byMerchant.map((m) => [m.label, m.amount, m.count])).toEqual([
      ['KOI Thé', 1630, 3],
      ['Toast Box', 300, 1],
    ]);
  });
});

describe('readability (decides whether to retry a photo at another angle)', () => {
  const words = (s: string, confidence: number) => s.split(/\s+/).filter(Boolean).map((text) => ({ text, confidence, x0: 0, y0: 0, x1: 0, y1: 0 }));
  it('scores an upright receipt well above the retry threshold', () => {
    const r = { words: words('TOAST BOX Toast Box Pte Ltd Blk 3 Temasek Blvd Tel: 6333 1234 Kaya Toast Set 5.40 Teh 1.80 Subtotal 12.20 TOTAL 12.20 NETS 12.20 Thank you', 90) };
    expect(readability(r)).toBeGreaterThan(12);
  });
  it('treats confident one- and two-letter fragments from a sideways photo as unreadable', () => {
    // Real output from a sharp receipt read sideways (word confidence is high for these shapes).
    const r = { words: words('Z = O00 VN NN = = XX Oo m oo Un cC > 4 4 4 gc vv 4 XxX o wv + PP oo 0 0 T I< Ho 0 Cc ON + = — ~~ ~~ + — w = = oOo = ~ wo Q > w ¥ oO BB ~ 3 oO c wn oe NO x', 85) };
    expect(readability(r)).toBeLessThan(6);
  });
});
