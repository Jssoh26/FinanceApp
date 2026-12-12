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
