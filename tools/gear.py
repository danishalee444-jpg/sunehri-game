"""Armour, weapons and regalia, built procedurally.

Worn items are in the bind pose of the fitted body; held items are in the local space of the
0 A.D. prop point they hang from (Y along the weapon, shields face +Z). Colours are sRGB.
"""
import numpy as np

import geom
from bake import Piece, WEAPON
from kit import L

STEEL = (214, 214, 220)
IRON = (150, 146, 146)
DARK_IRON = (108, 104, 104)
WHITE = (255, 255, 255)
BONE = (225, 215, 190)

# size of one texture tile, in game units (1 unit is about 0.42 m)
TILE = dict(chain=0.4, wool=0.55, linen=0.5, leather=1.1, fur=0.85, steel=1.4, gold=0.8, wood=1.7, trim=0.55,
            blanket=1.6, shield=1.9, flat=1.0, coat=1.0, sheep=1.0)


def piece(mesh, layer, tint=WHITE, metal=0.0, rough=1.0, **kw):
    if kw.get('attach') == 'weapon_R':
        kw.setdefault('flags', WEAPON)
    return Piece(mesh, L[layer], tint, metal, rough, **kw)


def steel(mesh, tint=STEEL, rough=1.0, **kw):
    return piece(mesh, 'steel', tint, 0.95, rough, **kw)


def gold(mesh, **kw):
    return piece(mesh, 'gold', WHITE, 1.0, 1.0, **kw)


def tiled(mesh, layer):
    """Scale uvs of a procedural mesh from game units to texture tiles."""
    return geom.Mesh(mesh.pos, mesh.tri, mesh.uv / TILE[layer], mesh.nrm)


def worn(mesh, layer, tint=WHITE, metal=0.0, rough=1.0, bone='head', **kw):
    """A rigid item skinned to a single bone, built in bind space with uvs in game units."""
    return piece(tiled(mesh, layer), layer, tint, metal, rough, bones=[bone], weights=np.ones((len(mesh.pos), 1)), **kw)


def held(mesh, layer, point, tint=WHITE, metal=0.0, rough=1.0, **kw):
    return piece(tiled(mesh, layer), layer, tint, metal, rough, attach=point, **kw)


def ring(radius_x, radius_z, y, centre_z, thick, segments=24, arc=(0, 2 * np.pi)):
    a = np.linspace(*arc, segments + 1)
    path = np.c_[np.sin(a) * radius_x, np.full(len(a), y), centre_z + np.cos(a) * radius_z]
    return geom.tube(path, thick, sides=6)


def cross_sweep(levels, profile):
    """Blades: at each (y, half_width, half_thickness) sweep a cross-section in the x-z plane."""
    prof = np.asarray(profile, float)
    P = np.zeros((len(levels), len(prof), 3))
    for i, (y, w, t) in enumerate(levels):
        P[i] = np.c_[prof[:, 0] * t, np.full(len(prof), y), prof[:, 1] * w]
    u, v = np.meshgrid(np.linspace(0, 0.6, len(prof)), [lv[0] for lv in levels])
    return geom.grid(P, np.dstack([u, v]))


BLADE = [(0, 1), (0.8, 0.45), (0.45, 0), (0.8, -0.45), (0, -1), (-0.8, -0.45), (-0.45, 0), (-0.8, 0.45), (0, 1)]
LEAF = [(0, 1), (1, 0), (0, -1), (-1, 0), (0, 1)]


