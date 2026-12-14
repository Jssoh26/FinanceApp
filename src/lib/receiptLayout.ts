/**
 * Rebuild the printed rows of a receipt from the positions of the recognised words.
 *
 * Text recognition often splits a receipt into separate blocks — the item names on the left and
 * the prices on the right — and then reads all the names before all the prices. Matching a price to
 * its label is the heart of reading a receipt, so the rows are put back together here from where
 * each word sits on the page.
 */

export interface PositionedWord {
  text: string;
  confidence: number; // 0..100
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LayoutRow {
  text: string;
  confidence: number; // mean of the words, 0..100
  height: number; // median word height in pixels
  y: number; // vertical centre
  x0: number;
  x1: number;
  words: PositionedWord[];
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Group words into rows by vertical overlap, left to right within a row. */
export function rowsFromWords(words: PositionedWord[]): LayoutRow[] {
  const ws = words.filter((w) => w.text.trim() && w.y1 > w.y0 && w.x1 > w.x0);
  if (!ws.length) return [];
  const typical = median(ws.map((w) => w.y1 - w.y0));
  const sorted = [...ws].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  interface Building {
    words: PositionedWord[];
    top: number;
    bottom: number;
    centre: number;
  }
  const rows: Building[] = [];
  for (const w of sorted) {
    const h = w.y1 - w.y0;
    const c = (w.y0 + w.y1) / 2;
    // A very tall "word" (a logo, a barcode) stays on its own row.
    const tall = h > typical * 2.4;
    let best: Building | null = null;
    let bestOverlap = 0;
    if (!tall) {
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
        const r = rows[i];
        const rowH = r.bottom - r.top;
        if (rowH > typical * 2.4) continue;
        const overlap = Math.min(r.bottom, w.y1) - Math.max(r.top, w.y0);
        const frac = overlap / Math.min(h, rowH);
        // Must share most of its height with the row and sit near its centre line.
        if (frac >= 0.45 && Math.abs(c - r.centre) <= Math.max(h, rowH) * 0.55 && frac > bestOverlap) {
          best = r;
          bestOverlap = frac;
        }
      }
    }
    if (best) {
      best.words.push(w);
      best.top = Math.min(best.top, w.y0);
      best.bottom = Math.max(best.bottom, w.y1);
      best.centre = best.words.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / best.words.length;
    } else {
      rows.push({ words: [w], top: w.y0, bottom: w.y1, centre: c });
    }
  }
  return rows
    .map((r) => {
      const ordered = [...r.words].sort((a, b) => a.x0 - b.x0);
      return {
        text: ordered.map((w) => w.text.trim()).join(' '),
        confidence: ordered.reduce((s, w) => s + w.confidence, 0) / ordered.length,
        height: median(ordered.map((w) => w.y1 - w.y0)),
        y: r.centre,
        x0: Math.min(...ordered.map((w) => w.x0)),
        x1: Math.max(...ordered.map((w) => w.x1)),
        words: ordered,
      };
    })
    .sort((a, b) => a.y - b.y);
}
