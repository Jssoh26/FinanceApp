/**
 * Image clean-up for receipt photos, done on this device before text recognition.
 *
 * Everything works on a single-channel greyscale image (`Gray`) so it can run in the browser on
 * canvas pixels and be unit-tested in Node. The steps, each chosen per photo rather than applied
 * blindly:
 *   - findPaper:          locate the receipt against the table/background (bright paper region)
 *   - warpPerspective:    flatten a photo taken at an angle onto a rectangle
 *   - estimateSkew/rotate: straighten slightly turned text so each printed line is one row
 *   - textIsVertical:     notice a photo taken sideways
 *   - flattenIllumination: remove shadows and dim, uneven light
 *   - sauvola:            adaptive black/white threshold for faint or uneven print
 *   - smoothDots:         join the dots of dot-matrix and worn thermal print before thresholding
 *
 * None of this invents detail: when the print is illegible these steps cannot recover it, and the
 * result's confidence says so.
 */

export interface Gray {
  w: number;
  h: number;
  d: Uint8ClampedArray;
}

export interface Point {
  x: number;
  y: number;
}

/** Corners of the receipt in image pixels: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

export function makeGray(w: number, h: number, fill = 255): Gray {
  const d = new Uint8ClampedArray(w * h);
  if (fill) d.fill(fill);
  return { w, h, d };
}

/** Luma from RGBA pixels. */
export function grayFromRGBA(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < d.length; i += 4, j++) d[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return { w, h, d };
}

export function grayToRGBA(g: Gray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.w * g.h * 4);
  for (let i = 0, j = 0; j < g.d.length; i += 4, j++) {
    out[i] = out[i + 1] = out[i + 2] = g.d[j];
    out[i + 3] = 255;
  }
  return out;
}

/** Box-average downscale so the longer side is at most `maxSide`. Returns the factor used. */
export function downscale(g: Gray, maxSide: number): { img: Gray; factor: number } {
  const f = Math.max(1, Math.ceil(Math.max(g.w, g.h) / maxSide));
  if (f === 1) return { img: g, factor: 1 };
  const w = Math.floor(g.w / f);
  const h = Math.floor(g.h / f);
  const out = makeGray(w, h, 0);
  const area = f * f;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let yy = y * f; yy < y * f + f; yy++) {
        const row = yy * g.w;
        for (let xx = x * f; xx < x * f + f; xx++) s += g.d[row + xx];
      }
      out.d[y * w + x] = s / area;
    }
  }
  return { img: out, factor: f };
}

