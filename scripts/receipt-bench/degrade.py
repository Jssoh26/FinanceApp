"""
Turn the clean receipt renders into the kinds of pictures people actually take.

    python3 scripts/receipt-bench/degrade.py <benchDir>

Writes <benchDir>/img/<id>__<variant>.jpg for each variant below. Everything is seeded per
receipt and variant, so the same inputs always give the same images.

  scan      flatbed-like: clean, light noise
  photo     phone photo on a table: perspective, slight turn, uneven light, blur, JPEG
  faded     old thermal paper: yellowed, low-contrast print that fades across the slip
  lowres    small, heavily compressed image (a chat-app forward or a far-away shot)
  sideways  photo taken with the phone turned a quarter
  crumpled  creased paper: wavy lines, shading streaks
  thermal   dot-matrix / worn thermal print: characters made of dots, dead print-head streaks
  dim       low light: dark, noisy, motion-blurred
  angled    steep phone angle: strong perspective and a larger turn
"""
import hashlib
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

VARIANTS = ["scan", "photo", "faded", "lowres", "sideways", "crumpled", "thermal", "dim", "angled"]


def rng_for(key):
    seed = int(hashlib.sha256(key.encode()).hexdigest()[:8], 16)
    return np.random.default_rng(seed)


def noise(img, rng, sigma):
    a = np.asarray(img).astype(np.float32)
    a += rng.normal(0, sigma, a.shape)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def table_background(w, h, rng):
    base = np.array([rng.integers(70, 130), rng.integers(50, 95), rng.integers(30, 70)], dtype=np.float32)
    y = np.linspace(0, 1, h)[:, None, None]
    grain = rng.normal(0, 9, (h, w, 1)) + 12 * np.sin(np.linspace(0, rng.uniform(20, 40), w))[None, :, None]
    a = base[None, None, :] * (0.8 + 0.3 * y) + grain
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def find_coeffs(src, dst):
    # Perspective coefficients mapping output (dst) points back to input (src) points.
    m = []
    for (x, y), (u, v) in zip(dst, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    a = np.array(m, dtype=np.float64)
    b = np.array(src, dtype=np.float64).reshape(8)
    return np.linalg.solve(a, b).tolist()


def lighting(img, rng, strength):
    w, h = img.size
    xs = np.linspace(0, 1, w)[None, :]
    ys = np.linspace(0, 1, h)[:, None]
    cx, cy = rng.uniform(-0.3, 1.3), rng.uniform(-0.3, 1.3)
    d = np.sqrt((xs - cx) ** 2 + (ys - cy) ** 2)
    shade = 1 - strength * np.clip(d, 0, 1.4) / 1.4
    # a soft shadow band, like a hand or phone above the receipt
    if rng.random() < 0.6:
        x0 = rng.uniform(0.1, 0.9)
        band = np.exp(-(((xs + 0.3 * ys) - x0) ** 2) / 0.02)
        shade = shade * (1 - 0.22 * band)
    a = np.asarray(img.convert("RGB")).astype(np.float32) * shade[:, :, None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def place_on_table(rec, rng, turn_deg, persp, frame_scale=1.35):
    w, h = rec.size
    fw, fh = int(w * frame_scale), int(h * (frame_scale - 0.15))
    bg = table_background(fw, fh, rng)
    # paper colour: not pure white in a photo
    paper = np.asarray(rec.convert("RGB")).astype(np.float32)
    tint = np.array([rng.uniform(232, 246), rng.uniform(228, 242), rng.uniform(215, 235)]) / 255
    paper = paper * tint[None, None, :]
    rec = Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8))
    rec = rec.rotate(turn_deg, resample=Image.BICUBIC, expand=True, fillcolor=(0, 0, 0))
    mask = Image.new("L", (w, h), 255).rotate(turn_deg, resample=Image.BICUBIC, expand=True, fillcolor=0)
    ox, oy = (fw - rec.size[0]) // 2 + int(rng.integers(-20, 21)), (fh - rec.size[1]) // 2 + int(rng.integers(-20, 21))
    bg.paste(rec, (ox, oy), mask)
    # perspective: pull the corners in a little
    j = lambda: rng.uniform(0, persp)
    src = [(0, 0), (fw, 0), (fw, fh), (0, fh)]
    dst = [(fw * j(), fh * j()), (fw * (1 - j()), fh * j()), (fw * (1 - j()), fh * (1 - j())), (fw * j(), fh * (1 - j()))]
    return bg.transform((fw, fh), Image.PERSPECTIVE, find_coeffs(src, dst), Image.BICUBIC, fillcolor=(40, 30, 20))


def crumple(rec, rng):
    w, h = rec.size
    a = np.asarray(rec.convert("RGB")).astype(np.float32)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    amp, per = rng.uniform(2.5, 4.5), rng.uniform(140, 220)
    dx = amp * np.sin(ys / per * 2 * np.pi + rng.uniform(0, 6))
    dy = 1.5 * np.sin(xs / (per * 0.8) * 2 * np.pi)
    sx = np.clip(xs + dx, 0, w - 1).astype(np.int32)
    sy = np.clip(ys + dy, 0, h - 1).astype(np.int32)
    warped = a[sy, sx]
    # crease shading: a few diagonal light/dark streaks
    shade = np.ones((h, w), np.float32)
    for _ in range(4):
        x0, ang = rng.uniform(0, w), rng.uniform(-0.6, 0.6)
        dist = np.abs((xs - x0) - ang * (ys - h / 2))
        shade -= 0.12 * np.exp(-dist / 10)
        shade += 0.05 * np.exp(-np.abs(dist - 14) / 8)
    warped *= shade[:, :, None]
    return Image.fromarray(np.clip(warped, 0, 255).astype(np.uint8))


