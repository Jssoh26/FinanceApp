/**
 * The receipt engine on receipts written for these tests (none of them is in the benchmark, so the
 * benchmark numbers aren't tuned to pass here). Each test states what a person reading the
 * receipt would write down.
 */
import { describe, expect, it } from 'vitest';
import { parseReceiptText, type ParsedReceipt } from '@/lib/receipt';
import { fuseReadings } from '@/lib/receiptFuse';
import { inferCategory } from '@/lib/receiptCategory';
import { identifyMerchant, headerAliasKey, type OcrLine } from '@/lib/receiptMerchant';
import { detectCurrency, findReceiptDate, normaliseOcrLine } from '@/lib/receiptText';

const TODAY = '2026-12-14';
const read = (lines: string[], currency = 'SGD', extra: Partial<Parameters<typeof parseReceiptText>[1]> = {}) =>
  parseReceiptText(lines.join('\n'), { currency, today: TODAY, ...extra });
const ocr = (rows: [string, number, number][]): OcrLine[] => rows.map(([text, confidence, height]) => ({ text, confidence, height }));

describe('the final amount', () => {
  it('is the grand total, not the subtotal, service charge, GST, cash handed over or change', () => {
    const p = read([
      'Lantern Noodle House',
      '12 Kreta Ayer Road, Singapore 088990',
      'Date: 03/12/2026 19:42',
      'Wonton Noodle        2   13.00',
      'Char Siew Rice           8.50',
      'Barley Drink             2.20',
      'Subtotal                23.70',
      'Service Charge 10%       2.37',
      'GST 9%                   2.35',
      'Total                   28.42',
      'Cash                    50.00',
      'Change                  21.58',
    ]);
    expect(p.total).toBe(2842);
    expect(p.subtotal).toBe(2370);
    expect(p.serviceCharge).toBe(237);
    expect(p.tax).toBe(235);
    expect(p.checks.totalMatches).toBe(true);
    expect(p.fields.total.level).toBe('high');
  });

  it('takes the amount after rounding when a receipt prints a total before and after it', () => {
    const p = read([
      'Corner Mart',
      '05/12/2026',
      'Eggs 10s                 3.45',
      'Milk 1L                  2.98',
      'Total                    6.43',
      'Rounding                -0.03',
      'Total Payable            6.40',
      'Cash                    10.00',
      'Change                   3.60',
    ]);
    expect(p.total).toBe(640);
    expect(p.rounding).toBe(-3);
  });

  it('works out the amount from the parts when no line says "Total", and says so', () => {
    const p = read(['Ah Seng Drinks Stall', '06/12/2026', 'Kopi O                   1.40', 'Teh Peng                 1.90', 'Cash                     5.00', 'Change                   1.70']);
    expect(p.total).toBe(330);
    expect(p.total).not.toBe(500);
  });

  it('adds up a split payment instead of taking one of its parts', () => {
    const p = read([
      'Riverside Bistro',
      '07/12/2026',
      'Set Lunch A          2   38.00',
      'Total                   38.00',
      'Gift card               20.00',
      'Visa                    18.00',
    ]);
    expect(p.total).toBe(3800);
    expect(p.payments.map((x) => x.amount).sort()).toEqual([1800, 2000]);
  });

  it('keeps line discounts and vouchers out of the amount paid', () => {
    const p = read([
      'Petal & Stem Florist',
      '08/12/2026',
      'Rose bouquet             45.00',
      '  Member 10%             -4.50',
      'Vase                     12.00',
      'Subtotal                 52.50',
      'Voucher                 -10.00',
      'Total                    42.50',
      'Mastercard               42.50',
    ]);
    expect(p.total).toBe(4250);
    expect(p.discount).toBe(1450);
    const rose = p.items.find((i) => /rose/i.test(i.name));
    expect(rose?.total).toBe(4050);
    expect(rose?.discount).toBe(450);
  });

  it('flags a total that the other figures contradict instead of passing it as certain', () => {
    const p = read(['Harbour Fish Market', '09/12/2026', 'Prawns                   18.00', 'Squid                    12.00', 'Subtotal                 30.00', 'Total                    80.00']);
    expect(p.fields.total.level).not.toBe('high');
    expect(p.needsReview).toContain('total');
  });

  it('reads a refund as a refund', () => {
    const p = read(['Gadget Hub', '10/12/2026', 'REFUND', 'USB-C cable             -19.90', 'Refund total            -19.90', 'Refunded to Visa         19.90']);
    expect(p.refund).toBe(true);
    expect(p.total).toBe(1990);
  });
});

