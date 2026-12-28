"""Buildings, ships, trees and rocks: static meshes grouped by texture, plus a collision footprint.
Run: python -I tools/build_world.py [name ...]"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assetlib as A  # noqa: E402
from collada import Dae, norm_name  # noqa: E402
from units import material_mode, find_point  # noqa: E402

CELL = 0.5   # collision raster, game units
SKIP = ('decal', 'particle', 'destruction', 'scaf', 'rubble', 'garrison', 'construction', 'smoke', 'fire', 'byzantines/wall_gate_door', 'fauna', 'donkey')

_dae = {}


def dae(path):
    if path not in _dae:
        _dae[path] = Dae(A.read(path))
    return _dae[path]


def skinned(mesh, sk, g, pose):
    """Vertices of a skinned mesh posed by the last frame of an animation (matched by bone name)."""
    anim = dae(pose)
    channels = anim.animations()
    over = anim.sample(channels, max(c[2][-1] for c in channels))
    by_name = {n.name: n for n in anim.nodes}
    mats = []
    for joint, ibm in zip(sk['joints'], sk['ibm']):
        node = by_name.get(joint.name)
        world = anim.world_file(node, over) if node else mesh.world_file(joint)
        mats.append(world @ ibm @ sk['bsm'])
    mats = np.array(mats)
    index = g['vi']
    per_vertex = np.einsum('vk,vkij->vij', sk['W'][index], mats[sk['J'][index]])
    pos = np.einsum('vij,vj->vi', per_vertex, np.c_[g['pos'], np.ones(len(g['pos']))])[:, :3]
    nrm = np.einsum('vij,vj->vi', per_vertex[:, :3, :3], g['nrm'])
    return pos, nrm / (np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9)


def collect(actor, T, want, out, depth=0, override_tex=None, pose=None):
    a = A.resolve_actor(actor, want)
    if a['decal'] or not a['mesh']:
        return
    path = f"meshes/{a['mesh']}"
    if not A.exists(path):
        print('  missing mesh', path)
        return
    d = dae(path)
    mode = material_mode(a['material'])
    tex = a['textures'].get('baseTex') or override_tex
    ao = a['textures'].get('aoTex')
    norm = a['textures'].get('normTex')
    spec = a['textures'].get('specTex')
    norm = None if not norm or 'default_norm' in norm else norm
    spec = None if not spec or 'null_' in spec else spec
    for node in d.nodes:
        meshes = [(g, None) for g in node.geom]
        for c in node.ctrl:
            sk = d.skin(c)
            meshes.append((sk['source'], sk))
        for gid, sk in meshes:
            g = d.geometry(gid)
            if g is None or tex is None:
                continue
            if sk is not None and pose:
                posed, normals = skinned(d, sk, g, pose)
                M = T @ d.C
                pos = posed @ M[:3, :3].T + M[:3, 3]
                nrm = normals @ np.linalg.inv(M[:3, :3])
            else:
                W = d.world_file(node) if sk is None else sk['bsm']
                M = T @ d.C @ W
                pos = g['pos'] @ M[:3, :3].T + M[:3, 3]
                nrm = g['nrm'] @ np.linalg.inv(M[:3, :3])
            nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9
            if np.linalg.det(M[:3, :3]) < 0:      # mirrored node: restore winding
                order = np.arange(len(pos)).reshape(-1, 3)[:, [0, 2, 1]].ravel()
                pos, nrm = pos[order], nrm[order]
                g = {**g, 'uv': g['uv'][order], 'uv1': g['uv1'][order]}
            out.append(dict(tex=tex, ao=ao, norm=norm, spec=spec, mode=mode, color=a['color'], pos=pos, nrm=nrm, uv=g['uv'], uv1=g['uv1']))
    if depth > 4:
        return
    for ap, sub in a['props']:
        if not sub or any(s in sub for s in SKIP):
            continue
        child = T
        if ap and ap != 'root':
            hit = find_point(d.nodes, ap)
            if hit is None:
                continue
            child = T @ d.C @ d.world_file(hit) @ np.linalg.inv(d.C)
        try:
            collect(sub, child, want, out, depth + 1, tex)
        except (KeyError, FileNotFoundError, StopIteration) as e:
            print('  skipped prop', sub, repr(e)[:80])


def texture_name(tex, ao=False):
    return tex.rsplit('.', 1)[0].replace('/', '_')


saved = set()


def save_texture(tex, mode, size, color=None):
    name = texture_name(tex) + ('' if mode != 'object' else '_obj')
    if name not in saved:
        img = A.image(tex)
        k = min(1.0, size / max(img.size))
        if k < 1:
            img = img.resize((int(img.width * k), int(img.height * k)), Image.LANCZOS)
        if 'byz' in tex:                       # the castle is grey field stone, not Mediterranean brick
            a = np.asarray(img.convert('RGBA')).astype(np.float32)
            grey = a[..., :3].mean(2, keepdims=True)
            a[..., :3] = np.clip((a[..., :3] * .34 + grey * .66) * np.array((.93, .90, .86)), 0, 255)
            img = Image.fromarray(a.astype(np.uint8), 'RGBA')
        if mode == 'object':
            a = np.asarray(img).astype(np.float32) / 255
            col = np.array(color or (110, 90, 60), np.float32) / 255
            a[..., :3] *= col * (1 - a[..., 3:]) + a[..., 3:]
            a[..., 3] = 1
            img = Image.fromarray((a * 255).astype(np.uint8), 'RGBA')
        if mode == 'opaque':
            img = img.convert('RGB')
        if mode == 'player':
            alpha = img.split()[3].point(lambda v: 128 + v // 2)
            img.putalpha(alpha)
        A.save_webp(img, A.OUT / 'world' / 'tex' / f'{name}.webp', 80)
        saved.add(name)
    return name


def footprint(groups):
    """Cells that block a walking character: any surface between knee and head height."""
    pts = []
    for g in groups:
        if g['mode'] == 'cutout':
            continue
        tri = g['pos'].reshape(-1, 3, 3)
        ymin, ymax = tri[:, :, 1].min(1), tri[:, :, 1].max(1)
        tri = tri[(ymax > 1.0) & (ymin < 3.0) & (ymax - ymin > 0.25)]
        for t in tri:
            e = max(np.linalg.norm(t[1] - t[0]), np.linalg.norm(t[2] - t[0]), np.linalg.norm(t[2] - t[1]))
            n = max(2, int(e / (CELL * 0.6)) + 1)
            u, v = np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, n))
            keep = u + v <= 1.0001
            u, v = u[keep][:, None], v[keep][:, None]
            p = t[0] + (t[1] - t[0]) * u + (t[2] - t[0]) * v
            p = p[(p[:, 1] > 0.6) & (p[:, 1] < 3.0)]
            if len(p):
                pts.append(p[:, [0, 2]])
    if not pts:
        return None, np.zeros(1, np.uint8)
    p = np.vstack(pts)
    lo = p.min(0)
    size = np.floor((p.max(0) - lo) / CELL).astype(int) + 1
    grid = np.zeros((size[1], size[0]), np.uint8)
    ij = np.floor((p - lo) / CELL).astype(int)
    grid[ij[:, 1], ij[:, 0]] = 1
    return dict(x=round(float(lo[0]), 2), z=round(float(lo[1]), 2), w=int(size[0]), h=int(size[1]), cell=CELL), grid.ravel()


POSES = {'gate': 'animation/mechanical/celt_wall_gate_open.dae'}


def bake(name, actor, want=(), tex_size=1024, solid=True):
    out = []
    collect(actor, np.eye(4), want, out, pose=POSES.get(name))
    keys = {}
    for g in out:
        keys.setdefault((g['tex'], g['ao'], g['mode']), []).append(g)
    header = dict(groups=[])
    arrays = {}
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    tris = 0
    for i, ((tex, ao, mode), gs) in enumerate(keys.items()):
        cat = {k: np.vstack([g[k] for g in gs]) for k in ('pos', 'nrm', 'uv', 'uv1')}
        lo, hi = np.minimum(lo, cat['pos'].min(0)), np.maximum(hi, cat['pos'].max(0))
        uv = cat['uv'].copy()
        uv[:, 1] = 1 - uv[:, 1]
        uv1 = cat['uv1'].copy()
        uv1[:, 1] = 1 - uv1[:, 1]
        attrs = dict(position=cat['pos'].astype(np.float32), normal=np.round(cat['nrm'] * 127).astype(np.int8),
                     uv=uv.astype(np.float32), uv1=uv1.astype(np.float32))
        attrs, index = A.dedupe(attrs)
        tris += len(index) // 3
        for k, v in attrs.items():
            arrays[f'g{i}_{k}'] = v
        arrays[f'g{i}_index'] = index
        info = dict(tex=save_texture(tex, mode, tex_size, gs[0]['color']), mode=mode)
        for key in ('norm', 'spec'):
            src = gs[0][key]
            if src and A.exists(f'textures/skins/{src}'):
                info[key] = save_texture(src, 'opaque', tex_size // 2)
        if ao and A.exists(f'textures/skins/{ao}'):
            info['ao'] = save_texture(ao, 'opaque', 256)
        header['groups'].append(info)
    header['min'], header['max'] = lo.round(3).tolist(), hi.round(3).tolist()
    header['tris'] = tris
    if solid:
        header['footprint'], arrays['grid'] = footprint(out)
    A.pack(A.OUT / 'world' / f'{name}.bin', header, arrays)
    print(f'{name:14s} groups={len(keys)} tris={tris:6d} size={(hi - lo).round(1)} miny={lo[1]:.2f}')


G = 'structures/gauls/'
B = 'structures/britons/'
T = 'flora/trees/'
MODELS = {
    'house_a': (G + 'house.xml', ('gaul house a',)),
    'house_b': (G + 'house.xml', ('gaul house b',)),
    'house_c': (G + 'house.xml', ('gaul house c',)),
    'house_d': (G + 'house.xml', ('gaul house d',)),
    'hall': (G + 'civic_centre.xml', ()),
    'blacksmith': (G + 'blacksmith.xml', ()),
    'market': (G + 'market.xml', ()),
    'storehouse': (G + 'storehouse.xml', ()),
    'farmstead': (G + 'farmstead.xml', ()),
    'stable': (G + 'stable.xml', ()),
    'barracks': (B + 'barracks.xml', ()),
    'fortress': (G + 'fortress.xml', ('New',)),
    'keep': (B + 'fortress.xml', ()),
    'tower': (G + 'wooden_tower.xml', ()),
    'scout': (G + 'scout_tower.xml', ()),
    'wall': (G + 'wall_long.xml', ()),
    'wall_short': (G + 'wall_short.xml', ()),
    'wall_tower': (G + 'wall_tower.xml', ()),
    'gate': (B + 'wall_gate.xml', ()),
    'temple': (B + 'temple.xml', ()),
    'longship': ('structures/viking/longship.xml', ()),
}
N, C, E = 'structures/norse/', 'structures/carolingian/', 'structures/anglo/'
MEDIEVAL = {
    **{f'n_{k}': (N + f'{k}.xml', ()) for k in ('longhouse', 'jarls_hold', 'house', 'temple', 'barracks', 'blacksmith', 'market', 'storehouse',
       'defense_tower', 'wall_long', 'wall_short', 'wall_tower', 'wall_gate', 'drakkar', 'snekkja', 'knarr', 'karvi', 'dock', 'outpost', 'corral')},
    **{f'c_{k}': (C + f'{k}.xml', ()) for k in ('mayenne', 'fortress', 'house', 'church', 'civil_centre', 'defense_tower', 'wall_long', 'wall_short',
       'wall_medium', 'wall_tower', 'wall_gate', 'market', 'blacksmith', 'stables', 'longhouse', 'farmstead', 'storehouse', 'watermill', 'lorsch_abbey', 'sentry_tower')},
    **{f'e_{k}': (E + f'{k}.xml', ()) for k in ('house', 'fortress', 'civil_center', 'wall_long', 'wall_gate', 'wall_tower')},
    **{f'b_{k}': ('structures/byzantines/' + f'{k}.xml', ()) for k in ('wall_long', 'wall_short', 'wall_medium', 'wall_gate', 'wall_tower', 'wall_tower_sq',
       'wall_tower_oct', 'st_wall_long', 'st_wall_short', 's_wall_long', 's_wall_gate', 's_wall_tower', 'fortress', 'defense_tower', 'defense_tower_02', 'house', 'barracks_02', 'sentry_tower_02', 'stable', 'palace')},
}
MODELS.update(MEDIEVAL)
TREES = {
    'fir_a': (T + 'fir_tree.xml', 0), 'fir_b': (T + 'fir_tree.xml', 4),
    'pine_a': (T + 'pine.xml', 0), 'oak_a': (T + 'oak.xml', 0), 'oak_b': (T + 'oak_large.xml', 0),
    'bush': (T + 'temperate_bush_biome.xml', 0),
}
P = 'props/special/eyecandy/'
SMALL = {'crates': P + 'crate_pile.xml', 'woodpile': P + 'wood_pile_1_a.xml',
         'hay': P + 'hay_large.xml', 'haycart': P + 'hay_cart.xml', 'well': P + 'well_1_c.xml', 'sacks': P + 'sack_1.xml'}
ROCKS = {'rock_a': 'geology/stone_temperate_cubic_weathered.xml', 'rock_b': 'geology/stonemine_alpine_round.xml'}

if __name__ == '__main__':
    todo = sys.argv[1:] or list(MODELS) + list(TREES) + list(ROCKS) + list(SMALL)
    for name in todo:
        if name in MODELS:
            actor, want = MODELS[name]
            bake(name, actor, want, 1024)
        elif name in TREES:
            bake(name, TREES[name][0], (), 512, solid=False)
        else:
            bake(name, ROCKS.get(name) or SMALL[name], (), 512)
