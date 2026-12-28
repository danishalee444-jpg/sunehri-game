"""Fits a shaped MakeHuman body (and anything that follows it) onto the 0 A.D. biped skeleton,
so the game's existing combat animations drive a realistic human."""
from functools import lru_cache

import numpy as np

import assetlib as A  # noqa: F401
import mh
from units import dae

SCALE = 0.252            # MakeHuman decimetres -> game units
BODY = 'meshes/skeletal/new/m_armor_pants_tunic_long.dae'

TO_0AD = {'Root': 'hip', 'pelvis': 'hip', 'spine_01': 'spine', 'spine_02': 'spine1', 'spine_03': 'chest',
          'neck_01': 'neck', 'head': 'head'}
for _s in 'lr':
    TO_0AD.update({f'clavicle_{_s}': f'shoulder_{_s}', f'upperarm_{_s}': f'arm_{_s}', f'lowerarm_{_s}': f'forearm_{_s}',
                   f'hand_{_s}': f'hand_{_s}', f'thigh_{_s}': f'thigh_{_s}', f'calf_{_s}': f'leg_{_s}',
                   f'foot_{_s}': f'foot_{_s}', f'ball_{_s}': f'foot_{_s}'})
    TO_0AD.update({f'{f}_0{i}_{_s}': f'hand_{_s}' for f in ('thumb', 'index', 'middle', 'ring', 'pinky') for i in (1, 2, 3)})


@lru_cache(None)
def skeleton():
    """-> (joint names, {name: inverse bind K}, {name: bind position}) of the 0 A.D. biped."""
    d = dae(BODY)
    for node in d.nodes:
        for c in node.ctrl:
            sk = d.skin(c)
            K = {jn.name: ibm @ sk['bsm'] @ np.linalg.inv(d.C) for jn, ibm in zip(sk['joints'], sk['ibm'])}
            return list(K), K, {n: np.linalg.inv(m)[:3, 3] for n, m in K.items()}
    raise RuntimeError('no skin')


def rotation(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), float(a @ b)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def about(point, R):
    m = np.eye(4)
    m[:3, :3] = R
    m[:3, 3] = point - R @ point
    return m


def axis_angle(axis, ang):
    x, y, z = axis / np.linalg.norm(axis)
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(ang) * k + (1 - np.cos(ang)) * k @ k


