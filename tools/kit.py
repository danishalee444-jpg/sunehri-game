"""The shared material kit: every character, horse and piece of gear samples from these layers.

Writes www/assets/kit/{color,mask,surf}.webp (grids of 512px layers) and kit.json.
surf = (normal x, normal y, roughness). Image rows are +v, so meshes store v flipped.
Run: python -I tools/kit.py
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assetlib as A  # noqa: E402
import mh  # noqa: E402
from glb import Glb  # noqa: E402

N = 512
COLS = 8
OUT = A.OUT / 'kit'
HORSE = Path('/home/user/ext/gallop-3d-horse/assets/bay-horse.glb')

LAYERS = ['face_young', 'face_mid', 'face_old', 'face_female', 'skin', 'eye', 'brow', 'lash',
          'hair_short', 'hair_long', 'hair_curly', 'beard_full', 'beard_scruffy', 'moustache',
          'chain', 'wool', 'linen', 'leather', 'fur', 'steel', 'gold', 'wood', 'shield', 'trim', 'blanket',
          'coat', 'mane', 'hoof', 'hide', 'horse_eye', 'sheep', 'flat',
          'face_brown', 'face_brown_young', 'face_scar', 'face_brown_old', 'face_brown_female', 'splat']
L = {name: i for i, name in enumerate(LAYERS)}


# ---------------------------------------------------------------- tileable noise
def noise(freq, seed, n=N):
    """Periodic value noise in [0, 1] with `freq` cells across the tile."""
    fx, fy = (freq, freq) if np.isscalar(freq) else freq
    g = np.random.default_rng(seed).random((fy, fx))
    y, x = np.arange(n) * fy / n, np.arange(n) * fx / n
    x0, y0 = x.astype(int), y.astype(int)
    tx, ty = x - x0, y - y0
    tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
    a = g[np.ix_(y0 % fy, x0 % fx)]
    b = g[np.ix_(y0 % fy, (x0 + 1) % fx)]
    c = g[np.ix_((y0 + 1) % fy, x0 % fx)]
    d = g[np.ix_((y0 + 1) % fy, (x0 + 1) % fx)]
    return (a * (1 - tx) + b * tx) * (1 - ty[:, None]) + (c * (1 - tx) + d * tx) * ty[:, None]


def fbm(freq, seed, octaves=4):
    total, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        f = (freq * 2 ** o,) * 2 if np.isscalar(freq) else (freq[0] * 2 ** o, freq[1] * 2 ** o)
        total = total + noise(f, seed + o * 17) * amp
        norm += amp
        amp *= 0.55
    return total / norm


def cells(count, seed):
    """Periodic Voronoi: -> (distance to nearest, distance to second nearest) in pixels."""
    pts = np.random.default_rng(seed).random((count, 2)) * N
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    d1 = np.full((N, N), 1e9)
    d2 = np.full((N, N), 1e9)
    for px, py in pts:
        dx = np.abs(xx - px)
        dy = np.abs(yy - py)
        d = np.hypot(np.minimum(dx, N - dx), np.minimum(dy, N - dy))
        new1 = np.minimum(d1, d)
        d2 = np.where(d < d1, d1, np.minimum(d2, d))
        d1 = new1
    return d1, d2


def normals(height, strength):
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.dstack([-gx, -gy, np.ones_like(height)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def mix(a, b, t):
    return np.asarray(a, float) * (1 - t[..., None]) + np.asarray(b, float) * t[..., None]


def layer(color, height=None, strength=1.0, rough=0.8, mask=None, normal=None):
    color = np.clip(color, 0, 255)
    if color.ndim == 1:
        color = np.ones((N, N, 3)) * color
    if normal is None:
        normal = normals(height if height is not None else np.zeros((N, N)), strength)
    rough = np.clip(np.ones((N, N)) * rough, 0.04, 1)
    surf = np.dstack([normal[..., 0] * 127.5 + 127.5, normal[..., 1] * 127.5 + 127.5, rough * 255])
    mask = np.full((N, N), 255.0) if mask is None else mask
    return color, mask, surf


# ---------------------------------------------------------------- cloth, metal, wood
def chain():
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    cols, rows = 16, 22
    cw, rh = N / cols, N / rows
    height = np.zeros((N, N))
    for r in range(rows):
        for c in range(cols):
            cx = (c + 0.5 * (r % 2)) * cw
            cy = (r + 0.5) * rh
            dx = (xx - cx + N / 2) % N - N / 2
            dy = (yy - cy + N / 2) % N - N / 2
            d = np.hypot(dx / 1.0, dy / 0.86)
            tube = 5.4
            ring = np.sqrt(np.clip(tube ** 2 - (d - cw * 0.49) ** 2, 0, None))
            tilt = 1 + (dy / rh) * (0.55 if r % 2 else -0.55)    # alternate rows lean the other way
            height = np.maximum(height, ring * tilt)
    on = np.clip(height / 2.0, 0, 1)
    wear = fbm(5, 3)
    steel = mix((96, 96, 100), (188, 190, 196), np.clip(height / 6 + (wear - 0.5) * 0.7, 0, 1))
    rust = np.clip((fbm(7, 11) - 0.62) * 4, 0, 1)
    steel = steel * (1 - rust[..., None] * 0.5) + np.array((110, 70, 42)) * rust[..., None] * 0.5
    color = np.array((74, 70, 68)) * (1 - on[..., None]) + steel * on[..., None]
    return layer(color, height, 0.42, 0.34 + (1 - on) * 0.5 + rust * 0.3)


def weave(seed, threads, tone, contrast, strength, twill=False):
    yy, xx = np.mgrid[0:N, 0:N]
    s = N / threads
    u, v = xx / s, yy / s
    over = ((np.floor(u) + np.floor(v) * (1 if not twill else 1)) % (4 if twill else 2)) < (2 if twill else 1)
    warp = np.abs(np.sin(np.pi * u)) ** 0.5
    weft = np.abs(np.sin(np.pi * v)) ** 0.5
    height = np.where(over, warp, weft) * 2.0 + fbm(64, seed) * 1.2 + noise((threads, 6), seed + 1) * 0.6 + noise((6, threads), seed + 2) * 0.6
    slub = noise((threads, 8), seed + 3) * 0.5 + noise((8, threads), seed + 4) * 0.5
    shade = 1 + (height / height.max() - 0.55) * contrast + (slub - 0.5) * 0.22 + (fbm(4, seed + 5) - 0.5) * 0.3
    color = np.asarray(tone, float) * shade[..., None]
    return layer(color, height, strength, 0.93)


def leather():
    d1, d2 = cells(420, 5)
    crease = np.clip(1 - (d2 - d1) / 3.0, 0, 1)
    fine1, fine2 = cells(2600, 6)
    pore = np.clip(1 - (fine2 - fine1) / 1.6, 0, 1)
    wear = fbm(4, 7)
    scuff = np.clip((fbm(9, 8) - 0.6) * 3, 0, 1)
    color = mix((86, 56, 34), (134, 94, 60), np.clip((wear - 0.3) * 1.8, 0, 1))
    color *= (1 - crease * 0.18 - pore * 0.08)[..., None]
    color += scuff[..., None] * np.array((38, 30, 20))
    height = -crease * 1.1 - pore * 0.5 + fbm(24, 9) * 1.4
    return layer(color, height, 0.55, 0.55 + crease * 0.3 + scuff * 0.2)


def steel():
    streak = noise((192, 6), 21) * 0.5 + noise((384, 12), 22) * 0.5
    blotch = fbm(5, 23)
    rng = np.random.default_rng(24)
    scratch = np.zeros((N, N))
    yy, xx = np.mgrid[0:N, 0:N]
    for _ in range(90):
        x0, y0 = rng.random(2) * N
        a, length = rng.random() * np.pi, 10 + rng.random() * 70
        t = np.linspace(0, length, int(length * 2))
        scratch[(y0 + np.sin(a) * t).astype(int) % N, (x0 + np.cos(a) * t).astype(int) % N] = 0.4 + rng.random() * 0.6
    dark = np.clip((blotch - 0.55) * 3, 0, 1)
    color = mix((168, 172, 178), (96, 92, 88), dark) * (0.9 + streak * 0.2)[..., None] + scratch[..., None] * 45
    height = streak * 0.6 - scratch * 0.8 + blotch * 1.5 - cells(60, 25)[0] * 0.02
    return layer(color, height, 0.5, 0.27 + dark * 0.35 + streak * 0.08 - scratch * 0.1)


def gold():
    d1, d2 = cells(380, 31)
    dimple = np.clip(d1 / 14, 0, 1)
    tarnish = np.clip((fbm(6, 32) - 0.5) * 3, 0, 1)
    color = mix((226, 178, 78), (128, 92, 40), tarnish * 0.8) * (0.9 + dimple * 0.18)[..., None]
    return layer(color, dimple * 2.0 + fbm(32, 33) * 0.6, 0.55, 0.28 + tarnish * 0.3)


def wood():
    yy, xx = np.mgrid[0:N, 0:N]
    planks = 6
    pw = N / planks
    idx = (xx // pw).astype(int)
    rng = np.random.default_rng(41)
    tone = rng.random(planks)[idx]
    warp = fbm((6, 3), 42) * 40 + fbm((24, 6), 43) * 8
    grain = np.sin((xx + warp + idx * 71) * 0.34) * 0.5 + 0.5
    grain = grain ** 3 * 0.6 + noise((256, 12), 44) * 0.4
    gap = np.clip(1 - np.minimum(xx % pw, pw - (xx % pw)) / 2.2, 0, 1)
    color = mix((96, 66, 40), (152, 112, 72), tone) * (1 - grain * 0.34 - gap * 0.65)[..., None]
    return layer(color, -grain * 1.4 - gap * 4, 0.6, 0.78)


def fur():
    rng = np.random.default_rng(51)
    shade = np.zeros((N, N))
    height = np.zeros((N, N))
    for k in range(9000):
        x0, y0 = rng.random(2) * N
        length = 14 + rng.random() * 28
        lean = (rng.random() - 0.5) * 0.7
        t = np.linspace(0, 1, int(length * 1.4))
        xs = (x0 + lean * t * length + np.sin(t * 3 + k) * 1.5).astype(int) % N
        ys = (y0 + t * length).astype(int) % N
        tone = 0.45 + rng.random() * 0.55
        for dx in (0, 1):
            shade[ys, (xs + dx) % N] = tone * (0.55 + 0.45 * t)
            height[ys, (xs + dx) % N] = (k / 9000) * 3 + t * 2
    shade = shade * (0.75 + fbm(5, 52) * 0.5)
    color = mix((60, 46, 34), (214, 190, 160), np.clip(shade, 0, 1))
    return layer(color, height, 0.45, 0.92)


def shield_paint():
    """Planked board with worn paint: the light quarters take the team colour."""
    base, _, _ = wood()
    yy, xx = np.mgrid[0:N, 0:N] - N / 2
    r = np.hypot(xx, yy) / (N / 2)
    ang = np.arctan2(yy, xx)
    quarter = (np.floor((ang + np.pi + fbm(6, 61) * 0.06) / (np.pi / 4)) % 2)
    paint = mix((236, 232, 222), (92, 88, 84), quarter)
    paint[np.abs(r - 0.34) < 0.035] = (60, 52, 40)
    paint[np.abs(r - 0.86) < 0.045] = (60, 52, 40)
    worn = np.clip((fbm(14, 62) - 0.58) * 6 + (r - 0.86) * 2, 0, 1)
    grain = base.mean(2) / max(base.mean(), 1)
    color = paint * (0.75 + 0.25 * grain)[..., None] * (1 - worn[..., None]) + base * worn[..., None]
    height = base.mean(2) / 40 - worn * 1.2 + fbm(48, 63)
    return layer(color, height, 0.5, 0.62 + worn * 0.2)


def trim():
    """Embroidered band: gold interlace on dark cloth."""
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    u, v = xx / N * 4, yy / N * 4
    a = np.abs(((v + 0.45 * np.sin(u * np.pi * 2)) % 1) - 0.5)
    b = np.abs(((v - 0.45 * np.sin(u * np.pi * 2)) % 1) - 0.5)
    line = np.clip(1 - (np.minimum(a, b) - 0.09) / 0.03, 0, 1)
    ground, _, _ = weave(71, 96, (120, 26, 30), 0.3, 0.5)
    stitch = 0.75 + 0.25 * np.abs(np.sin((xx + yy) * 0.7))
    color = ground * (1 - line[..., None]) + np.array((214, 168, 74)) * stitch[..., None] * line[..., None]
    return layer(color, line * 3 + fbm(96, 72), 0.6, 0.75 - line * 0.35)


def blanket():
    base, _, surf = weave(81, 80, (200, 196, 188), 0.5, 1.1, twill=True)
    yy, xx = np.mgrid[0:N, 0:N]
    stripe = ((xx % 128) < 14) | ((yy % 128) < 14)
    thin = ((xx % 64) < 4) | ((yy % 64) < 4)
    color = base * np.where(stripe, 0.66, 1.0)[..., None] * np.where(thin, 0.86, 1.0)[..., None]
    return color, np.full((N, N), 255.0), surf


# ---------------------------------------------------------------- skin, eyes, hair (MakeHuman CC0)
def head_box():
    """UV rectangle of the head on the MakeHuman skin layout (u0, v0, u1, v1), v up."""
    verts, quads, quv, vt = mh.base()
    names, _, W = mh.rig()
    head = W[:, names.index('head')] > 0.5
    pick = head[quads].all(1)
    uv = vt[quv[pick]].reshape(-1, 2)
    uv = uv[uv[:, 0] > 0.55]
    lo, hi = uv.min(0) - 0.004, uv.max(0) + 0.004
    return float(lo[0]), float(lo[1]), float(min(hi[0], 1)), float(min(hi[1], 1))


def skin_image(name):
    return Image.open(mh.PACK / 'assets' / f'skin-{name}.jpg').convert('RGB')


def skin_layer(img, tint, rough, pores):
    img = img.resize((N, N), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.6, percent=70, threshold=1))
    a = np.asarray(img).astype(float)
    grey = a.mean(2)
    detail = grey - np.asarray(Image.fromarray(grey.astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))).astype(float)
    a = (a - 128) * 1.08 + 128
    a *= np.asarray(tint, float)
    a *= (0.95 + fbm(40, 91) * 0.1)[..., None]
    a[..., 0] *= 0.985 + fbm(12, 92) * 0.05
    return layer(a, detail * 0.08 + fbm(128, 93) * pores, 0.5, rough - np.clip(detail / 60, -0.1, 0.1))


# The head crop is mostly scalp; this smooth remap hands most of the texels to the face itself.
_KNOTS = dict(u=((0, .40, .84, 1), (0, .17, .87, 1)), v=((0, .29, .52, 1), (0, .13, .75, 1)))


def _curve(axis):
    from scipy.interpolate import PchipInterpolator
    return PchipInterpolator(*_KNOTS[axis])


def face_uv(t):
    """Head-crop coordinates (x crown to chin, y across) -> texture coordinates of a face layer."""
    return np.c_[_curve('u')(np.clip(t[:, 0], 0, 1)), _curve('v')(np.clip(t[:, 1], 0, 1))]


EYES, MOUTH, MID = 0.547, 0.75, 0.406       # along x and the centre line along y, in the crop


def male_marks(a, X, Y, stubble):
    """Beard shadow, darker eye sockets and lids, calmer lips."""
    d = np.abs(Y - MID)
    soft = lambda v: v * v * (3 - 2 * v)
    cheek = .705 - .10 * np.clip((d - .05) / .09, 0, 1) ** 1.6                    # the beard line climbs from mouth to ear
    wob = np.asarray(Image.fromarray((fbm(20, 77) * 255).astype(np.uint8)).resize(X.shape, Image.BICUBIC)).astype(float) / 255 - .5
    jaw = soft(np.clip((X - cheek + wob * .02) / .045, 0, 1)) * soft(np.clip((.875 - X + wob * .03) / .07, 0, 1)) * soft(np.clip((.165 - d) / .05, 0, 1))
    lips = np.exp(-(((X - MOUTH) / .017) ** 2 + ((Y - MID) / .034) ** 2) ** 2)
    n = a.shape[0]
    rng = np.random.default_rng(11)
    hairs = (rng.random((n, n)) > 0.66) * rng.uniform(.5, 1, (n, n))
    k = np.clip(jaw - lips * 1.3, 0, 1) * stubble
    a = a * (1 - k * (0.13 + 0.36 * hairs))[..., None] + np.array((34, 28, 28)) * (k * (0.05 + 0.10 * hairs))[..., None]
    sock = sum(np.exp(-(((X - EYES + .004) / .026) ** 2 + ((Y - y) / .030) ** 2)) for y in (.361, .451))
    a = a * (1 - np.clip(sock, 0, 1)[..., None] * np.array((.13, .18, .18)))
    grey = a.mean(2, keepdims=True)
    return a * (1 - lips[..., None] * .42) + (grey * np.array((1.03, .84, .78))) * lips[..., None] * .42


def battle_worn(a, X, Y):
    """An old blade scar over the eye, a cut cheek, dirt in the pores and dried blood running down."""
    n = a.shape[0]
    big = lambda f: np.asarray(Image.fromarray((np.clip(f, 0, 1) * 255).astype(np.uint8)).resize((n, n), Image.BICUBIC)).astype(float) / 255
    dirt = big(fbm(24, 301) * 1.7 - .72)[..., None]
    a = a * (1 - dirt * .42) + np.array((64, 48, 36)) * dirt * .3
    path = .449 + (X - .5) * .16 + .0015 * np.sin(X * 60)
    scar = np.exp(-((Y - path) / .0042) ** 2) * np.clip((X - .485) / .02, 0, 1) * np.clip((.69 - X) / .02, 0, 1)
    edge = np.exp(-((Y - path - .006) / .003) ** 2) * (scar > .02)
    cut = np.exp(-((X - .66 + (Y - .345) * .7) / .0035) ** 2) * np.clip((.022 - np.abs(Y - .345)) / .006, 0, 1)
    a = a * (1 - scar[..., None] * .7) + np.array((196, 118, 104)) * scar[..., None] * .7
    a = a * (1 - edge[..., None] * .3)
    a = a * (1 - cut[..., None] * .8) + np.array((110, 18, 14)) * cut[..., None] * .8
    rng = np.random.default_rng(5)
    run = np.zeros((n, n))
    for _ in range(4):
        y0, x0, L_, w = rng.normal(.375, .03), rng.uniform(.44, .5), rng.uniform(.05, .2), rng.uniform(.0014, .0034)
        run = np.maximum(run, np.exp(-((Y - y0 - .0022 * np.sin(X * 47 + y0 * 99) - (X - x0) * rng.normal(0, .12)) / w) ** 2) * (X > x0) * np.clip((x0 + L_ - X) / .02, 0, 1))
    run = np.clip(run * (0.6 + big(fbm(48, 302)) * .7), 0, 1)[..., None]
    return a * (1 - run * .78) + np.array((82, 10, 8)) * run * .78


def face(parts, tint, rough=0.52, pores=1.2, stubble=0.0, worn=False, male=True, level=None):
    """A head texture: one MakeHuman skin or several mixed (they share one layout), marked and remapped."""
    from scipy.ndimage import map_coordinates
    parts = parts if isinstance(parts, dict) else {parts: 1.0}
    u0, v0, u1, v1 = head_box()
    M, total = 1024, 0
    for name, w in parts.items():
        img = skin_image(name)
        W, H = img.size
        crop = img.crop((int(u0 * W), int((1 - v1) * H), int(u1 * W), int((1 - v0) * H))).resize((M, M), Image.LANCZOS)
        a = np.asarray(crop).astype(float)
        total = total + w * a * (level / a.mean() if level else 1)
    a = total / sum(parts.values())
    if level:                                   # the mixed skins come out too orange
        a = a * .74 + a.mean(2, keepdims=True) * np.array((1.06, .97, .90)) * .26
    X, Y = np.meshgrid((np.arange(M) + .5) / M, (np.arange(M) + .5) / M)
    if male:
        a = male_marks(a, X, Y, stubble)
    if worn:
        a = battle_worn(a, X, Y)
    t = np.linspace(0, 1, 4097)                 # sample the crop at the inverse of the remap
    inv = [np.interp((np.arange(N * 2) + .5) / (N * 2), _curve(k)(t), t) * M - .5 for k in 'uv']
    gy, gx = np.meshgrid(inv[1], inv[0], indexing='ij')
    big = np.dstack([map_coordinates(a[..., c], [gy, gx], order=1, mode='nearest') for c in range(3)])
    return skin_layer(Image.fromarray(np.clip(big, 0, 255).astype(np.uint8)), tint, rough, pores)


def strands(key, gain=1.7, level=170):
    """Hair-like proxy texture: neutral grey strands (tinted per vertex) and a boosted alpha."""
    path = mh.PACK / 'assets' / mh.manifest()[key]['tex']
    a = np.asarray(Image.open(path).convert('RGBA').resize((N, N), Image.LANCZOS)).astype(float)
    grey, alpha = a[..., :3].mean(2), a[..., 3]
    solid = alpha > 40
    grey = np.clip(grey * (level / max(grey[solid].mean(), 1)), 0, 255)
    grey[~solid] = level * 0.75       # no dark fringe in the mip chain
    return layer(np.dstack([grey] * 3), grey / 60, 0.5, 0.5, mask=np.clip(alpha * gain, 0, 255))


def splat():
    """Blood coverage field: a texel turns red once the wound level passes its value. Big blots, spray and runs."""
    n = N
    rng = np.random.default_rng(21)
    f = np.zeros((n, n))
    Y, X = np.mgrid[0:n, 0:n].astype(float)
    def dot(x, y, r, h, sy=1.0):
        dx, dy = np.abs(X - x), np.abs(Y - y)
        dx, dy = np.minimum(dx, n - dx), np.minimum(dy, n - dy) / sy
        np.maximum(f, h * np.clip(1.25 - (dx * dx + dy * dy) / (r * r), 0, 1), out=f)
    for _ in range(16):
        x, y, h = rng.uniform(0, n), rng.uniform(0, n), rng.uniform(.55, 1)
        for _ in range(9): dot(x + rng.normal(0, 20), y + rng.normal(0, 20), rng.uniform(9, 30), h * rng.uniform(.8, 1))
        for _ in range(26): dot(x + rng.normal(0, 62), y + rng.normal(0, 62), rng.uniform(1.5, 6), h * rng.uniform(.6, 1))
        for _ in range(3): dot(x + rng.normal(0, 16), y + rng.uniform(30, 70), rng.uniform(2.5, 4.5), h * .9, rng.uniform(9, 16))
    f = np.clip(f * .8 + fbm(28, 401) * .32 - .06, 0, 1) * 255
    grime = fbm(12, 402) * 255
    return layer(np.dstack([f, grime, fbm(60, 403) * 255]), None, 0, 0.5)


def eye():
    img = Image.open(mh.PACK / 'assets' / 'eye-brown.jpg').convert('RGB').resize((N, N), Image.LANCZOS)
    return layer(np.asarray(img).astype(float) * 0.86, None, 1, 0.12)


# ---------------------------------------------------------------- horse (vinish.dev, CC BY 4.0)
def horse_layers():
    images = Glb(HORSE).images()

    def rgb(name):
        return np.asarray(images[name].convert('RGB').resize((N, N), Image.LANCZOS)).astype(float)

    def normal(name, gain=1.0):
        n = rgb(name) / 127.5 - 1
        n[..., 1] *= -1               # glTF maps are +y towards the top row
        n[..., :2] *= gain
        return n / np.linalg.norm(n, axis=2, keepdims=True)

    coat = rgb('fur') * (0.86 + fbm(64, 95) * 0.28)[..., None]
    return dict(coat=layer(coat, rough=0.62, normal=normal('fur_normal', 1.6)),
                mane=layer(rgb('hair'), rough=0.45, normal=normal('hair_normal')),
                hoof=layer(rgb('hoof'), rough=0.5, normal=normal('hoof_normal')),
                hide=layer(rgb('hide'), rough=0.75, normal=normal('hide_normal')),
                horse_eye=layer(rgb('eyeBrown'), rough=0.08))


def sheep():
    img = A.image('skeletal/animal_sheep_a.dds').convert('RGB').resize((N, N), Image.LANCZOS)
    a = np.asarray(img).astype(float)
    return layer(a, a.mean(2) / 30 + fbm(96, 97), 0.6, 0.95)


def build():
    made = dict(
        face_young=face('young_caucasian_male', (0.93, 0.86, 0.80), stubble=.45),
        face_mid=face('middleage_caucasian_male', (0.93, 0.85, 0.79), stubble=.9),
        face_old=face('old_caucasian_male', (0.88, 0.83, 0.80), 0.58, 1.8, stubble=.5),
        face_female=face('young_caucasian_female', (0.92, 0.83, 0.77), 0.5, 0.9, male=False),
        face_brown=face({'middleage_caucasian_male': .5, 'middleage_asian_male': .3, 'middleage_african_male': .35}, (0.95, 0.88, 0.82), 0.5, 1.4, stubble=.95, level=146),
        face_brown_young=face({'young_caucasian_male': .45, 'young_asian_male': .35, 'young_african_male': .3}, (0.95, 0.88, 0.82), stubble=.5, level=146),
        face_scar=face({'middleage_caucasian_male': .7, 'old_caucasian_male': .3}, (0.94, 0.86, 0.8), 0.52, 1.6, stubble=1.0, worn=True, level=140),
        face_brown_old=face({'old_caucasian_male': .55, 'old_african_male': .35, 'old_asian_male': .2}, (0.92, 0.85, 0.8), 0.58, 1.8, stubble=.6, level=142),
        face_brown_female=face({'young_caucasian_female': .5, 'young_asian_female': .3, 'young_african_female': .3}, (0.95, 0.88, 0.82), 0.5, 0.9, male=False, level=146),
        splat=splat(),
        skin=skin_layer(skin_image('middleage_caucasian_male'), (0.92, 0.84, 0.78), 0.55, 1.4),
        eye=eye(),
        brow=strands('eyebrows-eyebrow002', 1.9, 150),
        lash=strands('eyelashes-eyelashes01', 1.5, 90),
        hair_short=strands('hair-short02'),
        hair_long=strands('hair-long01', 1.5),
        hair_curly=strands('hair-short04'),
        beard_full=strands('clothes-rehmanpolanski_beard_viking', 2.0),
        beard_scruffy=strands('clothes-wdg_scruffy_beard', 1.6),
        moustache=strands('clothes-rehmanpolanski_moustache_viking', 2.0),
        chain=chain(),
        wool=weave(1, 72, (214, 208, 196), 0.55, 1.1, twill=True),
        linen=weave(2, 120, (216, 206, 186), 0.45, 0.8),
        leather=leather(), fur=fur(), steel=steel(), gold=gold(), wood=wood(),
        shield=shield_paint(), trim=trim(), blanket=blanket(),
        sheep=sheep(), flat=layer(np.array((200.0, 200.0, 200.0)), rough=0.6),
        **horse_layers())
    rows = (len(LAYERS) + COLS - 1) // COLS
    sheets = dict(color=Image.new('RGB', (COLS * N, rows * N)), mask=Image.new('L', (COLS * N, rows * N), 255),
                  surf=Image.new('RGB', (COLS * N, rows * N), (128, 128, 200)))
    for name, i in L.items():
        color, mask, surf = made[name]
        at = (i % COLS * N, i // COLS * N)
        sheets['color'].paste(Image.fromarray((np.clip(color, 0, 255) + 0.5).astype(np.uint8), 'RGB'), at)
        sheets['mask'].paste(Image.fromarray((mask + 0.5).astype(np.uint8), 'L'), at)
        sheets['surf'].paste(Image.fromarray((np.clip(surf, 0, 255) + 0.5).astype(np.uint8), 'RGB'), at)
    OUT.mkdir(parents=True, exist_ok=True)
    sheets['color'].save(OUT / 'color.webp', 'WEBP', quality=86, method=6)
    sheets['mask'].convert('RGB').save(OUT / 'mask.webp', 'WEBP', quality=90, method=6)
    sheets['surf'].save(OUT / 'surf.webp', 'WEBP', quality=88, method=6)
    (OUT / 'kit.json').write_text(json.dumps(dict(size=N, cols=COLS, layers=len(LAYERS), names=LAYERS)))
    for f in sorted(OUT.iterdir()):
        print(f.name, f.stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    build()
