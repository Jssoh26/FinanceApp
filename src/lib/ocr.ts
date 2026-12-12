'use client';
/**
 * On-device text recognition (OCR) with Tesseract.js. The worker, WebAssembly core and English model
 * are served from this app's own /ocr folder (copied by scripts/copy-assets.mjs), so images never
 * leave the browser. Recognised text is returned to the caller and is not logged or stored.
 */
import type { PdfPage, PdfTextItem } from './parser/ocbc';

export interface OcrWord {
  text: string;
  confidence: number; // 0..100
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrResult {
  text: string;
  confidence: number; // 0..100, mean over words
  words: OcrWord[];
  width: number;
  height: number;
}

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

/** Recognise text in an image (canvas or file). */
export async function recognizeImage(source: HTMLCanvasElement | Blob, onProgress?: OcrProgress): Promise<OcrResult> {
  const worker = await getWorker();
  progressHandler = onProgress ?? null;
  try {
    const { data } = await worker.recognize(source, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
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
    return { text: data.text ?? '', confidence, words, width, height };
  } finally {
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
