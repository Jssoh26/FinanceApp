'use client';
/**
 * Reading a receipt photo on this device: prepare the image once (find the paper, flatten the
 * perspective, turn it upright, straighten it), then run text recognition on one or more cleaned-up
 * versions. Which versions are tried depends on the photo and on how well the first reading went;
 * the readings are then combined field by field (receiptFuse.ts).
 *
 * The photo never leaves the browser here. Timings and pass counts are returned for the progress
 * display and the benchmark; recognised text is not logged.
 */
import { renderAdjusted, ocrScale, type Adjustments, type ImageSource } from './image';
import { recognizeImage, readability, type OcrOptions, type OcrResult } from './ocr';
import * as V from './receiptVision';

export type PassKind = 'clean' | 'binary' | 'dots' | 'plain';

export interface OcrPass {
  kind: PassKind;
  /** Extra quarter turns applied on top of the prepared image (0 or 180 after an orientation retry). */
  turn: 0 | 180;
  layout: NonNullable<OcrOptions['layout']>;
  result: OcrResult;
  readability: number;
  ms: number;
}

export interface PreparedReceipt {
  /** Greyscale receipt after cropping, perspective, orientation and straightening, at OCR scale. */
  base: V.Gray;
  /** The adjusted photo (manual rotation/crop only) for the old-style fallback pass. */
  plain: HTMLCanvasElement;
  /** What was done, in plain words, for the review screen. */
  steps: string[];
  /** The photo looked sideways and was turned; which way up is only known after reading. */
  quarterTurned: boolean;
  foundPaper: boolean;
  skew: number;
  ms: number;
}

const MAX_WORK_SIDE = 2400;

function canvasToGray(c: HTMLCanvasElement): V.Gray {
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, c.width, c.height);
  return V.grayFromRGBA(img.data, c.width, c.height);
}

export function grayToCanvas(g: V.Gray): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = g.w;
  c.height = g.h;
  c.getContext('2d')!.putImageData(new ImageData(V.grayToRGBA(g), g.w, g.h), 0, 0);
  return c;
}

/** Find, flatten, turn and straighten the receipt. Manual rotation and crop are applied first. */
export function prepareReceipt(source: ImageSource, adj: Adjustments): PreparedReceipt {
  const t0 = performance.now();
  const steps: string[] = [];
  const work = renderAdjusted(source, { ...adj, enhance: false }, MAX_WORK_SIDE);
  let g = canvasToGray(work);
  work.width = 0;
  work.height = 0;
  const quad = adj.crop.top + adj.crop.right + adj.crop.bottom + adj.crop.left > 0 ? null : V.findPaper(g);
  if (quad) {
    g = V.warpPerspective(g, quad);
    steps.push('found the receipt edges and flattened the angle');
  }
  let quarterTurned = false;
  if (V.textIsVertical(g)) {
    g = V.rotateQuarter(g, 1);
    quarterTurned = true;
    steps.push('turned the photo upright');
  }
  const skew = V.estimateSkew(g);
  if (Math.abs(skew) >= 0.3) {
    g = V.rotate(g, -skew);
    steps.push(`straightened the text by ${Math.abs(skew).toFixed(1)}°`);
  }
  const scale = ocrScale(g.w, g.h);
  g = V.resize(g, scale);
  return { base: g, plain: renderAdjusted(source, adj, 'ocr'), steps, quarterTurned, foundPaper: !!quad, skew, ms: Math.round(performance.now() - t0) };
}

const odd = (n: number) => (Math.round(n) | 1) as number;

/** The image for one kind of pass. */
export function passImage(p: PreparedReceipt, kind: PassKind, turn: 0 | 180 = 0): HTMLCanvasElement {
  if (kind === 'plain') return turn ? grayToCanvas(V.rotateQuarter(canvasToGray(p.plain), 2)) : p.plain;
  let g = V.autoLevels(V.flattenIllumination(p.base));
  const win = odd(Math.max(15, Math.min(61, g.w / 38)));
  if (kind === 'binary') g = V.sauvola(g, win, 0.25);
  else if (kind === 'dots') g = V.sauvola(V.smoothDots(g, Math.max(1, Math.round(g.w / 650))), win, 0.2);
  if (turn) g = V.rotateQuarter(g, 2);
  return grayToCanvas(g);
}

export async function runPass(p: PreparedReceipt, kind: PassKind, opts: { turn?: 0 | 180; layout?: OcrPass['layout']; onProgress?: (f: number) => void } = {}): Promise<OcrPass> {
  const t0 = performance.now();
  const canvas = passImage(p, kind, opts.turn ?? 0);
  const layout = opts.layout ?? (kind === 'plain' ? 'auto' : 'column');
  const result = await recognizeImage(canvas, opts.onProgress ? (f) => opts.onProgress!(f) : undefined, { layout });
  if (canvas !== p.plain) {
    canvas.width = 0;
    canvas.height = 0;
  }
  return { kind, turn: opts.turn ?? 0, layout, result, readability: readability(result), ms: Math.round(performance.now() - t0) };
}
