/**
 * Receipt text parser. Input is the text recognised from a receipt photo (OCR in the browser) or a
 * text-based PDF receipt. Output is a proposal the user confirms before anything is saved.
 *
 * How the final amount is found: every line with money on it is given a role (item, subtotal,
 * service charge, tax, discount, fee, tip, rounding, total, payment, cash, change, points…). Each
 * candidate for "what was actually paid" is then checked against the receipt's own arithmetic —
 * subtotal + charges + tax − discounts ± rounding, the items, the payment lines, cash minus change,
 * the tax rate — and the candidate the receipt itself best supports wins. Subtotal, tax, cash handed
 * over and change are never taken for the total.
 *
 * Figures are only ever read from the receipt; nothing is invented. Each field carries its own
 * confidence so the review screen asks about the uncertain ones only.
 */
import type { Cents } from './money';
import { identifyMerchant, MERCHANT_SURE, type MerchantSource, type OcrLine, type LearnedAlias } from './receiptMerchant';
import { amountsIn, detectCurrency, detectNumberStyle, findReceiptDate, markFits, normaliseOcrLine, ZERO_DECIMAL, type AmountToken, type NumberStyle } from './receiptText';
import { inferCategory } from './receiptCategory';

export { normaliseOcrLine } from './receiptText';

export type Level = 'high' | 'medium' | 'low';

export interface FieldConfidence {
  /** 0..1 */
  confidence: number;
  level: Level;
  /** Why it is uncertain, in plain words (shown next to the field). */
  note?: string;
}

export type ReceiptField = 'merchant' | 'date' | 'total' | 'currency' | 'tax' | 'items' | 'payment' | 'category';

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPrice: Cents | null;
  total: Cents; // line total after any line discount
  discount: Cents; // positive number, already subtracted from total
  /** Options printed under the item ("50% sugar", "Less ice"). */
  variations?: string[];
  /** Suggested category (system key) when it differs from the receipt's. */
  categoryKey?: string;
}

export interface ReceiptPayment {
  method: string;
  amount: Cents;
}

export interface ParsedReceipt {
  merchant: string | null;
  /** 0..1 — how sure the merchant guess is (see receiptMerchant.ts). */
  merchantConfidence: number;
  merchantSource: MerchantSource | null;
  /** Other likely shop names, offered as one-tap corrections. */
  merchantAlternatives: string[];
  /** The printed line the shop name was read from (remembered when the user corrects the name). */
  merchantEvidence: string | null;
  /** Branch or outlet printed on the receipt ("Raffles City Outlet"). */
  outlet: string | null;
  /** Tax / company registration number (GST Reg No, UEN, ABN, VAT No) — identifies the shop. */
  taxId: string | null;
  date: string | null;
  time: string | null;
  currency: string;
  items: ReceiptItem[];
  subtotal: Cents | null;
  serviceCharge: Cents | null;
  tax: Cents | null;
  taxLabel: string | null;
  taxInclusive: boolean;
  /** Printed tax rate in percent, when there is one. */
  taxRate: number | null;
  discount: Cents | null; // all discounts on the receipt (positive)
  rounding: Cents | null; // signed
  /** Delivery, packaging, booking and similar fees. */
  fees: { label: string; amount: Cents }[];
  tip: Cents | null;
  total: Cents | null;
  totalEstimated: boolean; // total was not printed and was added up from the parts
  totalFromPayment: boolean; // total was not printed; the amount on the payment line was used
  zeroTotal: boolean; // the receipt comes to 0.00 (free item, fully redeemed voucher)
  /** A refund or return: the amount came back to the customer. */
  refund: boolean;
  paymentMethod: string | null;
  /** Each payment printed (more than one for a split payment). */
  payments: ReceiptPayment[];
  reference: string | null;
  /** Suggested category as a system key (food, groceries, transport…), with how sure and why. */
  categoryKey: string | null;
  categoryConfidence: number;
  categoryReason: string | null;
  confidence: number;
  checks: { itemsMatch: boolean | null; totalMatches: boolean | null };
  /** Confidence of each field the user is asked to confirm. */
  fields: Record<ReceiptField, FieldConfidence>;
  /** Fields worth a second look, most important first. */
  needsReview: ReceiptField[];
  warnings: string[];
}

export interface ReceiptOptions {
  currency: string;
  dateOrder?: 'DMY' | 'MDY';
  today?: string;
  /** Line-level OCR detail (confidence, print size) in reading order; improves the merchant guess. */
  lines?: OcrLine[];
  /** The user's own merchant names, newest first: a match is preferred, with their spelling. */
  knownMerchants?: string[];
  /** What this user corrected before (tax number or header text → their shop name). */
  aliases?: LearnedAlias[];
}

export const levelOf = (c: number): Level => (c >= 0.8 ? 'high' : c >= 0.6 ? 'medium' : 'low');
export const field = (confidence: number, note?: string): FieldConfidence => ({ confidence: Math.round(confidence * 100) / 100, level: levelOf(confidence), ...(note ? { note } : {}) });

// ---------------------------------------------------------------------------------------------
// Line roles
// ---------------------------------------------------------------------------------------------

