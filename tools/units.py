"""Reading 0 A.D. skeletons: files, scales, per-frame bone matrices and attach points."""
import numpy as np

import assetlib as A
from collada import Dae, norm_name

FPS = 20
R_ZUP = np.eye(4)
R_ZUP[:3, :3] = [[1, 0, 0], [0, 0, 1], [0, -1, 0]]

_dae = {}


def dae(path):
    if path not in _dae:
        _dae[path] = Dae(A.read(path))
    return _dae[path]


def unit_scale(d):
    s = np.linalg.norm(d.C[:3, 0])
    return np.diag([s, s, s, 1.0])


def metres(m, S):
    return S @ m @ np.linalg.inv(S)


def material_mode(mat):
    if 'player' in mat:
        return 'player'
    if 'objectcolor' in mat:
        return 'object'
    if 'trans' in mat and 'no_trans' not in mat:
        return 'cutout'
    return 'opaque'


class AnimSet:
    """World matrices (metres, Y-up) of every skeleton node for every frame of one clip."""

    def __init__(self, path, loop):
        d = dae(path)
        S = unit_scale(d)
        anims = d.animations()
        times = np.concatenate([a[2] for a in anims]) if anims else np.array([0.0])
        t0, t1 = times.min(), times.max()
        self.dur = max(t1 - t0, 1 / FPS)
        n = max(2, int(round(self.dur * FPS)) + 1)
        self.n = n
        self.frames = []
        for k in range(n):
            over = d.sample(anims, t0 + self.dur * k / (n - 1))
            world = {}

            def walk(node, parent):
                m = parent @ node.local(over.get(id(node)))
                world.setdefault(node.name, d.C @ m @ np.linalg.inv(S))
                for c in node.children:
                    walk(c, m)

            for r in d.roots:
                walk(r, np.eye(4))
            self.frames.append(world)


def find_point(nodes, ap):
    ap = norm_name(ap)
    for cand in (f'prop_{ap}', ap):
        for n in nodes:
            if n.name == cand:
                return n
    return None


def bone_chain(node, bones, S):
    """-> (name of nearest ancestor-or-self that is animated, local transform below it)"""
    L = np.eye(4)
    n = node
    while n is not None and n.name not in bones:
        L = metres(n.local(), S) @ L
        n = n.parent
    return (n.name if n is not None else None), L


