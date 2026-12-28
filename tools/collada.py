"""Minimal Collada reader for 0 A.D. assets. Everything is returned in metres, Y-up."""
import xml.etree.ElementTree as ET
import numpy as np

NS = '{http://www.collada.org/2005/11/COLLADASchema}'


def q(path):
    return '/'.join(NS + p if p not in ('.', '..') else p for p in path.split('/'))


def floats(el):
    return np.array((el.text or '').split(), dtype=np.float64)


def rot(axis, deg):
    x, y, z = axis / (np.linalg.norm(axis) or 1)
    a = np.radians(deg)
    c, s, t = np.cos(a), np.sin(a), 1 - np.cos(a)
    return np.array([[t*x*x+c, t*x*y-s*z, t*x*z+s*y, 0],
                     [t*x*y+s*z, t*y*y+c, t*y*z-s*x, 0],
                     [t*x*z-s*y, t*y*z+s*x, t*z*z+c, 0],
                     [0, 0, 0, 1]])


def norm_name(n):
    return (n or '').strip().lower().replace('-', '_').replace(' ', '_').replace('.', '_')


class Node:
    def __init__(self, el, parent):
        self.id = el.get('id')
        self.sid = el.get('sid')
        self.name = norm_name(el.get('name') or el.get('id'))
        self.parent = parent
        self.children = []
        self.ops = []          # [sid, type, values]
        self.geom = []
        self.ctrl = []
        for c in el:
            tag = c.tag.replace(NS, '')
            if tag in ('matrix', 'translate', 'rotate', 'scale'):
                self.ops.append([c.get('sid'), tag, floats(c)])
            elif tag == 'instance_geometry':
                self.geom.append(c.get('url')[1:])
            elif tag == 'instance_controller':
                self.ctrl.append(c.get('url')[1:])
            elif tag == 'node':
                self.children.append(Node(c, self))

    def local(self, override=None):
        m = np.eye(4)
        for i, (sid, kind, v) in enumerate(self.ops):
            if override and i in override:
                v = override[i]
            if kind == 'matrix':
                t = v.reshape(4, 4)
            elif kind == 'translate':
                t = np.eye(4); t[:3, 3] = v
            elif kind == 'scale':
                t = np.diag([v[0], v[1], v[2], 1.0])
            else:
                t = rot(v[:3], v[3])
            m = m @ t
        return m

    def walk(self):
        yield self
        for c in self.children:
            yield from c.walk()