const TOTAL_WORD = String.raw`t[o0]ta[l1i]|ttl`;
const RE = {
  subtotal: /\b(?:sub[\s-]?t[o0]ta[l1i]|subt[o0]?ta?l|sub ?ttl|s\/total|total before (?:tax|gst|vat|disc\w*)|zwischensumme|jumlah kecil)\b/i,
  grand: new RegExp(
    String.raw`\b(?:grand (?:${TOTAL_WORD})|nett? (?:${TOTAL_WORD})|(?:${TOTAL_WORD})\W{0,3}(?:payable|due|amount|amt|to pay|incl\w*|inc\b|including|sale|fare|bill|charge|refund|aud|sgd|usd|myr|eur|gbp|thb|idr|jpy|nzd|hkd|rm\b)|amount (?:payable|due|to pay)|balance (?:payable|to pay)|to pay|please pay|summe|gesamt\w*|jumlah(?: bayar| total)?|bill total|net payable|eat-?in (?:${TOTAL_WORD})|take-?away (?:${TOTAL_WORD})|amount due)\b`,
    'i',
  ),
  total: new RegExp(String.raw`\b(?:${TOTAL_WORD}|tot)\b`, 'i'),
  amountWeak: /^(?:amount|amt|sale|purchase|credit sale|debit sale)\b|\bamount\s*(?:sgd|usd|myr|aud|eur|gbp|rm)\b/i,
  info: /\b(?:points?|pts|linkpoints|stamps?|miles|you (?:have )?saved|(?:total )?savings|saved|total (?:qty|quantity|items?|pcs|units?|no\.? of items)|qty|quantity|no\.? of items|previous bal\w*|points bal\w*)\b/i,
  tax: /\b(?:gst|vat|sst|tax|taxes|pb1|ppn|mwst|ust|hst|pst|iva|tva|btw|cukai|pajak)\b/i,
  taxNotAmount: /\b(?:reg(?:istration)?|reg\.?\s*no|id|no\.|number|invoice|exempt|code)\b/i,
  inclusive: /\b(?:incl(?:usive|uded|\.)?|inc\.?|included|includes|enthalten|inkl\.?|termasuk)\b/i,
  service: /\b(?:service charge|svc\.?\s?chg|svc|serv(?:ice)?\s?ch(?:a)?r?ge?|s\/c|service fee|servis|cover charge)\b/i,
  discount: /\b(?:disc(?:ount)?|promo(?:tion)?|less\b|voucher|coupon|rebate|member (?:disc\w*|price|savings?)|markdown|redemption|redeem(?:ed)?|deduction|potongan|diskon|rabatt|off\b|offer|cashback|instant savings?)\b/i,
  freebie: /\b(?:free|treat|complimentary|foc|f\.o\.c|redeem(?:ed|ption)?|reward|waived|birthday|1\s*for\s*1)\b/i,
  rounding: /\b(?:rounding|round(?:ing)?\s*adj(?:ustment)?|rnd(?:\s*adj)?|pembulatan|rundung)\b/i,
  fee: /\b(?:delivery(?: fee| charge)?|packaging|packing|container(?: fee| deposit)?|bag (?:fee|charge)|takeaway (?:box|fee|charge)|small order fee|platform fee|convenience fee|surcharge|admin(?:istration)? fee|card fee|corkage|deposit|levy|handling)\b/i,
  tipSuggestion: /\b(?:suggested|gratuity guide|tip guide|tip calculator)\b/i,
  tip: /\b(?:tip|tips|gratuity)\b/i,
  change: /\b(?:change|change due|kembali(?:an)?|baki|rückgeld|ruckgeld|wechselgeld|monnaie|cambio|vuelto)\b/i,
  cash: /\b(?:cash|tunai|bar|tendered|cash paid|amount tendered|received|gegeben|bayar|espèces|efectivo)\b/i,
  tender: /\b(?:paid|payment|tender\w*|card|visa|master\s?card|mastercard|amex|american express|union\s?pay|jcb|nets|pay\s?now|pay\s?lah|paylah!?|grab\s?pay|shopee\s?pay|apple\s?pay|google\s?pay|samsung\s?pay|ali\s?pay|we\s?chat\s?pay|ez-?link|eftpos|contactless|credit|debit|gift card|e-?wallet|qr|favepay|atome|kredit|charge to)\b/i,
  balance: /\b(?:balance|bal\b|outstanding|remaining)\b/i,
  refund: /\b(?:refund(?:ed)?|return(?:ed)?|void(?:ed)?|credit note|reversal)\b/i,
  slip: /\b(?:approved|appr(?:oval)?\s*code|auth(?:orisation|orization)?\s*(?:code|no)|rrn|tid|mid|batch|credit sale|debit sale|customer copy|merchant copy|no signature required)\b/i,
  noise: /\b(?:gst reg|uen|reg(?:istration)? no|tel|phone|fax|www\.|http|@\w+\.|invoice no|receipt no|bill no|table|pax|cashier|server|terminal|pos ?id|member|thank you|please come|visit us|no refund|exchange)\b/i,
  header: /\b(?:tax invoice|receipt|invoice|order|official receipt)\b/i,
};

const PAYMENTS: [RegExp, string][] = [
  [/\bnets\s*qr\b/i, 'NETS QR'],
  [/\bnets\s*flash\s*pay\b|\bflashpay\b/i, 'NETS FlashPay'],
  [/\bgift\s?card\b|\bgift voucher\b/i, 'Gift card'],
  [/\bvisa\b/i, 'Visa'],
  [/\bmaster ?card\b|\bmc\b/i, 'Mastercard'],
  [/\bamex\b|american express/i, 'American Express'],
  [/\bunion ?pay\b/i, 'UnionPay'],
  [/\bjcb\b/i, 'JCB'],
  [/\bnets\b/i, 'NETS'],
  [/\bpay ?now\b/i, 'PayNow'],
  [/\bpay ?lah\b/i, 'PayLah!'],
  [/\bgrab ?pay\b/i, 'GrabPay'],
  [/\bshopee ?pay\b/i, 'ShopeePay'],
  [/\bapple ?pay\b/i, 'Apple Pay'],
  [/\bgoogle ?pay\b/i, 'Google Pay'],
  [/\bsamsung ?pay\b/i, 'Samsung Pay'],
  [/\balipay\b/i, 'Alipay'],
  [/\bwe ?chat ?pay\b/i, 'WeChat Pay'],
  [/\bez-?link\b|\bsimplygo\b/i, 'EZ-Link'],
  [/\beftpos\b/i, 'EFTPOS'],
  [/\bcontactless\b|\bcredit card\b|\bdebit card\b|\bcard\b|\bkredit\b/i, 'Card'],
  [/\bcash\b|\btunai\b|\bbar\b|\bespèces\b|\befectivo\b/i, 'Cash'],
];

