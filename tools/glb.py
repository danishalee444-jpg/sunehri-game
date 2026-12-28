"""Minimal reader for skinned, animated binary glTF files."""
import io
import json
import struct

import numpy as np
from PIL import Image

_TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_SIZES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    def __init__(self, path):
        b = open(path, 'rb').read()
        n = struct.unpack('<I', b[12:16])[0]
        self.json = json.loads(b[20:20 + n])
        self.bin = b[20 + n + 8:]
        nodes = self.json['nodes']
        self.parent = {c: i for i, nd in enumerate(nodes) for c in nd.get('children', [])}
        self.names = [nd.get('name') for nd in nodes]

    def accessor(self, i):
        a = self.json['accessors'][i]
        v = self.json['bufferViews'][a['bufferView']]
        dtype, size = _TYPES[a['componentType']], _SIZES[a['type']]
        start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        stride = v.get('byteStride', 0) or dtype().itemsize * size
        raw = np.frombuffer(self.bin, np.uint8, stride * (a['count'] - 1) + dtype().itemsize * size, start)
        idx = np.arange(a['count'])[:, None] * stride + np.arange(dtype().itemsize * size)
        out = raw[idx].copy().view(dtype).reshape(a['count'], size)
        if a.get('normalized'):
            out = out / np.iinfo(dtype).max
        return out

    def primitives(self):
        """-> [dict(material name, pos, nrm, uv, color, joints (node ids), weights, tri)]"""
        out = []
        skin = self.json['skins'][0]
        joints = np.array(skin['joints'])
        for m in self.json['meshes']:
            for p in m['primitives']:
                at = p['attributes']
                pos = self.accessor(at['POSITION']).astype(float)
                d = dict(material=self.json['materials'][p['material']]['name'], pos=pos,
                         nrm=self.accessor(at['NORMAL']).astype(float),
                         uv=self.accessor(at['TEXCOORD_0']).astype(float) if 'TEXCOORD_0' in at else np.zeros((len(pos), 2)),
                         color=self.accessor(at['COLOR_0']).astype(float) if 'COLOR_0' in at else np.ones((len(pos), 3)),
                         joints=joints[self.accessor(at['JOINTS_0']).astype(int)],
                         weights=self.accessor(at['WEIGHTS_0']).astype(float),
                         tri=self.accessor(p['indices']).astype(int).reshape(-1, 3))
                out.append(d)
        return out

    def inverse_bind(self):
        """-> {node id: 4x4}"""
        skin = self.json['skins'][0]
        m = self.accessor(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
        return dict(zip(skin['joints'], m.astype(float)))

    def images(self):
        out = {}
        for im in self.json['images']:
            v = self.json['bufferViews'][im['bufferView']]
            o = v.get('byteOffset', 0)
            out[im['name']] = Image.open(io.BytesIO(self.bin[o:o + v['byteLength']]))
        return out

    def animation(self, name):
        anim = next(a for a in self.json['animations'] if a['name'] == name)
        ch = []
        for c in anim['channels']:
            s = anim['samplers'][c['sampler']]
            ch.append((c['target']['node'], c['target']['path'], self.accessor(s['input'])[:, 0].astype(float),
                       self.accessor(s['output']).astype(float)))
        return ch

    def pose(self, channels, t):
        """World matrix of every node at time t."""
        over = {}
        for node, path, times, values in channels:
            i = int(np.clip(np.searchsorted(times, t, side='right') - 1, 0, len(times) - 1))
            j = min(i + 1, len(times) - 1)
            f = 0.0 if i == j else float(np.clip((t - times[i]) / (times[j] - times[i]), 0, 1))
            a, b = values[i], values[j]
            if path == 'rotation' and np.dot(a, b) < 0:
                b = -b
            v = a * (1 - f) + b * f
            over.setdefault(node, {})[path] = v / np.linalg.norm(v) if path == 'rotation' else v
        world = {}

        def get(i):
            if i not in world:
                nd = {**self.json['nodes'][i], **over.get(i, {})}
                if 'matrix' in nd:
                    m = np.array(nd['matrix'], float).reshape(4, 4).T
                else:
                    x, y, z, w = nd.get('rotation', (0, 0, 0, 1))
                    m = np.eye(4)
                    m[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                                          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                                          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(nd.get('scale', (1, 1, 1)))
                    m[:3, 3] = nd.get('translation', (0, 0, 0))
                p = self.parent.get(i)
                world[i] = m if p is None else get(p) @ m
            return world[i]

        for i in range(len(self.json['nodes'])):
            get(i)
        return world