# ---------------------------------------------------------------- held weapons
def sword(royal=False, point='weapon_R'):
    hilt = gold if royal else (lambda m, **kw: steel(m, IRON, **kw))
    blade = cross_sweep([(0.15, .082, .024), (0.5, .078, .021), (1.1, .072, .019), (1.65, .062, .015), (1.9, .04, .01), (2.04, .002, .002)], BLADE)
    out = [steel(tiled(blade, 'steel'), rough=0.8, attach=point, lods=(None, None, 24))]
    out.append(hilt(tiled(geom.tube([(0, .14, -.17), (0, .125, -.08), (0, .125, .08), (0, .14, .17)], [.028, .04, .04, .028], 8, flat=0.8), 'gold'), attach=point, lods=(None, None, 0)))
    out.append(held(geom.tube([(0, -.19, 0), (0, -.05, 0), (0, .11, 0)], [.04, .046, .04], 8), 'leather', point, (120, 80, 58), lods=(None, None, 0)))
    out.append(hilt(tiled(geom.ball((0, -.235, 0), .062, (0.75, 0.85, 1.25)), 'gold'), attach=point, lods=(None, 40, 0)))
    if royal:
        out += [piece(geom.ball((s * .045, -.235, 0), .022, segments=6, rings=4), 'flat', (200, 20, 30), 0.3, 0.25, attach=point, lods=(None, 0, 0)) for s in (1, -1)]
    return out


def _haft(y0, y1, radius, point, lods=(None, 24, 8)):
    path = [(0, y, 0) for y in np.linspace(y0, y1, 5)]
    return held(geom.tube(path, radius, 7), 'wood', point, (190, 160, 130), lods=lods)


def _axe_head(outline, thick, point, royal=False, tint=STEEL):
    head = geom.plate(outline, thick, lambda u, v, w: (w, v, u))
    return steel(tiled(head, 'steel'), tint, attach=point, lods=(None, None, 30))


def axe(point='weapon_R'):
    head = _axe_head([(-.07, .98), (.06, .99), (.17, .95), (.36, .80), (.43, 1.03), (.40, 1.30), (.18, 1.17), (.06, 1.19), (-.07, 1.20)],
                     [.1, .1, .055, .008, .006, .008, .055, .1, .1], point)
    return [_haft(-.36, 1.28, .04, point), head,
            held(geom.tube([(0, -.34, 0), (0, .12, 0)], .046, 7), 'leather', point, (110, 75, 55), lods=(None, 0, 0))]


def hoe(point='weapon_R'):
    blade = geom.plate([(-.03, 1.30), (.34, 1.20), (.40, .98), (.30, .96), (.22, 1.14), (-.03, 1.18)], .03, lambda u, v, w: (u, v, w))
    return [_haft(-.55, 1.32, .036, point), steel(tiled(blade, 'steel'), IRON, attach=point, lods=(None, None, 12))]


def hammer(point='weapon_R'):
    head = geom.tube([(-.2, .72, 0), (.2, .72, 0)], .11, 8)
    return [_haft(-.2, .72, .034, point), steel(tiled(head, 'steel'), IRON, attach=point, lods=(None, 24, 12))]


def dane_axe(point='weapon_R', royal=False):
    head = _axe_head([(-.1, 1.42), (.07, 1.43), (.2, 1.34), (.5, 1.02), (.62, 1.36), (.63, 1.66), (.54, 1.90), (.24, 1.69), (.07, 1.70), (-.1, 1.66)],
                     [.11, .11, .06, .008, .006, .006, .008, .06, .11, .11], point)
    out = [_haft(-.95, 1.86, .044, point), head,
           held(geom.tube([(0, -.3, 0), (0, .3, 0)], .05, 7), 'leather', point, (110, 75, 55), lods=(None, 0, 0)),
           steel(tiled(geom.tube([(0, -.97, 0), (0, -.86, 0)], .055, 7), 'steel'), IRON, attach=point, lods=(None, 12, 0))]
    if royal:
        out += [gold(tiled(geom.tube([(0, y, 0), (0, y + .06, 0)], .058, 8), 'gold'), attach=point, lods=(None, 0, 0)) for y in (1.2, 1.32, .36, -.38)]
    return out


