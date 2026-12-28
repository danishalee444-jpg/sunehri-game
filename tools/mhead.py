"""MakeHuman (CC0) base mesh: parsing and target morphing."""
import gzip
import subprocess
from pathlib import Path

import numpy as np

REPO = Path('/home/user/makehumancommunity/mpfb2')
CACHE = Path('/home/user/mh-cache')


def fetch(path):
    f = CACHE / Path(path).name
    if not f.exists():
        CACHE.mkdir(exist_ok=True)
        data = subprocess.run(['git', '-C', str(REPO), 'show', f'HEAD:{path}'], capture_output=True, check=True).stdout
        f.write_bytes(data)
    return f


def load_base():
    verts, groups, cur = [], {}, None
    for line in fetch('src/mpfb/data/3dobjs/base.obj').read_text().splitlines():
        if line.startswith('v '):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith('g '):
            cur = line[2:].strip()
        elif line.startswith('f '):
            idx = [int(p.split('/')[0]) - 1 for p in line.split()[1:]]
            tris = groups.setdefault(cur, [])
            for k in range(1, len(idx) - 1):
                tris.append((idx[0], idx[k], idx[k + 1]))
    return np.array(verts), {k: np.array(v) for k, v in groups.items()}


def target(rel):
    """-> (indices, offsets)"""
    raw = gzip.decompress(fetch(f'src/mpfb/data/targets/{rel}.target.gz').read_bytes()).decode()
    rows = [l.split() for l in raw.splitlines() if l and l[0].isdigit()]
    a = np.array(rows, float).reshape(-1, 4)
    return a[:, 0].astype(int), a[:, 1:]


def morph(verts, weights):
    v = verts.copy()
    for rel, w in weights.items():
        i, d = target(rel)
        v[i] += d * w
    return v
