'use client';
/**
 * On-device text recognition (OCR) with Tesseract.js. The worker, WebAssembly core and English model
 * are served from this app's own /ocr folder (copied by scripts/copy-assets.mjs), so images never
 * leave the browser. Recognised text is returned to the caller and is not logged or stored.
 */
import type { PdfPage, PdfTextItem } from './parser/ocbc';
import { rowsFromWords, type LayoutRow } from './receiptLayout';

export interface OcrWord {
  text: string;
  confidence: number; // 0..100
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrLineInfo {
  text: string;
  confidence: number; // 0..100
  height: number; // pixels
}

export interface OcrResult {
  text: string;
  confidence: number; // 0..100, mean over words
  words: OcrWord[];
  /** Lines in reading order, with how sure the engine was and how large they were printed. */
  lines: OcrLineInfo[];
  /** Printed rows rebuilt from word positions (labels joined to their amounts). */
  rows: LayoutRow[];
  width: number;
  height: number;
}

/**
 * Engine settings for one call. `layout` picks Tesseract's page segmentation: 'auto' finds blocks
 * and columns (statements, general text); 'column' treats the image as one column of lines of
 * varying size, which suits receipts; 'block' treats it as one uniform block of text.
 */
export interface OcrOptions {
  layout?: 'auto' | 'column' | 'block';
}

const PSM_FOR = { auto: '3', column: '4', block: '6' } as const;

export type OcrProgress = (fraction: number, status: string) => void;

type TesseractWorker = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>;

let workerPromise: Promise<TesseractWorker> | null = null;
let progressHandler: OcrProgress | null = null;

async function getWorker(): Promise<TesseractWorker> {
  if (!workerPromise) {
    workerPromise = import('tesseract.js').then(({ createWorker, OEM }) =>
      createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr/lang',
        gzip: true,
        logger: (m) => {
          if (progressHandler && typeof m.progress === 'number') progressHandler(m.progress, m.status);
        },
      }),
    );
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

/** How readable an OCR result is: confident real-looking words and amounts, weighted by confidence. */
export function readability(r: Pick<OcrResult, 'words'>): number {
  // Only confident words of three or more letters and money amounts count. A sideways or upside-down
  // photo comes back as confident-looking one- and two-letter fragments ("Oo", "XX", "wv"), which
  // must not make the pass look readable.
  return r.words.filter((w) => w.confidence >= 70 && (/[A-Za-z]{3}/.test(w.text) || /\d[.,]\d\d\b/.test(w.text))).reduce((s, w) => s + w.confidence / 100, 0);
}

const OCR_TIMEOUT_MS = 90_000;

/** Recognise text in an image (canvas or file). Gives up after 90 s so a stuck worker can't hang the page. */
export async function recognizeImage(source: HTMLCanvasElement | Blob, onProgress?: OcrProgress, options: OcrOptions = {}): Promise<OcrResult> {
  const worker = await getWorker();
  progressHandler = onProgress ?? null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Settings stick to the worker, so every call sets its own (statements keep the defaults).
    await worker.setParameters({ tessedit_pageseg_mode: PSM_FOR[options.layout ?? 'auto'] as never });
    const { data } = await Promise.race([
      worker.recognize(source, {}, { text: true, blocks: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // A worker that timed out may still be busy; start a fresh one next time.
          void terminateOcr();
          reject(new Error('ocr-timeout'));
        }, OCR_TIMEOUT_MS);
      }),
    ]);
    const words: OcrWord[] = [];
    const lines: OcrLineInfo[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          const text = line.text.replace(/\s+/g, ' ').trim();
          if (text) lines.push({ text, confidence: line.confidence, height: line.bbox.y1 - line.bbox.y0 });
          for (const w of line.words) {
            if (!w.text.trim()) continue;
            words.push({ text: w.text, confidence: w.confidence, ...w.bbox });
          }
        }
      }
    }
    const confidence = words.length ? words.reduce((s, w) => s + w.confidence, 0) / words.length : 0;
    const width = source instanceof HTMLCanvasElement ? source.width : Math.max(0, ...words.map((w) => w.x1));
    const height = source instanceof HTMLCanvasElement ? source.height : Math.max(0, ...words.map((w) => w.y1));
    return { text: data.text ?? '', confidence, words, lines, rows: rowsFromWords(words), width, height };
  } finally {
    if (timer) clearTimeout(timer);
    progressHandler = null;
  }
}

/**
 * Convert OCR words to the positioned-text format the statement parsers use.
 * `scale` is pixels per PDF point (2 when a page was rendered at 2×), so tolerances stay in points.
 */
export function ocrToPage(result: Pick<OcrResult, 'words' | 'height'>, scale = 2): PdfPage {
  return result.words.map(
    (w): PdfTextItem => ({
      str: w.text,
      x: w.x0 / scale,
      y: (result.height - w.y1) / scale,
      w: (w.x1 - w.x0) / scale,
    }),
  );
}

export async function terminateOcr(): Promise<void> {
  if (!workerPromise) return;
  const w = await workerPromise.catch(() => null);
  workerPromise = null;
  await w?.terminate();
}