class Dae:
    def __init__(self, data):
        r = ET.fromstring(data)
        self.root = r
        up = r.findtext(q('asset/up_axis')) or 'Y_UP'
        s = 1.0  # like the game, ignore <unit>: the art is authored in game units
        C = np.eye(4)
        if up == 'Z_UP':
            C[:3, :3] = [[1, 0, 0], [0, 0, 1], [0, -1, 0]]
        elif up == 'X_UP':
            C[:3, :3] = [[0, -1, 0], [1, 0, 0], [0, 0, 1]]
        self.C = np.diag([s, s, s, 1.0]) @ C
        self.Ci = np.linalg.inv(self.C)
        vs = r.find(q('library_visual_scenes/visual_scene'))
        self.roots = [Node(n, None) for n in vs.findall(NS + 'node')] if vs is not None else []
        self.nodes = [n for root in self.roots for n in root.walk()]

    def world_file(self, node, override=None):
        chain = []
        n = node
        while n is not None:
            chain.append(n)
            n = n.parent
        m = np.eye(4)
        for n in reversed(chain):
            m = m @ n.local(override.get(id(n)) if override else None)
        return m

    def geometry(self, gid):
        g = next(x for x in self.root.iter(NS + 'geometry') if x.get('id') == gid)
        mesh = g.find(NS + 'mesh')
        sources = {}
        for s in mesh.findall(NS + 'source'):
            fa = s.find(NS + 'float_array')
            if fa is None:
                continue
            stride = int(s.find(q('technique_common/accessor')).get('stride', 1))
            sources[s.get('id')] = floats(fa).reshape(-1, stride)
        verts = {}
        v = mesh.find(NS + 'vertices')
        for i in v.findall(NS + 'input'):
            verts[i.get('semantic')] = i.get('source')[1:]
        out_p, out_n, out_uv, out_uv1, out_vi = [], [], [], [], []
        for prim in mesh:
            tag = prim.tag.replace(NS, '')
            if tag not in ('triangles', 'polylist', 'polygons'):
                continue
            inputs = prim.findall(NS + 'input')
            stride = max(int(i.get('offset')) for i in inputs) + 1
            if tag == 'polygons':
                polys = [np.array(p.text.split(), dtype=np.int64).reshape(-1, stride) for p in prim.findall(NS + 'p')]
            else:
                p = prim.find(NS + 'p')
                if p is None or not p.text:
                    continue
                idx = np.array(p.text.split(), dtype=np.int64).reshape(-1, stride)
                if tag == 'triangles':
                    polys = [idx]
                    tri = idx
                else:
                    counts = np.array(prim.findtext(NS + 'vcount').split(), dtype=np.int64)
                    polys = np.split(idx, np.cumsum(counts)[:-1])
            if tag != 'triangles':
                tris = []
                for poly in polys:
                    for k in range(1, len(poly) - 1):
                        tris += [poly[0], poly[k], poly[k + 1]]
                tri = np.array(tris)
            off = {}
            uvsets = []
            for i in inputs:
                sem = i.get('semantic')
                if sem == 'TEXCOORD':
                    uvsets.append((int(i.get('set', 0)), int(i.get('offset')), i.get('source')[1:]))
                else:
                    off[sem] = (int(i.get('offset')), i.get('source')[1:])
            vo = off['VERTEX'][0]
            vi = tri[:, vo]
            out_vi.append(vi)
            out_p.append(sources[verts['POSITION']][vi][:, :3])
            if 'NORMAL' in off:
                out_n.append(sources[off['NORMAL'][1]][tri[:, off['NORMAL'][0]]][:, :3])
            elif 'NORMAL' in verts:
                out_n.append(sources[verts['NORMAL']][vi][:, :3])
            else:
                p = out_p[-1].reshape(-1, 3, 3)
                fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
                out_n.append(np.repeat(fn, 3, axis=0))
            uvsets.sort()
            for k, out in ((0, out_uv), (1, out_uv1)):
                if k < len(uvsets):
                    _, o, src = uvsets[k]
                    out.append(sources[src][tri[:, o]][:, :2])
                else:
                    out.append(np.zeros((len(vi), 2)) if k == 0 else out_uv[-1])
        if not out_p:
            return None
        return dict(pos=np.vstack(out_p), nrm=np.vstack(out_n), uv=np.vstack(out_uv),
                    uv1=np.vstack(out_uv1), vi=np.concatenate(out_vi))

    def skin(self, cid):
        c = next(x for x in self.root.iter(NS + 'controller') if x.get('id') == cid)
        s = c.find(NS + 'skin')
        if s is None:
            return None
        src = {}
        for x in s.findall(NS + 'source'):
            na = x.find(NS + 'Name_array')
            if na is None:
                na = x.find(NS + 'IDREF_array')
            src[x.get('id')] = na.text.split() if na is not None else floats(x.find(NS + 'float_array'))
        bsm = s.findtext(NS + 'bind_shape_matrix')
        bsm = np.array(bsm.split(), dtype=np.float64).reshape(4, 4) if bsm else np.eye(4)
        ji = {i.get('semantic'): i.get('source')[1:] for i in s.find(NS + 'joints')}
        names = src[ji['JOINT']]
        ibm = src[ji['INV_BIND_MATRIX']].reshape(-1, 4, 4)
        vw = s.find(NS + 'vertex_weights')
        off = {i.get('semantic'): (int(i.get('offset')), i.get('source')[1:]) for i in vw.findall(NS + 'input')}
        weights = src[off['WEIGHT'][1]]
        vcount = np.array(vw.findtext(NS + 'vcount').split(), dtype=np.int64)
        v = np.array(vw.findtext(NS + 'v').split(), dtype=np.int64).reshape(-1, len(off))
        J = np.zeros((len(vcount), 4), dtype=np.int64)
        W = np.zeros((len(vcount), 4))
        p = 0
        for i, n in enumerate(vcount):
            inf = sorted(((weights[v[p+k, off['WEIGHT'][0]]], v[p+k, off['JOINT'][0]]) for k in range(n)), reverse=True)[:4]
            p += n
            for k, (w, j) in enumerate(inf):
                J[i, k] = max(j, 0)
                W[i, k] = w
            tot = W[i].sum()
            if tot > 0:
                W[i] /= tot
            else:
                W[i, 0] = 1
        nodes = []
        for name in names:
            n = next((n for n in self.nodes if n.sid == name), None) or next((n for n in self.nodes if n.id == name), None) \
                or next((n for n in self.nodes if n.name == norm_name(name)), None)
            nodes.append(n)
        return dict(source=s.get('source')[1:], bsm=bsm, joints=nodes, names=names, ibm=ibm, J=J, W=W)

    def animations(self):
        """-> list of (node, op_index, times, values[, component])"""
        out = []
        byid = {n.id: n for n in self.nodes if n.id}
        sources = {}
        for s in self.root.iter(NS + 'source'):
            fa = s.find(NS + 'float_array')
            if fa is not None:
                sources[s.get('id')] = s
        samplers = {}
        for s in self.root.iter(NS + 'sampler'):
            samplers[s.get('id')] = {i.get('semantic'): i.get('source')[1:] for i in s.findall(NS + 'input')}
        for ch in self.root.iter(NS + 'channel'):
            target = ch.get('target')
            nid, _, rest = target.partition('/')
            node = byid.get(nid)
            if node is None:
                continue
            comp = None
            if '.' in rest:
                rest, comp = rest.split('.', 1)
            elif '(' in rest:
                rest, comp = rest.split('(', 1)
                comp = '(' + comp
            op = next((i for i, o in enumerate(node.ops) if o[0] == rest), None)
            if op is None:
                continue
            smp = samplers[ch.get('source')[1:]]
            t = floats(sources[smp['INPUT']].find(NS + 'float_array'))
            vals = floats(sources[smp['OUTPUT']].find(NS + 'float_array')).reshape(len(t), -1)
            out.append((node, op, t, vals, comp))
        return out

    def sample(self, anims, time):
        """-> {id(node): {op_index: values}} at the given time"""
        over = {}
        for node, op, t, vals, comp in anims:
            i = int(np.searchsorted(t, time, side='right')) - 1
            i = min(max(i, 0), len(t) - 1)
            j = min(i + 1, len(t) - 1)
            f = 0 if j == i else min(max((time - t[i]) / (t[j] - t[i]), 0), 1)
            v = vals[i] * (1 - f) + vals[j] * f
            d = over.setdefault(id(node), {})
            if comp is None:
                d[op] = v
            else:
                cur = d.get(op, node.ops[op][2].copy())
                idx = {'X': 0, 'Y': 1, 'Z': 2, 'ANGLE': 3}.get(comp)
                if idx is None:
                    a = [int(x) for x in comp.replace(')', '').split('(') if x != '']
                    idx = a[0] * 4 + a[1] if len(a) == 2 else a[0]
                cur[idx] = v[0]
                d[op] = cur
        return over