type Role =
  | 'item'
  | 'subtotal'
  | 'total'
  | 'tax'
  | 'service'
  | 'discount'
  | 'rounding'
  | 'fee'
  | 'tip'
  | 'tipSuggestion'
  | 'tender'
  | 'change'
  | 'balance'
  | 'info'
  | 'other';

interface Line {
  i: number;
  text: string;
  conf: number;
  amt: AmountToken | null;
  amounts: AmountToken[];
  label: string;
  role: Role;
  /** 3: grand/net/payable, 2: "Total", 1: "Amount" on a card slip. */
  strength: number;
  refund: boolean;
  method: string | null;
  cash: boolean;
  inclusive: boolean;
  rate: number | null;
}

/** The line's own amount: the right-most money on it, not a unit price or a percentage. */
function lineAmount(text: string, amounts: AmountToken[]): AmountToken | null {
  for (let k = amounts.length - 1; k >= 0; k--) {
    const a = amounts[k];
    if (a.percent || a.perUnit) continue;
    // A price after "@" with nothing after it is a unit price ("32.15 L @ 3.21").
    if (/@\s*$/.test(text.slice(0, a.start)) && k === amounts.length - 1) return null;
    // Anything long after the amount means it is part of a sentence, not a priced line.
    const after = text.slice(a.end).trim();
    if (after.length > 6 && /[A-Za-z]{3}/.test(after)) return null;
    return a;
  }
  return null;
}

function paymentName(text: string): string | null {
  return PAYMENTS.find(([re]) => re.test(text))?.[1] ?? null;
}

function cleanLabel(s: string): string {
  return s
    .replace(/[\s:=$€£¥]+$/g, '')
    .replace(/\s*(?:S\$|US\$|A\$|RM|Rp\.?|SGD|USD|MYR|EUR|GBP|THB|AUD|IDR|JPY)\s*$/i, '')
    .replace(/[\s:=]+$/g, '')
    .trim();
}

function classify(lines: Line[]): void {
  let summary = false; // past the items: a subtotal, total, tax or payment has been seen
  let paid = false;
  let suggestions = false;
  let lastItem: Cents | null = null;
  for (const l of lines) {
    const label = l.label;
    const whole = l.text;
    if (RE.tipSuggestion.test(whole)) suggestions = true;
    if (!l.amt) continue;
    const money = l.amt.cents;
    l.method = paymentName(label);
    l.cash = RE.cash.test(label) && !/\bcash\s*back\b/i.test(label);
    l.inclusive = RE.inclusive.test(label);
    const rate = /(\d{1,2}(?:[.,]\d{1,3})?)\s?%/.exec(label);
    l.rate = rate ? Number(rate[1].replace(',', '.')) : null;

    if (suggestions && (RE.tip.test(label) || /%/.test(label)) && !RE.total.test(label.replace(/\btip\b/i, ''))) l.role = 'tipSuggestion';
    else if (RE.subtotal.test(label)) l.role = 'subtotal';
    else if (RE.rounding.test(label)) l.role = 'rounding';
    else if (RE.info.test(label) && !(RE.total.test(label) && /\bitems?\b/i.test(label) && !/savings|saved|qty|quantity|points?/i.test(label))) l.role = 'info';
    else if (RE.tax.test(label) && !RE.taxNotAmount.test(label.replace(/\bservice tax\b/i, ''))) {
      // "Total (incl. GST)" is the total; "GST 9% included in total" is the tax.
      const tax = RE.tax.exec(label)!.index;
      const tot = new RegExp(String.raw`\b(?:${TOTAL_WORD})\b`, 'i').exec(label);
      if (tot && tot.index < tax && /\b(?:incl\w*|inc|including|with)\b/i.test(label.slice(tot.index, tax))) {
        l.role = 'total';
        l.strength = 3;
      } else l.role = 'tax';
    } else if (RE.service.test(label)) l.role = 'service';
    else if (RE.balance.test(label) && !RE.grand.test(label.replace(/\bbalance\b/i, '')) && (paid || money === 0)) l.role = 'balance';
    else if (RE.grand.test(label) || (RE.balance.test(label) && /due|payable/i.test(label))) {
      l.role = 'total';
      l.strength = 3;
    } else if (RE.tip.test(label)) l.role = 'tip';
    else if (RE.change.test(label) && money >= 0) l.role = 'change';
    else if (RE.total.test(label)) {
      l.role = 'total';
      l.strength = 2;
    } else if (summary && RE.fee.test(label)) l.role = 'fee';
    else if (RE.amountWeak.test(label)) {
      l.role = 'total';
      l.strength = 1;
    } else if ((l.method || l.cash || RE.tender.test(label)) && (summary || !/[a-z]{4,}.*[a-z]{4,}/i.test(label.replace(RE.tender, '')))) l.role = 'tender';
    // "Member Treat - 1 Free 6.30" under a 6.30 drink cancels it; "Sugar Free Gum 2.50" is a product.
    else if (!summary && lastItem != null && RE.freebie.test(label) && Math.abs(money) === lastItem && money !== 0) l.role = 'discount';
    else if (RE.discount.test(label) || (money < 0 && !l.refund)) l.role = 'discount';
    else l.role = summary ? 'other' : 'item';
    if (l.role === 'item' && money !== 0) lastItem = Math.abs(money);

    if (l.role === 'total' && RE.refund.test(label)) l.refund = true;
    if (['subtotal', 'total', 'tax', 'service', 'tender', 'change', 'rounding'].includes(l.role)) summary = true;
    if (l.role === 'tender') paid = true;
  }
}

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

