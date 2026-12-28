"""War horses and sheep. Run: python -I tools/beasts.py [name ...]

Horse model and gaits: "Bay Horse" by vinish.dev (CC BY 4.0). Tack and death clip are made here.
Sheep: 0 A.D. (CC BY-SA 3.0).
"""
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gear  # noqa: E402
import geom  # noqa: E402
from bake import Piece, Rig, DaeRig, bake, FPS, HAIR  # noqa: E402
from glb import Glb  # noqa: E402
from kit import L  # noqa: E402
from units import dae, unit_scale  # noqa: E402

HORSE = Path('/home/user/ext/gallop-3d-horse/assets/bay-horse.glb')
SCALE = 2.25                 # metres -> game units (withers about 1.5 m in the world)
WORLD = 0.42 * SCALE         # metres of model -> metres in the game
ROYAL, NORSE = (134, 24, 28), (44, 62, 100)


@lru_cache(None)
def source():
    g = Glb(HORSE)
    prims = {p['material']: p for p in g.primitives()}
    ids = sorted(g.inverse_bind())
    names = [g.names[i] for i in ids]
    K = {g.names[i]: m for i, m in g.inverse_bind().items()}

    def dense(p):
        W = np.zeros((len(p['pos']), len(ids)))
        for k in range(4):
            np.add.at(W, (np.arange(len(W)), np.searchsorted(ids, p['joints'][:, k])), p['weights'][:, k])
        return W / W.sum(1, keepdims=True)

    return g, prims, names, K, {m: dense(p) for m, p in prims.items()}


# ---------------------------------------------------------------- animation
def turn(axis, angle, about):
    x, y, z = np.asarray(axis, float)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    m = np.eye(4)
    m[:3, :3] = np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * k @ k
    m[:3, 3] = about - m[:3, :3] @ about
    return m


def clip(name, seconds=None):
    """-> (frames of {joint: world}, duration)"""
    g = source()[0]
    ch = g.animation(name)
    T = max(c[2].max() for c in ch)
    dur = seconds or T
    n = max(2, int(round(dur * FPS)) + 1)
    frames = []
    for k in range(n):
        w = g.pose(ch, T * k / (n - 1))
        frames.append({g.names[i]: m for i, m in w.items()})
    return frames, dur


def death():
    """Knees give way, then the horse rolls onto its side."""
    base = clip('Idle')[0][0]
    g = source()[0]
    children = {}
    for child, parent in g.parent.items():
        children.setdefault(g.names[parent], []).append(g.names[child])

    def below(joint):
        out = [joint]
        for c in children.get(joint, []):
            out += below(c)
        return [j for j in out if j in base]

    frames = []
    n = int(1.5 * FPS) + 1
    for k in range(n):
        t = k / (n - 1)
        kneel = np.clip(t / 0.45, 0, 1)
        roll = np.clip((t - 0.25) / 0.6, 0, 1) ** 1.8
        settle = np.clip((t - 0.85) / 0.15, 0, 1)
        f = dict(base)
        for side in 'LR':
            for joint, angle in ((f'Front_Lower_{side}', 1.5), (f'Front_Cannon_{side}', -0.4),
                                 (f'Hind_Lower_{side}', -0.7), (f'Hind_Cannon_{side}', 0.9)):
                M = turn((1, 0, 0), angle * kneel * (0.75 if side == 'R' else 1), f[joint][:3, 3])
                for j in below(joint):
                    f[j] = M @ f[j]
        for joint, angle in (('Neck1', 0.55), ('Head', -0.3)):
            M = turn((1, 0, 0), angle * roll, f[joint][:3, 3])
            for j in below(joint):
                f[j] = M @ f[j]
        fall = turn((0, 0, 1), roll * np.radians(86), np.array((0.0, 0.0, 0.0)))
        drop = np.eye(4)
        drop[1, 3] = 0.33 * roll - 0.3 * kneel * (1 - roll) + 0.025 * np.sin(np.pi * settle)
        frames.append({j: drop @ fall @ m for j, m in f.items()})
    return frames, 1.5


@lru_cache(None)
def horse_rig_clips():
    # ground speed of each gait at game scale, measured from the hoof travel of the model
    out = {}
    for name, src, loop, speed in (('idle', 'Idle', True, 0), ('walk', 'Walk', True, 1.13), ('trot', 'Trot', True, 2.81),
                                   ('run', 'Gallop', True, 8.4)):
        frames, dur = clip(src)
        out[name] = (frames, dur, loop, {'speed': round(speed * WORLD, 2)} if speed else {})
    out['attack1'] = (*clip('Rear', 1.7), False, {})
    out['death1'] = (*death(), False, {})
    return out