def spear(point='weapon_R', royal=False, pennant=None):
    blade = cross_sweep([(2.26, .03, .03), (2.42, .12, .022), (2.62, .095, .018), (2.82, .045, .012), (2.98, .002, .002)], LEAF)
    metal = gold if royal else (lambda m, **kw: steel(m, IRON, **kw))
    out = [_haft(-1.9, 2.14, .037, point), steel(tiled(blade, 'steel'), attach=point, lods=(None, None, 16)),
           metal(tiled(geom.tube([(0, 2.05, 0), (0, 2.28, 0)], [.05, .032], 8), 'gold'), attach=point, lods=(None, 12, 0)),
           metal(tiled(geom.tube([(0, -2.02, 0), (0, -1.86, 0)], [.008, .044], 7), 'gold'), attach=point, lods=(None, 12, 0))]
    if pennant:
        flag = geom.plate([(.03, 1.98), (.72, 1.80), (.34, 1.66), (.66, 1.44), (.03, 1.5)], .012, lambda u, v, w: (w, v, -u))
        out.append(held(flag, 'linen', point, pennant, lods=(None, None, 12)))
    return out


def arrow(tail, direction, fletch_tint, lods=(None, 0, 0), point='quiver_R', length=1.55):
    d = np.asarray(direction, float) / np.linalg.norm(direction)
    tail = np.asarray(tail, float)
    out = [held(geom.tube([tail - d * length * .62, tail + d * .02], .013, 4), 'wood', point, BONE, lods=lods)]
    side = np.cross(d, (0, 0, 1))
    side /= np.linalg.norm(side)
    other = np.cross(d, side)
    for axis in (side, -0.5 * side + 0.86 * other, -0.5 * side - 0.86 * other):
        pts = [tail - d * .24, tail - d * .18 + axis * .055, tail - d * .04 + axis * .05, tail - d * .02]
        quad = geom.Mesh(pts, [(0, 1, 2), (0, 2, 3)], [(0, 0), (.1, 0), (.1, .2), (0, .2)])
        out.append(held(quad, 'linen', point, fletch_tint, lods=lods))
    return out


def quiver(fletch_tint, point='quiver_R'):
    a, b = np.array((.08, -.22, 0)), np.array((-.52, .82, 0))
    body = geom.tube(np.linspace(a, b, 5), [.09, .12, .13, .14, .15], 9)
    out = [held(body, 'leather', point, (150, 105, 75), lods=(None, 40, 14)),
           held(geom.ball(a, .095, segments=8, rings=4), 'leather', point, (110, 75, 55), lods=(None, 0, 0)),
           held(geom.tube([b - (b - a) * .06, b], .158, 9), 'leather', point, (90, 58, 40), lods=(None, 30, 0))]
    d = (b - a) / np.linalg.norm(b - a)
    rng = np.random.default_rng(5)
    for i, (dx, dz) in enumerate(((0, 0), (.07, .05), (-.06, .06), (.05, -.07), (-.07, -.04), (0, .085))):
        tail = b + d * (.27 + rng.random() * .08) + np.array((dx, 0, dz))
        out += arrow(tail, d + np.array((dx, 0, dz)) * .5, fletch_tint, lods=(None, None if i < 3 else 0, 0), point=point, length=1.1)
    return out


def sheath(royal=False, point='sheath_01_R'):
    body = geom.tube([(0, .16, 0), (0, -.6, 0), (0, -1.5, 0), (0, -1.82, 0)], [.1, .095, .08, .045], 8, flat=0.45)
    out = [held(body, 'leather', point, (92, 58, 40), lods=(None, 24, 8))]
    metal = gold if royal else (lambda m, **kw: steel(m, IRON, **kw))
    out.append(metal(tiled(geom.tube([(0, .06, 0), (0, .2, 0)], .108, 8, flat=0.48), 'gold'), attach=point, lods=(None, 0, 0)))
    out.append(metal(tiled(geom.tube([(0, -1.86, 0), (0, -1.62, 0)], [.02, .072], 8, flat=0.5), 'gold'), attach=point, lods=(None, 0, 0)))
    return out


