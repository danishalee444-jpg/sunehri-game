"""The people of the game. Run: python -I tools/humans.py [name ...]

Body, face, hair and clothes are MakeHuman (CC0); animation clips are 0 A.D. (CC BY-SA 3.0).
"""
import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import griddata
from scipy.ndimage import gaussian_filter, map_coordinates

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gear  # noqa: E402
import geom  # noqa: E402
import mh  # noqa: E402
from bake import Piece, bake, biped, SKIN, HAIR, BEARD, MOUSTACHE  # noqa: E402
from kit import L, face_uv, head_box  # noqa: E402
from retarget import Fit  # noqa: E402

ROYAL = (134, 24, 28)      # our kingdom: crimson
NORSE = (44, 62, 100)      # enemy: midnight blue
BLACK = (48, 44, 46)

HAIRS = dict(dark=(58, 42, 32), brown=(110, 76, 48), blond=(192, 156, 100), red=(158, 80, 36), grey=(168, 164, 156), black=(38, 32, 30))
WOOL = dict(natural=(188, 172, 146), brown=(122, 90, 66), green=(98, 104, 72), blue=(78, 94, 122), grey=(128, 124, 118),
            red=(150, 46, 36), black=(62, 56, 54), rust=(152, 90, 52))
FACE_SHAPES = {
    'king': {'head/head-square': .7, 'chin/chin-width-incr': .5, 'nose/nose-hump-incr': .4},
    'broad': {'head/head-rectangular': .6, 'cheek/l-cheek-bones-incr': .5, 'cheek/r-cheek-bones-incr': .5},
    'oval': {'head/head-oval': .6, 'nose/nose-volume-incr': .5, 'eyebrows/eyebrows-trans-down': .5},
    'heavy': {'head/head-square': .5, 'head/head-fat-incr': .25, 'chin/chin-bones-incr': .5, 'nose/nose-point-width-incr': .5},
    'gaunt': {'head/head-rectangular': .5, 'head/head-fat-decr': .4, 'nose/nose-hump-incr': .8, 'chin/chin-prominent-incr': .4},
    'lean': {'head/head-oval': .5, 'chin/chin-width-decr': .3, 'nose/nose-scale-vert-decr': .4},
    'woman': {'head/head-oval': .6, 'mouth/mouth-lowerlip-volume-incr': .3, 'mouth/mouth-upperlip-volume-incr': .3},
}
EXP = 'expression/units/caucasian/'
# every soldier blends these by his own seed: A heavy and broad, B long and hard; the third is a battle cry
MORPHS = [
    {'head/head-fat-incr': .5, 'head/head-square': .45, 'nose/nose-volume-incr': .9, 'nose/nose-point-width-incr': .7, 'cheek/l-cheek-volume-incr': .7,
     'cheek/r-cheek-volume-incr': .7, 'chin/chin-width-incr': .8, 'eyebrows/eyebrows-trans-down': .6, 'mouth/mouth-scale-horiz-incr': .5,
     'eyes/l-eye-scale-decr': .35, 'eyes/r-eye-scale-decr': .35},
    {'head/head-fat-decr': .5, 'nose/nose-hump-incr': 1.0, 'nose/nose-scale-vert-incr': .6, 'cheek/l-cheek-bones-incr': .9, 'cheek/r-cheek-bones-incr': .9,
     'cheek/l-cheek-inner-decr': .7, 'cheek/r-cheek-inner-decr': .7, 'chin/chin-prominent-incr': .8, 'chin/chin-triangle': .4,
     'eyebrows/eyebrows-angle-down': .7, 'mouth/mouth-trans-down': .4, 'mouth/mouth-lowerlip-volume-decr': .5, 'forehead/forehead-temple-decr': .5},
    {EXP + 'mouth-open': 1.0, EXP + 'mouth-depression-retraction': .5, EXP + 'eyebrows-left-down': .9, EXP + 'eyebrows-right-down': .9,
     EXP + 'nose-left-elevation': .7, EXP + 'nose-right-elevation': .7, EXP + 'mouth-upward-retraction': .4},
]
ARM_BONES = ('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')