function splitItem(text: string, amount: Cents, leadingQty: boolean, style: NumberStyle): Omit<ReceiptItem, 'discount' | 'variations'> {
  let name = text;
  let quantity = 1;
  let unitPrice: Cents | null = null;
  let m: RegExpExecArray | null;
  const unit = (s: string) => amountsIn(s, { ...style, decimals: style.decimals })[0]?.cents ?? null;
  // "2 x 1.55", "2 @ 3.20", "1 x 8.90" — a quantity line (possibly after the name)
  if ((m = /^(.*?)\s*(\d{1,3})\s*[xX×@]\s*\$?(\d[\d.,]*)\s*$/.exec(name)) && unit(m[3]) != null) {
    name = m[1];
    quantity = Number(m[2]);
    unitPrice = unit(m[3]);
  } else if ((m = /^(.*?)\s*@\s*\$?(\d[\d.,]*)\s*$/.exec(name)) && unit(m[2]) != null) {
    name = m[1];
    unitPrice = unit(m[2]);
  }
  if ((m = /^(\d{1,3})\s*[xX×]\s*(.+)$/.exec(name))) {
    quantity = Number(m[1]);
    name = m[2];
  } else if ((m = /^(.+?)\s*[xX×]\s*(\d{1,3})$/.exec(name))) {
    name = m[1];
    quantity = Number(m[2]);
  } else if (leadingQty && (m = /^(\d{1,2})\s+([A-Za-zÀ-ɏ].*)$/.exec(name))) {
    quantity = Number(m[1]);
    name = m[2];
  } else if ((m = /^1\s+([A-Za-zÀ-ɏ].*)$/.exec(name))) {
    name = m[1];
  }
  if (unitPrice == null && quantity > 1 && amount % quantity === 0) unitPrice = amount / quantity;
  if (unitPrice == null && quantity === 1) unitPrice = amount;
  name = name.replace(/^[-*•.\s]+|[-*•.:\s]+$/g, '').replace(/\s+/g, ' ');
  return { name: name || 'Item', quantity: Math.max(1, quantity), unitPrice, total: amount };
}

const wordsOf = (s: string) => new Set(s.toLowerCase().split(/[^a-zÀ-ɏ]+/).filter((w) => w.length > 2));

function buildItems(lines: Line[], style: NumberStyle): { items: ReceiptItem[]; lineDiscounts: Cents } {
  interface Cand {
    text: string;
    amount: Cents;
    discount: Cents;
    variations: string[];
  }
  const cands: Cand[] = [];
  let lineDiscounts = 0;
  let pending: string[] = [];
  let firstPriced = lines.findIndex((l) => l.amt && (l.role === 'item' || l.role === 'discount'));
  if (firstPriced < 0) firstPriced = lines.length;
  const end = lines.findIndex((l) => l.amt && ['subtotal', 'total', 'tax', 'service', 'tender', 'change'].includes(l.role));
  const stop = end < 0 ? lines.length : end;
  for (const l of lines.slice(0, stop)) {
    if (!l.amt) {
      if (l.i < firstPriced - 1) continue; // header
      const t = l.text;
      if (/^\d{6,14}$/.test(t.replace(/\s/g, ''))) continue; // a barcode / SKU line
      if (RE.noise.test(t) || RE.header.test(t) || /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{1,2}:\d{2}\b/.test(t)) continue;
      if (/[A-Za-zÀ-ɏ]{2}/.test(t) && t.length <= 60) pending.push(t);
      continue;
    }
    if (l.role === 'discount') {
      const amt = Math.abs(l.amt.cents);
      // A free/redeemed item or a promotion: attach to the item it names, else the one above.
      let target = cands.length - 1;
      const w = wordsOf(l.label);
      for (let k = cands.length - 1; k >= Math.max(0, cands.length - 6); k--) {
        if ([...wordsOf(cands[k].text)].some((x) => w.has(x))) {
          target = k;
          break;
        }
      }
      if (target >= 0) {
        cands[target].discount += amt;
        lineDiscounts += amt;
      }
      pending = [];
      continue;
    }
    if (l.role !== 'item') continue;
    if (l.amt.cents === 0) {
      // "70% @ $0.00", "Less Ice @ $0.00": options under a drink or dish.
      if (cands.length && l.label) cands[cands.length - 1].variations.push(l.label.replace(/\s*@\s*\$?$/, '').trim());
      continue;
    }
    let text = l.label;
    const hasName = /[A-Za-zÀ-ɏ]{2}/.test(text.replace(/\b[xX@]\b/g, ''));
    if (!hasName && pending.length) {
      text = `${pending[pending.length - 1]} ${text}`.trim();
      pending = pending.slice(0, -1);
    }
    // Lines left over between two priced items are options of the item above.
    if (pending.length && cands.length) cands[cands.length - 1].variations.push(...pending);
    pending = [];
    if (!/[A-Za-zÀ-ɏ]/.test(text)) continue;
    cands.push({ text, amount: l.amt.cents, discount: 0, variations: [] });
  }
  if (pending.length && cands.length && end >= 0) cands[cands.length - 1].variations.push(...pending.filter((p) => p.length <= 40));
  const leadingQty = cands.filter((c) => /^\d{1,2}\s+[A-Za-z]/.test(c.text)).length >= Math.max(2, Math.ceil(cands.length / 2));
  const items = cands.map((c) => {
    const it = splitItem(c.text, c.amount, leadingQty, style);
    const variations = c.variations.map((v) => v.replace(/\s*@\s*\$?0[.,]00\s*$/, '').trim()).filter(Boolean);
    return { ...it, discount: c.discount, total: it.total - c.discount, ...(variations.length ? { variations } : {}) };
  });
  return { items, lineDiscounts };
}

// ---------------------------------------------------------------------------------------------
// The final amount
// ---------------------------------------------------------------------------------------------

interface TotalPick {
  total: Cents | null;
  confidence: number;
  basis: 'printed' | 'payment' | 'computed' | null;
  verified: boolean;
  taxInclusive: boolean | null;
  note?: string;
}

const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

