"""Tiny flat-shaded orthographic renderer to eyeball meshes while building them."""
import numpy as np
from PIL import Image, ImageDraw


def render(meshes, views=(0, 90), size=(420, 640), bounds=None):
    """meshes: [(pos [n,3], tri [m,3], (r,g,b))]"""
    allp = np.vstack([m[0] for m in meshes])
    lo, hi = bounds or (allp.min(0), allp.max(0))
    mid = (lo + hi) / 2
    s = min(size[0] / max(hi[0] - lo[0], hi[2] - lo[2]), size[1] / (hi[1] - lo[1])) * 0.94
    sheet = Image.new('RGB', (size[0] * len(views), size[1]), (120, 135, 150))
    for vi, ang in enumerate(views):
        a = np.radians(ang)
        R = np.array([[np.cos(a), 0, -np.sin(a)], [0, 1, 0], [np.sin(a), 0, np.cos(a)]])
        tris = []
        for pos, tri, col in meshes:
            p = (pos - mid) @ R.T
            t = p[tri]
            n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
            n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
            light = 0.25 + 0.75 * np.clip(np.abs(n @ np.array([0.3, 0.5, 0.8])), 0, 1)
            for k in range(len(t)):
                xy = np.c_[size[0] / 2 + t[k, :, 0] * s, size[1] / 2 - t[k, :, 1] * s]
                tris.append((t[k, :, 2].mean(), xy, tuple(int(c * light[k]) for c in col)))
        img = Image.new('RGB', size, (120, 135, 150))
        d = ImageDraw.Draw(img)
        for _, xy, c in sorted(tris, key=lambda x: x[0]):
            d.polygon([tuple(q) for q in xy], fill=c)
        sheet.paste(img, (size[0] * vi, 0))
    return sheet
