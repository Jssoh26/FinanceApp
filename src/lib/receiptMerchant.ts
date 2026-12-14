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
import { KNOWN_MERCHANTS, PAYMENT_PROVIDERS, PLACE_NAMES, type KnownMerchant } from './merchantDirectory';

export interface OcrLine {
  text: string;
  /** 0..100 from the OCR engine; omit for text that came from a PDF. */
  confidence?: number;
  /** Line height in pixels (used to spot the large print of a shop name). */
  height?: number;
}

export type MerchantSource = 'learned' | 'history' | 'directory' | 'header' | 'phrase' | 'domain' | 'registration';

/**
 * Something this user taught the app by correcting a receipt: the shop's tax number, or the text at
 * the top of its receipts, now means `name`. Kept per user (row-level security), never shared.
 */
export interface LearnedAlias {
  kind: 'taxid' | 'header';
  key: string;
  name: string;
}

export interface MerchantGuess {
  /** Best name, or null when nothing was good enough to put in front of the user. */
  name: string | null;
  /** 0..1. Below 0.6 the review screen asks the user to check; below 0.35 the field is left empty. */
  confidence: number;
  source: MerchantSource | null;
  /** Other plausible names to offer as one-tap corrections (best first, not including `name`). */
  alternatives: string[];
  /** Branch or outlet ("Raffles City", "Westgate"), when printed. */
  outlet: string | null;
  /** The shop's tax or company registration number, normalised (identifies the shop exactly). */
  taxId: string | null;
  /** The printed line the name was taken from (used to learn from the user's correction). */
  evidence: string | null;
  /** Category system key from the directory, when the shop is a known chain. */
  categoryKey: string | null;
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
const WELCOME =
  /^(?:\*+\s*)?(?:welcome to|thank you for (?:dining|shopping|visiting|choosing|eating|ordering|your (?:visit|purchase|order)) ?(?:at|with|in|from)?|thanks? (?:you )?for (?:dining|shopping|visiting|choosing|ordering) ?(?:at|with|in|from)?|terima kasih kerana (?:membeli-belah|makan|memilih)(?: di)?)\s+(.{2,40}?)[\s!.*]*$/i;
const NOT_A_WELCOME_NAME = /^(?:us|our\b|the store|this store|again|today|coming|your\b|a\b|stopping|choosing|shopping|dining)/i;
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
    // KFC, KOI; but not a stray "LJ" inside a mixed-case name
    if (/^\p{Lu}{2,5}$/u.test(core)) return core.length > 2 || words.length <= 2 || words.every((x) => !/\p{Ll}/u.test(x));
    // two letters and no vowel ("Ld") is OCR debris, apart from a few common abbreviations
    if (core.length === 2 && !/[aeiouy]/i.test(core) && !/^(?:mr|ms|dr|st|ng)$/i.test(core)) return false;
    if (!/[aeiouyàáâäèéêëìíîïòóôöùúûü]/i.test(core) && core.length > 3) return false;
    // OCR junk often mixes case inside a word ("tHe", "SiGn").
    // ("BreadTalk", "FairPrice", "McDonald" are real brand spellings: two capitalised parts.)
    if (/\p{Ll}\p{Lu}\p{Ll}/u.test(core) && !/^Mc|^Mac/.test(core) && !/^\p{Lu}\p{Ll}{2,}(?:\p{Lu}\p{Ll}{2,})+$/u.test(core)) return false;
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
  // Only one- and two-letter pieces ("ig Th"): fragments of a logo, not a name.
  if (tokens.length >= 2 && short === tokens.length && !/^[\p{Lu}&\s]+$/u.test(t)) q *= 0.4;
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
    // The date/time line closes the header: below it come the items, never the shop's name.
    if (DATE_OR_TIME.test(t) && i >= 2) return Math.min(14, i + 1);
  }
  return Math.min(lines.length, 12);
}

