'use client';
/**
 * Browser-side file reading for imports. Files are read into memory and parsed locally; they are
 * never uploaded or stored. Supports text PDFs, scanned PDFs and screenshots (on-device OCR),
 * CSV and Excel exports.
 */
import { extractPdfPages, MAX_BYTES, MAX_PAGES, type PdfJsLike } from './extract';
import { StatementError, STATEMENT_ERROR_MESSAGES, type ParseResult, type PdfPage } from './ocbc';
import { parseStatement } from './index';
import type { GenericOptions } from './generic';
import { detectTable, readDelimited, readXlsx, type DetectedTable } from './csv';
import { ocrToPage, recognizeImage, type OcrProgress } from '../ocr';

let pdfjsPromise: Promise<PdfJsLike> | null = null;

async function loadPdfJs(): Promise<PdfJsLike> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      return mod as unknown as PdfJsLike;
    });
  }
  return pdfjsPromise;
}

export type ImportKind = 'pdf' | 'image' | 'csv' | 'xlsx' | 'unknown';

export function importKind(file: File): ImportKind {
  const name = file.name.toLowerCase();
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (/^image\/(?:png|jpe?g|webp)$/.test(file.type) || /\.(?:png|jpe?g|webp)$/.test(name)) return 'image';
  if (file.type === 'text/csv' || /\.(?:csv|tsv|txt)$/.test(name)) return 'csv';
  if (name.endsWith('.xlsx') || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  return 'unknown';
}

async function pdfBytes(file: File): Promise<Uint8Array> {
  if (file.size > MAX_BYTES) throw new StatementError('invalid_pdf', 'This file is larger than 15 MB. Check that this is the right file.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
    throw new StatementError('invalid_pdf', STATEMENT_ERROR_MESSAGES.invalid_pdf);
  }
  return bytes;
}

/** Text-based PDF statement. Throws StatementError('scanned') when there is no text layer. */
export async function parseStatementFile(file: File, opts: GenericOptions = {}): Promise<ParseResult> {
  const bytes = await pdfBytes(file);
  const pdfjs = await loadPdfJs();
  const pages = await extractPdfPages(pdfjs, bytes);
  return parseStatement(pages, opts);
}

interface RenderablePage {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
}

const OCR_SCALE = 2; // render at 144 dpi: a good balance of accuracy and speed for statements
const OCR_MAX_PAGES = 12;

/** Scanned PDF: render each page and recognise its text on this device. */
export async function ocrStatementPdf(file: File, opts: GenericOptions = {}, onProgress?: OcrProgress): Promise<ParseResult> {
  const bytes = await pdfBytes(file);
  const pdfjs = (await loadPdfJs()) as unknown as {
    getDocument(src: { data: Uint8Array; isEvalSupported?: boolean }): { promise: Promise<{ numPages: number; getPage(n: number): Promise<RenderablePage>; destroy(): Promise<void> }> };
  };
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    const n = Math.min(doc.numPages, OCR_MAX_PAGES, MAX_PAGES);
    const pages: PdfPage[] = [];
    for (let p = 1; p <= n; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: OCR_SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new StatementError('invalid_pdf', 'This browser cannot render the PDF for text recognition.');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const result = await recognizeImage(canvas, (f, s) => onProgress?.((p - 1 + f) / n, s));
      pages.push(ocrToPage(result, OCR_SCALE));
      canvas.width = 0;
      canvas.height = 0;
    }
    const parsed = parseStatement(pages, opts);
    parsed.warnings.unshift('This statement was read by text recognition (OCR). Check every amount and date before saving.');
    if (doc.numPages > OCR_MAX_PAGES) parsed.warnings.push(`Only the first ${OCR_MAX_PAGES} pages were read.`);
    for (const r of parsed.rows) r.confidence = Math.min(r.confidence ?? 0.8, 0.85);
    return parsed;
  } finally {
    await doc.destroy();
  }
}

/** Screenshot or photo of a statement or transaction list. */
export async function ocrStatementImage(file: File, opts: GenericOptions = {}, onProgress?: OcrProgress): Promise<ParseResult> {
  const result = await recognizeImage(file, onProgress);
  // Phone screenshots are ~3× PDF point density; scale so line tolerances behave.
  const parsed = parseStatement([ocrToPage(result, 3)], opts);
  parsed.warnings.unshift('This image was read by text recognition (OCR). Check every amount and date before saving.');
  for (const r of parsed.rows) r.confidence = Math.min(r.confidence ?? 0.8, 0.8);
  return parsed;
}

/** CSV or Excel export → detected table (the user confirms the column mapping next). */
export async function readTableFile(file: File): Promise<DetectedTable> {
  if (file.size > MAX_BYTES) throw new StatementError('invalid_pdf', 'This file is larger than 15 MB.');
  const kind = importKind(file);
  const grid = kind === 'xlsx' ? await readXlsx(await file.arrayBuffer()) : readDelimited(await file.text());
  if (grid.length === 0) throw new StatementError('no_transactions', 'The file is empty.');
  return detectTable(grid);
}
