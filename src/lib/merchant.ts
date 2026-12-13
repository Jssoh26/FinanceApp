/**
 * Merchant-name clean-up shared by the statement, CSV and receipt parsers.
 * Deterministic text rules only; the result is a suggestion the user can edit on the review screen.
 */

const TYPE_PREFIXES = [
  'DEBIT PURCHASE', 'DEBIT CARD TRANSACTION', 'CARD TRANSACTION', 'POINT-OF-SALE TRANSACTION', 'POS PURCHASE', 'POS',
  'NETS QR', 'NETS', 'VISA PURCHASE', 'VISA', 'MASTERCARD', 'MASTER CARD', 'PURCHASE', 'RETAIL', 'EFTPOS', 'CONTACTLESS',
  'FAST PAYMENT', 'FAST TRANSFER', 'PAYNOW TRANSFER', 'PAYNOW', 'GIRO PAYMENT', 'GIRO', 'IBG', 'BILL PAYMENT',
  'ONLINE PAYMENT', 'PAYMENT TO', 'PAYMENT', 'TRANSFER TO', 'TRANSFER FROM', 'FUND TRANSFER', 'TRANSFER',
  'APPLE PAY', 'GOOGLE PAY', 'SAMSUNG PAY', 'SHOPBACK PAY', 'ATOME',
];

const LOCATION_SUFFIX =
  /(?:\s+(?:SINGAPORE|SINGAPUR|SGP|SG|KUALA LUMPUR|MALAYSIA|MY|HONG KONG|HK|LONDON|GB|UK|US|USA|AU|JP|TOKYO|NL|IE|LU|DUBLIN|AMSTERDAM))+\s*$/i;

/** Strip transaction-type prefixes, reference numbers, masked cards and trailing locations. */
export function guessMerchant(description: string | null | undefined): string | null {
  if (!description) return null;
  let s = ` ${description.toUpperCase().replace(/\s+/g, ' ').trim()} `;
  s = s.replace(/\b(?:xx|XX|\*{2,}|X{4})[-\s]?\d{4}\b/g, ' ');
  s = s.replace(/\bvia PAYNOW-\w+\b/gi, ' ');
  s = s.replace(/\b(?:REF(?:ERENCE)?|TXN|TRX|ID|NO)[.:#\s]+[A-Z0-9-]{4,}\b/g, ' ');
  s = s.replace(/\b\d{2}[/.-]\d{2}(?:[/.-]\d{2,4})?\b/g, ' '); // embedded date stamps
  s = s.replace(/\b\d{5,}\b/g, ' ');
  s = s.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of TYPE_PREFIXES) {
      if (s.startsWith(`${p} `) || s === p) {
        s = s.slice(p.length).trim();
        changed = true;
      }
    }
    if (/^(?:TO|FROM|AT|-|:)\s/.test(s)) {
      s = s.replace(/^(?:TO|FROM|AT|-|:)\s+/, '');
      changed = true;
    }
  }
  s = s.replace(LOCATION_SUFFIX, '').replace(/[*#]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length < 2) return null;
  return titleCase(s).slice(0, 60);
}

const KEEP_UPPER = new Set(['NTU', 'NUS', 'SMU', 'SUSS', 'SUTD', 'KFC', 'NTUC', 'SP', 'PUB', 'ATM', 'AIA', 'MRT', 'LRT', 'UOB', 'DBS', 'OCBC', 'POSB', 'HSBC', 'IKEA', 'H&M', 'M1', 'GST', 'USA', 'UK', 'BBQ', 'CU']);

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(' ')
    .map((w) => {
      const up = w.toUpperCase();
      if (KEEP_UPPER.has(up)) return up;
      if (/^\d/.test(w)) return up;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

// ---------------------------------------------------------------------------------------------
// Merchant identity: one key per business, so "KOI Thé", "KOI THE - WESTGATE" and "Koi The Pte Ltd"
// count as the same shop in history, categories and analytics.
// ---------------------------------------------------------------------------------------------

const LEGAL_SUFFIX = /\b(?:pte\.?\s*ltd\.?|private limited|pte|ltd\.?|limited|sdn\.?\s*bhd\.?|llp|inc\.?|corp(?:oration)?\.?|co\.?,?\s*ltd\.?)(?=\s|$|[.,)])/gi;

/** Accents off, lower case: "Thé" → "the". */
export function plainText(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Display clean-up for a merchant name read from a receipt or statement: drops the legal suffix,
 * outlet/branch tails ("- Westgate", "@ Jurong Point", "(Bugis)", "#123"), and fixes ALL-CAPS.
 * Mixed-case names are kept as printed, since that is usually the brand's own spelling.
 */
export function cleanMerchantName(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+(?:-|–|@|\|)\s+.*$/, ''); // "KOI Thé - Westgate", "Toast Box @ Bugis"
  s = s.replace(/\s*\([^)]*\)\s*$/, ''); // "(Jurong Point)"
  s = s.replace(/\s+(?:#|no\.?\s*)\d+\w*$/i, ''); // outlet numbers
  s = s.replace(LEGAL_SUFFIX, ' ').replace(/[\s,.-]+$/, '').replace(/\s+/g, ' ').trim();
  if (!s) return raw.trim();
  const letters = s.replace(/[^A-Za-z]/g, '');
  const isAllCaps = letters.length > 3 && letters === letters.toUpperCase();
  return isAllCaps ? titleCase(s) : s;
}

/** Matching key for a merchant: letters and digits only, no legal suffix or branch tail. */
export function merchantKey(name: string): string {
  return plainText(cleanMerchantName(name)).replace(/[^a-z0-9]/g, '');
}

/** Key that also forgives common OCR swaps (0/O, 1/l/I, 5/S, 8/B). */
export function ocrFoldKey(s: string): string {
  return plainText(s)
    .replace(/[|!]/g, 'l')
    .replace(/[^a-z0-9]/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/5/g, 's')
    .replace(/8/g, 'b');
}

/** Levenshtein distance, early exit once it exceeds `max`. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1 similarity of two keys (1 = identical). */
export function keySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const len = Math.max(a.length, b.length);
  return 1 - editDistance(a, b, len) / len;
}

/**
 * The user's own spelling for a merchant they have recorded before, if `name` is the same shop.
 * Exact key matches always count; close OCR-style misspellings count for names of 5+ letters.
 */
export function matchKnownName(name: string, known: Iterable<string>): string | null {
  const key = merchantKey(name);
  const fold = ocrFoldKey(cleanMerchantName(name));
  if (key.length < 2) return null;
  let best: { name: string; sim: number } | null = null;
  for (const k of known) {
    if (!k?.trim()) continue;
    const kk = merchantKey(k);
    if (!kk) continue;
    if (kk === key) return k.trim();
    if (key.length < 5 || kk.length < 5) continue;
    const sim = keySimilarity(fold, ocrFoldKey(cleanMerchantName(k)));
    if (sim >= 0.85 && (!best || sim > best.sim)) best = { name: k.trim(), sim };
  }
  return best?.name ?? null;
}