class Body:
    """One shaped and fitted body, plus helpers to dress it."""

    def __init__(self, face='broad', age='young', muscle=0.7, weight=0.55, female=False):
        self.v = mh.shape(0.0 if female else 1.0, age, muscle, weight, face=FACE_SHAPES[face])
        self.fit = Fit(self.v)
        self.names, _, self.W = mh.rig()
        self.pos = self.fit.apply(self.v, self.W)
        self.female = female
        base = FACE_SHAPES[face]
        self.alt = [mh.shape(0.0 if female else 1.0, age, muscle, weight, face={**base, **{k: v + base.get(k, 0) for k, v in m.items()}}) for m in MORPHS]
        self.morph = np.stack([self.fit.apply(a, self.W) - self.pos for a in self.alt], 1)
        _, quads, quv, self.vt = mh.base()
        self.tri = np.vstack([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
        self.tuv = np.vstack([quv[:, [0, 1, 2]], quv[:, [0, 2, 3]]])
        self.normals = geom.normals(self.pos[:len(self.W)], self.tri)

    def share(self, W, *prefixes):
        """Summed weight of the bones whose names start with one of the prefixes."""
        cols = [i for i, n in enumerate(self.names) if n.startswith(prefixes)]
        return W[:, cols].sum(1)

    def joints(self, W, pos, skirt=False):
        names, J = self.fit.joints(W)
        if skirt:
            # a long garment swings with the legs as one cloth instead of splitting like trousers
            arms = self.share(W, *ARM_BONES)
            t = np.clip((2.42 - pos[:, 1]) / 0.85, 0, 1) * (arms < 0.2)
            side = np.clip(0.5 + pos[:, 0] / 0.42, 0, 1)
            target = np.zeros_like(J)
            target[:, names.index('hip')] = 0.18
            target[:, names.index('thigh_l')] = 0.82 * side
            target[:, names.index('thigh_r')] = 0.82 * (1 - side)
            J = J * (1 - t)[:, None] + target * t[:, None]
        return names, J

    def piece(self, mesh, W, layer, tint=gear.WHITE, metal=0.0, rough=1.0, skirt=False, **kw):
        names, J = self.joints(W, mesh.pos, skirt)
        return Piece(mesh, L[layer], tint, metal, rough, bones=names, weights=J, **kw)

    # ---- skin
    def skin(self, keep_vert, layer_tint, lods, name='head'):
        """Body triangles with any corner in keep_vert."""
        pick = keep_vert[self.tri].any(1)
        tri, tuv = self.tri[pick], self.tuv[pick]
        u0, v0, u1, v1 = head_box()
        uv = self.vt[tuv]
        inside = ((uv[..., 0] >= u0) & (uv[..., 0] <= u1) & (uv[..., 1] >= v0) & (uv[..., 1] <= v1)).all(1)
        out = []
        face_layer = 'face_female' if self.female else layer_tint[0]
        for mask, layer in ((inside, face_layer), (~inside, 'skin')):
            if not mask.any():
                continue
            c = tri[mask].reshape(-1)
            t = uv[mask].reshape(-1, 2)
            if layer == 'skin':
                t = np.c_[t[:, 0], 1 - t[:, 1]]
            else:
                t = face_uv(np.c_[(t[:, 0] - u0) / (u1 - u0), (v1 - t[:, 1]) / (v1 - v0)])
            mesh = geom.Mesh(self.pos[c], np.arange(len(c)).reshape(-1, 3), t, self.normals[c])
            share = mask.sum() / len(tri)
            budgets = tuple(None if b is None else max(12, int(b * share)) for b in lods)
            out.append(self.piece(mesh, self.W[c], layer, layer_tint[1], rough=1.0, flags=SKIN, lods=budgets, morph=self.morph[c]))
        return out

    def region(self, mask_vert, layer, tint, inflate, metal=0.0, rough=1.0, lods=(None, None, None), need=3, rim=0.0):
        """A second skin over part of the body: hoods, coifs, bracers, fur."""
        pick = mask_vert[self.tri].sum(1) >= need
        c = self.tri[pick].reshape(-1)
        uv = self.vt[self.tuv[pick].reshape(-1)]
        pos = self.pos[c] + self.normals[c] * inflate
        mesh = geom.Mesh(pos, np.arange(len(c)).reshape(-1, 3), np.c_[uv[:, 0], 1 - uv[:, 1]] * 9.0, self.normals[c])
        return self.piece(mesh, self.W[c], layer, tint, metal, rough, lods=lods)

    # ---- clothes
    def proxy(self, key):
        p = mh.proxy(key, self.v)
        W = (self.W[p['refs']] * p['weights'][..., None]).sum(1)
        W /= W.sum(1, keepdims=True)
        return self.fit.apply(p['pos'], W), p['uv'], p['tri'], W

    def cloth(self, key, layer, tint, inflate=0.0, metal=0.0, rough=1.0, skirt=False, lods=(None, None, None), cut=()):
        """A fitted garment. cut: functions (positions, weights) -> signed field; only the part <= 0 is kept."""
        pos, uv, tri, W = self.proxy(key)
        area = np.linalg.norm(np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]]), axis=1).sum()
        a, b = uv[tri[:, 1]] - uv[tri[:, 0]], uv[tri[:, 2]] - uv[tri[:, 0]]
        uvarea = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum()
        k = np.sqrt(area / uvarea) / gear.TILE[layer]
        mesh = geom.Mesh(pos, tri, np.c_[uv[:, 0], 1 - uv[:, 1]] * k)
        if inflate:
            mesh = mesh.inflated(inflate)
        if key == 'clothes-wdg_mycenaean_tunic':
            arm = self.share(W, *ARM_BONES)
            if not hasattr(self, 'fall'):
                self.fall = hang(geom.Mesh(pos, tri, uv), arm)
            mesh = drape(mesh, arm, self.fall)
        for field in cut:
            mesh, W = geom.clip(mesh, W, field(mesh.pos, W))
        return self.piece(mesh, W, layer, tint, metal, rough, skirt=skirt, lods=lods)

    def hair(self, key, layer, color, lods, below=None, inflate=0.004, flags=0):
        """Alpha-cut strands. below: drop everything above this height (worn under a helmet)."""
        pos, uv, tri, W = self.proxy(key)
        mesh = geom.Mesh(pos, tri, np.c_[uv[:, 0], 1 - uv[:, 1]])
        mesh = mesh.inflated(inflate)
        morph = self.proxy_morph(key, pos, W)
        if below is not None:
            mesh, used = mesh.select(mesh.pos[tri, 1].mean(1) < below)
            W, morph = W[used], morph[used]
        return self.piece(mesh, W, layer, color, rough=1.0, flags=HAIR | flags, lods=lods, shade=False, morph=morph)

    def proxy_morph(self, key, pos, W):
        return np.stack([self.fit.apply(mh.proxy(key, a)['pos'], W) - pos for a in self.alt], 1)

    # ---- face
    def eyes(self):
        out, centres = [], []
        for side in ('l', 'r'):
            ids = mh.groups()[f'helper-{side}-eye']
            W = np.zeros((len(ids), len(self.names)))
            W[:, self.names.index('head')] = 1
            p = self.fit.apply(self.v[ids], W)
            centre = (p.max(0) + p.min(0)) / 2
            radius = float((p.max(0) - p.min(0)).mean() / 2)
            centres.append(centre)
            theta = np.radians([0.5, 12, 25, 45, 70, 95])
            phi = np.linspace(0, 2 * np.pi, 13)
            T, F = np.meshgrid(theta, phi, indexing='ij')
            d = np.dstack([np.sin(T) * np.cos(F), np.sin(T) * np.sin(F), np.cos(T)])
            uv = np.dstack([0.707 + np.sin(T) * np.cos(F) * 0.29, 0.297 - np.sin(T) * np.sin(F) * 0.29])
            m = geom.grid(centre + d * radius, uv)
            shift = []
            for a in self.alt:
                q = self.fit.apply(a[ids], W)
                shift.append((q.max(0) + q.min(0)) / 2 - centre)
            out.append(Piece(m, L['eye'], (215, 205, 200), 0.0, 1.0, bones=['head'], weights=np.ones((len(m.pos), 1)), lods=(None, 24, 0),
                             morph=np.tile(np.array(shift)[None], (len(m.pos), 1, 1))))
        return out, np.array(centres)


