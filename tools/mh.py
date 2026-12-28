"""MakeHuman (CC0): base mesh, body shaping, rig weights and fitted proxies (clothes, hair, beards).

Base mesh, targets and rig come from the MPFB2 repository; proxy meshes and textures from the
CC0 MakeHuman conversion in the `humans` repository (public/mh). Units here are decimetres, Y-up.
"""
import gzip
import json
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np

from mhead import fetch, load_base, target  # noqa: F401

PACK = Path('/home/user/ext/humans/public/mh')
NBODY = 13380


@lru_cache(None)
def base():
    """-> (verts, body quads [n,4], body quad uv indices [n,4], uv table)"""
    verts, _ = load_base()
    vt, quads, quv, group = [], [], [], None
    for line in fetch('src/mpfb/data/3dobjs/base.obj').read_text().splitlines():
        if line.startswith('vt '):
            vt.append([float(x) for x in line.split()[1:3]])
        elif line.startswith('g '):
            group = line[2:].strip()
        elif line.startswith('f ') and group == 'body':
            p = [s.split('/') for s in line.split()[1:]]
            quads.append([int(s[0]) - 1 for s in p])
            quv.append([int(s[1]) - 1 for s in p])
    return verts, np.array(quads), np.array(quv), np.array(vt)


@lru_cache(None)
def groups():
    out, cur = {}, None
    for line in fetch('src/mpfb/data/3dobjs/base.obj').read_text().splitlines():
        if line.startswith('g '):
            cur = out.setdefault(line[2:].strip(), set())
        elif line.startswith('f '):
            cur.update(int(s.split('/')[0]) - 1 for s in line.split()[1:])
    return {k: np.array(sorted(v)) for k, v in out.items()}


def shape(gender=1.0, age='young', muscle=0.5, weight=0.5, face=None):
    """Morphed copy of the base mesh. muscle/weight: 0..1, 0.5 is average."""
    verts = base()[0].copy()
    g = 'male' if gender >= 0.5 else 'female'

    def tri(v):
        return {'min': max(0, 1 - v * 2), 'average': 1 - abs(v - 0.5) * 2, 'max': max(0, v * 2 - 1)}

    weights = {f'macrodetails/caucasian-{g}-{age}': 1.0}
    for mk, mv in tri(muscle).items():
        for wk, wv in tri(weight).items():
            if mv * wv > 1e-3:
                weights[f'macrodetails/universal-{g}-{age}-{mk}muscle-{wk}weight'] = mv * wv
    weights.update(face or {})
    for rel, w in weights.items():
        try:
            i, d = target(rel)
        except subprocess.CalledProcessError:
            continue                    # average/average has no universal target
        verts[i] += d * w
    return verts


@lru_cache(None)
def rig():
    """-> (bone names, {bone: (head vertex ids, tail vertex ids)}, weights [verts, bones])"""
    def show(path):
        return json.loads(fetch(path).read_text())
    r = show('src/mpfb/data/rigs/standard/rig.game_engine.json')
    r = r.get('bones', r)
    names = list(r)
    g = groups()
    ends = {}
    for name, b in r.items():
        e = []
        for k in ('head', 'tail'):
            d = b[k]
            e.append(np.array(d['vertex_indices']) if d['strategy'] == 'MEAN' else
                     np.array([d['vertex_index']]) if d['strategy'] == 'VERTEX' else g[d['cube_name']])
        ends[name] = tuple(e)
    w = show('src/mpfb/data/rigs/standard/weights.game_engine.json')['weights']
    mat = np.zeros((len(base()[0]), len(names)))
    for name, lst in w.items():
        if name in names:
            for vi, x in lst:
                mat[vi, names.index(name)] = x
    lone = mat.sum(1) == 0
    mat[lone, names.index('pelvis')] = 1
    mat /= mat.sum(1, keepdims=True)
    return names, ends, mat


@lru_cache(None)
def manifest():
    return {f'{a["cat"]}-{a["name"]}': a for a in json.loads((PACK / 'body.json').read_text())['assets']}


@lru_cache(None)
def _proxy(key):
    a = manifest()[key]
    raw = (PACK / 'assets' / a['file']).read_bytes()
    if raw[:2] == b'\x1f\x8b':
        raw = gzip.decompress(raw)
    off = 0

    def take(dtype, n):
        nonlocal off
        arr = np.frombuffer(raw, dtype, n, off)
        off += (arr.nbytes + 3) // 4 * 4
        return arr

    refs = take(np.uint16, a['nv'] * 3).reshape(-1, 3).astype(int)
    wt = take(np.float32, a['nv'] * 3).reshape(-1, 3).astype(float)
    offs = take(np.int16, a['nv'] * 3).reshape(-1, 3) * 2e-5 * 10   # metres -> decimetres
    src = take(np.uint16, a['nr']).astype(int)
    uv = take(np.int16, a['nr'] * 2).reshape(-1, 2) / 16384
    idx = take(np.uint32 if a['i32'] else np.uint16, a['ni']).astype(int).reshape(-1, 3)
    return a, refs, wt, offs, src, uv, idx


def proxy(key, verts):
    """Fit a clothing / hair proxy to a shaped body.

    -> dict(pos, uv, tri, refs, weights, tex). `refs`/`weights` say which body vertices each proxy
    vertex follows, so it can be skinned exactly like the body underneath.
    """
    a, refs, wt, offs, src, uv, idx = _proxy(key)
    # the pack's vertex numbering: body vertices first, then the few helper vertices it kept
    meta = json.loads((PACK / 'body.json').read_text())
    keep = _keep_map(meta['nKept'])
    r = keep[refs]
    scale = np.ones(3)
    for i, ax in enumerate('xyz'):
        if ax in a['scale']:
            p, q, den = a['scale'][ax]
            scale[i] = abs(verts[keep[p], i] - verts[keep[q], i]) / (den if den > 0.5 else den * 10)
    pos = (verts[r] * wt[..., None]).sum(1) + offs * scale
    return dict(pos=pos[src], uv=uv, tri=idx, refs=r[src], weights=wt[src], tex=PACK / 'assets' / a['tex'] if a['tex'] else None)


@lru_cache(None)
def _keep_map(n):
    """Index in the pack's kept-vertex list -> index in the MPFB base mesh (same order as convert.py)."""
    verts, *_ = base()
    raw = gzip.decompress((PACK / 'body.bin').read_bytes()) if (PACK / 'body.bin').read_bytes()[:2] == b'\x1f\x8b' \
        else (PACK / 'body.bin').read_bytes()
    sec = json.loads((PACK / 'body.json').read_text())['sections']['base']
    kept = np.frombuffer(raw, np.float32, n * 3, sec['offset']).reshape(n, 3) * 10
    out = np.arange(n)
    for k in range(NBODY, n):           # helpers: find them by their rest position
        d = ((verts - kept[k]) ** 2).sum(1)
        d[:NBODY] += 1e-9
        out[k] = int(np.argmin(d))
    assert np.abs(verts[out] - kept).max() < 1e-3
    return out
