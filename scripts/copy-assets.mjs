// Copies browser-side assets into /public so they load from the same origin (no third-party CDN):
//  - the PDF.js worker (statement reading)
//  - the Tesseract.js worker, WebAssembly cores and English model (on-device OCR for receipts and scans)
// These files are generated, so they are gitignored.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
mkdirSync('public', { recursive: true });
copyFileSync(require.resolve('pdfjs-dist/build/pdf.worker.min.mjs'), path.join('public', 'pdf.worker.min.mjs'));

const ocr = path.join('public', 'ocr');
mkdirSync(path.join(ocr, 'lang'), { recursive: true });
const tessDir = path.dirname(require.resolve('tesseract.js/package.json'));
copyFileSync(path.join(tessDir, 'dist', 'worker.min.js'), path.join(ocr, 'worker.min.js'));
const coreDir = path.dirname(require.resolve('tesseract.js-core/package.json'));
// Tesseract.js picks one of these at runtime depending on the browser's WebAssembly SIMD support.
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  copyFileSync(path.join(coreDir, f), path.join(ocr, f));
}
const model = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int', 'eng.traineddata.gz');
if (existsSync(model)) copyFileSync(model, path.join(ocr, 'lang', 'eng.traineddata.gz'));
else console.warn('OCR language data not found; receipt scanning will be unavailable until it is installed.');