def head_masks(b):
    head = b.share(b.W, 'head', 'neck')
    arms = b.share(b.W, *ARM_BONES)
    y, x, z = b.pos[:, 1], b.pos[:, 0], b.pos[:, 2]
    head_skin = (head > 0.2) | ((y > 3.36) & (np.abs(x) < 0.3) & (z > -0.1) & (arms < 0.3))
    return head, head_skin


STEP = .035
XS, YS = np.arange(-.46, .461, STEP), np.arange(2.42, 3.42, STEP)
ease = lambda v, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))


def hang(mesh, arm):
    """Mail, leather and wool do not cling to the chest: they hang from its highest point, flat across the front.
    -> how far every point of the front moves, on a grid; one field for all layers, so that they never cross."""
    p = mesh.pos
    front = (arm < .3) & (np.abs(p[:, 0]) < .5) & (p[:, 1] > 2.3) & (p[:, 1] < 3.5) & (mesh.nrm[:, 2] > .3)
    at = np.meshgrid(XS, YS)
    near, grid = (griddata(p[front, :2], p[front, 2], tuple(at), how) for how in ('nearest', 'linear'))
    grid = gaussian_filter(np.where(np.isnan(grid), near, grid), .8, mode='nearest')
    was = grid.copy()
    for row in grid:                                  # stretched from side to side: no hollow between the muscles
        hull = []
        for i, z in enumerate(row):
            while len(hull) > 1 and (row[hull[-1]] - row[hull[-2]]) * (i - hull[-1]) <= (z - row[hull[-1]]) * (hull[-1] - hull[-2]):
                hull.pop()
            hull.append(i)
        row[:] = np.interp(np.arange(len(row)), hull, row[hull])
    for k in range(len(YS) - 2, -1, -1):              # hanging down towards the belt
        grid[k] = np.maximum(grid[k], grid[k + 1] - .3 * STEP)
    grid = gaussian_filter(grid, (3.4, 2.2), mode='nearest')
    return gaussian_filter(np.clip(grid - was, -.09, .12), 1.2, mode='nearest')


