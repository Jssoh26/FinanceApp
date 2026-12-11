/**
 * Receipt text parser. Input is the text recognised from a receipt photo (OCR in the browser) or a
 * text-based PDF receipt. Output is a proposal the user confirms before anything is saved.
 *
 * Figures are only ever read from the receipt; nothing is invented. When the parts do not add up to
 * the total the result says so and the confidence drops.
 */
import { addDays } from './dates';
import type { Cents } from './money';
import { titleCase } from './merchant';
import { dateParts, detectDateOrder, resolveToken, DATE_TOKEN, type DateOrder } from './parser/generic';

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPrice: Cents | null;
  total: Cents; // line total after any line discount
  discount: Cents; // positive number, already subtracted from total
}

export interface ParsedReceipt {
  merchant: string | null;
  date: string | null;
  time: string | null;
  currency: string;
  items: ReceiptItem[];
  subtotal: Cents | null;
  serviceCharge: Cents | null;
  tax: Cents | null;
  taxLabel: string | null;
  taxInclusive: boolean;
  discount: Cents | null; // bill-level discount (positive)
  rounding: Cents | null; // signed
  total: Cents | null;
  totalEstimated: boolean; // total was not printed and was added up from the parts
  paymentMethod: string | null;
  reference: string | null;
  confidence: number;
  checks: { itemsMatch: boolean | null; totalMatches: boolean | null };
  warnings: string[];
}

export interface ReceiptOptions {
  currency: string;
  dateOrder?: DateOrder;
  today?: string;
}

const AMOUNT = String.raw`[-–]?\s?(?:S\$|US\$|RM|\$|€|£|¥)?\s?[-–]?\d{1,6}[.,]\d{2}`;
const TRAILING_AMOUNT = new RegExp(String.raw`^(.*?)\s*(${AMOUNT})\s*(?:[A-Z*]{1,2}|SR|ZR)?\s*$`);

function money(raw: string): Cents | null {
  let s = raw.replace(/[–]/g, '-').replace(/\s+/g, '');
  const neg = s.includes('-');
  s = s.replace(/[-]/g, '').replace(/^(?:S\$|US\$|RM|\$|€|£|¥)/, '').replace(',', '.');
  if (!/^\d{1,6}\.\d{2}$/.test(s)) return null;
  const [w, f] = s.split('.');
  const c = Number(w) * 100 + Number(f);
  return neg ? -c : c;
}