function pickTotal(ls: Line[], ctx: { subtotal: Cents | null; service: Cents; fees: Cents; tip: Cents; tax: Cents | null; taxInclusiveLabel: boolean; taxRate: number | null; billDiscount: Cents; lineDiscounts: Cents; rounding: Cents; itemsGross: Cents | null; slip: boolean }): TotalPick {
  const totals = ls.filter((l) => l.role === 'total' && l.amt);
  const tenders = ls.filter((l) => l.role === 'tender' && l.amt && l.amt.cents > 0);
  const change = ls.find((l) => l.role === 'change' && l.amt)?.amt?.cents ?? null;
  const cashLines = tenders.filter((l) => l.cash);
  const nonCash = tenders.filter((l) => !l.cash);
  const discounts = ctx.billDiscount + ctx.lineDiscounts;
  const tol = ZERO_TOL;

  const candidates = new Map<Cents, { strength: number; idx: number; printed: boolean; fromPayment: boolean; lineConf: number }>();
  const add = (c: Cents, strength: number, idx: number, printed: boolean, fromPayment: boolean, lineConf = 90) => {
    const v = Math.abs(c);
    const e = candidates.get(v);
    if (!e || strength > e.strength || (strength === e.strength && idx > e.idx)) candidates.set(v, { strength, idx, printed: printed || !!e?.printed, fromPayment: fromPayment && !e?.printed, lineConf: Math.max(lineConf, e?.lineConf ?? 0) });
  };
  for (const t of totals) add(t.amt!.cents, t.strength, t.i, true, false, t.conf);
  const nonCashSum = nonCash.reduce((s, l) => s + l.amt!.cents, 0);
  const cashSum = cashLines.reduce((s, l) => s + l.amt!.cents, 0);
  const cashNet = cashLines.length ? cashSum - (change ?? 0) : 0;
  if (tenders.length) {
    for (const t of nonCash) add(t.amt!.cents, 0, t.i, false, true, t.conf);
    if (cashLines.length && cashNet > 0) add(cashNet, 0, cashLines[0].i, false, true);
    if (nonCash.length > 1 || (nonCash.length && cashLines.length)) add(nonCashSum + cashNet, 0, tenders[0].i, false, true);
  }

  // The receipt's own sums.
  const base = ctx.subtotal ?? (ctx.itemsGross != null ? ctx.itemsGross - (ctx.subtotal == null ? ctx.lineDiscounts : 0) : null);
  const sums: { value: Cents; inclusive: boolean }[] = [];
  if (base != null) {
    const discountAfterBase = ctx.subtotal != null ? ctx.billDiscount : ctx.billDiscount;
    const core = base + ctx.service + ctx.fees + ctx.tip - discountAfterBase + ctx.rounding;
    sums.push({ value: core, inclusive: true });
    if (ctx.tax) sums.push({ value: core + ctx.tax, inclusive: false });
    // Without a subtotal the items may already include the line discounts.
    if (ctx.subtotal == null && ctx.lineDiscounts) sums.push({ value: core + ctx.lineDiscounts, inclusive: true });
  }
  const relations = (c: Cents): { n: number; inclusive: boolean | null } => {
    let n = 0;
    let inclusive: boolean | null = null;
    const s = sums.find((x) => near(x.value, c, tol));
    if (s) {
      n++;
      inclusive = s.inclusive;
    }
    if (nonCash.length && near(nonCashSum + cashNet, c, tol)) n++;
    else if (cashLines.length && cashNet > 0 && near(cashNet, c, tol) && change != null) n++;
    else if (nonCash.some((t) => near(t.amt!.cents, c, tol))) n++;
    // An earlier total less what came after it: "Total 45.60 / Less 4.56 / Net 41.04".
    for (const t of totals) if (t.amt!.cents !== c && near(Math.abs(t.amt!.cents) - ctx.billDiscount + ctx.rounding, c, tol) && ctx.billDiscount) n++;
    // The printed tax matches the rate on this amount.
    if (ctx.tax && ctx.taxRate) {
      const incl = Math.round((c * ctx.taxRate) / (100 + ctx.taxRate));
      const excl = Math.round(((c - ctx.tax) * ctx.taxRate) / 100);
      if (near(incl, ctx.tax, 2)) {
        n += 0.5;
        inclusive ??= true;
      } else if (near(excl, ctx.tax, 2)) {
        n += 0.5;
        inclusive ??= false;
      }
    }
    return { n, inclusive };
  };
  for (const s of sums) if (!candidates.has(s.value) && s.value > 0) candidates.set(s.value, { strength: -1, idx: -1, printed: false, fromPayment: false, lineConf: 90 });

  const traps = new Set<Cents>();
  if (change != null && change > 0) traps.add(change);
  if (change != null && change > 0) for (const c of cashLines) traps.add(c.amt!.cents);
  if (ctx.tax) traps.add(ctx.tax);
  for (const l of ls) if (['tipSuggestion', 'info', 'balance', 'tax', 'service', 'rounding', 'tip'].includes(l.role) && l.amt) traps.add(Math.abs(l.amt.cents));

  let best: { c: Cents; score: number; rel: number; inclusive: boolean | null; info: typeof candidates extends Map<number, infer V> ? V : never } | null = null;
  const ranked: { c: Cents; score: number }[] = [];
  for (const [c, info] of candidates) {
    const { n, inclusive } = relations(c);
    let score = info.strength * 1.1 + Math.min(2.5, n) * 1.4;
    if (info.printed && info.strength >= 2) score += 0.002 * info.idx; // later totals win ties
    if (traps.has(c) && info.strength < 2) score -= 3;
    if (ctx.subtotal != null && c === ctx.subtotal && (discounts || ctx.service || ctx.fees || ctx.tip || (ctx.tax && ctx.taxInclusiveLabel === false && !ctx.taxInclusiveLabel))) {
      // The subtotal is only the total when nothing is added or taken off.
      const others = [...candidates.keys()].some((k) => k !== c && relations(k).n >= 1);
      if (others) score -= 2.5;
    }
    if (c === 0 && [...candidates.keys()].some((k) => k > 0)) score -= 1;
    ranked.push({ c, score });
    if (!best || score > best.score) best = { c, score, rel: n, inclusive, info };
  }
  if (!best) return { total: null, confidence: 0, basis: null, verified: false, taxInclusive: null };
  ranked.sort((a, b) => b.score - a.score);
  const close = ranked[1] && ranked[1].score > best.score - 0.8;

  const { info, rel } = best;
  // Figures printed on the receipt that contradict the chosen amount: cash minus change, the card
  // payment, the sum of the parts. OCR misreads one digit far more often than it misreads two
  // lines the same way, so a contradiction means the amount must be checked.
  const c0 = best.c;
  let conflict = false;
  if (cashLines.length && change != null && cashNet > 0 && !nonCash.length && !near(cashNet, c0, tol)) conflict = true;
  if (nonCash.length && !cashLines.length && !nonCash.some((t) => near(t.amt!.cents, c0, tol)) && !near(nonCashSum, c0, tol)) conflict = true;
  if (sums.length && !sums.some((x) => near(x.value, c0, tol)) && rel < 1) conflict = true;
  let confidence: number;
  let basis: TotalPick['basis'];
  let note: string | undefined;
  if (info.printed) {
    basis = 'printed';
    if (info.strength >= 2 && rel >= 1) confidence = 0.95;
    else if (info.strength >= 2) confidence = 0.78;
    else if (info.strength === 1 && (rel >= 1 || ctx.slip)) confidence = 0.88;
    else confidence = 0.62;
    if (rel < 1 && info.strength >= 2) note = "Couldn't check this total against the other figures.";
  } else if (info.fromPayment) {
    basis = 'payment';
    confidence = rel >= 2 ? 0.8 : 0.66;
    note = 'No total line could be read, so the amount on the payment line was used.';
  } else {
    basis = 'computed';
    confidence = rel >= 1 ? 0.6 : 0.45;
    note = 'No total line could be read, so it was added up from the items.';
  }
  if (info.lineConf < 55) confidence = Math.min(confidence, 0.7);
  if (conflict && confidence > 0.7) {
    confidence = 0.7;
    note = "The figures on the receipt don't agree with this total. Check it.";
  }
  if (close && confidence > 0.75) {
    confidence = 0.7;
    note = 'Two amounts could be the total. Check which one you paid.';
  }
  return { total: best.c, confidence, basis, verified: rel >= 1, taxInclusive: best.inclusive, note };
}

