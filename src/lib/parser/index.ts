/**
 * Statement dispatcher: OCBC FRANK statements use their dedicated, verified parser; everything else
 * goes through the generic bank / card / e-wallet parser. Runs entirely in the browser.
 */
import { groupLines, lineText, parseOcbcFrank, StatementError, STATEMENT_ERROR_MESSAGES, type ParseResult, type PdfPage } from './ocbc';
import { parseGenericStatement, type GenericOptions } from './generic';

export type { GenericOptions } from './generic';

export function pagesText(pages: PdfPage[]): string {
  return pages.map((p) => groupLines(p.filter((i) => !i.rotated)).map((l) => lineText(l.items)).join('\n')).join('\n');
}

export function isOcbcFrank(text: string): boolean {
  return /OCBC/i.test(text) && /FRANK\s+ACCOUNT/i.test(text);
}

const RECEIPT_HINT = /\b(?:tax invoice|receipt|invoice no|cashier|change due|thank you for (?:shopping|dining)|subtotal|gst reg)\b/i;

export function parseStatement(pages: PdfPage[], opts: GenericOptions = {}): ParseResult {
  const totalChars = pages.reduce((n, p) => n + p.reduce((m, i) => m + i.str.trim().length, 0), 0);
  if (totalChars < 20) throw new StatementError('scanned', STATEMENT_ERROR_MESSAGES.scanned);
  const text = pagesText(pages);
  if (isOcbcFrank(text)) {
    try {
      return parseOcbcFrank(pages);
    } catch (e) {
      // A FRANK statement whose layout has changed still gets the generic parser.
      if (!(e instanceof StatementError) || e.code !== 'unsupported') throw e;
    }
  }
  const result = parseGenericStatement(pages, opts);
  if (result.rows.length <= 2 && result.docType === 'unknown' && RECEIPT_HINT.test(text)) {
    throw new StatementError('unsupported', 'This looks like a receipt or invoice rather than a statement. Use Scan receipt to add it.');
  }
  return result;
}
