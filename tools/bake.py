"""Bakes pieces of skinned or rigid geometry plus animation clips into one unit file with three LODs.

A unit has no textures of its own: every vertex names a layer of the shared kit and carries a tint.
"""
import numpy as np

import assetlib as A
import geom
from retarget import BODY, skeleton
from units import AnimSet, FPS, R_ZUP, bone_chain, dae, find_point, metres, unit_scale  # noqa: F401

# per-vertex flag bits; HEAD is set automatically for everything that rides on the head bone
SKIN, HAIR, HEAD, BEARD, MOUSTACHE, WEAPON = 1, 2, 4, 8, 16, 32
MORPH = 0.2                    # game units covered by the signed byte range of a face morph
LODS = ('', 'l1_', 'l2_')


class Piece:
    """One mesh and how it follows the skeleton.

    bones/weights: skinned (bone names, [n, len(bones)]); attach: rigid on a prop point of the body.
    lods: triangle budgets for the near, middle and far model (None keeps all, 0 leaves it out).
    """

    def __init__(self, mesh, layer, tint=(255, 255, 255), metal=0.0, rough=1.0, flags=0, bones=None, weights=None,
                 attach=None, lods=(None, None, None), shade=True, morph=None):
        self.mesh, self.layer, self.tint, self.metal, self.rough, self.flags = mesh, layer, tint, metal, rough, flags
        self.bones, self.weights, self.attach, self.lods, self.shade = bones, weights, attach, lods, shade
        self.morph = morph          # [vertices, 3 morphs, xyz] offsets

    def colors(self, n):
        t = np.asarray(self.tint, float)
        return t if t.ndim == 2 else np.tile(t, (n, 1))


class Rig:
    """Bone matrices: K maps bind space to bone space; frames give each bone's world matrix."""

    def __init__(self, K, clips):
        """clips: {name: (list of {bone: 4x4}, seconds, loop, extra header fields)}"""
        self.K, self.clips = K, clips
        self.slots, self.keys = [], {}

    def slot(self, bone, K):
        key = (bone, tuple(np.round(K, 4).ravel()))
        if key not in self.keys:
            self.keys[key] = len(self.slots)
            self.slots.append((bone, K))
        return self.keys[key]

    def skinned_slots(self, names):
        return np.array([self.slot(n, self.K[n]) for n in names])

    def attach_slot(self, point):
        raise KeyError(point)

    def world(self, frame, b):
        return frame.get(b, np.eye(4))

    def matrices(self, scale):
        total = sum(len(c[0]) for c in self.clips.values())
        mats = np.zeros((total, len(self.slots), 12), np.float32)
        Sc = np.diag([scale, scale, scale, 1.0])
        info, f = {}, 0
        for name, (frames, dur, loop, extra) in self.clips.items():
            info[name] = dict(start=f, count=len(frames), dur=round(float(dur), 3), loop=loop, **extra)
            for frame in frames:
                for i, (b, K) in enumerate(self.slots):
                    mats[f, i] = (Sc @ self.world(frame, b) @ K)[:3, :4].ravel()
                f += 1
        return mats, info


class DaeRig(Rig):
    """A skeleton and clips from 0 A.D. Collada files. body: the skin file that defines the bind pose."""

    def __init__(self, K, body, clips):
        A.prefetch([f'animation/{p}' for p, _ in clips.values()])
        sets = {c: AnimSet(f'animation/{p}', loop) for c, (p, loop) in clips.items()}
        super().__init__(K, {c: (s.frames, s.dur, clips[c][1], {}) for c, s in sets.items()})
        self.animated = set()
        for s in sets.values():
            self.animated |= set(s.frames[0])
        d = dae(body)
        self.nodes, self.S = d.nodes, unit_scale(d)
        self.bind = {n.name: n for n in d.nodes}

    def attach_slot(self, point):
        hit = find_point(self.nodes, point)
        bone, L = bone_chain(hit, self.animated, self.S)
        return self.slot(bone, L @ np.linalg.inv(R_ZUP))

    def world(self, frame, b):
        if b in frame:
            return frame[b]
        if b not in self.bind:
            return np.eye(4)
        n = self.bind[b]
        parent = n.parent.name if n.parent is not None else None
        return (self.world(frame, parent) if parent else np.eye(4)) @ metres(n.local(), self.S)


def biped(clips):
    return DaeRig(skeleton()[1], BODY, clips)