def bow(point='weapon_L'):
    y = np.linspace(-1.62, 1.82, 15)
    z = -0.46 * np.abs((y - 0.1) / 1.72) ** 2.2
    radius = 0.052 - 0.034 * np.abs((y - 0.1) / 1.72)
    out = [held(geom.tube(np.c_[np.zeros_like(y), y, z], radius, 6, flat=0.75), 'wood', point, (168, 120, 82), lods=(None, 50, 20)),
           held(geom.tube([(0, -1.6, z[0]), (0, .1, z[0]), (0, 1.8, z[-1])], .007, 3), 'linen', point, BONE, lods=(None, None, 0)),
           held(geom.tube([(0, -.16, 0), (0, .24, 0)], .062, 8), 'leather', point, (100, 66, 46), lods=(None, 0, 0))]
    return out


# ---------------------------------------------------------------- shields
def _disc(radius, z_at, segments, radii, uv_scale, flip=False):
    a = np.linspace(0, 2 * np.pi, segments + 1)
    P = np.array([np.c_[np.cos(a) * r * radius, np.sin(a) * r * radius, np.full(len(a), z_at(r))] for r in radii])
    uv = P[..., :2] / (2 * radius) * uv_scale + 0.5
    uv[..., 1] = 1 - uv[..., 1]
    m = geom.grid(P[::-1] if flip else P, uv[::-1] if flip else uv)
    return m


def round_shield(paint, radius=0.98, point='shield'):
    front = lambda r: 0.11 - 0.07 * r * r
    back = lambda r: 0.075 - 0.07 * r * r
    radii = (0.02, 0.22, 0.45, 0.7, 0.88, 1.0)
    face = _disc(radius, front, 24, radii, 1.0)
    rear = _disc(radius, back, 24, radii, 2 * radius / TILE['wood'], flip=True)
    a = np.linspace(0, 2 * np.pi, 33)
    rim = geom.tube(np.c_[np.cos(a) * radius, np.sin(a) * radius, np.full(len(a), 0.022)], 0.03, sides=5)
    boss = geom.lathe([(.21, 0), (.19, .025), (.165, .03), (.15, .085), (.11, .14), (.06, .17), (.002, .182)], 12)
    boss = geom.Mesh(boss.pos[:, [0, 2, 1]] * (1, -1, 1) + (0, 0, 0.1), boss.tri, boss.uv)
    boss = geom.Mesh(boss.pos * (1, -1, 1), boss.tri, boss.uv)
    out = [piece(face, 'shield', paint, attach=point, lods=(None, 80, 24)),
           piece(rear, 'wood', (170, 140, 110), attach=point, lods=(None, 40, 12)),
           held(rim, 'leather', point, (105, 70, 48), lods=(None, 70, 24)),
           steel(tiled(boss, 'steel'), IRON, attach=point, lods=(None, 40, 12)),
           held(geom.tube([(-.3, 0, -.04), (.3, 0, -.04)], .05, 6), 'wood', point, lods=(None, 0, 0))]
    for k in range(10):
        ang = k / 10 * 2 * np.pi
        out.append(steel(geom.ball((np.cos(ang) * radius * .93, np.sin(ang) * radius * .93, .055), .028, segments=6, rings=4), IRON, attach=point, lods=(None, 0, 0)))
    return out


def kite_shield(paint, point='shield'):
    ys = np.array([.92, .86, .74, .52, .2, -.2, -.65, -1.1, -1.48, -1.78])
    ws = np.array([.05, .38, .57, .66, .64, .55, .41, .26, .13, .012])
    cols = np.linspace(-1, 1, 9)
    P = np.array([[(c * w, y, 0.13 * (1 - c * c) - 0.02) for c in cols] for y, w in zip(ys, ws)])
    uv = np.dstack([P[..., 0] / 1.5 + 0.5, 0.5 - (P[..., 1] + .2) / 2.8])
    face = geom.grid(P, uv)
    rear = geom.grid((P + (0, 0, -.035))[:, ::-1], (P[:, ::-1, :2]) / TILE['wood'])
    edge = np.vstack([P[:, 0], P[::-1, -1]])
    edge = np.vstack([edge, edge[:1]]) + (0, 0, -.015)
    boss = geom.ball((0, .12, .11), .16, (1, 1, .75), segments=12, rings=7)
    return [piece(face, 'shield', paint, attach=point, lods=(None, 60, 20)),
            piece(rear, 'wood', (170, 140, 110), attach=point, lods=(None, 30, 10)),
            steel(tiled(geom.tube(edge, .026, sides=5), 'steel'), IRON, attach=point, lods=(None, 60, 20)),
            steel(tiled(boss, 'steel'), STEEL, attach=point, lods=(None, 30, 8))]


