'use client';
/**
 * Receipt photo helpers that run in the browser: rotate, crop, enhance for text recognition and
 * compress for optional storage. Nothing here uploads anything.
 */

export interface Adjustments {
  rotation: 0 | 90 | 180 | 270;
  /** Percent trimmed from each edge, measured on the rotated image. */
  crop: { top: number; right: number; bottom: number; left: number };
  enhance: boolean;
}

export const NO_ADJUSTMENTS: Adjustments = { rotation: 0, crop: { top: 0, right: 0, bottom: 0, left: 0 }, enhance: true };

export type ImageSource = ImageBitmap | HTMLCanvasElement;

const dims = (s: ImageSource) => ({ w: s.width, h: s.height });

/** Decode a photo file, honouring its EXIF orientation where the browser supports it. */
export async function loadImage(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(file);
  }
}

/** Grab the current frame of a playing video (the live camera). */
export function captureFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d')!.drawImage(video, 0, 0);
  return c;
}

/**
 * Draw the source with the given rotation, crop and (optionally) contrast enhancement,
 * scaled so the longest side is at most `maxSide` pixels.
 */
/**
 * Scale for text recognition. Small text needs enough pixels (a cropped screenshot is upscaled),
 * huge photos are reduced, and long receipts keep their width rather than shrinking to fit the
 * longest side, so the print stays readable.
 */
export function ocrScale(w: number, h: number): number {
  let scale = 1;
  if (w < 1100) scale = Math.min(2.5, 1300 / w);
  else if (w > 1800) scale = 1800 / w;
  const maxH = 8000;
  const maxPixels = 12_000_000;
  if (h * scale > maxH) scale = maxH / h;
  if (w * h * scale * scale > maxPixels) scale = Math.sqrt(maxPixels / (w * h));
  return scale;
}

export function renderAdjusted(src: ImageSource, adj: Adjustments, maxSide: number | 'ocr'): HTMLCanvasElement {
  const { w, h } = dims(src);
  const turned = adj.rotation === 90 || adj.rotation === 270;
  const rw = turned ? h : w;
  const rh = turned ? w : h;
  const clamp = (n: number) => Math.min(45, Math.max(0, n)) / 100;
  const cx = Math.round(rw * clamp(adj.crop.left));
  const cy = Math.round(rh * clamp(adj.crop.top));
  const cw = Math.max(1, Math.round(rw * (1 - clamp(adj.crop.left) - clamp(adj.crop.right))));
  const ch = Math.max(1, Math.round(rh * (1 - clamp(adj.crop.top) - clamp(adj.crop.bottom))));
  const scale = maxSide === 'ocr' ? ocrScale(cw, ch) : Math.min(1, maxSide / Math.max(cw, ch));

  // 1. rotate at full size
  const rot = document.createElement('canvas');
  rot.width = rw;
  rot.height = rh;
  const r = rot.getContext('2d')!;
  r.translate(rw / 2, rh / 2);
  r.rotate((adj.rotation * Math.PI) / 180);
  r.drawImage(src, -w / 2, -h / 2);

  // 2. crop and scale
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cw * scale));
  out.height = Math.max(1, Math.round(ch * scale));
  const o = out.getContext('2d', { willReadFrequently: adj.enhance })!;
  o.imageSmoothingQuality = 'high';
  o.drawImage(rot, cx, cy, cw, ch, 0, 0, out.width, out.height);
  rot.width = 0;
  rot.height = 0;

  if (adj.enhance) enhanceInPlace(out);
  return out;
}

/** Greyscale + auto-levels (stretch the 2nd–98th percentile to full range). Helps faded thermal paper. */
export function enhanceInPlace(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  enhancePixels(img.data);
  ctx.putImageData(img, 0, 0);
}

/**
 * The pixel work behind enhanceInPlace, on RGBA data. (Local shadow flattening was tried here and
 * made recognition worse on real receipt photos: it amplified paper texture and the background.)
 */
export function enhancePixels(d: Uint8ClampedArray): void {
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = y;
    hist[y]++;
  }
  const total = d.length / 4;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < total * 0.02; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < total * 0.02; hi--);
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / span)));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
}

/** JPEG blob for optional storage, kept under the bucket's 5 MB limit. */
export async function toJpeg(canvas: HTMLCanvasElement, maxBytes = 4_500_000): Promise<Blob> {
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new Error('The photo is too large to store. Try cropping it.');
}
