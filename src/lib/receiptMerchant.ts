/**
 * Works out which shop a receipt is from.
 *
 * Receipts print the shop's name or logo at the top, usually larger than the rest, followed by the
 * address, phone, GST number and till details. OCR turns a logo into a few lines of junk, and an
 * address or a payment provider can look like a name. So instead of taking the first readable
 * line, every line in the header is scored on:
 *   - how much it looks like a name (real words, few symbols, not an address/phone/ID/payment line),
 *   - where it sits (higher is better) and how large it was printed,
 *   - how sure the OCR was about it,
 * and then checked against three kinds of evidence: the user's own merchant names, a directory of
 * common merchants (merchantDirectory.ts), and clues elsewhere on the receipt (a web address, "Thank
 * you for dining at …"). The result says how sure it is, so the review screen can ask instead of
 * guessing.
 */
import { cleanMerchantName, keySimilarity, merchantKey, ocrFoldKey, plainText, matchKnownName } from './merchant';
import { KNOWN_MERCHANTS, type KnownMerchant } from './merchantDirectory';

export interface OcrLine {
  text: string;
  /** 0..100 from the OCR engine; omit for text that came from a PDF. */
  confidence?: number;
  /** Line height in pixels (used to spot the large print of a shop name). */
  height?: number;
}

export type MerchantSource = 'history' | 'directory' | 'header' | 'phrase' | 'domain';

export interface MerchantGuess {
  /** Best name, or null when nothing was good enough to put in front of the user. */
  name: string | null;
  /** 0..1. Below 0.6 the review screen asks the user to check; below 0.35 the field is left empty. */
  confidence: number;
  source: MerchantSource | null;
  /** Other plausible names to offer as one-tap corrections (best first, not including `name`). */
  alternatives: string[];
}

export const MERCHANT_SURE = 0.6;
export const MERCHANT_MIN = 0.35;

// ---------------------------------------------------------------------------------------------
// What a merchant name is not
// ---------------------------------------------------------------------------------------------

const PAYMENT_WORDS =
  /^(?:nets(?:\s*(?:qr|flashpay|click))?|visa|master\s?card|mastercard|amex|american express|union\s?pay|pay\s?now|grab\s?pay|shopee\s?pay|apple\s?pay|google\s?pay|samsung\s?pay|ali\s?pay|wechat\s?pay|ez-?link|flashpay|cash|card|credit(?: card)?|debit(?: card)?|eftpos|contactless|paywave|atome|hoolah|favepay|dbs paylah|paylah)\b/i;
const TILL_WORDS =
  /\b(?:approved|approval|auth(?:orisation|orization)?\s*(?:code|no)|card\s*(?:no|number|type)|acquirer|merchant\s*id|mid|tid|terminal|batch|trace|rrn|stan|invoice|inv\s*no|receipt|rcpt|bill|check|chk|order|table|tbl|pax|cover|cashier|server|staff|operator|counter|pos\b|station|queue|ticket|member|points?|reprint|copy|tax invoice|gst reg|uen|reg(?:istration)?\s*no|co\.?\s*reg|tel|phone|fax|hp|whatsapp|email|e-mail|date|time|thank you|thanks|please|visit|survey|feedback|follow us|no refund|exchange|return policy|served by|dine[- ]?in|take[- ]?away|takeaway|self[- ]?collect|delivery|qty|quantity|item|price|amount|subtotal|total|change|tender|paid|balance)\b/i;