def occlusion(v, n, f, cell=0.06, rays=36, reach=0.5):
    """Per-vertex ambient occlusion by marching a voxelised copy of the surface."""
    u, w = np.meshgrid(np.linspace(0, 1, 7), np.linspace(0, 1, 7))
    keep = u + w <= 1.001
    u, w = u[keep], w[keep]
    t = v[f]
    pts = (t[:, None, 0] + (t[:, 1] - t[:, 0])[:, None] * u[None, :, None] + (t[:, 2] - t[:, 0])[:, None] * w[None, :, None]).reshape(-1, 3)
    lo = v.min(0) - reach - cell
    size = ((v.max(0) + reach + cell - lo) / cell).astype(int) + 2
    grid = np.zeros(size, bool)
    ix = ((pts - lo) / cell).astype(int)
    grid[ix[:, 0], ix[:, 1], ix[:, 2]] = True
    d = np.random.default_rng(3).standard_normal((rays, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    total, used = np.zeros(len(v)), np.zeros(len(v))
    for dr in d:
        facing = n @ dr
        m = facing > 0.15
        hit = np.zeros(m.sum(), bool)
        start = v[m] + n[m] * cell * 2.2
        for s in np.linspace(cell, reach, 9):
            q = np.clip(((start + dr * s - lo) / cell).astype(int), 0, size - 1)
            hit |= grid[q[:, 0], q[:, 1], q[:, 2]]
        total[m] += hit * facing[m]
        used[m] += facing[m]
    return total / np.maximum(used, 1e-6)


def _corners(piece, rig, budget):
    """Triangle soup of one piece at one level of detail."""
    m = piece.mesh
    n = len(m.pos)
    if piece.attach:
        slot = rig.attach_slot(piece.attach)
        weights = np.ones((n, 1))
        slots = np.array([slot])
    else:
        slots = rig.skinned_slots(piece.bones)
        weights = piece.weights
    tint = piece.colors(n)
    morph = piece.morph if piece.morph is not None else np.zeros((n, 3, 3))
    if budget is None or budget >= len(m.tri) * 0.95:
        c = m.tri.reshape(-1)
        pos, nrm = m.pos[c], m.nrm[c]
        uv, w, col, mor = m.uv[c], weights[c], tint[c], morph[c]
    else:
        newp, newt, cuv, near = geom.decimate(m, budget)
        corner = newt.reshape(-1)
        pos, nrm = newp[corner], geom.normals(newp, newt)[corner]
        uv, w, col, mor = cuv.reshape(-1, 2), weights[near][corner], tint[near][corner], morph[near][corner]
    w = np.clip(w, 0, None)
    order = np.argsort(-w, axis=1)[:, :4]
    top = np.take_along_axis(w, order, 1)
    top /= top.sum(1, keepdims=True) + 1e-9
    ji = slots[order]
    if ji.shape[1] < 4:
        pad = 4 - ji.shape[1]
        ji, top = np.pad(ji, ((0, 0), (0, pad))), np.pad(top, ((0, 0), (0, pad)))
    heads = np.array([b == 'head' for b, _ in rig.slots])
    return dict(pos=pos, nrm=nrm, uv=uv, ji=ji, jw=top, col=col, mor=mor, head=(top * heads[ji]).sum(1) > 0.5)


def blade_track(pieces, rig, mats, info):
    """Grip and tip of the right-hand weapon in every frame; marks when each attack lands."""
    arms = [p for p in pieces if p.flags & WEAPON]
    if not arms:
        return None
    slot = rig.attach_slot(arms[0].attach)
    pos = np.concatenate([p.mesh.pos for p in arms if p.attach == arms[0].attach])
    far = pos[np.argmax((pos ** 2).sum(1))]
    local = np.array([[*(far * 0.25), 1], [*far, 1]])
    ends = np.einsum('fij,kj->fki', mats[:, slot].reshape(-1, 3, 4), local)
    for name, c in info.items():
        if 'attack' not in name:
            continue
        tip = ends[c['start']:c['start'] + c['count'], 1]
        v = np.linalg.norm(np.gradient(tip, axis=0), axis=1)
        z = tip[:, 2] - tip[:, 2].min()
        lo, hi = int(len(tip) * 0.15), max(int(len(tip) * 0.85), 2)
        score = (v / v.max() * 0.55 + z / (z.max() + 1e-6) * 0.45)[lo:hi]
        k = lo + int(np.argmax(score))
        d = tip[min(k + 1, len(tip) - 1)] - tip[max(k - 2, 0)]
        c['hit'] = round(k / (len(tip) - 1), 3)
        c['cut'] = [round(float(x), 2) for x in d / (np.linalg.norm(d) + 1e-9)]      # direction of the blow
    return ends.reshape(len(ends), 6)


def bake(name, pieces, rig, scale=1.0, anchors=None):
    """anchors: {name: fn(world matrices of one frame) -> 4x4 in scaled units}, exported per frame."""
    levels = []
    for level in range(3):
        chunks = []
        for p in pieces:
            budget = p.lods[level]
            if budget == 0:
                continue
            c = _corners(p, rig, budget)
            count = len(c['pos'])
            c['mat'] = np.tile(np.array([p.layer, round(p.metal * 255), min(255, round(p.rough * 128)), p.flags], np.uint8), (count, 1))
            c['mat'][c.pop('head'), 3] |= HEAD
            c['shade'] = np.full(count, p.shade)
            chunks.append(c)
        levels.append({k: np.concatenate([c[k] for c in chunks]) for k in chunks[0]})

    mats, clipinfo = rig.matrices(scale)
    assert len(rig.slots) < 256
    first = mats[0].reshape(-1, 3, 4)

    def finish(c):
        pos, nrm = c['pos'].astype(np.float32), c['nrm']
        ji, jw = c['ji'].astype(np.uint8), np.round(c['jw'] * 255).astype(np.uint8)
        hp = np.c_[pos, np.ones(len(pos))]
        posed = np.einsum('vk,vkij,vj->vi', jw / 255.0, first[ji], hp)
        sn = np.einsum('vk,vkij,vj->vi', jw / 255.0, first[ji][..., :3], nrm)
        sn /= np.linalg.norm(sn, axis=1, keepdims=True) + 1e-9
        bad = ~(np.isfinite(posed).all(1) & np.isfinite(sn).all(1))
        assert not bad.any(), f'broken geometry in layers {np.unique(c["mat"][bad, 0])}'
        # occlusion in the idle pose: under helmet rims, between arm and body, inside the cloak
        _, idx, weld = np.unique(np.round(np.c_[posed, sn], 3), axis=0, return_index=True, return_inverse=True)
        weld = weld.reshape(-1)
        tri = weld.reshape(-1, 3)[c['shade'].reshape(-1, 3).all(1)]
        hidden = occlusion(posed[idx], sn[idx], tri, cell=0.05 * max(1.0, scale * 0.7), reach=0.45 * max(1.0, scale * 0.7))
        ao = 1 - np.clip(hidden[weld], 0, 1) * 0.68
        uv = c['uv'].astype(np.float32)
        tint = np.c_[np.clip(c['col'], 0, 255), ao * 255].round().astype(np.uint8)
        q = np.round(np.clip(c['mor'] / MORPH, -1, 1) * 127).astype(np.int8)
        mA, mB = np.c_[q[:, 0], q[:, 2, 1]], np.c_[q[:, 1], q[:, 2, 2]]       # the third morph (shout) only moves in y and z
        attrs = dict(position=pos, normal=np.round(nrm * 127).astype(np.int8), uv=uv,
                     skinIndex=ji, skinWeight=jw, mat=c['mat'], tint=tint, mA=mA, mB=mB)
        attrs, index = A.dedupe(attrs)
        return attrs, index, posed.min(0), posed.max(0)

    arrays, tris, lo, hi = {}, [], None, None
    for prefix, c in zip(LODS, levels):
        attrs, index, a, b = finish(c)
        arrays.update({prefix + k: v for k, v in attrs.items()})
        arrays[prefix + 'index'] = index
        tris.append(len(index) // 3)
        if lo is None:
            lo, hi = a, b
    blade = blade_track(pieces, rig, mats, clipinfo)
    if blade is not None:
        arrays['blade'] = blade.astype(np.float32)
    arrays['bones'] = mats.astype(np.float16)
    for anchor, fn in (anchors or {}).items():
        arrays['anchor_' + anchor] = np.array([fn(frame).T.ravel() for c in rig.clips.values() for frame in c[0]], np.float32)
    header = dict(slots=len(rig.slots), frames=len(mats), clips=clipinfo, height=round(float(hi[1]), 3),
                  min=lo.round(3).tolist(), max=hi.round(3).tolist(), tris=tris)
    A.pack(A.OUT / 'units' / f'{name}.bin', header, arrays)
    print(f'{name:14s} tris={tris} slots={len(rig.slots)} frames={len(mats)} min={lo.round(2)} max={hi.round(2)}', flush=True)