/** Separable box blur with the given radius (repeat for a near-Gaussian blur). */
export function boxBlur(g: Gray, r: number): Gray {
  if (r < 1) return g;
  const { w, h } = g;
  const tmp = new Float32Array(w * h);
  const out = makeGray(w, h, 0);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let x = -r; x <= r; x++) s += g.d[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s / n;
      s += g.d[row + Math.min(w - 1, x + r + 1)] - g.d[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out.d[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

export function histogram(g: Gray): Uint32Array {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.d.length; i++) hist[g.d[i]]++;
  return hist;
}

/** Otsu's threshold: the grey level that best separates dark from light. */
export function otsu(g: Gray): number {
  const hist = histogram(g);
  const total = g.d.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

/** Stretch the given percentiles to the full range (in place). */
export function autoLevels(g: Gray, lo = 0.01, hi = 0.99): Gray {
  const hist = histogram(g);
  const n = g.d.length;
  let a = 0;
  let b = 255;
  for (let acc = 0; a < 255 && (acc += hist[a]) < n * lo; a++);
  for (let acc = 0; b > 0 && (acc += hist[b]) < n * (1 - hi); b--);
  const span = Math.max(1, b - a);
  for (let i = 0; i < n; i++) g.d[i] = ((g.d[i] - a) * 255) / span;
  return g;
}

// ---------------------------------------------------------------------------------------------
// Finding the receipt in the photo
// ---------------------------------------------------------------------------------------------

/**
 * The receipt's corners, or null when the photo is already just the receipt (or the paper can't be
 * told apart from the background). Works on a small copy for speed; corners are in `g`'s pixels.
 */
export function findPaper(g: Gray): Quad | null {
  const { img: small, factor } = downscale(g, 360);
  const s = boxBlur(small, 1);
  const t = otsu(s);
  const { w, h } = s;
  // Paper must be clearly brighter than what surrounds it.
  const bright = new Uint8Array(w * h);
  for (let i = 0; i < bright.length; i++) bright[i] = s.d[i] > t ? 1 : 0;
  // Close small gaps (text, creases) so the paper is one region: dilate then erode the bright mask.
  const closed = erode(dilate(bright, w, h, 3), w, h, 3);
  const { label, sizes } = components(closed, w, h);
  let bestId = -1;
  let bestSize = 0;
  sizes.forEach((sz, id) => {
    if (sz > bestSize) {
      bestSize = sz;
      bestId = id;
    }
  });
  if (bestId < 0) return null;
  const area = bestSize / (w * h);
  if (area < 0.12 || area > 0.9) return null;
  // The region must be clearly brighter than the rest of the image.
  let inSum = 0;
  let outSum = 0;
  let outN = 0;
  for (let i = 0; i < label.length; i++) {
    if (label[i] === bestId) inSum += s.d[i];
    else {
      outSum += s.d[i];
      outN++;
    }
  }
  if (!outN || inSum / bestSize - outSum / outN < 25) return null;
  // Touching three or more borders means the "paper" is probably the background.
  let edges = 0;
  const touches = (idx: number) => label[idx] === bestId;
  let top = false,
    bottom = false,
    left = false,
    right = false;
  for (let x = 0; x < w; x++) {
    top ||= touches(x);
    bottom ||= touches((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    left ||= touches(y * w);
    right ||= touches(y * w + w - 1);
  }
  edges = +top + +bottom + +left + +right;
  if (edges >= 3) return null;

  let tl = { x: 0, y: 0, v: Infinity };
  let br = { x: 0, y: 0, v: -Infinity };
  let tr = { x: 0, y: 0, v: -Infinity };
  let bl = { x: 0, y: 0, v: Infinity };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (label[y * w + x] !== bestId) continue;
      const sum = x + y;
      const diff = x - y;
      if (sum < tl.v) tl = { x, y, v: sum };
      if (sum > br.v) br = { x, y, v: sum };
      if (diff > tr.v) tr = { x, y, v: diff };
      if (diff < bl.v) bl = { x, y, v: diff };
    }
  }
  const quad: Quad = [tl, tr, br, bl].map((p) => ({ x: (p.x + 0.5) * factor, y: (p.y + 0.5) * factor })) as Quad;
  // The quad should cover the region well; otherwise (a fold, a hand over the corner) don't warp.
  const qa = polygonArea(quad) / (factor * factor);
  if (qa <= 0 || bestSize / qa < 0.82 || bestSize / qa > 1.15) return null;
  return insetQuad(quad, 0.006);
}

function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return morph(m, w, h, r, 1);
}
function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return morph(m, w, h, r, 0);
}
/** Square-window dilation (want=1) or erosion (want=0), separable. */
function morph(m: Uint8Array, w: number, h: number, r: number, want: 0 | 1): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = want ? 0 : 1;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
        if (m[y * w + k] === want) {
          v = want;
          break;
        }
      }
      tmp[y * w + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = want ? 0 : 1;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) {
        if (tmp[k * w + x] === want) {
          v = want;
          break;
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** 4-connected components of the set pixels. */
function components(m: Uint8Array, w: number, h: number): { label: Int32Array; sizes: Map<number, number> } {
  const label = new Int32Array(w * h).fill(-1);
  const sizes = new Map<number, number>();
  const stack = new Int32Array(w * h);
  let id = 0;
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || label[i] >= 0) continue;
    let sp = 0;
    stack[sp++] = i;
    label[i] = id;
    let n = 0;
    while (sp) {
      const p = stack[--sp];
      n++;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && m[p - 1] && label[p - 1] < 0) {
        label[p - 1] = id;
        stack[sp++] = p - 1;
      }
      if (x < w - 1 && m[p + 1] && label[p + 1] < 0) {
        label[p + 1] = id;
        stack[sp++] = p + 1;
      }
      if (y > 0 && m[p - w] && label[p - w] < 0) {
        label[p - w] = id;
        stack[sp++] = p - w;
      }
      if (y < h - 1 && m[p + w] && label[p + w] < 0) {
        label[p + w] = id;
        stack[sp++] = p + w;
      }
    }
    sizes.set(id, n);
    id++;
  }
  return { label, sizes };
}