# ---------------------------------------------------------------- coat, hair, hooves
def to_srgb(c):
    return np.clip(c, 0, 1) ** (1 / 2.2) * 255


def coat_colors(colors, variant):
    c = colors[:, :3].copy()
    if variant == 'bay':
        return to_srgb(c)
    lum = c @ (0.3, 0.55, 0.15)
    if variant == 'black':
        return to_srgb(np.repeat((lum * 0.3 + 0.004)[:, None], 3, 1) * (1.05, 0.98, 0.93))
    # grey-white: the dark points (muzzle, lower legs) stay smoky
    v = np.clip((lum - 0.008) / 0.05, 0, 1) ** 0.6
    return to_srgb((0.07 + 0.68 * v)[:, None] * np.array((1.0, 0.97, 0.91)))


def mesh_of(prim):
    return geom.Mesh(prim['pos'], prim['tri'], prim['uv'], prim['nrm'])


@lru_cache(None)
def coat_base(target=15000):
    """The coat at a working density, with weights and vertex colours carried along."""
    g, prims, names, K, W = source()
    p = prims['Coat']
    mesh = geom.Mesh(p['pos'], p['tri'], p['uv'])
    extra = np.hstack([W['Coat'], p['color'][:, :3]])
    m, e = geom.reduce(mesh, extra, target)
    return m, e[:, :len(names)], np.clip(e[:, len(names):], 0, 1)


def skinned(mesh, W, layer, tint, lods, metal=0.0, rough=1.0, flags=0, shade=True):
    names = source()[2]
    return Piece(mesh, L[layer], tint, metal, rough, flags, bones=names, weights=W, lods=lods, shade=shade)


def coat(variant):
    m, W, colors = coat_base()
    return skinned(m, W, 'coat', coat_colors(colors, variant), (8000, 2800, 800), rough=1.0)