/** Fix common OCR slips inside numbers: "1O.5O" → "10.50", "5 . 50" → "5.50", "S.50" stays text. */
export function normaliseOcrLine(line: string): string {
  return line
    .replace(/(\d)[oO](?=[\d.,])/g, '$10')
    .replace(/(?<=[\d.,])[oO]\b/g, '0')
    .replace(/(\d)\s*[.,]\s*(\d{2})\b/g, '$1.$2')
    .replace(/[|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RE = {
  subtotal: /^(?:sub[\s-]?total|subtl|sub ttl|total before (?:tax|gst))\b/i,
  total: /^(?:grand total|total(?: amount| due| payable| sgd| incl\.? gst)?|amount due|amount payable|nett? (?:total|amount)|balance due|to pay|ttl|total:)\b/i,
  notTotal: /total (?:qty|quantity|items?|savings?|discount|disc|tax|gst|points?)|total saved|you saved/i,
  service: /\b(?:service charge|svc ?chg|svc|serv(?:ice)? ch(?:a)?rge?|s\/c)\b/i,
  tax: /\b(?:gst|vat|sst|tax)\b/i,
  inclusive: /\b(?:incl(?:usive|\.)?|included|inc\.?)\b/i,
  discount: /\b(?:discount|disc|promo(?:tion)?|less|voucher|coupon|member (?:disc|savings)|savings|off)\b/i,
  rounding: /\b(?:rounding|round(?:ing)? adj(?:ustment)?|rnd)\b/i,
  tender: /\b(?:change|tendered|cash paid|amount paid|paid|received|balance|bal due)\b/i,
  noise: /\b(?:gst reg|uen|reg(?:istration)? no|tel|phone|fax|www\.|http|@\w+\.|invoice no|receipt no|bill no|table|pax|cashier|server|terminal|pos ?id|member|points|thank you|please come|visit us|no refund|exchange)\b/i,
  header: /\b(?:tax invoice|receipt|invoice|order|official receipt)\b/i,
};

const PAYMENTS: [RegExp, string][] = [
  [/\bvisa\b/i, 'Visa'],
  [/\bmaster ?card\b|\bmc\b/i, 'Mastercard'],
  [/\bamex\b|american express/i, 'American Express'],
  [/\bunion ?pay\b/i, 'UnionPay'],
  [/\bnets ?(?:flashpay|qr)?\b/i, 'NETS'],
  [/\bpay ?now\b/i, 'PayNow'],
  [/\bgrab ?pay\b/i, 'GrabPay'],
  [/\bshopee ?pay\b/i, 'ShopeePay'],
  [/\bapple ?pay\b/i, 'Apple Pay'],
  [/\bgoogle ?pay\b/i, 'Google Pay'],
  [/\balipay\b/i, 'Alipay'],
  [/\bwe ?chat ?pay\b/i, 'WeChat Pay'],
  [/\bez-?link\b|\bsimplygo\b/i, 'EZ-Link'],
  [/\bcontactless\b|\bcredit card\b|\bdebit card\b/i, 'Card'],
  [/\bcash\b/i, 'Cash'],
];

function detectCurrency(text: string, fallback: string): string {
  if (/S\$|\bSGD\b/.test(text)) return 'SGD';
  if (/\bRM\s?\d|\bMYR\b/.test(text)) return 'MYR';
  if (/US\$|\bUSD\b/.test(text)) return 'USD';
  if (/€|\bEUR\b/.test(text)) return 'EUR';
  if (/£|\bGBP\b/.test(text)) return 'GBP';
  if (/\bJPY\b|円/.test(text)) return 'JPY';
  if (/\bTHB\b|฿/.test(text)) return 'THB';
  if (/\bIDR\b|\bRp\s?\d/.test(text)) return 'IDR';
  return fallback;
}

function findDate(lines: string[], opts: ReceiptOptions): { date: string | null; time: string | null } {
  const tokenRe = new RegExp(`(${DATE_TOKEN})`, 'gi');
  const tokens: string[] = [];
  for (const l of lines) {
    for (const m of l.matchAll(tokenRe)) {
      const before = l.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0);
      if (before === '#' || before === '-') continue; // unit numbers such as #01-23
      tokens.push(m[1]);
    }
  }
  // Dates that print their year are far more reliable than "01-23"-style fragments.
  const withYear = tokens.filter((t) => dateParts(t)?.y != null);
  const pool = withYear.length ? withYear : tokens;
  const order = detectDateOrder(pool, opts.dateOrder ?? 'DMY').order;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  let date: string | null = null;
  for (const t of pool) {
    const p = dateParts(t);
    if (!p) continue;
    const r = resolveToken(t, order, null, Number(today.slice(0, 4)));
    // A receipt date is in the past, and not absurdly old.
    if (r.date && r.date <= addDays(today, 1) && r.date >= addDays(today, -3650)) {
      date = r.date;
      break;
    }
  }
  let time: string | null = null;
  for (const l of lines) {
    const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s?([AP]M)?\b/i.exec(l);
    if (m) {
      let h = Number(m[1]);
      if (m[3]?.toUpperCase() === 'PM' && h < 12) h += 12;
      if (m[3]?.toUpperCase() === 'AM' && h === 12) h = 0;
      if (h < 24 && Number(m[2]) < 60) {
        time = `${String(h).padStart(2, '0')}:${m[2]}`;
        break;
      }
    }
  }
  return { date, time };
}

function findMerchant(lines: string[]): string | null {
  for (const l of lines.slice(0, 6)) {
    const letters = (l.match(/[A-Za-z]/g) ?? []).length;
    if (letters < 3) continue;
    if (RE.header.test(l) && letters < 20) continue;
    if (RE.noise.test(l)) continue;
    if (/\d{3,}/.test(l) && /\b(?:road|rd|street|st|avenue|ave|#\d|blk|singapore \d)/i.test(l)) continue;
    if (new RegExp(DATE_TOKEN, 'i').test(l) && letters < 8) continue;
    const name = l.replace(/\b(?:pte\.?|ltd\.?|sdn\.? bhd\.?|llp|inc\.?|co\.?)\b/gi, '').replace(/[^\w&'@.\- ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length >= 2) return titleCase(name).slice(0, 60);
  }
  return null;
}

interface ItemCandidate {
  text: string;
  amount: Cents;
}

function splitItem(c: ItemCandidate, leadingQty: boolean): ReceiptItem {
  let name = c.text;
  let quantity = 1;
  let unitPrice: Cents | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,3})\s*[xX×]\s*(.+)$/.exec(name))) {
    quantity = Number(m[1]);
    name = m[2];
  } else if ((m = /^(.+?)\s*[xX×]\s*(\d{1,3})$/.exec(name))) {
    name = m[1];
    quantity = Number(m[2]);
  } else if (leadingQty && (m = /^(\d{1,2})\s+([A-Za-z].*)$/.exec(name))) {
    quantity = Number(m[1]);
    name = m[2];
  }
  if ((m = /^(.*?)\s*(?:(\d{1,3})\s*)?@\s*\$?(\d{1,5}[.,]\d{2})$/.exec(name))) {
    name = m[1];
    if (m[2]) quantity = Number(m[2]);
    unitPrice = money(m[3]);
  }
  if (unitPrice == null && quantity > 1 && c.amount % quantity === 0) unitPrice = c.amount / quantity;
  if (unitPrice == null && quantity === 1) unitPrice = c.amount;
  name = name.replace(/^[-*•.\s]+|[-*•.:\s]+$/g, '').replace(/\s+/g, ' ');
  return { name: name || 'Item', quantity: Math.max(1, quantity), unitPrice, total: c.amount, discount: 0 };
}

export function parseReceiptText(text: string, opts: ReceiptOptions): ParsedReceipt {
  const lines = text
    .split(/\r?\n/)
    .map(normaliseOcrLine)
    .filter((l) => l.length > 0);
  const warnings: string[] = [];
  const currency = detectCurrency(text, opts.currency);
  const { date, time } = findDate(lines, opts);
  const merchant = findMerchant(lines);

  let subtotal: Cents | null = null;
  let total: Cents | null = null;
  let serviceCharge: Cents | null = null;
  let tax: Cents | null = null;
  let taxLabel: string | null = null;
  let taxInclusive = false;
  let discount: Cents | null = null;
  let rounding: Cents | null = null;
  let paymentMethod: string | null = null;
  let reference: string | null = null;
  const candidates: ItemCandidate[] = [];
  const itemDiscounts = new Map<number, Cents>();
  let itemsClosed = false;
  let pendingName: string | null = null;

  for (const line of lines) {
    const ref = /\b(?:receipt|invoice|bill|order|trans(?:action)?|txn)\s*(?:no\.?|number|#|id)\s*[:#]?\s*([A-Z0-9-]{3,})/i.exec(line);
    if (ref && !reference) reference = ref[1].slice(0, 40);
    if (!paymentMethod) {
      const p = PAYMENTS.find(([re]) => re.test(line));
      if (p && (TRAILING_AMOUNT.test(line) || /\b(?:paid|payment|tender|card|approved)\b/i.test(line) || /^(?:visa|mastercard|nets|paynow|cash)\b/i.test(line))) paymentMethod = p[1];
    }

    const m = TRAILING_AMOUNT.exec(line);
    if (!m) {
      // A name line followed by "2 @ 3.20  6.40" on the next line.
      const isDateLine = new RegExp(DATE_TOKEN, 'i').test(line) || /\b\d{1,2}:\d{2}\b/.test(line);
      if (!itemsClosed && !isDateLine && !RE.noise.test(line) && !RE.header.test(line) && /[A-Za-z]{2}/.test(line) && candidates.length < 200) {
        pendingName = line.length <= 48 ? line : null;
      }
      continue;
    }
    const label = m[1].trim();
    const amt = money(m[2]);
    if (amt == null) continue;

    if (RE.subtotal.test(label)) {
      subtotal = Math.abs(amt);
      itemsClosed = true;
      pendingName = null;
      continue;
    }
    if (RE.total.test(label) && !RE.notTotal.test(label)) {
      total = Math.abs(amt); // the last printed total wins (e.g. after rounding)
      itemsClosed = true;
      pendingName = null;
      continue;
    }
    if (RE.rounding.test(label)) {
      rounding = amt;
      continue;
    }
    if (RE.service.test(label)) {
      serviceCharge = Math.abs(amt);
      itemsClosed = true;
      continue;
    }
    if (RE.tax.test(label) && !/\breg\b/i.test(label)) {
      tax = Math.abs(amt);
      taxLabel = (/\b(gst|vat|sst|tax)\b/i.exec(label)?.[1] ?? 'Tax').toUpperCase();
      if (RE.inclusive.test(label)) taxInclusive = true;
      continue;
    }
    if (RE.discount.test(label) || (amt < 0 && candidates.length > 0)) {
      if (!itemsClosed && candidates.length > 0) {
        const idx = candidates.length - 1;
        itemDiscounts.set(idx, (itemDiscounts.get(idx) ?? 0) + Math.abs(amt));
      } else {
        discount = (discount ?? 0) + Math.abs(amt);
      }
      continue;
    }
    if (RE.tender.test(label) || PAYMENTS.some(([re]) => re.test(label))) continue;
    if (itemsClosed) continue;
    if (RE.noise.test(label) && !/[A-Za-z]{3,}.*[A-Za-z]{3,}/.test(label.replace(RE.noise, ''))) continue;

    let itemText = label;
    // "Milk 1L" on one line and "2 @ 3.20   6.40" on the next.
    if (pendingName && !/[A-Za-z]{2}/.test(label)) itemText = `${pendingName} ${label}`.trim();
    pendingName = null;
    if (!/[A-Za-z]/.test(itemText)) continue;
    candidates.push({ text: itemText, amount: amt });
  }

  const leadingQty = candidates.filter((c) => /^\d{1,2}\s+[A-Za-z]/.test(c.text)).length >= Math.max(2, Math.ceil(candidates.length / 2));
  const items = candidates.map((c, i) => {
    const it = splitItem(c, leadingQty);
    const d = itemDiscounts.get(i) ?? 0;
    return { ...it, discount: d, total: it.total - d };
  });

  // GST that is printed but already part of the total (common in Singapore retail) is "inclusive".
  const itemsSum = items.reduce((s, it) => s + it.total, 0);
  if (tax != null && !taxInclusive && subtotal != null && total != null) {
    const exclusive = subtotal + (serviceCharge ?? 0) + tax - (discount ?? 0) + (rounding ?? 0);
    const inclusive = subtotal + (serviceCharge ?? 0) - (discount ?? 0) + (rounding ?? 0);
    if (Math.abs(inclusive - total) <= 1 && Math.abs(exclusive - total) > 1) taxInclusive = true;
  }

  const base = subtotal ?? (items.length ? itemsSum : null);
  let totalEstimated = false;
  if (total == null && base != null) {
    total = base + (serviceCharge ?? 0) + (taxInclusive ? 0 : (tax ?? 0)) - (discount ?? 0) + (rounding ?? 0);
    totalEstimated = true;
    warnings.push('No total was printed, so it was added up from the items. Check it against the receipt.');
  }

  const itemsMatch: boolean | null = items.length > 0 && subtotal != null ? Math.abs(itemsSum - subtotal) <= 1 : null;
  let totalMatches: boolean | null = null;
  if (total != null && base != null && !totalEstimated) {
    const expected = base + (serviceCharge ?? 0) + (taxInclusive ? 0 : (tax ?? 0)) - (discount ?? 0) + (rounding ?? 0);
    totalMatches = Math.abs(expected - total) <= 1;
  }
  if (items.length && subtotal == null && total != null && totalMatches === false) {
    // Without a subtotal, items may already include tax and service.
    const plain = itemsSum - (discount ?? 0) + (rounding ?? 0);
    if (Math.abs(plain - total) <= 1) totalMatches = true;
  }
  if (itemsMatch === false) warnings.push('The items do not add up to the subtotal. Some lines may be missing or misread.');
  if (totalMatches === false) warnings.push('The subtotal, charges and tax do not add up to the total. Check the figures.');
  if (!date) warnings.push('No date was found. Choose the date of purchase.');
  if (!merchant) warnings.push('No shop name was found. Add the merchant.');

  let confidence = 0.3;
  if (total != null && !totalEstimated) confidence += 0.25;
  if (date) confidence += 0.15;
  if (merchant) confidence += 0.1;
  if (itemsMatch) confidence += 0.1;
  if (totalMatches) confidence += 0.1;
  if (itemsMatch === false) confidence -= 0.15;
  if (totalMatches === false) confidence -= 0.2;
  if (totalEstimated) confidence -= 0.1;

  return {
    merchant,
    date,
    time,
    currency,
    items,
    subtotal,
    serviceCharge,
    tax,
    taxLabel,
    taxInclusive,
    discount,
    rounding,
    total,
    totalEstimated,
    paymentMethod,
    reference,
    confidence: Math.round(Math.max(0.05, Math.min(0.99, confidence)) * 100) / 100,
    checks: { itemsMatch, totalMatches },
    warnings,
  };
}

/** Split a receipt total between categories by item (used when items are assigned different categories). */
export function itemsByCategory(items: (ReceiptItem & { categoryId: string | null })[]): Map<string | null, Cents> {
  const out = new Map<string | null, Cents>();
  for (const it of items) out.set(it.categoryId, (out.get(it.categoryId) ?? 0) + it.total);
  return out;
}