# ---------------------------------------------------------------- headgear (bind space, skinned to the head)
class Skull:
    """Measurements of one fitted head."""

    def __init__(self, pos, eyes, chin_y):
        self.eye_y = float(eyes[:, 1].mean())
        self.eye_x = float(np.abs(eyes[:, 0]).mean())
        self.eye_z = float(eyes[:, 2].mean())
        self.top = float(pos[:, 1].max())
        self.chin = float(chin_y)
        self.brim = self.eye_y + 0.135
        band = pos[np.abs(pos[:, 1] - self.brim) < 0.05]
        self.rx = float(np.percentile(np.abs(band[:, 0]), 92)) + 0.034
        front, back = float(band[:, 2].max()), float(band[:, 2].min())
        self.cz = (front + back) / 2
        self.rz = (front - back) / 2 + 0.04
        self.face_z = float(pos[(np.abs(pos[:, 1] - self.eye_y) < 0.08) & (np.abs(pos[:, 0]) < 0.12), 2].max())
        self.nose_z = float(pos[(pos[:, 1] < self.eye_y - 0.03) & (pos[:, 1] > self.eye_y - 0.2) & (np.abs(pos[:, 0]) < 0.05), 2].max())

    def dome(self, profile, pad=0.05, segments=20, scale=1.0):
        H = self.top - self.brim + pad
        prof = [(r * self.rx * scale, h * H) for r, h in profile]
        return geom.lathe(prof, segments, centre=(0, self.brim, self.cz), stretch=(1, self.rz / self.rx), uv=(2 * np.pi * self.rx, 1.0))

    def point(self, angle, r, h):
        """on the dome surface: angle 0 = front"""
        return (np.sin(angle) * r * self.rx, self.brim + h, self.cz + np.cos(angle) * r * self.rz)


ROUND = [(1.0, 0), (1.005, .22), (.95, .5), (.8, .76), (.54, .95), (.26, 1.04), (.012, 1.07)]
CONE = [(1.0, 0), (.97, .26), (.84, .58), (.63, .88), (.4, 1.14), (.18, 1.34), (.012, 1.46)]


def _band(s, height=0.075, tint=IRON, royal=False):
    m = geom.lathe([(s.rx * .99, -.012), (s.rx * 1.05, .004), (s.rx * 1.05, height), (s.rx * .99, height + .012)], 24,
                   centre=(0, s.brim, s.cz), stretch=(1, s.rz / s.rx), uv=(2 * np.pi * s.rx, 1.0))
    if royal:
        return worn(m, 'gold', WHITE, 1.0, lods=(None, 48, 20))
    return worn(m, 'steel', tint, 0.95, lods=(None, 48, 20))


def _ribs(s, profile, angles, royal=False):
    H = s.top - s.brim + 0.05
    out = []
    for a in angles:
        path = [s.point(a, r * 1.012 + .004, h * H) for r, h in profile]
        m = geom.tube(path, 0.022, sides=5, flat=0.5)
        out.append(worn(m, 'gold' if royal else 'steel', WHITE if royal else IRON, 1.0, lods=(None, 16, 0)))
    return out


def _nasal(s, royal=False):
    y0, y1 = s.brim + 0.02, s.eye_y - 0.14
    front = s.cz + s.rz * 1.05

    def place(u, v, w):
        t = np.clip((y0 - v) / (y0 - y1), 0, 1)
        return (u, v, front * (1 - t) + (s.nose_z + 0.035) * t + w)

    m = geom.plate([(-.034, y0), (-.022, y0 - .1), (-.03, y1), (.03, y1), (.022, y0 - .1), (.034, y0)], .018, place)
    return worn(m, 'gold' if royal else 'steel', WHITE if royal else IRON, 1.0, lods=(None, None, 0))