export function polygonArea(q: Point[]): number {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const n = q[(i + 1) % q.length];
    a += p.x * n.y - n.x * p.y;
  }
  return a / 2;
}

/** Move each corner a little towards the centre so no background is left at the edges. */
function insetQuad(q: Quad, frac: number): Quad {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  return q.map((p) => ({ x: p.x + (cx - p.x) * frac * 2, y: p.y + (cy - p.y) * frac * 2 })) as Quad;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Output size for a warped quad (average opposite edges). */
export function quadSize(q: Quad): { w: number; h: number } {
  return { w: Math.round((dist(q[0], q[1]) + dist(q[3], q[2])) / 2), h: Math.round((dist(q[0], q[3]) + dist(q[1], q[2])) / 2) };
}

/** Homography mapping the unit rectangle (0..w, 0..h) onto the quad. */
function homography(q: Quad, w: number, h: number): number[] {
  const src = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const { x: u, y: v } = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  return solve(A, b);
}

/** Gaussian elimination with partial pivoting (8×8 here). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / piv;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / (M[r][r] || 1e-12);
  }
  return x;
}

/** Bilinear sample with a white fill outside the image. */
function sample(g: Gray, x: number, y: number): number {
  if (x < 0 || y < 0 || x > g.w - 1 || y > g.h - 1) return 255;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(g.w - 1, x0 + 1);
  const y1 = Math.min(g.h - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = g.d[y0 * g.w + x0];
  const b = g.d[y0 * g.w + x1];
  const c = g.d[y1 * g.w + x0];
  const d = g.d[y1 * g.w + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Map the quad in `g` onto an upright rectangle of the given size (scale > 1 also enlarges). */
export function warpPerspective(g: Gray, q: Quad, scale = 1): Gray {
  const { w: qw, h: qh } = quadSize(q);
  const w = Math.max(1, Math.round(qw * scale));
  const h = Math.max(1, Math.round(qh * scale));
  const H = homography(q, w, h);
  const out = makeGray(w, h, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const den = H[6] * x + H[7] * y + 1;
      const u = (H[0] * x + H[1] * y + H[2]) / den;
      const v = (H[3] * x + H[4] * y + H[5]) / den;
      out.d[y * w + x] = sample(g, u, v);
    }
  }
  return out;
}

/** Scale the whole image (bilinear when enlarging, area average when reducing a lot). */
export function resize(g: Gray, scale: number): Gray {
  if (Math.abs(scale - 1) < 0.01) return g;
  let src = g;
  if (scale < 0.5) {
    const { img, factor } = downscale(g, Math.ceil(Math.max(g.w, g.h) * scale * 1.5));
    src = img;
    scale = (scale * g.w) / (g.w / factor);
  }
  const w = Math.max(1, Math.round(src.w * scale));
  const h = Math.max(1, Math.round(src.h * scale));
  const out = makeGray(w, h, 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.d[y * w + x] = sample(src, (x + 0.5) / scale - 0.5, (y + 0.5) / scale - 0.5);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Orientation and skew
// ---------------------------------------------------------------------------------------------

/** Positions of dark (ink) pixels in a small binarised copy, for the projection tests below. */
function inkPoints(g: Gray, maxSide = 900): { xs: Float32Array; ys: Float32Array; w: number; h: number } {
  const { img } = downscale(g, maxSide);
  const b = sauvola(img, Math.max(15, Math.round(Math.min(img.w, img.h) / 25) | 1), 0.3);
  let n = 0;
  for (let i = 0; i < b.d.length; i++) if (!b.d[i]) n++;
  // Thin out very dense images: the profile only needs a representative sample.
  const step = Math.max(1, Math.floor(n / 120_000));
  const xs = new Float32Array(Math.ceil(n / step));
  const ys = new Float32Array(xs.length);
  let k = 0;
  let seen = 0;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (b.d[y * img.w + x]) continue;
      if (seen++ % step) continue;
      xs[k] = x;
      ys[k] = y;
      k++;
    }
  }
  return { xs: xs.subarray(0, k), ys: ys.subarray(0, k), w: img.w, h: img.h };
}

/**
 * How strongly ink lines up in rows when the image is turned by `deg` (sum of squared differences
 * between neighbouring row counts: sharp text lines give a spiky profile).
 */
function profileScore(xs: Float32Array, ys: Float32Array, w: number, h: number, deg: number, vertical = false): number {
  const a = (deg * Math.PI) / 180;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const size = Math.ceil(w + h) + 4;
  const bins = new Float32Array(size);
  const off = w + 2;
  for (let i = 0; i < xs.length; i++) {
    const x = vertical ? ys[i] : xs[i];
    const y = vertical ? xs[i] : ys[i];
    const r = Math.round(y * cos - x * sin) + off;
    if (r >= 0 && r < size) bins[r]++;
  }
  let s = 0;
  for (let i = 1; i < size; i++) {
    const d = bins[i] - bins[i - 1];
    s += d * d;
  }
  return s;
}

/**
 * The angle (degrees, clockwise positive) the text lines are tilted by. Rotate by the negative of
 * this to straighten. Searches ±15°.
 */
export function estimateSkew(g: Gray): number {
  const { xs, ys, w, h } = inkPoints(g);
  if (xs.length < 200) return 0;
  let best = 0;
  let bestScore = -1;
  for (let a = -15; a <= 15; a += 0.5) {
    const s = profileScore(xs, ys, w, h, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  const coarse = best;
  for (let a = coarse - 0.5; a <= coarse + 0.5; a += 0.1) {
    const s = profileScore(xs, ys, w, h, a);
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  return Math.round(best * 10) / 10;
}

/** True when the printed lines run up and down the image (the photo was taken sideways). */
export function textIsVertical(g: Gray): boolean {
  const { xs, ys, w, h } = inkPoints(g, 700);
  if (xs.length < 200) return false;
  let hBest = 0;
  let vBest = 0;
  for (let a = -10; a <= 10; a += 2.5) {
    hBest = Math.max(hBest, profileScore(xs, ys, w, h, a));
    vBest = Math.max(vBest, profileScore(xs, ys, h, w, a, true));
  }
  return vBest > hBest * 1.6;
}

/** Rotate about the centre by `deg` (clockwise positive), growing the canvas; new area is white. */
export function rotate(g: Gray, deg: number): Gray {
  if (Math.abs(deg) < 0.05) return g;
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const w = Math.ceil(Math.abs(g.w * cos) + Math.abs(g.h * sin));
  const h = Math.ceil(Math.abs(g.w * sin) + Math.abs(g.h * cos));
  const out = makeGray(w, h, 0);
  const cx = g.w / 2;
  const cy = g.h / 2;
  const ox = w / 2;
  const oy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - ox;
      const dy = y - oy;
      // inverse rotation
      const sx = dx * cos + dy * sin + cx;
      const sy = -dx * sin + dy * cos + cy;
      out.d[y * w + x] = sample(g, sx, sy);
    }
  }
  return out;
}

/** Quarter turns without resampling. */
export function rotateQuarter(g: Gray, turns: 1 | 2 | 3): Gray {
  const { w, h } = g;
  const out = turns === 2 ? makeGray(w, h, 0) : makeGray(h, w, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = g.d[y * w + x];
      if (turns === 1) out.d[x * h + (h - 1 - y)] = v; // 90° clockwise
      else if (turns === 2) out.d[(h - 1 - y) * w + (w - 1 - x)] = v;
      else out.d[(w - 1 - x) * h + y] = v; // 270° clockwise
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Light and contrast
// ---------------------------------------------------------------------------------------------

/**
 * Divide out the paper's brightness so shadows, a dim room and uneven light become an even white
 * page. The background is estimated with a block maximum (text is thinner than a block), smoothed,
 * and interpolated back to full size.
 */
export function flattenIllumination(g: Gray, block?: number): Gray {
  const { w, h } = g;
  const b = block ?? Math.max(12, Math.round(Math.min(w, h) / 28));
  const bw = Math.ceil(w / b);
  const bh = Math.ceil(h / b);
  let bg = makeGray(bw, bh, 0);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      // the 95th percentile rather than the max, so a speck of glare doesn't count as paper
      const vals: number[] = [];
      for (let y = by * b; y < Math.min(h, by * b + b); y += 2) for (let x = bx * b; x < Math.min(w, bx * b + b); x += 2) vals.push(g.d[y * w + x]);
      vals.sort((p, q) => p - q);
      bg.d[by * bw + bx] = vals[Math.floor(vals.length * 0.95)] ?? 255;
    }
  }
  bg = boxBlur(boxBlur(bg, 1), 1);
  const out = makeGray(w, h, 0);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / b - 0.5));
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / b - 0.5));
      const p = Math.max(24, sample(bg, fx, fy));
      out.d[y * w + x] = Math.min(255, (g.d[y * w + x] * 255) / p);
    }
  }
  return out;
}

