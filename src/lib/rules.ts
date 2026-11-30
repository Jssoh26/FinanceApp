/**
 * Merchant-rule categorisation. Deterministic keyword rules only (no AI).
 * User rules (saved when the user ticks "remember" in the review table) are checked first.
 */
import type { Direction, TxnKind } from './types';

export interface RuleInput {
  type: string; // first statement line, e.g. "DEBIT PURCHASE"
  description: string;
  direction: Direction;
}

export interface RuleResult {
  kind: TxnKind;
  category: string | null; // category name
  needsReview: boolean;
  reason: string;
}

export interface UserRule {
  pattern: string;
  kind: TxnKind;
  category: string | null;
}

/** Uppercase, punctuation → spaces, single-spaced, padded so whole-word matching is a substring test. */
export function normalizeForMatch(s: string): string {
  return ` ${s.toUpperCase().replace(/[^A-Z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

function hasWord(norm: string, keyword: string): boolean {
  return norm.includes(normalizeForMatch(keyword));
}

export const MERCHANT_KEYWORDS: Record<string, string[]> = {
  Transport: [
    'BUS/MRT', 'SIMPLYGO', 'TRANSITLINK', 'EZ-LINK', 'EZLINK', 'SMRT', 'SBS TRANSIT', 'GOJEK', 'COMFORTDELGRO',
    'CDG TAXI', 'TADA', 'RYDE', 'ZIG', 'TAXI', 'GRAB RIDES', 'GRAB TRANSPORT', 'GRAB*', 'SHELL', 'ESSO', 'CALTEX', 'SPC',
  ],
  Food: [
    'KOPITIAM', 'KOUFU', 'FOOD REPUBLIC', 'FOOD JUNCTION', 'FOOD COURT', 'FOODCOURT', 'HAWKER', 'CANTEEN',
    'MCDONALD', 'MCDONALDS', 'KFC', 'BURGER KING', 'SUBWAY', 'STARBUCKS', 'TOAST BOX', 'YA KUN', 'KOPI', 'COFFEE',
    'CAFE', 'BAKERY', 'BREAD', 'NOODLE', 'NOODLES', 'NDL', 'MEE', 'RICE', 'CHICKEN', 'MALA', 'CATER', 'CATERING',
    'DELI', 'RESTAURANT', 'KITCHEN', 'BBQ', 'SUSHI', 'RAMEN', 'PRATA', 'DIM SUM', 'BUBBLE TEA', 'GONG CHA', 'LIHO',
    'KOI', 'CHAGEE', 'MIXUE', 'FOODPANDA', 'DELIVEROO', 'GRABFOOD', 'FAIRPRICE', 'NTUC FAIRPRICE', 'SHENG SIONG',
    'COLD STORAGE', 'GIANT', 'DON DON DONKI', 'FOOD', 'FOODS', 'EATERY', 'BISTRO', 'DESSERT', 'JUICE', 'PASTA', 'PIZZA',
  ],
  'School Related': [
    'NANYANG TECHNOLO', 'NANYANG TECHNOLOGICAL', 'NTU', 'NUS', 'SMU', 'SUSS', 'SUTD', 'UNIVERSITY', 'POLYTECHNIC',
    'SCHOOL', 'COLLEGE', 'POPULAR BOOK', 'BOOKSTORE', 'STATIONERY', 'PRINTING', 'COURSERA', 'UDEMY',
  ],
  'Shopping & Lifestyle': [
    'SHOPEE', 'LAZADA', 'AMAZON', 'TAOBAO', 'UNIQLO', 'H&M', 'ZARA', 'COTTON ON', 'LOVE BONITO', 'WATSONS',
    'GUARDIAN', 'SEPHORA', 'DAISO', 'MUJI', 'IKEA', 'DECATHLON', 'MINISO', 'CHARLES & KEITH', 'PEDRO', 'TYPO',
    'BEAUTY', 'SALON', 'HAIR', 'LAUNDRY', 'LAUNDROMAT',
  ],
  Bills: [
    'SINGTEL', 'STARHUB', 'M1', 'SIMBA', 'CIRCLES', 'GIGA', 'SP SERVICES', 'SP GROUP', 'PUB', 'TOWN COUNCIL',
    'PRUDENTIAL', 'AIA', 'GREAT EASTERN', 'INCOME INSURANCE', 'INSURANCE', 'CONSERVANCY', 'GENECO', 'SENOKO',
  ],
  Entertainment: [
    'NETFLIX', 'SPOTIFY', 'DISNEY', 'YOUTUBE', 'STEAM', 'PLAYSTATION', 'NINTENDO', 'GOLDEN VILLAGE', 'SHAW THEATRES',
    'CATHAY', 'CINEMA', 'KARAOKE', 'TEO HENG', 'KBOX', 'TIMEZONE', 'BOWLING', 'SISTIC', 'KLOOK',
  ],
};

// Order matters: food delivery before transport ("GRABFOOD" vs "GRAB"), bills before generic words.
const CATEGORY_ORDER = ['Bills', 'Entertainment', 'School Related', 'Food', 'Transport', 'Shopping & Lifestyle'];

export function matchMerchant(description: string): string | null {
  const norm = normalizeForMatch(description);
  for (const cat of CATEGORY_ORDER) {
    if (MERCHANT_KEYWORDS[cat].some((k) => hasWord(norm, k))) return cat;
  }
  return null;
}

function matchUserRule(description: string, rules: UserRule[]): UserRule | null {
  const norm = normalizeForMatch(description);
  // Longest pattern wins so specific rules beat generic ones.
  const hits = rules.filter((r) => r.pattern.trim() && norm.includes(normalizeForMatch(r.pattern)));
  return hits.sort((a, b) => b.pattern.length - a.pattern.length)[0] ?? null;
}

const PERSON_PAYNOW = /PAYNOW-(MOBILE|NRIC|VPA|UOVB|OCBC|DBS|POSB)/i;

export function categorise(input: RuleInput, userRules: UserRule[] = []): RuleResult {
  const desc = input.description;
  const type = input.type.toUpperCase();

  const user = matchUserRule(desc, userRules);
  if (user) return { kind: user.kind, category: user.category, needsReview: false, reason: `Your rule: "${user.pattern}"` };

  const merchant = matchMerchant(desc);
  const isPayNow = /PAYNOW/i.test(desc);
  const isTransferType = /FUND TRANSFER|FAST PAYMENT|PAYMENT\/TRANSFER|INB TRANSFER|IBG|GIRO|TRANSFER/.test(type);

  if (input.direction === 'credit') {
    if (/INTEREST|CASH REBATE|BONUS|DIVIDEND/.test(type)) {
      return { kind: 'income', category: null, needsReview: false, reason: 'Bank interest or rebate' };
    }
    if (/SALARY|PAYROLL/i.test(desc)) return { kind: 'income', category: null, needsReview: false, reason: 'Salary credit' };
    if (/REFUND|REVERSAL|RETURN/i.test(desc) || /DEBIT PURCHASE|NETS|POS/.test(type)) {
      return {
        kind: 'refund',
        category: merchant ?? 'Other',
        needsReview: merchant == null,
        reason: merchant ? `Refund from a ${merchant} merchant` : 'Refund — confirm which category it reduces',
      };
    }
    if (/OWN ACCOUNT|OWN A\/C|SELF/i.test(desc)) {
      return { kind: 'transfer', category: null, needsReview: true, reason: 'Looks like a transfer between your own accounts' };
    }
    return {
      kind: 'income',
      category: null,
      needsReview: true,
      reason: isTransferType || isPayNow
        ? 'Incoming transfer — confirm whether it is income, a refund, or a transfer from your own account'
        : 'Incoming credit — confirm it is income',
    };
  }

  // Debits
  if (/OWN ACCOUNT|OWN A\/C|TO SELF|INVESTMENT|SAVINGS ACCOUNT/i.test(desc)) {
    return { kind: 'transfer', category: null, needsReview: true, reason: 'Looks like a transfer to your own account — confirm' };
  }
  if (/TOP ?UP|TOPUP|YOUTRIP|REVOLUT|WISE/i.test(desc) && !merchant) {
    return { kind: 'transfer', category: null, needsReview: true, reason: 'Wallet top-up — confirm it is a transfer, not spending' };
  }
  if (merchant) {
    return { kind: 'expense', category: merchant, needsReview: false, reason: `Merchant rule: ${merchant}` };
  }
  if (isPayNow && PERSON_PAYNOW.test(desc)) {
    return { kind: 'expense', category: 'Other', needsReview: true, reason: 'Generic PayNow to a person — choose a category or mark as transfer' };
  }
  if (isPayNow || isTransferType) {
    return { kind: 'expense', category: 'Other', needsReview: true, reason: 'Payment to an unrecognised business — choose a category' };
  }
  if (/ATM|CASH WITHDRAWAL/.test(type)) {
    return { kind: 'expense', category: 'Other', needsReview: true, reason: 'Cash withdrawal — choose a category or mark as transfer' };
  }
  return { kind: 'expense', category: 'Other', needsReview: true, reason: 'No merchant rule matched' };
}

/** Suggest a reusable pattern for "remember this merchant", e.g. "KOPITIAM @ NORTHPOINT". */
export function suggestPattern(description: string, type: string): string {
  let d = description;
  if (type && d.toUpperCase().startsWith(type.toUpperCase())) d = d.slice(type.length);
  d = d.replace(/\bvia PayNow-\w+\b/i, '').replace(/^\s*(to|from)\s+/i, '').replace(/\b\d{5,}\b/g, '');
  return d.replace(/\s+/g, ' ').trim().slice(0, 40);
}