def aventail(s, lods=(None, 90, 24)):
    """Mail curtain protecting the neck."""
    y0, y1 = s.brim + 0.02, s.chin - 0.13
    prof = [(s.rx * 1.14, y1 - y0), (s.rx * 1.1, (y1 - y0) * .55), (s.rx * 1.035, (y1 - y0) * .2), (s.rx * 1.0, 0)]
    m = geom.lathe(prof, 20, centre=(0, y0, s.cz), stretch=(1, s.rz / s.rx), arc=(1.05, 2 * np.pi - 1.05), uv=(2 * np.pi * s.rx, 1.0))
    return worn(m, 'chain', STEEL, 0.8, lods=lods)


def helm_nasal(s, mail=True):
    """Conical helmet with nose guard."""
    out = [worn(s.dome(CONE), 'steel', STEEL, 0.95, lods=(None, 90, 36)), _band(s), _nasal(s), *_ribs(s, CONE, (0, np.pi))]
    return out + ([aventail(s)] if mail else [])


def helm_spangen(s, mail=True, royal=False):
    """Four-plate Spangenhelm."""
    out = [worn(s.dome(ROUND), 'steel', (170, 166, 162), 0.95, lods=(None, 90, 36)), _band(s, royal=royal),
           *_ribs(s, ROUND, (0, np.pi / 2, np.pi, -np.pi / 2), royal), _nasal(s, royal)]
    return out + ([aventail(s)] if mail else [])


def helm_spectacle(s, mail=True, royal=False, crest=False):
    """Gjermundbu style: rounded cap with a spectacle guard."""
    metal = ('gold', WHITE) if royal else ('steel', IRON)
    out = [worn(s.dome(ROUND), 'steel', (158, 154, 150), 0.95, rough=1.1, lods=(None, 90, 36)), _band(s, royal=royal),
           *_ribs(s, ROUND, (0, np.pi), royal)]
    z = s.face_z + 0.02
    for side in (1, -1):
        # the guard hangs from the brow band and runs under each eye to the nose bar
        path = [(side * (s.eye_x + .1), s.brim + .02, z - .085), (side * (s.eye_x + .093), s.eye_y - .02, z - .05),
                (side * (s.eye_x + .045), s.eye_y - .072, z - .008), (side * (s.eye_x - .02), s.eye_y - .07, z + .012),
                (side * .03, s.eye_y - .025, s.nose_z - .005)]
        out.append(worn(geom.tube(path, .026, sides=5, flat=.4), metal[0], metal[1], 1.0, lods=(None, 30, 0)))
    bar = geom.tube([(0, s.brim + .03, s.cz + s.rz * 1.05), (0, s.eye_y, s.nose_z + .012), (0, s.eye_y - .13, s.nose_z + .04)], [.026, .022, .018], 5, flat=.6)
    out.append(worn(bar, metal[0], metal[1], 1.0, lods=(None, 16, 0)))
    if crest:
        H = s.top - s.brim + .05
        pts = [s.point(0, r * 1.02, h * H + .03) for r, h in ROUND] + [s.point(np.pi, r * 1.02, h * H + .03) for r, h in ROUND[::-1]]
        out.append(worn(geom.tube(pts, .03, sides=5, flat=.45), metal[0], metal[1], 1.0, lods=(None, 40, 12)))
    return out + ([aventail(s)] if mail else [])