const ADDRESS =
  /(?:#\s?[A-Z]?\d{1,3}\s?-\s?\w{1,5}|\b(?:blk|block)\s*\d|\bsingapore\s*\(?\d{6}|\bS\(?\d{6}\)?|\b\d{6}\b|\b\d{1,4}[A-Z]?\s+[A-Za-z][\w'.]*(?:\s+[A-Za-z][\w'.]*){0,3}\s+(?:road|rd|street|st|avenue|ave|drive|dr|lane|ln|crescent|cres|way|walk|boulevard|blvd|close|link|place|pl|central|plaza|park|terrace|ring|view|grove|hill|circle|square|sq)\b|\blevel\s+\d|\bunit\s+\d|\bmall\b|\bshopping cent(?:re|er)\b)/i;
const ADDRESS_TAIL = /\b(?:road|rd|street|st|avenue|ave|drive|dr|lane|ln|crescent|cres|boulevard|blvd)\.?$/i;
const PHONE = /(?:\+65|\(65\))\s?\d|\b[3689]\d{3}\s?-?\s?\d{4}\b/;
const DATE_OR_TIME = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{1,2}:\d{2}\b/;
const WELCOME = /^(?:welcome to|thank you for (?:dining|shopping|visiting|choosing|your (?:visit|purchase)) (?:at|with)|thanks for (?:dining|shopping|visiting) (?:at|with))\s+(.{2,40}?)[!.]*$/i;
const AMOUNT_AT_END = /\d[.,]\d{2}\s*\S{0,3}$/;

const COMMON_WORDS = new Set(
  'the and of at to for with by on in a an & cafe café coffee tea bakery bread kitchen restaurant bar grill house food foods mart store shop market express company trading enterprise enterprises group holdings international singapore sg pte ltd co'.split(' '),
);

// ---------------------------------------------------------------------------------------------
// Line scoring
// ---------------------------------------------------------------------------------------------

/** 0..1: does this text read like a shop name (rather than OCR noise or till information)? */
export function nameQuality(text: string): number {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > 60) return 0;
  const nonSpace = t.replace(/\s/g, '');
  const letters = (t.match(/\p{L}/gu) ?? []).length;
  const digits = (t.match(/\d/g) ?? []).length;
  if (letters < 2) return 0;
  const letterRatio = letters / nonSpace.length;
  if (letterRatio < 0.55) return 0;
  if (digits > 3 || digits / nonSpace.length > 0.3) return 0.1;
  const words = t.split(' ').filter(Boolean);
  // A word looks real if it is mostly letters, has a vowel (or is a short acronym in capitals).
  const real = words.filter((w) => {
    const core = w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');
    if (!core) return false;
    if (/^[&+]$/.test(w)) return true;
    const l = (core.match(/\p{L}/gu) ?? []).length;
    if (l / core.length < 0.7) return false;
    if (core.length === 1) return false;
    if (/^\p{Lu}{2,5}$/u.test(core)) return true; // KFC, KOI, H&M parts
    if (!/[aeiouyàáâäèéêëìíîïòóôöùúûü]/i.test(core) && core.length > 3) return false;
    // OCR junk often mixes case inside a word ("tHe", "SiGn").
    if (/\p{Ll}\p{Lu}\p{Ll}/u.test(core) && !/^Mc|^Mac/.test(core)) return false;
    return true;
  });
  const wordRatio = real.length / words.length;
  if (wordRatio < 0.5) return 0.15;
  // Mostly one- and two-character fragments ("LN 4) SLT Aa"): OCR noise, not a name.
  const tokens = words.map((w) => w.replace(/[^\p{L}\d]/gu, '')).filter(Boolean);
  const short = tokens.filter((w) => w.length <= 2).length;
  const symbols = (t.match(/[^\p{L}\d\s&'.,\-!]/gu) ?? []).length;
  let q = 0.35 + 0.45 * wordRatio + 0.2 * letterRatio - 0.15 * symbols;
  if (letters < 3) q *= 0.35; // two letters are usually a logo fragment
  if (tokens.length >= 3 && short / tokens.length > 0.5) q *= 0.5;
  if (words.every((w) => COMMON_WORDS.has(plainText(w)))) q -= 0.35; // "Cafe", "The"
  return Math.max(0, Math.min(1, q));
}

/** Lines that must never be taken for the merchant, whatever they look like. */
export function isNotAName(text: string): boolean {
  const t = text.trim();
  if (PAYMENT_WORDS.test(t)) return true;
  const till = TILL_WORDS.exec(t);
  // "Cashier: 3", "Table 12", "TAX INVOICE": till words with a number, a colon, at the start of the
  // line, or that are never part of a shop name. ("The Daily Order Cafe" is still allowed.)
  if (till && (/[\d:#]/.test(t) || till.index === 0 || /thank|invoice|receipt|gst|uen|tel|fax|mail|cashier|terminal|member|reprint/i.test(till[0]))) return true;
  if (ADDRESS.test(t) || ADDRESS_TAIL.test(t)) return true;
  if (PHONE.test(t)) return true;
  if (DATE_OR_TIME.test(t)) return true;
  if (AMOUNT_AT_END.test(t)) return true;
  if (/\b(?:www\.|https?:|\.com\b|\.sg\b|@)/i.test(t)) return true;
  return false;
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Where the header ends: the first line that is clearly part of the bill (an amount or a quantity). */
function headerEnd(lines: OcrLine[]): number {
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (/\d[.,]\d{2}\b/.test(t) && !DATE_OR_TIME.test(t) && !PHONE.test(t) && !/gst|uen|reg/i.test(t)) return Math.min(14, Math.max(3, i));
  }
  return Math.min(lines.length, 12);
}

// ---------------------------------------------------------------------------------------------
// Directory and history matching
// ---------------------------------------------------------------------------------------------

interface DirectoryHit {
  merchant: KnownMerchant;
  similarity: number;
}

function wordsOf(s: string): string {
  return ` ${plainText(s).replace(/[^a-z0-9&]+/g, ' ').trim()} `;
}

/** The known merchant this text names, if any. */
export function findKnownMerchant(text: string): DirectoryHit | null {
  const spaced = wordsOf(text);
  const key = ocrFoldKey(text);
  if (key.length < 2) return null;
  let best: DirectoryHit | null = null;
  for (const m of KNOWN_MERCHANTS) {
    for (const alias of m.aliases) {
      const aKey = ocrFoldKey(alias);
      let sim = 0;
      if (key === aKey) sim = 1;
      else if (aKey.length >= 4 && !m.strict && spaced.includes(wordsOf(alias))) sim = 0.95;
      else if (aKey.length >= 3 && spaced.includes(wordsOf(alias)) && (m.strict || aKey.length < 4) && aKey.length / key.length >= 0.6) sim = 0.92;
      else if (aKey.length >= 5 && key.length >= 5) {
        // Close misspelling of the whole line, or of its start ("Starbucke Coffee").
        const whole = keySimilarity(key, aKey);
        const head = keySimilarity(key.slice(0, aKey.length), aKey);
        sim = Math.max(whole, m.strict ? 0 : head - 0.03);
      }
      if (sim >= 0.8 && (!best || sim > best.similarity)) best = { merchant: m, similarity: sim };
    }
  }
  return best;
}

interface Candidate {
  name: string;
  score: number;
  source: MerchantSource;
}

function addCandidate(list: Candidate[], c: Candidate) {
  const key = merchantKey(c.name);
  if (!key) return;
  const existing = list.find((x) => merchantKey(x.name) === key);
  if (existing) {
    // Agreement between independent signals makes a name more likely.
    existing.score = Math.min(1, Math.max(existing.score, c.score) + 0.1);
    if (c.source === 'history' || (c.source === 'directory' && existing.source !== 'history')) {
      existing.name = c.name;
      existing.source = c.source;
    }
    return;
  }
  list.push({ ...c });
}

/**
 * Identify the merchant on a receipt.
 * `known` is the user's own merchant names (newest first); a match there wins, with their spelling.
 */
export function identifyMerchant(lines: OcrLine[], known: string[] = []): MerchantGuess {
  const clean = lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text.length > 0);
  if (!clean.length) return { name: null, confidence: 0, source: null, alternatives: [] };
  const end = headerEnd(clean);
  const header = clean.slice(0, Math.max(1, end));
  const heights = clean.map((l) => l.height ?? 0).filter((h) => h > 0);
  const medH = median(heights);
  const candidates: Candidate[] = [];

  // 1. Header lines, and pairs of neighbouring lines (logos are often split: "KOI" / "Thé").
  const units: { text: string; idx: number; conf: number; height: number }[] = [];
  header.forEach((l, i) => {
    units.push({ text: l.text, idx: i, conf: l.confidence ?? 80, height: l.height ?? 0 });
    const n = header[i + 1];
    if (n && l.text.length <= 14 && n.text.length <= 14) units.push({ text: `${l.text} ${n.text}`, idx: i, conf: Math.min(l.confidence ?? 80, n.confidence ?? 80), height: Math.max(l.height ?? 0, n.height ?? 0) });
  });

  for (const u of units) {
    const welcome = WELCOME.exec(u.text);
    const text = welcome ? welcome[1] : u.text;
    const known1 = known.length ? matchKnownName(text, known) : null;
    if (known1 && !isNotAName(text) && nameQuality(text) >= 0.3) {
      addCandidate(candidates, { name: known1, score: 0.93, source: 'history' });
      continue;
    }
    const hit = findKnownMerchant(text);
    if (hit && !PAYMENT_WORDS.test(text)) {
      const positionBoost = u.idx < 4 ? 0.04 : 0;
      addCandidate(candidates, { name: hit.merchant.name, score: Math.min(0.97, 0.78 + 0.15 * hit.similarity + positionBoost), source: 'directory' });
      continue;
    }
    if (isNotAName(text)) continue;
    const quality = nameQuality(text);
    if (quality < 0.3) continue;
    const position = 1 - u.idx / Math.max(4, header.length);
    const size = medH > 0 && u.height > 0 ? Math.max(0, Math.min(1, (u.height / medH - 1) / 0.8)) : 0;
    const ocr = 0.35 + 0.65 * Math.max(0, Math.min(100, u.conf)) / 100;
    let score = quality * (0.5 + 0.3 * position + 0.2 * size) * ocr;
    if (welcome) score = Math.max(score, 0.7);
    if (/\b(?:pte|ltd|limited|sdn|bhd|llp)\b/i.test(text)) score *= 0.9; // the company behind the brand
    addCandidate(candidates, { name: cleanMerchantName(text).slice(0, 60), score, source: welcome ? 'phrase' : 'header' });
  }

  // 2. Clues anywhere on the receipt: "Thank you for dining at …" and web addresses.
  const full = clean.map((l) => l.text);
  for (const t of full) {
    const w = WELCOME.exec(t);
    if (w && nameQuality(w[1]) >= 0.4) {
      const hit = findKnownMerchant(w[1]);
      addCandidate(candidates, { name: hit ? hit.merchant.name : cleanMerchantName(w[1]), score: hit ? 0.85 : 0.62, source: 'phrase' });
    }
  }
  const domains = new Set<string>();
  for (const t of full) for (const m of t.matchAll(/(?:www\.|https?:\/\/)?([a-z0-9-]{3,30})\.(?:com(?:\.sg)?|sg|net|co|com\.my)\b/gi)) domains.add(ocrFoldKey(m[1]));
  for (const d of domains) {
    const dirHit = KNOWN_MERCHANTS.find((m) => m.domains?.some((x) => keySimilarity(ocrFoldKey(x), d) >= 0.85));
    if (dirHit) addCandidate(candidates, { name: dirHit.name, score: 0.8, source: 'domain' });
    // A web address that spells the header name confirms it.
    for (const c of candidates) if (c.source === 'header' && keySimilarity(ocrFoldKey(c.name), d) >= 0.75) c.score = Math.min(0.95, c.score + 0.2);
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  if (!top) return { name: null, confidence: 0, source: null, alternatives: [] };

  let confidence = top.score;
  const second = candidates[1];
  // Two different, similarly strong names: genuinely ambiguous.
  if (second && second.score > top.score * 0.85 && top.source === second.source) confidence *= 0.75;
  // A user's own name beats a directory name only when it is the same shop; keep the directory
  // name as an alternative when they disagree.
  confidence = Math.round(Math.max(0, Math.min(0.99, confidence)) * 100) / 100;
  const alternatives = candidates
    .slice(1)
    .filter((c) => c.score >= 0.35 && (c.source !== 'header' || nameQuality(c.name) >= 0.6))
    .map((c) => c.name)
    .slice(0, 3);
  return {
    name: confidence >= MERCHANT_MIN ? top.name : null,
    confidence,
    source: top.source,
    alternatives: confidence >= MERCHANT_MIN ? alternatives : [top.name, ...alternatives].slice(0, 3),
  };
}