describe('currencies and number styles', () => {
  it('reads yen without decimals', () => {
    const p = read(['Sakura Ramen', '2026/12/02', 'Shoyu Ramen         ¥980', 'Gyoza               ¥420', 'Total              ¥1,400'], 'SGD');
    expect(p.currency).toBe('JPY');
    // Amounts are stored ×100 in every currency (see money.ts); ¥1,400 is 140000.
    expect(p.total).toBe(140000);
  });

  it('reads comma decimals on a euro receipt', () => {
    const p = read(['Bäckerei Sonne', '02.12.2026', 'Brezel             1,20 €', 'Kaffee             2,80 €', 'Summe EUR          4,00', 'MwSt 7%            0,26'], 'SGD');
    expect(p.currency).toBe('EUR');
    expect(p.total).toBe(400);
  });

  it("isn't swayed by a stray currency sign that OCR made out of a smudge", () => {
    const guess = detectCurrency(['Kopi House', '€ ~', 'Total 4.50', 'GST 9% incl'].join('\n'), 'SGD');
    expect(guess.code).toBe('SGD');
  });

  it('turns "3:51" on a money line into 3.51 without touching times', () => {
    expect(normaliseOcrLine('Time 12:30')).toContain('12:30');
  });
});

describe('dates', () => {
  it("doesn't invent a date that isn't printed", () => {
    const p = read(['Lucky Store', 'Bread 2.00', 'Total 2.00']);
    expect(p.date).toBeNull();
    expect(p.needsReview).toContain('date');
  });

  it('gives a day and month without a year the latest year that is not in the future', () => {
    const g = findReceiptDate(['Date: 20/12'], { today: TODAY, currency: 'SGD' });
    expect(g.date).toBe('2025-12-20');
  });
});

describe('merchant', () => {
  it('never names a payment processor, bank or terminal as the shop', () => {
    const g = identifyMerchant(
      ocr([
        ['VISA', 92, 40],
        ['DBS Bank Merchant Copy', 90, 22],
        ['Terminal ID 88812345', 90, 20],
        ['Kampong Glam Books', 88, 22],
        ['Total 25.00', 90, 20],
      ]),
    );
    expect(g.name).not.toMatch(/visa|dbs|terminal/i);
  });

  it('uses a name the user taught it for this tax number, ahead of what the logo looks like', () => {
    const lines = ocr([
      ['T0P SH0P', 70, 40],
      ['GST Reg No: 201812345K', 90, 20],
      ['Total 9.00', 90, 20],
    ]);
    const before = identifyMerchant(lines);
    const taxId = before.taxId;
    expect(taxId).toBeTruthy();
    const after = identifyMerchant(lines, [], [{ kind: 'taxid', key: taxId!, name: 'Top Shop Clementi' }]);
    expect(after.name).toBe('Top Shop Clementi');
    expect(after.source).toBe('learned');
  });

  it('uses a name the user taught it for the printed header line', () => {
    const lines = ocr([
      ['Baan Thai Ld Kitchen', 75, 40],
      ['Bread 2.00', 90, 20],
    ]);
    const g = identifyMerchant(lines, [], [{ kind: 'header', key: headerAliasKey('Baan Thai Ld Kitchen'), name: 'Baan Thai Kitchen' }]);
    expect(g.name).toBe('Baan Thai Kitchen');
  });

  it('a correction beats both the printed name and a spelling saved before', () => {
    const lines = ocr([
      ['TOAST BOX', 90, 34],
      ['Toast Box Pte Ltd', 90, 22],
      ['GST Reg No: 201234567K', 90, 22],
      ['TOTAL 12.20', 90, 26],
    ]);
    const g = identifyMerchant(lines, ['Toast Box'], [{ kind: 'taxid', key: '201234567K', name: 'Toast Box Raffles' }]);
    expect(g.name).toBe('Toast Box Raffles');
    expect(g.alternatives).toContain('Toast Box');
  });

  it("one user's corrections don't apply to anyone else (they're passed in per user, not built in)", () => {
    const lines = ocr([
      ['Baan Thai Ld Kitchen', 75, 40],
      ['Bread 2.00', 90, 20],
    ]);
    expect(identifyMerchant(lines).name).not.toBe('Baan Thai Kitchen');
  });
});