@lru_cache(None)
def strands():
    """Each lock of mane and tail as (ring centres, ring radius, ring weights, ring v)."""
    g, prims, names, K, Wd = source()
    p, W = prims['Hair'], Wd['Hair']
    _, weld = np.unique(np.round(p['pos'], 4), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    par = np.arange(weld.max() + 1)

    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i

    for a, b, c in weld[p['tri']]:
        ra, rb, rc = find(a), find(b), find(c)
        par[rb] = ra
        par[rc] = ra
    root = np.array([find(i) for i in weld])
    out = []
    for r in np.unique(root):
        ids = np.where(root == r)[0]
        v = p['uv'][ids, 1]
        ring = np.round(v / v.max() * 12).astype(int)
        centres, radius, weights, vs = [], [], [], []
        for k in range(13):
            sel = ids[ring == k]
            if not len(sel):
                continue
            c = p['pos'][sel].mean(0)
            centres.append(c)
            radius.append(np.linalg.norm(p['pos'][sel] - c, axis=1).mean())
            weights.append(W[sel].mean(0))
            vs.append(p['uv'][sel, 1].mean())
        out.append((np.array(centres), np.array(radius), np.array(weights), np.array(vs)))
    return out


def hair(tint):
    """Mane and tail as flat ribbons; fewer and wider with distance."""
    pieces = []
    for level, (step, segments, widen) in enumerate(((1, 5, 1.15), (2, 3, 1.9), (5, 2, 3.2))):
        pos, uv, W, tri = [], [], [], []
        for n, (c, r, w, v) in enumerate(strands()[::step]):
            pick = np.round(np.linspace(0, len(c) - 1, segments + 1)).astype(int)
            base = len(pos)
            for i, k in enumerate(pick):
                t = c[min(k + 1, len(c) - 1)] - c[max(k - 1, 0)]
                d = np.cross(t, (1.0, 0, 0) if n % 2 else (0, 0, 1.0))
                d /= np.linalg.norm(d) + 1e-9
                half = d * (min(r[k], 0.009) * (1 - 0.6 * i / segments) + 0.0015) * widen
                pos += [c[k] - half, c[k] + half]
                uv += [(0.2, v[k]), (0.8, v[k])]
                W += [w[k], w[k]]
                if i:
                    a = base + 2 * i - 2
                    tri += [(a, a + 1, a + 3), (a, a + 3, a + 2)]
        lods = [0, 0, 0]
        lods[level] = None
        mesh = geom.Mesh(pos, tri, uv)
        pieces.append(skinned(mesh, np.array(W), 'mane', tint, tuple(lods), rough=1.1, shade=False))
    return pieces


def mane(tint):
    """Long locks falling from the crest to one side."""
    names = source()[2]
    m, W, _ = coat_base()
    rng = np.random.default_rng(11)
    crest = []
    for z in np.linspace(0.3, 1.08, 40):
        sel = (np.abs(m.pos[:, 2] - z) < 0.04) & (np.abs(m.pos[:, 0]) < 0.05) & (m.pos[:, 1] > 1.3)
        if sel.any():
            i = np.where(sel)[0][np.argmax(m.pos[sel, 1])]
            crest.append(i)
    pieces = []
    for level, (step, per, segments, widen) in enumerate(((1, 3, 5, 1.0), (2, 2, 3, 1.8), (4, 1, 2, 3.4))):
        pos, uv, weights, tri = [], [], [], []
        for i in crest[::step]:
            for n in range(per):
                side = -1.0 if (n + i) % 3 else 1.0          # most of it falls to the right
                root = m.pos[i] + (rng.random() * 0.02 - 0.005, -0.005, (rng.random() - 0.5) * 0.04)
                length = 0.24 + rng.random() * 0.2
                out = 0.07 + rng.random() * 0.05
                back = 0.04 + rng.random() * 0.1
                base = len(pos)
                for k in range(segments + 1):
                    t = k / segments
                    c = root + (side * out * np.sin(min(1, t * 1.6) * np.pi / 2), 0.02 * np.sin(t * np.pi) - length * t ** 1.7, -back * t)
                    half = np.array((0.0, 0.25, 1.0)) * (0.012 * (1 - 0.75 * t) + 0.002) * widen
                    pos += [c - half, c + half]
                    uv += [(0.15 + n * 0.2, t * 3), (0.45 + n * 0.2, t * 3)]
                    weights += [W[i], W[i]]
                    if k:
                        a = base + 2 * k - 2
                        tri += [(a, a + 1, a + 3), (a, a + 3, a + 2)]
        lods = [0, 0, 0]
        lods[level] = None
        pieces.append(skinned(geom.Mesh(pos, tri, uv), np.array(weights), 'mane', tint, tuple(lods), rough=1.1, shade=False))
    return pieces


def extremities():
    g, prims, names, K, W = source()
    out = []
    for material, layer, tint, budgets in (('Hoof', 'hoof', (92, 82, 74), (600, 200, 80)), ('Hoof_Light', 'hoof', (170, 148, 122), (220, 70, 30)),
                                           ('Shoe', 'steel', gear.DARK_IRON, (200, 0, 0)), ('Sole', 'hoof', (70, 60, 52), (100, 0, 0)), ('Lash', 'flat', (20, 14, 10), (80, 0, 0)),
                                           ('Eye_Brown', 'horse_eye', gear.WHITE, (320, 60, 0))):
        p = prims[material]
        out.append(skinned(mesh_of(p), W[material], layer, tint, budgets, metal=0.9 if material == 'Shoe' else 0.0))
    return out


# ---------------------------------------------------------------- tack
def patch(layer, tint, inflate, fields, lods, metal=0.0, uv=1.0, only=None):
    """A piece of the coat surface, cut out along the given fields and lifted off the skin."""
    m, W, _ = coat_base()
    cur, cw = geom.Mesh(m.pos, m.tri, m.uv, m.nrm), W
    for field in fields:
        cur, cw = geom.clip(cur, cw, field(cur.pos))
    pos = cur.pos + cur.nrm * inflate
    # planar uvs in metres: along the body and around it
    around = np.arctan2(pos[:, 0], pos[:, 1] - 1.15) * 0.42
    tile = gear.TILE[layer] / SCALE
    mapped = np.c_[pos[:, 2], around] / tile * uv
    return skinned(geom.Mesh(pos, cur.tri, mapped, cur.nrm), cw, layer, tint, lods, metal=metal)


def between(axis, lo, hi):
    return [lambda p: lo - p[:, axis], lambda p: p[:, axis] - hi]


def band(value, centre, width):
    return [lambda p: (centre - width) - value(p), lambda p: value(p) - (centre + width)]


def rigid(mesh, joint, layer, tint, lods, metal=0.0, rough=1.0):
    names = source()[2]
    W = np.zeros((len(mesh.pos), len(names)))
    W[:, names.index(joint)] = 1
    mapped = geom.Mesh(mesh.pos, mesh.tri, mesh.uv * SCALE / gear.TILE.get(layer, 1.0), mesh.nrm)
    return skinned(mapped, W, layer, tint, lods, metal=metal, rough=rough)


def surface_top(z):
    m = coat_base()[0]
    sel = (np.abs(m.pos[:, 2] - z) < 0.05) & (np.abs(m.pos[:, 0]) < 0.08)
    return float(m.pos[sel, 1].max())


def surface_side(y, z):
    m = coat_base()[0]
    sel = (np.abs(m.pos[:, 2] - z) < 0.06) & (np.abs(m.pos[:, 1] - y) < 0.06)
    return float(np.abs(m.pos[sel, 0]).max()) if sel.any() else 0.3


SEAT_Z = -0.02


def saddle(tint=(128, 86, 58)):
    top = surface_top(SEAT_Z)
    out = [patch('leather', tint, 0.038, between(2, -0.27, 0.22) + [lambda p: (top - 0.17) - p[:, 1]], (500, 180, 60))]
    for z, h, w, lean in ((0.19, 0.085, 0.12, 0.02), (-0.25, 0.075, 0.17, -0.035)):      # pommel and cantle
        base = surface_top(z) - 0.02
        arc = [(w * np.cos(t), base + (h + 0.05) * np.sin(t) ** 0.7) for t in np.linspace(0, np.pi, 9)]
        outline = arc + [(-w * 0.55, base - 0.015), (w * 0.55, base - 0.015)]
        mesh = geom.plate(outline, 0.045, lambda u, v, t, z=z, lean=lean, base=base: (u, v, z + t + lean * (v - base) / 0.1))
        out.append(rigid(mesh, 'Spine', 'leather', (96, 62, 42), (None, 40, 16)))
    for side in (1, -1):
        x = surface_side(1.3, SEAT_Z) + 0.05
        strap = geom.tube([(side * 0.17, top - 0.02, 0.04), (side * (x - 0.01), 1.32, 0.07), (side * (x + 0.05), 1.03, 0.08)], 0.016, sides=5, flat=0.35)
        out.append(rigid(strap, 'Spine', 'leather', (78, 52, 36), (None, 20, 8)))
        iron = [(side * (x + 0.05), 1.04, 0.08), (side * (x + 0.05), 0.94, 0.02), (side * (x + 0.05), 0.90, 0.08),
                (side * (x + 0.05), 0.94, 0.14), (side * (x + 0.05), 1.04, 0.08)]
        out.append(rigid(geom.tube(iron, 0.012, sides=5), 'Spine', 'steel', gear.IRON, (None, 20, 0), metal=0.95))
    return out


def straps():
    """Girth, breast strap, crupper."""
    leather = (84, 56, 38)
    chest = lambda p: p[:, 1] - (1.16 + 0.1 * np.clip(0.7 - p[:, 2], 0, 1))
    return [patch('leather', leather, 0.024, between(2, 0.085, 0.14), (260, 90, 30)),
            patch('leather', leather, 0.022, band(chest, 0.0, 0.028) + [lambda p: 0.2 - p[:, 2]], (220, 80, 0)),
            patch('leather', leather, 0.02, between(0, -0.022, 0.022) + [lambda p: 1.38 - p[:, 1]] + between(2, -0.95, -0.27), (100, 40, 0))]


def head_frame():
    """(origin at the poll, unit axis towards the muzzle, up, length)"""
    g = source()[0]
    idle = clip('Idle')[0][0]
    names, K = source()[2], source()[3]
    # bind pose position of the joint, not the idle pose
    head = np.linalg.inv(K['Head'])[:3, 3]
    m, W, _ = coat_base()
    sel = W[:, names.index('Head')] + W[:, names.index('Jaw')] > 0.6
    pts = m.pos[sel]
    muzzle = pts[pts[:, 2] > np.percentile(pts[:, 2], 96)].mean(0)
    axis = muzzle - head
    length = np.linalg.norm(axis)
    axis /= length
    up = np.cross(axis, (1.0, 0, 0))
    if up[1] < 0:
        up = -up
    return head, axis, up, length


def bridle(tint=(70, 46, 32), metal_tint=gear.IRON):
    head, axis, up, length = head_frame()
    names = source()[2]
    m, W, _ = coat_base()
    on_head = W[:, names.index('Head')] + W[:, names.index('Jaw')]
    along = lambda p: (p - head) @ axis / length
    near = lambda p: 1.12 - p[:, 2]
    out = []
    for centre, width in ((0.78, 0.05), (0.2, 0.038)):          # noseband, browband
        out.append(patch('leather', tint, 0.012, [near] + band(along, centre, width), (170, 60, 0)))
    side = lambda p: (p - head) @ up                             # cheek pieces
    out.append(patch('leather', tint, 0.014, [near] + band(side, -0.02, 0.016) + [lambda p: 0.1 - along(p), lambda p: along(p) - 0.82], (130, 50, 0)))
    # reins from the bit to the saddle
    bit = head + axis * length * 0.84 - up * 0.045
    rest = np.linalg.inv(source()[3]['Neck2'])[:3, 3]
    for s in (1, -1):
        saddle_end = np.array((0.11, surface_top(0.22) + 0.09, 0.2))
        stops = [np.array((0.07, bit[1], bit[2]))]
        for z, lift in ((1.14, -0.13), (0.86, -0.02), (0.56, 0.04)):
            y = float(np.interp(z, [saddle_end[2], bit[2]], [saddle_end[1], bit[1]])) + lift
            stops.append(np.array((surface_side(y, z) + 0.016, y, z)))
        stops.append(saddle_end)
        path = np.array(stops) * (s, 1, 1)
        fine = np.array([path[i] * (1 - t) + path[i + 1] * t for i in range(len(path) - 1) for t in (0, 0.5)] + [path[-1]])
        rein = geom.tube(fine, 0.009, sides=4)
        along_path = np.clip((rein.pos[:, 2] - path[-1][2]) / (path[0][2] - path[-1][2]), 0, 1)
        weights = np.zeros((len(rein.pos), len(names)))
        keys = [(0.0, 'Spine'), (0.45, 'Neck1'), (0.68, 'Neck3'), (1.0, 'Head')]
        for i, t in enumerate(along_path):
            k = next(j for j in range(3) if t <= keys[j + 1][0])
            f = (t - keys[k][0]) / (keys[k + 1][0] - keys[k][0])
            weights[i, names.index(keys[k][1])] += 1 - f
            weights[i, names.index(keys[k + 1][1])] += f
        out.append(skinned(geom.Mesh(rein.pos, rein.tri, rein.uv * SCALE / gear.TILE['leather']), weights, 'leather', tint, (None, 40, 0)))
        ring = [bit + (s * 0.075, np.sin(a) * 0.028, np.cos(a) * 0.028) for a in np.linspace(0, 2 * np.pi, 9)]
        out.append(rigid(geom.tube(ring, 0.006, sides=5), 'Head', 'steel', metal_tint, (None, 0, 0), metal=0.95))
    return out


def blanket(colour, back=-0.42, front=0.28, drop=1.12):
    fields = between(2, back, front) + [lambda p: drop - p[:, 1]]
    hem = between(2, back, front) + [lambda p: drop - p[:, 1], lambda p: p[:, 1] - (drop + 0.055)]
    return [patch('blanket', colour, 0.022, fields, (700, 260, 90)), patch('trim', gear.WHITE, 0.028, hem, (160, 60, 0))]


def caparison(colour):
    """The royal horse cloth: chest, flanks and quarters in the king's colour."""
    drop = lambda p: (1.02 + 0.035 * np.sin(p[:, 2] * 17)) - p[:, 1]
    out = []
    for lo, hi in ((-1.02, -0.3), (0.24, 0.86)):
        neck = lambda p: p[:, 1] - (1.62 - 0.0 * p[:, 2])
        out.append(patch('linen', colour, 0.03, between(2, lo, hi) + [drop, neck], (900, 320, 110)))
        out.append(patch('trim', gear.WHITE, 0.037, between(2, lo, hi) + [drop, lambda p: p[:, 1] - 1.11], (220, 80, 30)))
    return out


def chanfron():
    """Plate over the horse's face."""
    head, axis, up, length = head_frame()
    along = lambda p: (p - head) @ axis / length
    face = [lambda p: 1.1 - p[:, 2], lambda p: np.abs(p[:, 0]) - (0.085 - 0.04 * np.clip(along(p), 0, 1)),
            lambda p: 0.01 - (p - head) @ up, lambda p: 0.1 - along(p), lambda p: along(p) - 0.74]
    ridge = [head + axis * length * t + up * 0.0 for t in (0.14, 0.72)]
    out = [patch('steel', gear.STEEL, 0.02, face, (260, 90, 30), metal=0.95)]
    out.append(patch('gold', gear.WHITE, 0.028, face + [lambda p: np.abs(p[:, 0]) - 0.006], (60, 20, 0), metal=1.0))
    return out


def rider_anchor():
    """Where the rider's root goes: just above the saddle, following the back."""
    names, K = source()[2], source()[3]
    seat = np.array((0.0, surface_top(SEAT_Z) + 0.075, SEAT_Z))
    # the 0 A.D. riding clips keep the hips 0.19 above and 0.45 behind their root
    offset = np.array((0.0, -0.06, 0.45))

    def anchor(frame):
        M = frame['Spine'] @ K['Spine']
        at = (M @ np.r_[seat, 1])[:3] * SCALE + offset
        u, _, vt = np.linalg.svd(M[:3, :3])
        R = u @ vt
        pitch = np.arctan2(R[2, 1], R[1, 1])
        roll = np.arctan2(R[1, 0], R[1, 1])
        out = turn((1, 0, 0), pitch * 0.55, np.zeros(3)) @ turn((0, 0, 1), roll * 0.8, np.zeros(3))
        out[:3, 3] = at
        return out

    return anchor


def horse(name):
    variant, mane_tint = {'horse_king': ('white', (236, 232, 222)), 'horse_bay': ('bay', (62, 46, 36)),
                          'horse_black': ('black', (44, 40, 40))}[name]
    pieces = [coat(variant), *hair(mane_tint), *mane(mane_tint), *extremities(), *saddle(), *straps()]
    if name == 'horse_king':
        pieces += bridle((96, 30, 28), gear.WHITE) + caparison(ROYAL) + blanket((205, 168, 96), -0.34, 0.26, 1.24) + chanfron()
    elif name == 'horse_bay':
        pieces += bridle() + blanket(ROYAL)
    else:
        pieces += bridle((40, 32, 28)) + blanket(NORSE, -0.38, 0.25, 1.18)
    return pieces


# ---------------------------------------------------------------- sheep (0 A.D.)
def sheep():
    d = dae('meshes/skeletal/sheep.dae')
    for node in d.nodes:
        for c in node.ctrl:
            sk = d.skin(c)
            g = d.geometry(sk['source'])
            S = unit_scale(d)
            pos = g['pos'] @ d.C[:3, :3].T + d.C[:3, 3]
            bones = [jn.name for jn in sk['joints']]
            K = {jn.name: S @ ibm @ sk['bsm'] @ np.linalg.inv(d.C) for jn, ibm in zip(sk['joints'], sk['ibm'])}
            W = np.zeros((len(pos), len(bones)))
            J, wt = sk['J'][g['vi']], sk['W'][g['vi']]
            for k in range(J.shape[1]):
                np.add.at(W, (np.arange(len(pos)), J[:, k]), wt[:, k])
            uv = g['uv'] - np.floor(g['uv'].reshape(-1, 3, 2).min(1, keepdims=True) + 1e-4).repeat(3, 1).reshape(-1, 2)
            mesh = geom.Mesh(pos, np.arange(len(pos)).reshape(-1, 3), np.c_[uv[:, 0], 1 - uv[:, 1]])
            piece = Piece(mesh, L['sheep'], (235, 228, 215), bones=bones, weights=W, lods=(None, 500, 200))
            clips = {'idle': ('quadraped/sheep_idle_01.dae', True), 'walk': ('quadraped/sheep_walk.dae', True)}
            return [piece], DaeRig(K, 'meshes/skeletal/sheep.dae', clips)


if __name__ == '__main__':
    for name in sys.argv[1:] or ['horse_king', 'horse_bay', 'horse_black', 'sheep']:
        if name == 'sheep':
            bake(name, *sheep())
        else:
            rig = Rig(source()[3], horse_rig_clips())
            bake(name, horse(name), rig, scale=SCALE, anchors={'rider': rider_anchor()})
