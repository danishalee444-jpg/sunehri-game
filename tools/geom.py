"""Small mesh toolkit: parametric surfaces, normals, decimation."""
import fast_simplification
import numpy as np
from scipy.spatial import cKDTree


class Mesh:
    def __init__(self, pos, tri, uv=None, nrm=None):
        self.pos = np.asarray(pos, float)
        self.tri = np.asarray(tri, int).reshape(-1, 3)
        self.uv = np.zeros((len(self.pos), 2)) if uv is None else np.asarray(uv, float)
        self.nrm = normals(self.pos, self.tri) if nrm is None else np.asarray(nrm, float)

    def moved(self, offset):
        return Mesh(self.pos + offset, self.tri, self.uv, self.nrm)

    def inflated(self, amount):
        return Mesh(self.pos + self.nrm * amount, self.tri, self.uv, self.nrm)

    def select(self, keep_tri):
        """Sub-mesh of the triangles flagged in keep_tri; also returns the vertex indices it uses."""
        t = self.tri[keep_tri]
        used, inv = np.unique(t, return_inverse=True)
        return Mesh(self.pos[used], inv.reshape(-1, 3), self.uv[used], self.nrm[used]), used


def join(*meshes):
    pos, tri, uv, nrm, base = [], [], [], [], 0
    for m in meshes:
        pos.append(m.pos)
        tri.append(m.tri + base)
        uv.append(m.uv)
        nrm.append(m.nrm)
        base += len(m.pos)
    return Mesh(np.vstack(pos), np.vstack(tri), np.vstack(uv), np.vstack(nrm))


def normals(pos, tri):
    """Smooth normals; vertices at the same position share them (so UV seams do not show)."""
    _, weld = np.unique(np.round(pos, 5), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    n = np.zeros((weld.max() + 1, 3))
    fn = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
    for k in range(3):
        np.add.at(n, weld[tri[:, k]], fn)
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    return n[weld]


def grid(P, uv=None, closed=False):
    """Surface from a (rows, cols, 3) lattice."""
    rows, cols = P.shape[:2]
    if uv is None:
        u, v = np.meshgrid(np.linspace(0, 1, cols), np.linspace(0, 1, rows))
        uv = np.dstack([u, v])
    ids = np.arange(rows * cols).reshape(rows, cols)
    a, b = ids[:-1, :-1].ravel(), ids[:-1, 1:].ravel()
    c, d = ids[1:, :-1].ravel(), ids[1:, 1:].ravel()
    tri = np.vstack([np.c_[a, c, b], np.c_[b, c, d]])
    return Mesh(P.reshape(-1, 3), tri, uv.reshape(-1, 2))


def lathe(profile, segments, centre=(0, 0, 0), stretch=(1, 1), arc=(0, 2 * np.pi), uv=(2.0, 1.0)):
    """profile: [(radius, height)]; angle 0 faces +z."""
    prof = np.asarray(profile, float)
    a = np.linspace(arc[0], arc[1], segments + 1)
    P = np.zeros((len(prof), len(a), 3))
    for i, (r, y) in enumerate(prof):
        P[i] = np.c_[np.sin(a) * r * stretch[0], np.full(len(a), y), np.cos(a) * r * stretch[1]]
    length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(prof, axis=0), axis=1))]
    U, V = np.meshgrid(a / (2 * np.pi) * uv[0], length * uv[1])
    return grid(P + np.asarray(centre, float), np.dstack([U, V]))