const ZERO_TOL = 1;

/**
 * "GST 9% incl 3:51", "Tip 5:13": OCR often reads the decimal point of a money line as a colon.
 * Only on lines that are clearly about money and carry no date or time.
 */
function colonDecimal(line: string): string {
  if (!/\b(?:gst|vat|sst|tax|tip|total|subtotal|amount|incl\w*|svc|service|rounding|discount|change|cash|paid|payable|due)\b/i.test(line)) return line;
  if (/\b(?:date|time|am|pm|hrs?)\b|\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/i.test(line)) return line;
  return line.replace(/(\s\$?\d{1,4}):(\d{2})$/, '$1.$2');
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

export function parseReceiptText(text: string, opts: ReceiptOptions): ParsedReceipt {
  const rawLines = text.split(/\r?\n/);
  const confByText = new Map<string, number>();
  for (const l of opts.lines ?? []) if (l.confidence != null) confByText.set(normaliseOcrLine(l.text), l.confidence);
  const texts = rawLines.map((l) => colonDecimal(normaliseOcrLine(l))).filter((l) => l.length > 0);
  const warnings: string[] = [];
  const cur = detectCurrency(text, opts.currency);
  const currency = cur.code;
  const style = detectNumberStyle(texts, currency);
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const dateGuess = findReceiptDate(texts, { today, currency, order: opts.dateOrder });
  const { date, time } = dateGuess;

  const lines: Line[] = texts.map((t, i) => {
    // A symbol from another currency on this line is OCR noise ("fi€ 9" in a smudged logo).
    const amounts = amountsIn(t, style).filter((a) => markFits(a.mark, currency));
    const amt = lineAmount(t, amounts);
    return { i, text: t, conf: confByText.get(t) ?? 90, amounts, amt, label: amt ? cleanLabel(t.slice(0, amt.start)) : t, role: 'other', strength: 0, refund: false, method: null, cash: false, inclusive: false, rate: null };
  });
  classify(lines);
  const refundReceipt = lines.some((l) => RE.refund.test(l.text) && (!l.amt || l.role === 'total' || l.role === 'tender' || /\*{2,}|^\W*refund\W*$/i.test(l.text)));
  if (refundReceipt) {
    // On a refund slip the returned items are negative: they are items, not discounts.
    let summary = false;
    for (const l of lines) {
      if (['subtotal', 'total', 'tax', 'tender'].includes(l.role)) summary = true;
      if (!summary && l.role === 'discount' && l.amt && l.amt.cents < 0 && !RE.discount.test(l.label)) {
        l.role = 'item';
        l.amt = { ...l.amt, cents: Math.abs(l.amt.cents) };
      }
    }
  }

  // Charges and adjustments.
  const last = (role: Role) => [...lines].reverse().find((l) => l.role === role && l.amt);
  const subtotalLine = lines.find((l) => l.role === 'subtotal' && l.amt);
  const subtotal = subtotalLine ? Math.abs(subtotalLine.amt!.cents) : null;
  const service = lines.filter((l) => l.role === 'service').reduce((s, l) => s + Math.abs(l.amt!.cents), 0);
  const feeLines = lines.filter((l) => l.role === 'fee');
  const fees = feeLines.map((l) => ({ label: l.label.slice(0, 40), amount: Math.abs(l.amt!.cents) }));
  const tipLine = last('tip');
  const tip = tipLine ? Math.abs(tipLine.amt!.cents) : 0;
  const roundingLine = last('rounding');
  const rounding = roundingLine ? roundingLine.amt!.cents : 0;

  // Tax: prefer a line with a rate, then the last one.
  const taxLines = lines.filter((l) => l.role === 'tax' && l.amt);
  const taxLine = taxLines.find((l) => l.rate != null && l.amt!.cents !== 0) ?? taxLines[taxLines.length - 1];
  const tax = taxLine ? Math.abs(taxLine.amt!.cents) : null;
  const taxRate = taxLine?.rate ?? taxLines.find((l) => l.rate != null)?.rate ?? null;
  const taxLabelRaw = taxLine ? /\b(gst|vat|sst|tax|pb1|ppn|mwst|ust|hst|iva|tva)\b/i.exec(taxLine.label)?.[1] : null;
  const taxLabel = taxLine ? (taxLabelRaw ?? 'Tax').toUpperCase().replace('MWST', 'MwSt').replace('UST', 'USt') : null;
  const taxInclusiveLabel = taxLine ? taxLine.inclusive || taxLines.some((l) => l.inclusive) : false;

  // Bill-level discounts: after the items (or anywhere when there are no items).
  const { items, lineDiscounts } = buildItems(lines, style);
  const firstSummary = lines.find((l) => ['subtotal', 'total', 'tax', 'service', 'tender', 'change'].includes(l.role))?.i ?? Infinity;
  const billDiscount = lines.filter((l) => l.role === 'discount' && l.i > firstSummary).reduce((s, l) => s + Math.abs(l.amt!.cents), 0);
  const itemsGross = items.length ? items.reduce((s, it) => s + it.total + it.discount, 0) : null;
  const slip = lines.filter((l) => RE.slip.test(l.text)).length >= 2;

  const pick = pickTotal(lines, { subtotal, service, fees: fees.reduce((s, f) => s + f.amount, 0), tip, tax, taxInclusiveLabel, taxRate, billDiscount, lineDiscounts, rounding, itemsGross, slip });
  let total = pick.total;
  const totalFromPayment = pick.basis === 'payment';
  const totalEstimated = pick.basis === 'computed';
  if (totalFromPayment) warnings.push('No total line could be read, so the amount on the payment line was used. Check it against the receipt.');
  if (totalEstimated) warnings.push('No total line could be read, so it was added up from the items. Check it against the receipt.');
  const totalLine = lines.find((l) => l.role === 'total' && l.amt && Math.abs(l.amt.cents) === total);
  const refund = refundReceipt || !!totalLine?.refund || (totalLine?.amt?.negative ?? false);
  if (total != null) total = Math.abs(total);

  // Inclusive or exclusive tax, from the label or the arithmetic.
  let taxInclusive = taxInclusiveLabel;
  if (tax != null && !taxInclusiveLabel && pick.taxInclusive != null) taxInclusive = pick.taxInclusive;
  if (tax != null && !taxInclusive && subtotal != null && total != null) {
    const exclusive = subtotal + service + tax - billDiscount + rounding;
    const inclusive = subtotal + service - billDiscount + rounding;
    if (near(inclusive, total) && !near(exclusive, total)) taxInclusive = true;
  }

  // Payments.
  const tenders = lines.filter((l) => l.role === 'tender' && l.amt && l.amt.cents !== 0);
  const payments: ReceiptPayment[] = tenders.map((l) => ({ method: l.method ?? (l.cash ? 'Cash' : 'Card'), amount: Math.abs(l.amt!.cents) }));
  let paymentMethod: string | null = null;
  const nonGift = payments.filter((p) => p.method !== 'Gift card');
  if (payments.length) paymentMethod = (nonGift[0] ?? payments[0]).method;
  if (!paymentMethod) {
    // "VISA ****1234" on a card slip, "Paid by NETS" without an amount.
    for (const l of lines) {
      const p = paymentName(l.text);
      if (p && (RE.tender.test(l.text) || /^(?:visa|mastercard|nets|paynow|cash)\b/i.test(l.text) || /\*{3,}\d{4}/.test(l.text))) {
        paymentMethod = p;
        break;
      }
    }
  }

  // Reference number.
  let reference: string | null = null;
  for (const l of lines) {
    const ref = /\b(?:receipt|rcpt|invoice|inv|bill|check|chk|order|trans(?:action)?|txn|tax invoice|booking)\s*(?:no\.?|number|#|id)?\s*[:#|]?\s*([A-Z]{0,4}[-]?\d[A-Z0-9-]{2,})\b/i.exec(l.text);
    if (ref) {
      reference = ref[1].slice(0, 40);
      break;
    }
  }

  // Merchant.
  const merchantLines = opts.lines?.length ? opts.lines : texts.map((t) => ({ text: t }));
  const guess = identifyMerchant(merchantLines, opts.knownMerchants ?? [], opts.aliases ?? []);
  const merchant = guess.name;

  // Checks.
  const itemsSum = items.reduce((s, it) => s + it.total, 0);
  const itemsMatch: boolean | null = items.length > 0 && subtotal != null ? near(itemsSum, subtotal) || near(itemsSum + lineDiscounts, subtotal) : null;
  let totalMatches: boolean | null = null;
  const base = subtotal ?? (items.length ? itemsSum : null);
  if (total != null && base != null && !totalEstimated && !totalFromPayment) {
    const extras = service + fees.reduce((s, f) => s + f.amount, 0) + tip - billDiscount + rounding;
    const expected = base + extras + (taxInclusive ? 0 : (tax ?? 0));
    totalMatches = near(expected, total) || pick.verified;
    if (!totalMatches && items.length && subtotal == null) totalMatches = near(itemsSum - billDiscount + rounding, total);
  }
  if (itemsMatch === false) warnings.push('The items do not add up to the subtotal. Some lines may be missing or misread.');
  if (totalMatches === false) warnings.push('The subtotal, charges and tax do not add up to the total. Check the figures.');
  if (!date) warnings.push('No date was found. Choose the date of purchase.');
  if (!merchant) warnings.push("The shop name couldn't be read. Pick a suggestion or type it in.");
  else if (guess.confidence < MERCHANT_SURE) warnings.push('The shop name was hard to read. Check it.');
  const zeroTotal = total === 0 && !totalEstimated;
  if (zeroTotal) warnings.push('This receipt comes to 0.00, so there is no spending to record. If you did pay, enter the amount.');
  if (refund) warnings.push('This looks like a refund: the amount came back to you.');
  const split = payments.length > 1 && total != null && near(payments.reduce((s, p) => s + p.amount, 0) - (payments.some((p) => p.method === 'Cash') ? 0 : 0), total);

  // Category suggestion.
  const cat = inferCategory({ merchant, directoryCategory: guess.categoryKey ?? null, items: items.map((i) => i.name), amounts: items.map((i) => i.total), text: texts.join('\n') });
  const itemsOut = items.map((it, k) => (cat.itemKeys[k] && cat.itemKeys[k] !== cat.key ? { ...it, categoryKey: cat.itemKeys[k]! } : it));

  // Field confidence.
  const totalConf = total == null ? 0 : pick.confidence * (totalMatches === false ? 0.7 : 1);
  let dateConf = date ? dateGuess.confidence : 0;
  // 05/04 could be either way round; where the receipt is from settles it unless that is a guess too.
  if (date && dateGuess.ambiguous) dateConf = cur.basis === 'default' ? Math.min(dateConf, 0.7) : Math.min(0.88, dateConf + 0.1);
  let taxConf = tax == null ? 1 : 0.65;
  if (tax != null) {
    if (taxRate && total != null) {
      const incl = Math.round((total * taxRate) / (100 + taxRate));
      const excl = Math.round(((subtotal ?? total - tax) + service) * taxRate / 100);
      if (near(tax, incl, 2) || near(tax, excl, 2) || near(tax, Math.round(((total - tax) * taxRate) / 100), 2)) taxConf = 0.92;
    }
    if (totalMatches) taxConf = Math.max(taxConf, 0.85);
  }
  const itemsConf = !items.length ? 0.5 : itemsMatch ? 0.9 : itemsMatch === false ? 0.45 : totalMatches ? 0.8 : 0.6;
  const payConf = paymentMethod ? (payments.length ? 0.9 : 0.75) : 0.5;
  const curConf = cur.confidence;
  const fields: Record<ReceiptField, FieldConfidence> = {
    merchant: field(merchant ? guess.confidence : 0, !merchant ? "Couldn't read the shop name." : guess.confidence < 0.8 ? 'The shop name was hard to read.' : undefined),
    date: field(dateConf, !date ? 'No date found.' : dateGuess.ambiguous && dateConf < 0.8 ? 'Day and month could be the other way round.' : undefined),
    total: field(totalConf, pick.note),
    currency: field(curConf, cur.basis === 'default' ? `No currency printed; assumed ${currency}.` : cur.basis === 'context' ? 'Worked out from where the receipt is from.' : undefined),
    tax: field(taxConf),
    items: field(itemsConf, itemsMatch === false ? "The items don't add up to the subtotal." : undefined),
    payment: field(payConf),
    category: field(cat.confidence, cat.reason ?? undefined),
  };
  const needsReview = reviewList(fields, { tax: tax != null, items: items.length > 0, payment: !!paymentMethod });
  const confidence = overallConfidence(fields, { itemsMatch, totalMatches }, items.length > 0);

  return {
    merchant,
    merchantConfidence: guess.confidence,
    merchantSource: guess.source,
    merchantAlternatives: guess.alternatives,
    merchantEvidence: guess.evidence,
    outlet: guess.outlet,
    taxId: guess.taxId,
    date,
    time,
    currency,
    items: itemsOut,
    subtotal,
    serviceCharge: service || null,
    tax,
    taxLabel,
    taxInclusive,
    taxRate,
    discount: billDiscount + lineDiscounts || null,
    rounding: roundingLine ? rounding : null,
    fees,
    tip: tipLine ? tip : null,
    total,
    totalEstimated,
    totalFromPayment,
    zeroTotal,
    refund,
    paymentMethod: split && paymentMethod ? payments.map((p) => p.method).join(' + ') : paymentMethod,
    payments,
    reference,
    categoryKey: cat.key,
    categoryConfidence: cat.confidence,
    categoryReason: cat.reason,
    confidence,
    checks: { itemsMatch, totalMatches },
    fields,
    needsReview,
    warnings,
  };
}

const REVIEW_ORDER: ReceiptField[] = ['total', 'merchant', 'date', 'currency', 'tax', 'category', 'items', 'payment'];

/** Fields worth a second look, most important first (only fields the receipt actually has). */
export function reviewList(fields: Record<ReceiptField, FieldConfidence>, has: { tax: boolean; items: boolean; payment: boolean }): ReceiptField[] {
  return REVIEW_ORDER.filter((f) => fields[f].level !== 'high' && (f !== 'tax' || has.tax) && (f !== 'items' || has.items) && (f !== 'payment' || has.payment));
}

/** One number for "how much of this reading can be trusted as it is", weighted towards the amount. */
export function overallConfidence(fields: Record<ReceiptField, FieldConfidence>, checks: ParsedReceipt['checks'], hasItems: boolean): number {
  let c = 0.4 * fields.total.confidence + 0.2 * fields.merchant.confidence + 0.2 * fields.date.confidence + 0.1 * fields.currency.confidence + 0.1 * (hasItems ? fields.items.confidence : 0.7);
  if (checks.totalMatches === false) c -= 0.1;
  if (checks.itemsMatch === false) c -= 0.05;
  // Items, subtotal, charges and total all add up: the receipt was read consistently.
  if (checks.itemsMatch && checks.totalMatches) c += 0.05;
  return Math.round(Math.max(0.05, Math.min(0.99, c)) * 100) / 100;
}

/** Split a receipt total between categories by item (used when items are assigned different categories). */
export function itemsByCategory(items: (ReceiptItem & { categoryId: string | null })[]): Map<string | null, Cents> {
  const out = new Map<string | null, Cents>();
  for (const it of items) out.set(it.categoryId, (out.get(it.categoryId) ?? 0) + it.total);
  return out;
}

/** Whether a currency is printed without decimals (for display hints). */
export const printsWithoutDecimals = (code: string) => ZERO_DECIMAL.has(code);