def crown(s):
    y = s.brim + 0.035
    rx, rz = s.rx + 0.006, s.rz + 0.008
    band = geom.lathe([(rx * .99, 0), (rx * 1.04, .012), (rx * 1.04, .085), (rx * .99, .1)], 32, centre=(0, y, s.cz), stretch=(1, rz / rx), uv=(2 * np.pi * rx, 1.0))
    out = [worn(band, 'gold', WHITE, 1.0, lods=(None, 64, 24))]
    for k in range(8):
        a = k / 8 * 2 * np.pi
        tall = .15 if k % 2 == 0 else .095
        t = np.array((np.cos(a), 0, -np.sin(a)))          # tangent

        def place(u, v, w, a=a, t=t):
            p = np.array((np.sin(a) * rx * 1.015, y + .09 + v, s.cz + np.cos(a) * rz * 1.015))
            return tuple(p + t * u + np.array((np.sin(a), 0, np.cos(a))) * (w + v * .12))

        pt = geom.plate([(-.05, 0), (.05, 0), (.018, tall * .55), (.038, tall * .76), (0, tall), (-.038, tall * .76), (-.018, tall * .55)], .016, place)
        out.append(worn(pt, 'gold', WHITE, 1.0, lods=(None, None, 6 if k % 2 == 0 else 0)))
        gem = geom.ball((np.sin(a) * rx * 1.045, y + .048, s.cz + np.cos(a) * rz * 1.045), .021, segments=6, rings=4)
        out.append(worn(gem, 'flat', (196, 18, 32) if k % 2 == 0 else (30, 70, 170), 0.35, 0.2, lods=(None, 0, 0)))
    return out


# ---------------------------------------------------------------- cloak
def cloak(tint, length=2.75, width=0.82, lods=(None, 70, 28)):
    """Hangs from the shoulders, following the cape bones of the skeleton."""
    rows, cols = 13, 13
    top = 3.5
    ys = top - np.linspace(0, 1, rows) ** 1.05 * length
    P = np.zeros((rows, cols, 3))
    for i, y in enumerate(ys):
        f = (top - y) / length
        half = 0.47 + (width - 0.47) * min(1, f * 1.4)
        z = np.interp(y, [ys[-1], 1.4, 2.1, 2.75, 3.1, 3.35, top], [-.7, -.66, -.57, -.52, -.45, -.38, -.27])
        for j in range(cols):
            c = j / (cols - 1) * 2 - 1
            fold = 0.055 * np.sin(j * 2.2 + 0.4) * min(1, f * 2) + 0.02 * np.sin(j * 4.7 + i * .8) * f
            wrap = abs(c) ** 3 * (0.30 - 0.18 * min(1, f * 2.5))
            drop = abs(c) ** 2 * 0.1 * max(0, 1 - f * 4)
            P[i, j] = (c * half, y - drop, z + wrap + fold)
    m = geom.grid(P[:, ::-1])
    u, v = np.meshgrid(np.linspace(0, 1.7, cols), top - ys)
    m = geom.Mesh(m.pos, m.tri, np.dstack([u, v]).reshape(-1, 2))
    bones = ['chest', 'cape1', 'cape2', 'cape3']
    anchor = [3.62, 3.3, 2.7, 2.05]
    W = np.zeros((len(m.pos), 4))
    for k, y in enumerate(np.clip(m.pos[:, 1], anchor[-1], anchor[0])):
        a = next(i for i in range(3) if y >= anchor[i + 1])
        t = (anchor[a] - y) / (anchor[a] - anchor[a + 1])
        W[k, a], W[k, a + 1] = 1 - t, t
    return piece(tiled(m, 'wool'), 'wool', tint, bones=bones, weights=W, lods=lods, shade=False)


def brooch(point_y=3.36):
    out = []
    for side in (1, -1):
        out.append(worn(geom.ball((side * .3, point_y, .27), .075, (1, 1, .4), segments=10, rings=5), 'gold', WHITE, 1.0, bone='chest', lods=(None, 20, 0)))
    chain = geom.tube([(-.3, point_y - .03, .29), (-.12, point_y - .12, .34), (.12, point_y - .12, .34), (.3, point_y - .03, .29)], .016, sides=5)
    out.append(worn(chain, 'gold', WHITE, 1.0, bone='chest', lods=(None, 0, 0)))
    return out