class Fit:
    def __init__(self, verts, grip=1.0):
        names, ends, self.W = mh.rig()
        self.names = names
        self.verts = verts
        head = {n: verts[e[0]].mean(0) for n, e in ends.items()}
        self.curl = self._grip(head, grip)
        _, _, J = skeleton()
        h = {n: p * SCALE for n, p in head.items()}

        # torso and head: a piecewise-linear remap of height, so nothing shears
        src_y = [h['thigh_l'][1], h['upperarm_l'][1], h['neck_01'][1], h['head'][1]]
        dst_y = [J['thigh_l'][1], J['arm_l'][1], J['neck'][1], J['head'][1] + 0.02]
        self.floor = verts[mh.base()[1]].reshape(-1, 3)[:, 1].min() * SCALE
        self.src_y = np.array([src_y[0] - 1] + src_y + [src_y[-1] + 1])
        self.dst_y = np.array([dst_y[0] - 1] + dst_y + [dst_y[-1] + 1])
        self.dz = J['chest'][2] - h['spine_03'][2]

        def torso(p):
            return np.array([p[0], np.interp(p[1], self.src_y, self.dst_y), p[2] + self.dz])

        def limb(a, b, A_, B_, stretch=True):
            """maps segment a->b of the source onto A_->B_"""
            d, D = b - a, B_ - A_
            u = d / np.linalg.norm(d)
            k = np.linalg.norm(D) / np.linalg.norm(d) if stretch else 1.0
            R = rotation(d, D) @ (np.eye(3) + (k - 1) * np.outer(u, u))
            m = np.eye(4)
            m[:3, :3] = R
            m[:3, 3] = A_ - R @ a
            return m

        self.M = {}
        for s, side in (('l', 1), ('r', -1)):
            shoulder, elbow, wrist = J[f'arm_{s}'], J[f'forearm_{s}'], J[f'hand_{s}']
            self.M[f'clavicle_{s}'] = limb(h[f'clavicle_{s}'], h[f'upperarm_{s}'], torso(h[f'clavicle_{s}']), shoulder)
            self.M[f'upperarm_{s}'] = limb(h[f'upperarm_{s}'], h[f'lowerarm_{s}'], shoulder, elbow)
            self.M[f'lowerarm_{s}'] = limb(h[f'lowerarm_{s}'], h[f'hand_{s}'], elbow, wrist)
            fwd = J[f'finger_{s}'] - wrist
            hand = limb(h[f'hand_{s}'], h[f'middle_01_{s}'], wrist, wrist + fwd, stretch=False)
            for n in names:
                if n == f'hand_{s}' or (n.endswith('_' + s) and n.split('_')[0] in ('thumb', 'index', 'middle', 'ring', 'pinky')):
                    self.M[n] = hand
            self.M[f'thigh_{s}'] = limb(h[f'thigh_{s}'], h[f'calf_{s}'], J[f'thigh_{s}'], J[f'leg_{s}'])
            self.M[f'calf_{s}'] = limb(h[f'calf_{s}'], h[f'foot_{s}'], J[f'leg_{s}'], J[f'foot_{s}'] + [0, 0.06, 0])
            foot = np.eye(4)
            ankle, target = h[f'foot_{s}'], J[f'foot_{s}'] + [0, 0.06, 0]
            ky = target[1] / (ankle[1] - self.floor)
            foot[1, 1] = ky
            foot[:3, 3] = [target[0] - ankle[0], -self.floor * ky, target[2] - ankle[2]]
            self.M[f'foot_{s}'] = self.M[f'ball_{s}'] = foot
        self.torso_bones = [n for n in names if n not in self.M]

    def _grip(self, head, amount):
        """Finger-bone transforms that close the hands around a hilt."""
        out = {}
        for s in 'lr':
            wrist = head[f'hand_{s}']
            palm = np.cross(head[f'index_01_{s}'] - wrist, head[f'pinky_01_{s}'] - wrist)
            palm /= np.linalg.norm(palm)
            if (head[f'thumb_02_{s}'] - wrist) @ palm < 0:
                palm = -palm
            for finger, angles in (('index', (48, 62, 48)), ('middle', (55, 70, 52)), ('ring', (60, 72, 52)),
                                   ('pinky', (64, 72, 52)), ('thumb', (14, 26, 30))):
                m = np.eye(4)
                for i, ang in enumerate(angles):
                    n = f'{finger}_0{i+1}_{s}'
                    nxt = head.get(f'{finger}_0{i+2}_{s}', head[n] + (head[n] - head[f'{finger}_0{i}_{s}']) if i else None)
                    axis = np.cross(nxt - head[n], palm)
                    m = m @ about(head[n], axis_angle(axis, np.radians(ang * amount)))
                    out[n] = m
        return out

    def apply(self, pos, W):
        """pos in decimetres with MakeHuman bone weights W -> game units in the 0 A.D. bind pose."""
        hp = np.c_[pos, np.ones(len(pos))]
        curled = np.zeros_like(pos)
        rest = np.ones(len(pos))
        for n, m in self.curl.items():
            w = W[:, self.names.index(n)]
            curled += w[:, None] * (hp @ m.T)[:, :3]
            rest -= w
        p = (curled + rest[:, None] * pos) * SCALE
        hp = np.c_[p, np.ones(len(p))]
        torso = np.c_[p[:, 0], np.interp(p[:, 1], self.src_y, self.dst_y), p[:, 2] + self.dz]
        out = np.zeros_like(p)
        for i, n in enumerate(self.names):
            w = W[:, i]
            if not w.any():
                continue
            out += w[:, None] * ((hp @ self.M[n].T)[:, :3] if n in self.M else torso)
        return out

    def joints(self, W):
        """MakeHuman weights -> (0 A.D. joint names, weights)."""
        names, _, _ = skeleton()
        out = np.zeros((len(W), len(names)))
        for i, n in enumerate(self.names):
            out[:, names.index(TO_0AD[n])] += W[:, i]
        return names, out