/** Drops OCR debris from the edges of a line: "Golden Gate [J" → "Golden Gate". */
export function stripJunk(text: string): string {
  const words = text.split(' ');
  const junk = (w: string) => !/[\p{L}\d]/u.test(w) || /^[[\]|(){}<>]\p{L}?$|^\p{L}?[[\]|(){}<>]$/u.test(w);
  while (words.length > 1 && junk(words[words.length - 1])) words.pop();
  while (words.length > 1 && junk(words[0])) words.shift();
  return words.join(' ');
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
      else if (aKey.length >= 5 && key.length >= 5 && !ADDRESS.test(text) && !PHONE.test(text)) {
        // Close misspelling of the whole line, or of its start ("Starbucke Coffee").
        // A misspelling keeps the length ("Starbucke"); "Teh Tarik" is not "Mr Teh Tarik".
        const whole = Math.abs(key.length - aKey.length) <= (aKey.length < 10 ? 1 : 2) ? keySimilarity(key, aKey) : 0;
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
  /** First line of the evidence; units built from the same lines are not independent signals. */
  line?: number;
}

function addCandidate(list: Candidate[], c: Candidate) {
  const key = merchantKey(c.name);
  if (!key) return;
  const existing = list.find((x) => merchantKey(x.name) === key);
  if (existing) {
    // Agreement between independent signals makes a name more likely (not the same line read twice).
    const independent = c.line == null || existing.line == null || c.line !== existing.line;
    existing.score = Math.min(1, Math.max(existing.score, c.score) + (independent ? 0.1 : 0));
    if (c.source === 'learned' || (c.source === 'history' && existing.source !== 'learned') || (c.source === 'directory' && existing.source !== 'history' && existing.source !== 'learned')) {
      existing.name = c.name;
      existing.source = c.source;
    }
    return;
  }
  list.push({ ...c });
}

// ---------------------------------------------------------------------------------------------
// Places, payment providers, registration numbers and outlets
// ---------------------------------------------------------------------------------------------

const PLACE_KEYS = new Set(PLACE_NAMES.map((p) => plainText(p).replace(/[^a-z0-9+@]+/g, ' ').trim()));
const PROVIDER_KEYS = new Set(PAYMENT_PROVIDERS.map((p) => plainText(p).replace(/[^a-z0-9]+/g, ' ').trim()));
const spacedKey = (s: string) => plainText(s).replace(/[^a-z0-9+@]+/g, ' ').trim();

/** The whole line is a mall, building, district or city (an outlet, never the shop). */
export function isPlaceName(text: string): boolean {
  const k = spacedKey(text.replace(/\b(?:outlet|branch|store|shopping cent(?:re|er)|mall)\b/gi, ''));
  return k.length > 1 && PLACE_KEYS.has(k);
}

/** The whole line is a bank, card scheme, acquirer or terminal maker (printed on card slips). */
export function isPaymentProvider(text: string): boolean {
  const k = plainText(text).replace(/\b(?:bank|berhad|bhd|ltd|limited|merchant|services?|copy|terminal|card|payment|pte)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  return (k.length > 1 && PROVIDER_KEYS.has(k)) || PROVIDER_KEYS.has(plainText(text).replace(/[^a-z0-9]+/g, ' ').trim());
}

const TAX_ID =
  /\b(?:gst\s*(?:reg(?:istration)?\.?)?\s*(?:no\.?|number|id)?|uen|co(?:mpany)?\.?\s*reg(?:istration)?\.?\s*(?:no\.?)?|business\s*reg\w*\s*(?:no\.?)?|abn|acn|vat\s*(?:reg\.?)?\s*(?:no\.?|number)?|sst\s*(?:reg\.?)?\s*(?:no\.?|id)?|npwp|ust-?id(?:nr)?\.?|st\.?-?nr\.?|steuernummer|tax\s*(?:id|no\.?|reg\w*)|tin|ein|roc|ssm)\s*[:.#]?\s*([A-Z0-9][A-Z0-9 ./-]{5,22}[A-Z0-9])/i;
const BARE_UEN = /\b((?:19|20)\d{7}[A-Z]|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z]|M[A-Z0-9]-?\d{7}-?[A-Z0-9])\b/;

/** The shop's tax or company number, normalised to capitals and digits. */
export function findTaxId(lines: string[]): string | null {
  for (const t of lines) {
    const m = TAX_ID.exec(t) ?? BARE_UEN.exec(t);
    if (!m) continue;
    const id = m[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
    if ((id.match(/\d/g) ?? []).length >= 5 && id.length <= 20) return id;
  }
  return null;
}

const LEGAL_ENTITY = /^(.{2,50}?)\s*,?\s*\b(?:pte\.?\s*ltd|private limited|sdn\.?\s*bhd|bhd|pty\.?\s*ltd|co\.?,?\s*ltd|ltd|limited|llp|llc|inc|gmbh|ag|s\.?a\.?|plc|kk|k\.k\.|co-?operative(?: ltd)?)\b\.?/i;

/** "BreadTalk Pte Ltd  GST: 200304519K" → "BreadTalk": the company behind the receipt. */
function registrationName(text: string): string | null {
  const m = LEGAL_ENTITY.exec(text.replace(/^(?:operated by|a member of|managed by)\s+/i, '').trim());
  if (!m) return null;
  const name = m[1].replace(/[\s,.-]+$/, '').trim();
  if (nameQuality(name) < 0.4 || isPlaceName(name) || isPaymentProvider(name)) return null;
  return name;
}

const OUTLET_PATTERNS: RegExp[] = [
  /^(?:outlet|branch|store|shop|location|cawangan)\s*[:#-]\s*(.{3,40})$/i,
  /^(.{3,40}?)\s+(?:outlet|branch)$/i,
  /\s(?:-|–|@|\|)\s+(.{3,30})$/,
  /\(([^)]{3,30})\)\s*$/,
];

function findOutlet(header: string[], merchant: string | null): string | null {
  for (const t of header) {
    if (isPlaceName(t)) return cleanOutlet(t);
    for (const re of OUTLET_PATTERNS) {
      const m = re.exec(t);
      if (!m) continue;
      const v = m[1].trim();
      // The tail after "Toast Box - " is the outlet; elsewhere only a known place or a labelled outlet counts.
      if (re === OUTLET_PATTERNS[0] || re === OUTLET_PATTERNS[1] || isPlaceName(v) || (merchant && merchantKey(t).startsWith(merchantKey(merchant)) && nameQuality(v) >= 0.5)) {
        if (!/\d{3,}/.test(v) && !PHONE.test(v)) return cleanOutlet(v);
      }
    }
  }
  return null;
}

function cleanOutlet(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim().replace(/[.,:;-]+$/, '');
  const letters = t.replace(/[^A-Za-z]/g, '');
  return letters.length > 3 && letters === letters.toUpperCase() ? titleCaseWords(t) : t;
}

function titleCaseWords(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** The text a correction is remembered by: the shop-name line as printed, OCR-folded. */
export function headerAliasKey(text: string): string {
  return ocrFoldKey(text).slice(0, 60);
}

function welcomeName(text: string): string | null {
  const w = WELCOME.exec(text.replace(/\s+/g, ' ').trim());
  if (!w) return null;
  const name = w[1].replace(/^(?:the\s+)?(?=\S)/i, (x) => x).trim();
  if (NOT_A_WELCOME_NAME.test(name) || nameQuality(name) < 0.4) return null;
  return name;
}

/**
 * Identify the merchant on a receipt.
 * `known` is the user's own merchant names (newest first); a match there wins, with their spelling.
 * `learned` is what this user corrected before (tax number or header text → their name for it).
 */
export function identifyMerchant(lines: OcrLine[], known: string[] = [], learned: LearnedAlias[] = []): MerchantGuess {
  const clean = lines.map((l) => ({ ...l, text: stripJunk(l.text.replace(/\s+/g, ' ').trim()) })).filter((l) => l.text.length > 0);
  const empty: MerchantGuess = { name: null, confidence: 0, source: null, alternatives: [], outlet: null, taxId: null, evidence: null, categoryKey: null };
  if (!clean.length) return empty;
  const full = clean.map((l) => l.text);
  const taxId = findTaxId(full);
  const end = headerEnd(clean);
  const header = clean.slice(0, Math.max(1, end));
  const heights = clean.map((l) => l.height ?? 0).filter((h) => h > 0);
  const medH = median(heights);
  const candidates: Candidate[] = [];
  const evidence = new Map<string, string>();
  const note = (name: string, text: string) => {
    const k = merchantKey(name);
    if (k && !evidence.has(k)) evidence.set(k, text);
  };

  // 0. What this user taught us: their name for this tax number, or for this header text.
  if (taxId) {
    const hit = learned.find((a) => a.kind === 'taxid' && a.key === taxId);
    if (hit) addCandidate(candidates, { name: hit.name, score: 0.98, source: 'learned' });
  }
  const headerAliases = learned.filter((a) => a.kind === 'header' && a.key.length >= 3);

  // 1. Header lines, and pairs of neighbouring lines (logos are often split: "KOI" / "Thé").
  const units: { text: string; idx: number; conf: number; height: number; pair?: 'logo' | 'logo3' | 'maybe' }[] = [];
  header.forEach((l, i) => {
    units.push({ text: l.text, idx: i, conf: l.confidence ?? 80, height: l.height ?? 0 });
    const n = header[i + 1];
    if (n && l.text.length <= 14 && n.text.length <= 14) {
      // Both halves printed large: one logo split over two lines ("Golden Gate" / "Taqueria").
      // Each part must be real print (three letters, or "&"), not a fragment of a smudged logo.
      // The first part must be real print (three letters); later parts may be short ("Co", "&").
      const letters = (x: OcrLine) => (x.text.match(/\p{L}/gu) ?? []).length;
      const tall = (x: OcrLine) => medH > 0 && (x.height ?? 0) >= 1.4 * medH;
      const isBig = (x: OcrLine) => tall(x) && (letters(x) >= 2 || /^[&+]$/.test(x.text));
      const big = tall(l) && letters(l) >= 3 && isBig(n);
      // A join that stops on "&" / "and" is half a name ("Bloom &"): only the longer join counts.
      if (!/(?:^|\s)(?:&|\+|and|of|the)$/i.test(n.text)) {
        units.push({ text: `${l.text} ${n.text}`, idx: i, conf: Math.min(l.confidence ?? 80, n.confidence ?? 80), height: Math.max(l.height ?? 0, n.height ?? 0), pair: big ? 'logo' : 'maybe' });
      }
      // Three large lines: "Bloom" / "&" / "Co".
      const n2 = header[i + 2];
      if (big && n2 && n2.text.length <= 14 && isBig(n2)) {
        units.push({ text: `${l.text} ${n.text} ${n2.text}`, idx: i, conf: Math.min(l.confidence ?? 80, n.confidence ?? 80, n2.confidence ?? 80), height: Math.max(l.height ?? 0, n.height ?? 0, n2.height ?? 0), pair: 'logo3' });
      }
    }
  });

  for (const u of units) {
    if (headerAliases.length) {
      const k = headerAliasKey(u.text);
      const a = headerAliases.find((x) => x.key === k || (k.length >= 6 && keySimilarity(x.key, k) >= 0.86));
      if (a) {
        addCandidate(candidates, { name: a.name, score: 0.95, source: 'learned' });
        note(a.name, u.text);
        continue;
      }
    }
    const wname = welcomeName(u.text);
    const text = wname ?? u.text;
    if (isPlaceName(text) || isPaymentProvider(text)) continue;
    const known1 = known.length ? matchKnownName(text, known) : null;
    if (known1 && !isNotAName(text) && nameQuality(text) >= 0.3) {
      addCandidate(candidates, { name: known1, score: 0.93, source: 'history' });
      note(known1, u.text);
      continue;
    }
    const hit = findKnownMerchant(text);
    if (hit && !PAYMENT_WORDS.test(text)) {
      const positionBoost = u.idx < 4 ? 0.04 : 0;
      addCandidate(candidates, { name: hit.merchant.name, score: Math.min(0.97, 0.78 + 0.15 * hit.similarity + positionBoost), source: 'directory' });
      note(hit.merchant.name, u.text);
      continue;
    }
    if (isNotAName(text)) continue;
    const quality = nameQuality(text);
    if (quality < 0.3) continue;
    const position = 1 - u.idx / Math.max(4, header.length);
    const size = medH > 0 && u.height > 0 ? Math.max(0, Math.min(1, (u.height / medH - 1) / 0.8)) : 0;
    const ocr = 0.35 + (0.65 * Math.max(0, Math.min(100, u.conf))) / 100;
    let score = quality * (0.5 + 0.3 * position + 0.2 * size) * ocr;
    if (u.pair === 'logo') score += 0.08;
    if (u.pair === 'logo3') score += 0.1;
    if (wname) score = Math.max(score, 0.7);
    // A generic description under the name ("SEAFOOD RESTAURANT", "TAX INVOICE") is not the name.
    if (/^(?:the\s+)?(?:[a-z]+\s+)?(?:restaurant|cafe|café|bakery|bistro|bar|kitchen|coffee shop|food court|minimart|supermarket|pharmacy|clinic|hardware|trading)$/i.test(text) && u.idx > 0) score *= 0.6;
    const name = cleanMerchantName(text).slice(0, 60);
    if (/\b(?:pte|ltd|limited|sdn|bhd|llp)\b/i.test(text)) score *= 0.9; // the company behind the brand
    addCandidate(candidates, { name, score, source: wname ? 'phrase' : 'header', line: u.idx });
    note(name, u.text);
  }

  // 2. Clues anywhere on the receipt: "Thank you for visiting …", the registered company, web addresses.
  for (const t of full) {
    const w = welcomeName(t);
    if (w && !isPlaceName(w)) {
      const hit = findKnownMerchant(w);
      const name = hit ? hit.merchant.name : cleanMerchantName(w);
      addCandidate(candidates, { name, score: hit ? 0.86 : 0.64, source: 'phrase' });
      note(name, t);
    }
  }
  // The large print at the top, word by word (logo text), to compare with the registered name.
  const logoWords = header
    .slice(0, 4)
    .filter((l) => (medH > 0 ? (l.height ?? 0) >= 1.3 * medH : false) && !isNotAName(l.text))
    .flatMap((l) => l.text.split(' '))
    .map((w) => plainText(w).replace(/[^a-z0-9&]/g, ''))
    .filter((w) => w.length >= 2 || w === '&');
  for (const t of full) {
    const reg = registrationName(t);
    if (!reg) continue;
    // "Harbour" / "Lights" in the logo and "Harbour Lights Restaurant Pte Ltd" below: the brand is
    // the part of the registered name the logo spells out.
    const regWords = reg.split(' ');
    const regPlain = regWords.map((w) => plainText(w).replace(/[^a-z0-9&]/g, ''));
    const hits = logoWords.map((w) => regPlain.indexOf(w)).filter((k) => k >= 0);
    if (hits.length >= 2 && hits.length >= logoWords.filter((w) => w !== '&').length * 0.66) {
      const brand = cleanMerchantName(regWords.slice(Math.min(...hits), Math.max(...hits) + 1).join(' '));
      if (nameQuality(brand) >= 0.5 && !findKnownMerchant(brand)) {
        addCandidate(candidates, { name: brand, score: 0.9, source: 'registration' });
        note(brand, t);
      }
    }
    const regKey = merchantKey(reg);
    const hit = findKnownMerchant(reg);
    // The company name confirms a header name it starts with ("Harbour Lights" ← "Harbour Lights Restaurant Pte Ltd").
    let confirmed = false;
    for (const c of candidates) {
      const ck = merchantKey(c.name);
      if (ck.length >= 3 && (regKey.startsWith(ck) || ck.startsWith(regKey) || keySimilarity(ocrFoldKey(c.name), ocrFoldKey(reg)) >= 0.8)) {
        // The more of the company name it covers, the stronger the confirmation.
        c.score = Math.min(0.96, c.score + 0.1 + 0.08 * Math.min(1, ck.length / regKey.length));
        confirmed = true;
      }
    }
    if (hit) {
      addCandidate(candidates, { name: hit.merchant.name, score: 0.84, source: 'directory' });
      note(hit.merchant.name, t);
    } else if (!confirmed) {
      addCandidate(candidates, { name: cleanMerchantName(reg), score: 0.5, source: 'registration' });
      note(cleanMerchantName(reg), t);
    }
  }
  const domains = new Set<string>();
  for (const t of full) for (const m of t.matchAll(/(?:www\.|https?:\/\/)?([a-z0-9-]{3,30})\.(?:com(?:\.sg|\.my|\.au)?|sg|net|co|my|com\.au)\b/gi)) domains.add(ocrFoldKey(m[1]));
  for (const d of domains) {
    const dirHit = KNOWN_MERCHANTS.find((m) => m.domains?.some((x) => keySimilarity(ocrFoldKey(x), d) >= 0.85));
    if (dirHit) addCandidate(candidates, { name: dirHit.name, score: 0.8, source: 'domain' });
    // A web address that spells the header name confirms it.
    for (const c of candidates) if ((c.source === 'header' || c.source === 'phrase') && keySimilarity(ocrFoldKey(c.name), d) >= 0.75) c.score = Math.min(0.95, c.score + 0.2);
  }

  // A name the user gave this shop (by correcting an earlier receipt) beats anything read or matched.
  candidates.sort((a, b) => Number(b.source === 'learned') - Number(a.source === 'learned') || b.score - a.score);
  const top = candidates[0];
  if (!top) return { ...empty, taxId, outlet: findOutlet(header.map((l) => l.text), null) };

  let confidence = top.score;
  const second = candidates[1];
  // Two different, similarly strong names: genuinely ambiguous.
  if (second && second.score > top.score * 0.85 && top.source === second.source && top.source !== 'learned') confidence *= 0.75;
  confidence = Math.round(Math.max(0, Math.min(0.99, confidence)) * 100) / 100;
  const alternatives = candidates
    .slice(1)
    .filter((c) => c.score >= 0.35 && (c.source !== 'header' || nameQuality(c.name) >= 0.6))
    .map((c) => c.name)
    .slice(0, 3);
  const name = confidence >= MERCHANT_MIN ? top.name : null;
  const dir = name ? KNOWN_MERCHANTS.find((m) => m.name === name) : undefined;
  return {
    name,
    confidence,
    source: top.source,
    alternatives: confidence >= MERCHANT_MIN ? alternatives : [top.name, ...alternatives].slice(0, 3),
    outlet: findOutlet(header.map((l) => l.text), name),
    taxId,
    evidence: evidence.get(merchantKey(top.name)) ?? null,
    categoryKey: dir?.category ?? null,
  };
}
