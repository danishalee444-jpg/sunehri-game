"""Access to the 0 A.D. art repository, actor resolution and binary writers."""
import io
import json
import struct
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from PIL import Image

REPO = Path('/home/user/0ad/0ad')
CACHE = Path('/home/user/0ad-cache')
ART = 'binaries/data/mods/public/art'
MEDIEVAL = Path('/home/user/ext/mill/art')      # Millennium A.D. checkout: Norse and Carolingian buildings
OUT = Path('/home/user/iron-crown/www/assets')

_tree = None


def tree():
    global _tree
    if _tree is None:
        r = subprocess.run(['git', '-C', str(REPO), 'ls-tree', '-r', 'HEAD', ART], capture_output=True, text=True, check=True)
        _tree = {}
        for line in r.stdout.splitlines():
            meta, path = line.split('\t', 1)
            _tree[path[len(ART) + 1:]] = meta.split()[2]
    return _tree


def prefetch(paths):
    """Fetch many blobs in one round trip (the clone is blobless)."""
    need = [tree()[p] for p in paths if p in tree() and not (CACHE / p).exists()]
    if need:
        subprocess.run(['git', '-C', str(REPO), '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', 'origin', '--no-tags',
                        '--no-write-fetch-head', '--recurse-submodules=no', '--filter=blob:none', '--stdin'],
                       input='\n'.join(need) + '\n', text=True, capture_output=True)


def read(path):
    if (MEDIEVAL / path).is_file():
        return (MEDIEVAL / path).read_bytes()
    f = CACHE / path
    if not f.exists():
        data = subprocess.run(['git', '-C', str(REPO), 'cat-file', 'blob', tree()[path]], capture_output=True, check=True).stdout
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
    return f.read_bytes()


def exists(path):
    return path in tree() or (MEDIEVAL / path).is_file()


def image(tex):
    """tex is relative to textures/skins/"""
    for p in (f'textures/skins/{tex}', f'textures/skins/{tex.rsplit(".", 1)[0]}.png',
              f'textures/skins/{tex.rsplit(".", 1)[0]}.dds'):
        if exists(p):
            return Image.open(io.BytesIO(read(p))).convert('RGBA')
    raise FileNotFoundError(tex)


# ---------------------------------------------------------------- actors

def resolve_actor(path, want=(), _depth=0):
    """Pick one variant per group (preferring names in `want`, else highest frequency)."""
    out = dict(mesh=None, textures={}, props=[], material='', color=None, decal=False, anims=[])
    root = ET.fromstring(read(f'actors/{path}'))
    out['material'] = (root.findtext('material') or '').strip()

    def apply(v):
        f = v.get('file')
        if f and exists(f'variants/{f}'):
            apply(ET.fromstring(read(f'variants/{f}')))
        m = v.findtext('mesh')
        if m:
            out['mesh'] = m.strip()
        if v.find('decal') is not None or v.find('particles') is not None:
            out['decal'] = True
        c = v.findtext('color')
        if c:
            out['color'] = tuple(int(x) for x in c.split())
        for t in v.findall('textures/texture'):
            out['textures'][t.get('name')] = t.get('file')
        for p in v.findall('props/prop'):
            out['props'].append((p.get('attachpoint'), p.get('actor')))
        for a in v.findall('animations/animation'):
            out['anims'].append((a.get('name'), a.get('file')))

    for group in root.findall('group'):
        vs = group.findall('variant')
        if not vs:
            continue
        pick = next((v for w in want for v in vs if (v.get('name') or '').lower() == w.lower()), None)
        if pick is None:
            pick = max(vs, key=lambda v: int(v.get('frequency', 0)))
        apply(pick)
    return out


# ---------------------------------------------------------------- binary container

def pack(path, header, arrays):
    """[u32 header length][json header, padded][arrays, each 4-byte aligned]"""
    blobs = []
    off = 0
    index = {}
    for name, a in arrays.items():
        raw = np.ascontiguousarray(a).tobytes()
        index[name] = [off, a.size, a.dtype.name]
        pad = (-len(raw)) % 4
        blobs.append(raw + b'\0' * pad)
        off += len(raw) + pad
    header['arrays'] = index
    h = json.dumps(header, separators=(',', ':')).encode()
    h += b' ' * ((-len(h)) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack('<I', len(h)) + h + b''.join(blobs))


def dedupe(arrays):
    """Triangle soup -> indexed mesh."""
    keys = [a.reshape(len(a), -1) for a in arrays.values()]
    flat = np.hstack([np.round(k.astype(np.float64), 5) for k in keys])
    _, first, inv = np.unique(flat, axis=0, return_index=True, return_inverse=True)
    out = {n: a[first] for n, a in arrays.items()}
    dtype = np.uint16 if len(first) < 65536 else np.uint32
    return out, inv.reshape(-1).astype(dtype)


def save_webp(img, path, quality=82):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, 'WEBP', quality=quality, method=6, exact=True)
