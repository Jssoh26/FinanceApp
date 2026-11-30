'use client';
/**
 * Browser-side PDF reading. The file is read into memory and parsed locally with PDF.js;
 * it is never uploaded or stored.
 */
import { extractPdfPages, type PdfJsLike } from './extract';
import { parseOcbcFrank, StatementError, STATEMENT_ERROR_MESSAGES, type ParseResult } from './ocbc';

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

export async function parseStatementFile(file: File): Promise<ParseResult> {
  if (file.type && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new StatementError('invalid_pdf', 'Choose a PDF file (.pdf).');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
    throw new StatementError('invalid_pdf', STATEMENT_ERROR_MESSAGES.invalid_pdf);
  }
  const pdfjs = await loadPdfJs();
  const pages = await extractPdfPages(pdfjs, bytes);
  return parseOcbcFrank(pages);
}
