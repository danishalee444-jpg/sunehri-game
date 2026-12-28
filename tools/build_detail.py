"""One tileable map that ages every building: R grit, G broad stains, B vertical streaks."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit  # noqa: E402
import assetlib as A  # noqa: E402

n = kit.N
grit = kit.fbm(48, 901, 4)
rng = np.random.default_rng(9)
speck = Image.fromarray((rng.random((n, n)) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))
grit = np.clip(.5 + (grit - .5) * 2.2 + (np.asarray(speck).astype(float) / 255 - .5) * .9, 0, 1)
stain = np.clip(.5 + (kit.fbm(5, 902, 5) - .5) * 2.4, 0, 1)
streak = np.clip(.5 + (kit.fbm((46, 2), 903, 3) - .5) * 2.6, 0, 1) * (.55 + .45 * kit.fbm(6, 904, 3))
img = Image.fromarray((np.dstack([grit, stain, np.clip(streak * 1.25, 0, 1)]) * 255).astype(np.uint8), 'RGB')
img.save(A.OUT / 'world' / 'tex' / 'detail.webp', 'WEBP', quality=88, method=6)
print(img.size, [round(float(np.asarray(img)[..., c].mean()), 1) for c in range(3)])
