/**
 * Extract positioned text from a PDF with PDF.js. The PDF bytes never leave the caller's process
 * (the browser, in the app). The pdfjs module is injected so the same code runs in the browser
 * (pdfjs-dist with a web worker) and in Node tests (pdfjs-dist/legacy).
 */
import { StatementError, STATEMENT_ERROR_MESSAGES, type PdfPage } from './ocbc';

// Minimal structural types for the parts of PDF.js we use.
interface PdfJsTextItem {
  str: string;
  transform: number[];
  width: number;
}
interface PdfJsPage {
  getTextContent(): Promise<{ items: unknown[] }>;
}
interface PdfJsDoc {
  numPages: number;
  getPage(n: number): Promise<PdfJsPage>;
  destroy(): Promise<void>;
}
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean; verbosity?: number }): {
    promise: Promise<PdfJsDoc>;
  };
}

export const MAX_PAGES = 60;
export const MAX_BYTES = 15 * 1024 * 1024;

export async function extractPdfPages(pdfjs: PdfJsLike, data: Uint8Array): Promise<PdfPage[]> {
  if (data.byteLength > MAX_BYTES) {
    throw new StatementError('invalid_pdf', 'This file is larger than 15 MB. Statements are usually much smaller — check that this is the right file.');
  }
  // PDF.js transfers (detaches) the buffer it is given, so pass a copy.
  const copy = data.slice();
  let doc: PdfJsDoc;
  try {
    doc = await pdfjs.getDocument({ data: copy, isEvalSupported: false, verbosity: 0 }).promise;
  } catch (err) {
    const name = (err as { name?: string })?.name ?? '';
    if (name === 'PasswordException') throw new StatementError('encrypted', STATEMENT_ERROR_MESSAGES.encrypted);
    throw new StatementError('invalid_pdf', STATEMENT_ERROR_MESSAGES.invalid_pdf);
  }
  try {
    if (doc.numPages > MAX_PAGES) {
      throw new StatementError('unsupported', `This PDF has ${doc.numPages} pages, more than a monthly statement. ${STATEMENT_ERROR_MESSAGES.unsupported}`);
    }
    const pages: PdfPage[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: PdfPage = [];
      for (const raw of content.items) {
        const it = raw as PdfJsTextItem;
        if (typeof it.str !== 'string' || !Array.isArray(it.transform)) continue;
        const [a, b, , , e, f] = it.transform;
        items.push({ str: it.str, x: e, y: f, w: it.width, rotated: Math.abs(b) > 0.01 || a < 0 });
      }
      pages.push(items);
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
