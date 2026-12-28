"""Draws a tuft of meadow grass: tapered, bent blades with lit edges, dry tips and a few seed heads."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assetlib as A  # noqa: E402

W, H, K = 768, 320, 3
rng = np.random.default_rng(11)
colour = np.zeros((H * K, W * K, 3), np.float32) + (92, 98, 44)
cover = Image.new('L', (W * K, H * K), 0)
layer = Image.fromarray(colour.astype(np.uint8))
draw, mask = ImageDraw.Draw(layer), ImageDraw.Draw(cover)


def blade(x, height, lean, width, base, tip, seed=False):
    # roots at uneven depth, so the tuft never ends in a straight line on the ground
    root = rng.uniform(0, 1) ** 1.3 * 74 * (1 - .4 * abs(x - W / 2) / (W / 2)) + 6
    p0 = np.array((x, H - root))
    height = max(height, root + 46)
    p2 = np.array((x + lean, H - height))
    p1 = np.array((x + lean * 0.12, H - height * rng.uniform(.62, .86)))
    if abs(lean) > height * .55:
        p2[1] += height * .22                       # long blades bow over
    t = np.linspace(0, 1, 26)[:, None]
    c = (1 - t) ** 2 * p0 + 2 * t * (1 - t) * p1 + t ** 2 * p2
    d = np.gradient(c, axis=0)
    n = np.stack((-d[:, 1], d[:, 0]), 1) / (np.linalg.norm(d, axis=1, keepdims=True) + 1e-6)
    w = width * np.clip(1.15 - t ** 1.7, .1, 1) * np.clip(.35 + t * 5, 0, 1)
    left, right = (c + n * w) * K, (c - n * w) * K
    mid = c * K
    for i in range(25):
        u = i / 24
        col = base * (1 - u) + tip * u
        for a, b, light in ((left, mid, 1.1), (mid, right, .84)):
            quad = [tuple(a[i]), tuple(b[i]), tuple(b[i + 1]), tuple(a[i + 1])]
            draw.polygon(quad, fill=tuple(int(v) for v in np.clip(col * light, 0, 255)))
            mask.polygon(quad, fill=255)
    if seed:
        for i in range(17, 26):
            s = rng.uniform(1.6, 2.8) * K
            x0, y0 = mid[i] + rng.normal(0, 1.2 * K, 2)
            draw.ellipse((x0 - s, y0 - s * 1.7, x0 + s, y0 + s * 1.7), fill=(158, 138, 88))
            mask.ellipse((x0 - s, y0 - s * 1.7, x0 + s, y0 + s * 1.7), fill=255)


N = 150
for i in range(N):
    depth = i / N                                   # back rows first: taller and darker
    x = np.clip(rng.normal(W / 2, W * .24), 22, W - 22)
    edge = 1 - (abs(x - W / 2) / (W / 2)) ** 2 * .55
    height = rng.uniform(.38, 1.0) * (1.05 - .45 * depth) * edge * H * .93
    lean = np.clip(rng.normal(0, .3) * height, 16 - x, W - 16 - x)
    dry = rng.random() < .2
    base = np.array((84, 88, 40)) * rng.uniform(.8, 1.15) * (.8 + .26 * depth)
    tip = (np.array((160, 146, 84)) if dry else np.array((112, 128, 50))) * rng.uniform(.8, 1.18) * (.8 + .26 * depth)
    blade(x, height, lean, rng.uniform(1.7, 3.6), base.astype(np.float32), tip.astype(np.float32), seed=dry and rng.random() < .35)

alpha = np.asarray(cover.resize((W, H), Image.LANCZOS)).astype(np.float32)
# spread the blade colours under the clear area so no fringe shows at the edges
rgb, m = np.asarray(layer).astype(np.float32), (np.asarray(cover) > 0).astype(np.float32)
blur = lambda a: np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(9)), np.float32)
soft, weight = np.stack([blur(rgb[..., i] * m) for i in range(3)], -1), blur(m * 255)[..., None] / 255
filled = np.where(m[..., None] > 0, rgb, np.where(weight > .02, soft / np.maximum(weight, .02), (92, 98, 44)))
small = np.asarray(Image.fromarray(np.clip(filled, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS))
out = Image.fromarray(np.dstack((small, np.clip(alpha, 1, 255).astype(np.uint8))), 'RGBA').resize((768, 320))
A.save_webp(out, A.OUT / 'env' / 'tuft.webp', 86)
print(out.size, (A.OUT / 'env' / 'tuft.webp').stat().st_size)