def dot_matrix(rec, rng):
    a = np.asarray(rec.convert("L")).astype(np.float32) / 255
    h, w = a.shape
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    sp = rng.uniform(3.6, 4.4)
    # distance to the nearest dot centre on a square grid
    dx = (xs % sp) - sp / 2
    dy = (ys % sp) - sp / 2
    dot = (dx * dx + dy * dy) <= (sp * 0.42) ** 2
    ink = (1 - a) * dot
    # dead print-head elements leave thin vertical white streaks
    for _ in range(int(rng.integers(2, 5))):
        x0 = int(rng.uniform(0.05, 0.95) * w)
        ink[:, x0 : x0 + int(rng.integers(2, 5))] = 0
    # uneven heat: some rows print lighter
    ink *= (0.75 + 0.25 * np.sin(ys / rng.uniform(60, 120)))
    out = 1 - np.clip(ink, 0, 1)
    paper = np.array([250, 246, 236], np.float32)
    rgb = out[:, :, None] * paper[None, None, :]
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.9))


def make(variant, rec, rng):
    if variant == "scan":
        return noise(rec.convert("RGB"), rng, 4), 92
    if variant == "photo":
        img = place_on_table(rec, rng, rng.uniform(-4, 4), 0.045)
        img = lighting(img, rng, 0.35)
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.8, 1.3)))
        img = noise(img, rng, 6)
        scale = 1700 / max(img.size)
        return img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), 72
    if variant == "faded":
        a = np.asarray(rec.convert("L")).astype(np.float32) / 255
        h, w = a.shape
        fade = np.linspace(rng.uniform(0.35, 0.5), rng.uniform(0.6, 0.75), h)[:, None]
        ink = 1 - (1 - a) * (1 - fade)  # lighter print, more so towards one end
        paper = np.array([248, 240, 214], np.float32)
        rgb = ink[:, :, None] * paper[None, None, :]
        img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
        return noise(img, rng, 5), 80
    if variant == "lowres":
        w, h = rec.size
        s = rng.uniform(310, 360) / w
        return noise(rec.convert("RGB"), rng, 3).resize((int(w * s), int(h * s)), Image.BILINEAR), 60
    if variant == "sideways":
        img = place_on_table(rec, rng, rng.uniform(-2, 2), 0.02, 1.25)
        img = lighting(img, rng, 0.2).filter(ImageFilter.GaussianBlur(0.6))
        img = img.rotate(90 if rng.random() < 0.5 else 270, expand=True)
        scale = 1600 / max(img.size)
        return img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), 78
    if variant == "crumpled":
        img = crumple(rec, rng)
        img = place_on_table(img, rng, rng.uniform(-2.5, 2.5), 0.025, 1.2)
        img = lighting(img, rng, 0.25).filter(ImageFilter.GaussianBlur(0.7))
        scale = 1600 / max(img.size)
        return img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), 75
    if variant == "thermal":
        img = place_on_table(dot_matrix(rec, rng), rng, rng.uniform(-1.5, 1.5), 0.02, 1.15)
        img = lighting(img, rng, 0.2)
        scale = 1600 / max(img.size)
        return noise(img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), rng, 4), 80
    if variant == "dim":
        img = place_on_table(rec, rng, rng.uniform(-3, 3), 0.04)
        img = lighting(img, rng, 0.45)
        a = np.asarray(img).astype(np.float32) * rng.uniform(0.42, 0.55) + 8
        img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
        k = [0] * 10 + [1] * 5 + [0] * 10  # 5x5 horizontal motion blur
        img = img.filter(ImageFilter.Kernel((5, 5), k, scale=5)).filter(ImageFilter.GaussianBlur(0.6))
        img = noise(img, rng, 11)
        scale = 1600 / max(img.size)
        return img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), 62
    if variant == "angled":
        turn = rng.uniform(7, 10) * (1 if rng.random() < 0.5 else -1)
        img = place_on_table(rec, rng, turn, 0.09, 1.45)
        img = lighting(img, rng, 0.3).filter(ImageFilter.GaussianBlur(0.9))
        img = noise(img, rng, 6)
        scale = 1700 / max(img.size)
        return img.resize((int(img.size[0] * scale), int(img.size[1] * scale)), Image.BICUBIC), 72
    raise ValueError(variant)


def main():
    bench = sys.argv[1]
    only = sys.argv[2].split(",") if len(sys.argv) > 2 else VARIANTS
    out = os.path.join(bench, "img")
    os.makedirs(out, exist_ok=True)
    n = 0
    for name in sorted(os.listdir(os.path.join(bench, "clean"))):
        if not name.endswith(".png"):
            continue
        rid = name[:-4]
        rec = Image.open(os.path.join(bench, "clean", name)).convert("RGB")
        for v in only:
            img, q = make(v, rec, rng_for(f"{rid}:{v}"))
            img.convert("RGB").save(os.path.join(out, f"{rid}__{v}.jpg"), quality=q)
            n += 1
    print(f"wrote {n} images to {out}")


if __name__ == "__main__":
    main()