def drape(mesh, arm, move):
    p = mesh.pos
    dz = map_coordinates(move, np.c_[(p[:, 1] - YS[0]) / STEP, (p[:, 0] - XS[0]) / STEP].T, order=1, mode='nearest')
    w = ease(p[:, 1], 2.5, 2.7) * (1 - ease(p[:, 1], 3.2, 3.4)) * (1 - ease(np.abs(p[:, 0]), .28, .46)) * (1 - ease(arm, .1, .35)) * ease(p[:, 2], 0, .16)
    out = p.copy()
    out[:, 2] += dz * w
    return geom.Mesh(out, mesh.tri, mesh.uv)


def person(*, face='broad', age='young', skin='face_young', tone=(255, 252, 248), muscle=0.75, weight=0.55, female=False,
           hair=None, hair_color='brown', beard=None, moustache=False, helmet=None, hood=None,
           sleeves='natural', hauberk=False, tunic=None, leather_vest=None, trousers='brown', boots=(128, 92, 66),
           surcoat=None, hem=False, belt=True, bracers=False, fur=None, cloak=None, brooches=False,
           bare_chest=False, skirt_dress=None, apron=None, weapons=()):
    """-> list of Pieces for one character."""
    b = Body(face, age, muscle, weight, female)
    head_w, head_skin = head_masks(b)
    hands = (b.share(b.W, 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky') > 0.4) | (b.share(b.W, 'lowerarm') > 0.45)
    pieces = []

    eyes, centres = b.eyes()
    chin_y = float(b.pos[:len(b.W)][(head_w > 0.6) & (b.pos[:len(b.W), 2] > centres[:, 2].mean() - 0.02) &
                                    (np.abs(b.pos[:len(b.W), 0]) < 0.08), 1].min())
    skull = gear.Skull(b.pos[:len(b.W)][head_w > 0.6], centres, chin_y)

    pieces += b.skin(head_skin, (skin, tone), (2600, 700, 160))
    pieces += b.skin(hands, ('face_young', tone), (1300, 340, 80))
    if bare_chest:
        torso = (b.share(b.W, 'spine', 'clavicle', 'pelvis', 'upperarm', 'lowerarm') > 0.5) & (b.pos[:len(b.W), 1] > 2.3)
        pieces += b.skin(torso & ~head_skin, ('face_young', tone), (2400, 650, 160))
    pieces += eyes
    hcol = HAIRS[hair_color]
    brow_col = tuple(int(c * 0.72) for c in hcol)
    pieces.append(b.hair('eyebrows-eyebrow002', 'brow', brow_col, (None, 50, 0), inflate=0.006))
    pieces.append(b.hair('eyelashes-eyelashes01', 'lash', (60, 45, 38), (None, 0, 0), inflate=0.0))

    covered = helmet is not None or hood is not None
    if hair:
        key, layer = {'short': ('hair-short02', 'hair_short'), 'long': ('hair-long01', 'hair_long'),
                      'curly': ('hair-short04', 'hair_curly'), 'braid': ('hair-braid01', 'hair_long')}[hair]
        if not (hood is not None and hair in ('short', 'curly')):
            pieces.append(b.hair(key, layer, hcol, (1300, 380, 100), below=skull.brim + 0.02 if covered else None))
    if beard:
        key, layer = {'full': ('clothes-rehmanpolanski_beard_viking', 'beard_full'),
                      'scruffy': ('clothes-wdg_scruffy_beard', 'beard_scruffy')}[beard]
        pieces.append(b.hair(key, layer, hcol, (1300, 340, 80), flags=BEARD))
    if moustache:
        pieces.append(b.hair('clothes-rehmanpolanski_moustache_viking', 'moustache', hcol, (320, 70, 0), inflate=0.008, flags=MOUSTACHE))

    # ---- clothes
    # anything hidden under an outer garment is left out: fewer triangles and nothing pokes through
    skirted = bool(tunic or hauberk)
    if skirt_dress:
        pieces.append(b.cloth('clothes-toigo_long_full_skirt', 'linen', skirt_dress, inflate=0.01, skirt=True, lods=(1400, 450, 140)))
    else:
        legs = [lambda p, W: p[:, 1] - 2.15] if skirted else []
        pieces.append(b.cloth('clothes-toigo_wool_pants', 'wool', WOOL[trousers], lods=(800, 300, 100), cut=legs))
    if boots:
        pieces.append(b.cloth('clothes-culturalibre_hero_boots_1', 'leather', boots, inflate=0.008, lods=(800, 260, 80)))
    if not bare_chest:
        sleeves_only = [lambda p, W: 0.45 - b.share(W, *ARM_BONES), lambda p, W: 0.6 - np.abs(p[:, 0])] if skirted else []
        pieces.append(b.cloth('clothes-toigo_fisherman_sweater', 'linen' if female else 'wool', WOOL[sleeves], lods=(1100, 380, 110), cut=sleeves_only))
    if tunic:
        pieces.append(b.cloth('clothes-wdg_mycenaean_tunic', 'wool', tunic, inflate=0.028, skirt=True, lods=(1400, 500, 160)))
    if hauberk:
        pieces.append(b.cloth('clothes-wdg_mycenaean_tunic', 'chain', hauberk if hauberk is not True else (220, 220, 224),
                              inflate=0.055, metal=0.82, skirt=True, lods=(1400, 500, 160)))
    if hem:
        low = lambda p, W: p[:, 1] - (p[:, 1].min() + 0.19)
        pieces.append(b.cloth('clothes-wdg_mycenaean_tunic', 'trim', gear.WHITE, inflate=0.06, skirt=True, lods=(None, 140, 50), cut=[low]))
    if leather_vest:
        vest = [lambda p, W: np.abs(p[:, 0]) - 0.47, lambda p, W: 2.3 - p[:, 1], lambda p, W: p[:, 1] - 3.42]
        pieces.append(b.cloth('clothes-wdg_mycenaean_tunic', 'leather', leather_vest, inflate=0.088, lods=(900, 300, 90), cut=vest))
    if surcoat:
        panel = [lambda p, W: np.abs(p[:, 0]) - 0.33, lambda p, W: 1.36 - p[:, 1], lambda p, W: p[:, 1] - 3.4]
        pieces.append(b.cloth('clothes-wdg_mycenaean_tunic', 'linen', surcoat, inflate=0.082, skirt=True, lods=(900, 300, 90), cut=panel))
    if apron:
        panel = [lambda p, W: np.abs(p[:, 0]) - 0.3, lambda p, W: p[:, 1] - 2.45, lambda p, W: 0.02 - p[:, 2]]
        pieces.append(b.cloth('clothes-toigo_long_full_skirt', 'linen', apron, inflate=0.04, skirt=True, lods=(500, 160, 40), cut=panel))
    if belt:
        waist = 2.46
        band = [lambda p, W: np.abs(p[:, 1] - waist) - 0.075, lambda p, W: b.share(W, *ARM_BONES) - 0.2]
        key = 'clothes-toigo_long_full_skirt' if female else 'clothes-wdg_mycenaean_tunic'
        over = 0.105 if surcoat else (0.085 if hauberk or leather_vest else 0.06)
        if not bare_chest or hauberk:
            pieces.append(b.cloth(key, 'leather', (96, 66, 46), inflate=over, lods=(None, 90, 30), cut=band))
        else:
            pieces.append(b.cloth('clothes-toigo_wool_pants', 'leather', (96, 66, 46), inflate=0.05, lods=(None, 90, 30),
                                  cut=[lambda p, W: (p[:, 1].max() - 0.17) - p[:, 1]]))
        front = b.pos[:len(b.W)][(np.abs(b.pos[:len(b.W), 1] - waist) < 0.06) & (np.abs(b.pos[:len(b.W), 0]) < 0.1), 2].max()
        pieces.append(gear.worn(geom.ball((0, waist, front + over + 0.035), 0.075, (1.1, 1, 0.35), 10, 5), 'gold' if brooches else 'steel',
                                gear.WHITE if brooches else gear.IRON, 1.0, bone='spine', lods=(None, 16, 0)))
    if bracers:
        fore = b.share(b.W, 'lowerarm') > 0.62
        pieces.append(b.region(fore, 'leather', (110, 76, 52), 0.042, lods=(500, 150, 50)))
    if fur:
        y = b.pos[:len(b.W), 1]
        mantle = ((y > 3.2) & (y < 3.66) & (head_w < 0.35) &
                  ~((b.pos[:len(b.W), 2] > 0.02) & (np.abs(b.pos[:len(b.W), 0]) < 0.17)))
        mantle &= b.share(b.W, 'lowerarm', 'hand') < 0.1
        piece = b.region(mantle, 'fur', fur, 0.15, lods=(700, 220, 80))
        rng = np.random.default_rng(4)
        jitter = rng.random(len(b.W))[b.tri[mantle[b.tri].sum(1) >= 3].reshape(-1)]
        piece.mesh.pos += piece.mesh.nrm * (jitter[:, None] - 0.5) * 0.07
        pieces.append(piece)

    if cloak:
        pieces.append(gear.cloak(cloak))
    if brooches:
        pieces += gear.brooch()

    # ---- headgear
    if hood:
        front = b.pos[:len(b.W), 2] > skull.cz + 0.3 * skull.rz
        opening = front & (((b.pos[:len(b.W), 0] / (skull.rx * 0.8)) ** 2 +
                            ((b.pos[:len(b.W), 1] - (skull.eye_y - 0.09)) / 0.24) ** 2) < 1)
        cap = (head_w > 0.35) & ~opening & (b.share(b.W, *ARM_BONES) < 0.1)
        pieces.append(b.region(cap, 'wool', hood, 0.075, lods=(900, 260, 80)))
    if helmet:
        for p in helmet(skull):
            pieces.append(p)
    for w in weapons:
        pieces += w
    return pieces


# ---------------------------------------------------------------- clips (0 A.D.)
I = 'biped/infantry/'
R = 'biped/rider/cavalry/generic/'
RS = 'biped/rider/cavalry/spearman/'
RA = 'biped/rider/cavalry/archer/'
S, SP, AR, HOP, AX = I + 'swordsman/', I + 'spearman/', I + 'archer/', I + 'hoplite/', I + 'axe/'


def clips(idle, walk, run, attacks, death=('death_a', 'death_b')):
    c = {'idle': (idle, True), 'walk': (walk, True), 'run': (run, True)}
    for i, a in enumerate(attacks):
        c[f'attack{i+1}'] = (a, False)
    for i, d in enumerate(death):
        c[f'death{i+1}'] = (I + d + '.dae', False)
    return c


def ride(idle, walk, run, attacks, death):
    c = {'ride_idle': (idle, True), 'ride_walk': (walk, True), 'ride_run': (run, True), 'ride_death': (death, False)}
    for i, a in enumerate(attacks):
        c[f'ride_attack{i+1}'] = (a, False)
    return c


def extra(**kw):
    return {k: (p, True) for k, p in kw.items()}


CHEER = {'cheer': (I + 'promotion.dae', False)}
SWORD = clips(S + 'idle_ready_shield_01.dae', S + 'walk_ready_shield.dae', S + 'run_ready_shield.dae',
              [S + f'attack_melee_shield_0{i}.dae' for i in range(1, 7)] + [S + f'attack_melee_shieldarm_0{i}.dae' for i in (1, 2, 3)])
AXE2H = clips(S + 'idle_relax_shield_01.dae', S + 'walk_ready_2h.dae', S + 'run_ready_2h.dae',
              [S + f'attack_melee_2h_0{i}.dae' for i in (1, 2, 3, 4)])
SPEAR = clips(SP + 'idle_relax_shield_celt_01.dae', SP + 'walk_ready_shield.dae', SP + 'run_ready_shield.dae',
              [SP + 'attack_melee_01.dae', SP + 'attack_melee_smallshield.dae'] + [HOP + f'attack_melee_0{i}.dae' for i in (1, 2, 3, 4, 5)])
BOW = clips(AR + 'idle_relax_01.dae', AR + 'walk_ready.dae', AR + 'run_ready.dae', [AR + 'attack_ranged.dae'])
BLOCK = {'block': ('biped/formations/testudo/front_idle.dae', True), 'bwalk': ('biped/formations/testudo/front_walk.dae', True)}
SWORD.update(CHEER, **extra(ready1=S + 'idle_ready_shield_02.dae', ready2=S + 'idle_ready_shield_04.dae', ready3=S + 'idle_ready_shield_06.dae'))
AXE2H.update(CHEER, **extra(ready1=S + 'idle_ready_2h.dae'))
SPEAR.update(CHEER, **extra(ready1=SP + 'idle_ready_shield.dae', ready2=HOP + 'idle_ready_01.dae', ready3=HOP + 'idle_ready_02.dae'))
BOW.update(CHEER, **extra(ready1=AR + 'idle_ready.dae'))
AXE1H = {**{k: v for k, v in SWORD.items()}, 'attack2': (AX + 'attack_melee_shield_01.dae', False), 'attack8': (AX + 'attack_melee_shieldarm_01.dae', False)}
RIDE_SWORD = ride(R + 'idle_shield_ready_01.dae', R + 'trot_shield_ready.dae', R + 'gallop_shield_ready.dae',
                  [R + f'attack_melee_shield_0{i}.dae' for i in (1, 2, 3)], R + 'death_shield_01.dae')
RIDE_SPEAR = ride(R + 'idle_shield_ready_01.dae', RS + 'trot_shield_relax.dae', RS + 'gallop_shield_ready.dae',
                  [RS + f'attack_melee_shield_0{i}.dae' for i in (1, 2, 3)] + [RS + 'attack_melee_shield_reverse_01.dae'], R + 'death_shield_01.dae')
RIDE_AXE = ride(R + 'idle_ready_01.dae', R + 'trot_ready.dae', R + 'gallop_ready.dae',
                [R + f'attack_melee_0{i}.dae' for i in (1, 2, 3)], R + 'death_01.dae')
RIDE_BOW = ride(RA + 'idle_ready.dae', R + 'trot_ready.dae', RA + 'gallop_ready.dae', [RA + 'attack_ranged_hip.dae'], RA + 'death_01.dae')
FOOT = ('idle', 'death1', 'death2')
CZ, GA = 'biped/citizen/', 'biped/gatherer/'


def civil(**kw):
    """Townsfolk: looping work and leisure, and two ways to fall when raiders reach them."""
    c = {k: (p, True) for k, p in kw.items()}
    c.update(death1=(I + 'death_a.dae', False), death2=(I + 'death_b.dae', False), cheer=(I + 'promotion.dae', False))
    return c


# ---------------------------------------------------------------- the roster
def king(weapons):
    return person(face='king', age='young', skin='face_mid', muscle=0.74, weight=0.6, hair='long', hair_color='dark',
                  beard='full', moustache=True, sleeves='red', hauberk=(236, 232, 224), hem=True, trousers='black',
                  boots=(96, 66, 48), surcoat=ROYAL, bracers=True, fur=(214, 196, 168), cloak=ROYAL, brooches=True,
                  helmet=lambda s: gear.crown(s), weapons=weapons)


def jarl():
    return person(face='gaunt', age='old', skin='face_old', muscle=0.76, weight=0.75, hair='long', hair_color='grey',
                  beard='full', moustache=True, sleeves='black', hauberk=(170, 170, 178), trousers='black', boots=(72, 52, 40),
                  bracers=True, fur=(130, 118, 108), cloak=BLACK, brooches=True,
                  helmet=lambda s: gear.helm_spectacle(s, royal=True, crest=True),
                  weapons=[gear.dane_axe(royal=True)])


KING_SHIELD = lambda: gear.round_shield(ROYAL, 1.0)
UNITS = {
    'king_sword': (lambda: king([gear.sword(royal=True), KING_SHIELD(), gear.sheath(royal=True)]), {**SWORD, **BLOCK, **RIDE_SWORD}),
    'king_axe': (lambda: king([gear.dane_axe(royal=True), gear.sheath(royal=True)]), {**AXE2H, **RIDE_AXE}),
    'king_spear': (lambda: king([gear.spear(royal=True, pennant=ROYAL), KING_SHIELD()]), {**SPEAR, **BLOCK, **RIDE_SPEAR}),
    'king_bow': (lambda: king([gear.bow(), gear.quiver((230, 220, 200))]), {**BOW, **RIDE_BOW}),
    # royal army
    'guard': (lambda: person(face='oval', skin='face_mid', hair='short', hair_color='dark', beard='scruffy', moustache=True,
                             sleeves='natural', hauberk=True, surcoat=ROYAL, bracers=True, muscle=0.68,
                             helmet=lambda s: gear.helm_spangen(s),
                             weapons=[gear.round_shield(ROYAL), gear.sword(), gear.sheath()]), {**SWORD, **BLOCK}),
    'spearman': (lambda: person(face='broad', hair='long', hair_color='blond', beard='scruffy', sleeves='brown', hauberk=True,
                                surcoat=ROYAL, helmet=lambda s: gear.helm_nasal(s),
                                weapons=[gear.kite_shield(ROYAL), gear.spear()]), {**SPEAR, **BLOCK}),
    'archer': (lambda: person(face='lean', hair='short', hair_color='brown', muscle=0.6, weight=0.45, sleeves='brown',
                              tunic=ROYAL, leather_vest=(150, 110, 80), bracers=True, helmet=lambda s: gear.helm_spangen(s, mail=False),
                              weapons=[gear.bow(), gear.quiver((200, 40, 36)), gear.sheath()]), BOW),
    'rider': (lambda: person(face='broad', skin='face_mid', hair='long', hair_color='brown', beard='full', moustache=True,
                             sleeves='natural', hauberk=True, surcoat=ROYAL, bracers=True, cloak=ROYAL, muscle=0.68,
                             helmet=lambda s: gear.helm_spangen(s),
                             weapons=[gear.kite_shield(ROYAL), gear.spear(pennant=ROYAL), gear.sheath()]),
              {**RIDE_SPEAR, **{n: SPEAR[n] for n in FOOT}}),
    # northmen
    'raider': (lambda: person(face='heavy', hair='long', hair_color='red', beard='full', moustache=True, sleeves='grey',
                              tunic=NORSE, leather_vest=(120, 88, 66), fur=(150, 132, 112), muscle=0.68,
                              helmet=lambda s: gear.helm_spangen(s, mail=False),
                              weapons=[gear.round_shield(NORSE), gear.axe()]), {**AXE1H, **BLOCK}),
    'berserker': (lambda: person(face='heavy', skin='face_mid', tone=(245, 232, 220), hair='long', hair_color='red', beard='full',
                                 moustache=True, muscle=0.92, weight=0.65, bare_chest=True, trousers='grey', bracers=True,
                                 fur=(120, 96, 76), weapons=[gear.dane_axe()]), AXE2H),
    'huscarl': (lambda: person(face='broad', skin='face_mid', hair='long', hair_color='blond', beard='full', moustache=True,
                               sleeves='blue', hauberk=(186, 186, 192), bracers=True, fur=(110, 100, 92), muscle=0.76, weight=0.65,
                               helmet=lambda s: gear.helm_spectacle(s), weapons=[gear.round_shield(NORSE), gear.spear()]), {**SPEAR, **BLOCK}),
    'hunter': (lambda: person(face='lean', hair='long', hair_color='brown', beard='scruffy', sleeves='brown', tunic=(92, 90, 66),
                              hood=(84, 72, 52), muscle=0.6, weight=0.45, bracers=True,
                              weapons=[gear.bow(), gear.quiver((90, 90, 100))]), BOW),
    'jarl': (jarl, AXE2H),
    'norse_rider': (lambda: person(face='oval', skin='face_mid', hair='long', hair_color='black', beard='full', moustache=True,
                                   sleeves='black', hauberk=(180, 180, 186), surcoat=NORSE, cloak=NORSE, bracers=True,
                                   helmet=lambda s: gear.helm_nasal(s), weapons=[gear.axe(), gear.round_shield(NORSE, 0.85)]),
                    {**RIDE_AXE, **{n: AXE2H[n] for n in FOOT}}),
    # villagers
    'man': (lambda: person(face='oval', skin='face_mid', hair='short', hair_color='brown', beard='scruffy', sleeves='natural',
                           tunic=WOOL['rust'], muscle=0.5, weight=0.5, boots=(112, 84, 62)),
            civil(idle=CZ + 'idle_relax_m.dae', idle2=CZ + 'idle_relax_m_a.dae', idle3=CZ + 'idle_relax_m_e.dae',
                  talk=CZ + 'idle_minister_01.dae', walk=CZ + 'walk_relax_m.dae', run=CZ + 'jog_m.dae', pray=CZ + 'pray.dae')),
    'woman': (lambda: person(face='woman', female=True, hair='long', hair_color='brown', sleeves='natural', muscle=0.45, weight=0.45,
                             skirt_dress=(120, 130, 150), tunic=(130, 88, 66), apron=(212, 202, 180), trousers='natural',
                             boots=(120, 90, 66)),
              civil(idle=CZ + 'idle_relax_f.dae', idle2=CZ + 'idle_relax_f_long.dae', idle3=CZ + 'idle_relax_f_short.dae',
                    talk=CZ + 'idle_minister_02.dae', walk=CZ + 'walk_relax_f.dae', run=CZ + 'jog_f.dae', pray=CZ + 'pray.dae',
                    work=GA + 'gather_fruit_f.dae')),
    'farmer': (lambda: person(face='broad', skin='face_mid', tone=(240, 226, 212), hair='short', hair_color='black', beard='scruffy',
                              moustache=True, sleeves='natural', tunic=WOOL['green'], muscle=0.62, weight=0.5, boots=(104, 78, 56),
                              weapons=[gear.hoe()]),
               civil(idle=GA + 'idle_hoe_01.dae', idle2=GA + 'idle_hoe_03.dae', walk=GA + 'walk_hoe.dae', run=CZ + 'jog_m.dae',
                     work=GA + 'farming.dae')),
    'mason': (lambda: person(face='heavy', hair='short', hair_color='brown', beard='full', sleeves='grey', leather_vest=(124, 92, 66),
                             tunic=WOOL['brown'], muscle=0.78, weight=0.62, bracers=True, weapons=[gear.hammer()]),
              civil(idle=GA + 'idle_axe_01.dae', idle2=GA + 'idle_axe_03.dae', walk=GA + 'walk_axe.dae', run=CZ + 'jog_m.dae',
                    work=CZ + 'build.dae', chop=GA + 'gather_wood.dae')),
}

if __name__ == '__main__':
    for name in sys.argv[1:] or list(UNITS):
        build, c = UNITS[name]
        bake(name, build(), biped(c))
