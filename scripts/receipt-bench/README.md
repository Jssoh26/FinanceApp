# Receipt reading benchmark

A repeatable check of how well the Scan screen reads receipts. It runs the same code the app runs
(`src/lib/receiptRead.ts`, with the self-hosted Tesseract worker from `public/ocr`), in a real
Chromium, over photos of synthetic receipts, and scores the result against ground truth.

Everything is local. Pages are served from a local server, and any request to another host is
counted and reported (`external requests: 0` in every run so far). Nothing costs money.

## Privacy

Every receipt here is made up: shops, addresses, phone and card numbers, figures. A few public chain
names (FairPrice, McDonald's, Golden Village and others) are used so that the merchant directory gets
exercised. No real receipt is part of the benchmark or the test fixtures, and none should be added. Rendered
images go to a directory you choose (`.receipt-bench/` by default, which git ignores).

## Running it

You need `public/ocr` (`node scripts/copy-assets.mjs`, or any `npm run build`), the Playwright
Chromium that is already installed, and Python 3 with numpy and Pillow for the image degrading.

```bash
node scripts/receipt-bench/render.mjs .receipt-bench               # 33 receipts → clean PNGs + truth.json
python3 scripts/receipt-bench/degrade.py .receipt-bench            # 9 conditions each → 297 JPEGs
node scripts/receipt-bench/run.mjs .receipt-bench --out .receipt-bench/results.json
node scripts/receipt-bench/score.mjs .receipt-bench .receipt-bench/results.json --fails
```

The hold-out set (14 receipts × 9 conditions = 126 photos) is built the same way, with
`render.mjs <dir> --set holdout`. **Don't tune on it.** It was written after the reading was tuned
on the main set, and only its first blind run is a fair estimate. Once it has been used to fix
something, write a new hold-out set.

`run.mjs` options: `--entry other.ts` (any module that sets `window.bench.analyze`), `--variants
scan,photo`, `--ids sg-fuel,jp-yen`, `--jobs 3`, `--today 2026-12-14`.

`replay.ts` re-scores parser changes without running OCR again, from a cached run that saved every
pass's rows. Use it for quick experiments, then confirm with a real `run.mjs`.

## Conditions

`scan` (flatbed), `photo` (phone on a table), `faded` (old thermal paper), `lowres` (small, heavily
compressed), `sideways` (quarter turn), `crumpled`, `thermal` (dot-matrix print with dead print-head
streaks), `dim` (low light, noise, motion blur) and `angled` (steep perspective). Each one is
seeded, so the same inputs always give the same images.

## What is scored

- **Merchant**: correct, wrong or left blank (blank counts as not correct, but it's better than wrong).
- **Final amount**: the amount actually paid. Never the subtotal, tax, cash handed over or change.
- **Date** and **currency**.
- **Tax**, **subtotal**, **service charge** and **discount**, where the receipt has them.
- **Category**, against the acceptable system keys.
- **Payment method**.
- **Items**: recall and precision of name plus amount.
- **Time** per photo.
- **Calibration**: of the values the app fills in *without* a "Check this" flag, how many are wrong,
  and how many of the wrong values were flagged.

`tests/receipt-regression.test.ts` replays recorded OCR rows of 66 of these photos in the unit test
suite, so a parser change that lowers accuracy or fills in more wrong values without asking fails
`npm test`.

## Results (2026-12-14)

The baseline is the reader before this upgrade (one OCR pass, the old parser), run through the same
harness. Measured in this container's Chromium. Times are per photo, median.

### Main set: 297 photos

| | merchant | final amount | date | currency | tax | category | payment | items R/P | median time |
|---|---|---|---|---|---|---|---|---|---|
| before | 85.5% (42 wrong) | 68.7% (68 wrong) | 69.4% | 83.5% | 56% | 32% | 75.4% | 62% / 62% | 735 ms |
| now | 95.3% (14 wrong) | 88.9% (30 wrong) | 93.2% | 99.0% | 82.0% | 99.0% | 97.3% | 78% / 77% | 1380 ms |

Wrong values filled in without asking (before → now): merchant 23 of 264 → 4 of 269; amount 24 of 193 → 5 of 256; date 28 of 193 → 0 of 258.

### Hold-out set: 126 photos, never used for tuning

| | merchant | final amount | date | currency | tax | category | payment | items R/P | median time |
|---|---|---|---|---|---|---|---|---|---|
| before | 78.6% (26 wrong) | 66.7% (40 wrong) | 75.4% | 73.8% | 46.7% | 33.3% | 68.4% | 69% / 61% | 842 ms |
| now | 84.9% (18 wrong) | 88.1% (11 wrong) | 89.7% | 97.6% | 63.3% | 83.3% | 87.2% | 73% / 70% | 1433 ms |

Wrong values filled in without asking (before → now): merchant 18 of 106 → 9 of 103; amount 9 of 85 → 1 of 105; date 3 of 85 → 1 of 112.

Notes on these numbers:
- 8 of the 9 hold-out shop names filled in wrongly are photos of a single receipt, where the app read
  "SPC Bukit Batok Station" (the brand plus the outlet) instead of "SPC".
- One main-set photo (`jp-yen__thermal`) produced no readable text. It is reported as unreadable
  rather than guessed, and is scored as wrong for every field.
- Category and payment are scored only on the receipt as a whole. Per-item categories aren't scored.

### Where it still fails

- **Thermal dot-matrix and dim photos.** Most remaining errors are here. When every pass misreads a
  digit the same way (for example `12.30` read as `12.36`), the passes agree and the figures may
  still add up, so nothing reveals the slip. Most such totals are flagged, but not all.
- **Stylised logos.** A shop name that exists only as a logo can come out partly
  ("Bloom" for "Bloom & Co") or as noise. It is flagged, and the other readings are offered as
  one-tap choices.
- **Brand plus outlet on one line** ("SPC Bukit Batok Station") is taken as the whole shop name.
- **Tax** is the weakest money field: a misread GST line is often not cross-checked by anything.