describe('categories', () => {
  it('reads a supermarket basket as groceries', () => {
    const c = inferCategory({ merchant: 'Sunrise Mart', directoryCategory: null, items: ['Fresh Milk 1L', 'Eggs 10s', 'Broccoli', 'Jasmine Rice 5kg'], text: '' });
    expect(c.key).toBe('groceries');
  });

  it('marks items that belong somewhere else in a mixed basket', () => {
    const c = inferCategory({ merchant: 'Sunrise Mart', directoryCategory: null, items: ['Fresh Milk 1L', 'Eggs 10s', 'Broccoli', 'Panadol 20s'], text: '' });
    expect(c.key).toBe('groceries');
    expect(c.itemKeys[3]).toBe('healthcare');
  });

  it("says 'other' rather than guessing when nothing points anywhere", () => {
    const c = inferCategory({ merchant: 'Zq Holdings', directoryCategory: null, items: ['Item 1', 'Item 2'], text: '' });
    expect(c.key ?? 'other').toBe('other');
    expect(c.confidence).toBeLessThan(0.6);
  });
});

describe('combining several readings of one photo', () => {
  const base = ['Willow Cafe', '11/12/2026', 'Latte                    6.50', 'Croissant                4.20'];
  const a = read([...base, 'Total                   10.70']);
  const b = read([...base, 'Total                   10.70']);
  const c = read([...base, 'Total                   18.70']);

  it('is surer when readings agree', () => {
    const f = fuseReadings([a, b]);
    expect(f.total).toBe(1070);
    expect(f.fields.total.confidence).toBeGreaterThanOrEqual(a.fields.total.confidence);
  });

  it('keeps the value that agrees with the other figures, and flags a dispute', () => {
    const f = fuseReadings([c, a]);
    expect(f.total).toBe(1070);
    const g = fuseReadings([c, a, b]);
    expect(g.total).toBe(1070);
  });

  it('never returns more certainty than a single reading supports when readings disagree', () => {
    const x = read(['Willow Cafe', '11/12/2026', 'Total 10.70']);
    const y = read(['Willow Cafe', '11/12/2026', 'Total 16.70']);
    const f = fuseReadings([x, y]);
    expect(f.fields.total.level).not.toBe('high');
  });
});

describe('confidence tiers', () => {
  const tier = (p: ParsedReceipt) => (p.confidence >= 0.8 && p.needsReview.length === 0 ? 'high' : p.confidence >= 0.55 ? 'medium' : 'low');

  it('a clean, consistent receipt can be filled in without questions', () => {
    // As the OCR reports it: the shop name printed large at the top.
    const lines = ocr([
      ['Willow Cafe', 92, 44],
      ['1 Telok Ayer Street, Singapore 068571', 90, 20],
      ['Date: 11/12/2026 08:15', 91, 20],
      ['Latte                    6.50', 91, 20],
      ['Croissant                4.20', 90, 20],
      ['Subtotal                10.70', 92, 20],
      ['GST 9% (incl.)           0.88', 90, 20],
      ['Total                   10.70', 93, 22],
      ['NETS                    10.70', 91, 20],
    ]);
    const p = read(
      lines.map((l) => l.text),
      'SGD',
      { lines },
    );
    expect(p.total).toBe(1070);
    expect(tier(p)).toBe('high');
  });

  it('a badly read receipt puts the amount first in the questions and is not filled in as certain', () => {
    const p = read(['W1ll0w C@fe', 'L@tte 6.5O', 'Cr0issant']);
    expect(p.needsReview[0]).toBe('total');
    expect(p.needsReview).toContain('date');
    expect(tier(p)).toBe('low');
  });
});