def tube(path, radius, sides=8, uv=(1.0, 1.0), flat=1.0):
    """Sweep a circle (optionally squashed) along a poly-line."""
    path = np.asarray(path, float)
    radius = np.broadcast_to(np.asarray(radius, float), (len(path),))
    t = np.gradient(path, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    up = np.array([0.0, 0, 1]) if abs(t[0, 2]) < 0.9 else np.array([1.0, 0, 0])
    P = np.zeros((len(path), sides + 1, 3))
    for i, p in enumerate(path):
        side = np.cross(up, t[i])
        if np.linalg.norm(side) < 1e-6:                 # path turned onto the frame's axis
            side = np.cross((0.0, 1, 0) if abs(t[i, 1]) < 0.9 else (1.0, 0, 0), t[i])
        side /= np.linalg.norm(side)
        up = np.cross(t[i], side)
        a = np.linspace(0, 2 * np.pi, sides + 1)[:, None]
        P[i] = p + (np.cos(a) * side + np.sin(a) * up * flat) * radius[i]
    length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    U, V = np.meshgrid(np.linspace(0, uv[0], sides + 1), length * uv[1])
    return grid(P, np.dstack([U, V]))


def ball(centre, radius, stretch=(1, 1, 1), segments=10, rings=7):
    a = np.linspace(-np.pi / 2, np.pi / 2, rings)
    m = lathe(np.c_[np.cos(a) * radius, np.sin(a) * radius], segments)
    return Mesh(m.pos * stretch + centre, m.tri, m.uv)


def _ears(poly):
    """Triangulate a simple 2-D polygon."""
    idx = list(range(len(poly)))
    area = sum(poly[i - 1][0] * poly[i][1] - poly[i][0] * poly[i - 1][1] for i in range(len(poly)))
    sign = 1 if area > 0 else -1

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    out, guard = [], 0
    while len(idx) > 3 and guard < 1000:
        guard += 1
        for k in range(len(idx)):
            i, j, l = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            if cross(poly[i], poly[j], poly[l]) * sign <= 0:
                continue
            if any(all(cross(poly[a], poly[b], poly[p]) * sign >= 0 for a, b in ((i, j), (j, l), (l, i)))
                   for p in idx if p not in (i, j, l)):
                continue
            out.append((i, j, l))
            idx.pop(k)
            break
    out.append(tuple(idx))
    return np.array(out)


def plate(outline, thickness, to3d, uv_scale=1.0, bend=None):
    """A flat shape with thickness. outline: (u, v) points; to3d(u, v, w) places it; w is across the thickness."""
    outline = np.asarray(outline, float)
    th = np.broadcast_to(np.asarray(thickness, float), (len(outline),))
    cap = _ears(outline)
    parts = []
    for side in (1, -1):
        pos = np.array([to3d(u, v, side * t / 2) for (u, v), t in zip(outline, th)])
        parts.append(Mesh(pos, cap if side > 0 else cap[:, ::-1], outline * uv_scale))
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        quad = [to3d(*outline[i], th[i] / 2), to3d(*outline[j], th[j] / 2), to3d(*outline[j], -th[j] / 2), to3d(*outline[i], -th[i] / 2)]
        parts.append(Mesh(quad, [(0, 1, 2), (0, 2, 3)], np.array([outline[i], outline[j], outline[j], outline[i]]) * uv_scale))
    return join(*parts)


def clip(mesh, extra, field):
    """Cut a mesh exactly along field == 0, keeping field <= 0.

    extra: per-vertex values (e.g. skin weights) carried along. -> (mesh, extra) as triangle soup.
    """
    data = np.hstack([mesh.pos, mesh.uv, mesh.nrm, extra])
    out = []
    for tri in mesh.tri:
        f = field[tri]
        inside = f <= 0
        if inside.all():
            out.append(data[tri])
            continue
        if not inside.any():
            continue
        poly = []
        for i in range(3):
            j = (i + 1) % 3
            if inside[i]:
                poly.append(data[tri[i]])
            if inside[i] != inside[j]:
                t = f[i] / (f[i] - f[j])
                poly.append(data[tri[i]] * (1 - t) + data[tri[j]] * t)
        for k in range(1, len(poly) - 1):
            out.append(np.array([poly[0], poly[k], poly[k + 1]]))
    d = np.vstack(out)
    n = d[:, 5:8] / (np.linalg.norm(d[:, 5:8], axis=1, keepdims=True) + 1e-12)
    return Mesh(d[:, :3], np.arange(len(d)).reshape(-1, 3), d[:, 3:5], n), d[:, 8:]


def reduce(mesh, extra, target):
    """Decimate, carrying per-vertex values along. -> (mesh, extra) as triangle soup."""
    newp, newt, uv, near = decimate(mesh, target)
    corner = newt.reshape(-1)
    nrm = normals(newp, newt)[corner]
    return Mesh(newp[corner], np.arange(len(corner)).reshape(-1, 3), uv.reshape(-1, 2), nrm), extra[near][corner]


def islands(mesh):
    """UV island of every triangle: triangles sharing a (position, uv) vertex belong together."""
    _, vert = np.unique(np.round(np.c_[mesh.pos, mesh.uv], 4), axis=0, return_inverse=True)
    vert = vert.reshape(-1)
    parent = np.arange(vert.max() + 1)

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b, c in vert[mesh.tri].tolist():
        a, b, c = find(a), find(b), find(c)
        parent[b] = a
        parent[c] = a
    return np.array([find(i) for i in vert[mesh.tri[:, 0]].tolist()])


def decimate(mesh, target):
    """-> (positions, triangles, uv of every corner [t,3,2], nearest source vertex of every new position)

    Each new triangle stays inside one UV island of the source, so textures do not smear across seams.
    """
    _, first, weld = np.unique(np.round(mesh.pos, 5), axis=0, return_index=True, return_inverse=True)
    weld = weld.reshape(-1)
    pos = mesh.pos[first]
    tri = weld[mesh.tri]
    good = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 2] != tri[:, 0])
    src_tri, tri = mesh.tri[good], tri[good]
    ratio = 1 - target / len(tri)
    newp, newt = fast_simplification.simplify(pos.astype(np.float32), tri.astype(np.int32), min(ratio, 0.97), agg=4)
    newp, newt = np.asarray(newp, float), np.asarray(newt, int)
    chart = islands(Mesh(mesh.pos, src_tri, mesh.uv, mesh.nrm))
    centre = cKDTree(mesh.pos[src_tri].mean(1))
    home = chart[centre.query(newp[newt].mean(1))[1]]
    uv = np.zeros((len(newt), 3, 2))
    for c in np.unique(home):
        verts = np.unique(src_tri[chart == c])
        sel = np.where(home == c)[0]
        hit = cKDTree(mesh.pos[verts]).query(newp[newt[sel]].reshape(-1, 3))[1]
        uv[sel] = mesh.uv[verts[hit]].reshape(-1, 3, 2)
    near = cKDTree(mesh.pos).query(newp)[1]
    return newp, newt, uv, near