/**
 * Sauvola adaptive threshold: each pixel is compared with the mean and spread of its neighbourhood,
 * so faint print on one part of the receipt and dark print on another both come out black.
 */
export function sauvola(g: Gray, win = 25, k = 0.25, R = 128): Gray {
  const { w, h } = g;
  const W = w + 1;
  const sum = new Float64Array(W * (h + 1));
  const sq = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < w; x++) {
      const v = g.d[y * w + x];
      rs += v;
      rq += v * v;
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + rs;
      sq[(y + 1) * W + x + 1] = sq[y * W + x + 1] + rq;
    }
  }
  const r = win >> 1;
  const out = makeGray(w, h, 0);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const n = (y1 - y0) * (x1 - x0);
      const s = sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0];
      const q = sq[y1 * W + x1] - sq[y0 * W + x1] - sq[y1 * W + x0] + sq[y0 * W + x0];
      const m = s / n;
      const sd = Math.sqrt(Math.max(0, q / n - m * m));
      const t = m * (1 + k * (sd / R - 1));
      out.d[y * w + x] = g.d[y * w + x] > t ? 255 : 0;
    }
  }
  return out;
}

/** Blur just enough to merge the dots of dot-matrix / worn thermal print into solid strokes. */
export function smoothDots(g: Gray, radius = 2): Gray {
  return autoLevels(boxBlur(boxBlur(g, radius), Math.max(1, radius - 1)), 0.02, 0.98);
}

/** Rough share of ink pixels (0..1) after an adaptive threshold — used to judge a variant. */
export function inkShare(g: Gray): number {
  const { img } = downscale(g, 500);
  const b = sauvola(img, 21, 0.3);
  let n = 0;
  for (let i = 0; i < b.d.length; i++) if (!b.d[i]) n++;
  return n / b.d.length;
}

/** Mean brightness and contrast (standard deviation) of an image. */
export function stats(g: Gray): { mean: number; sd: number } {
  let s = 0;
  let q = 0;
  for (let i = 0; i < g.d.length; i++) {
    s += g.d[i];
    q += g.d[i] * g.d[i];
  }
  const mean = s / g.d.length;
  return { mean, sd: Math.sqrt(Math.max(0, q / g.d.length - mean * mean)) };
}
