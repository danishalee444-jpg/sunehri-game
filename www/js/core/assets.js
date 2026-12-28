// Loader for the baked binary containers: [u32 headerLength][json][4-byte aligned arrays]
import * as THREE from 'three';

const TYPES = {
  float32: Float32Array, float16: Uint16Array, int8: Int8Array,
  uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array,
};

// The published game ships its assets joined into a few packs; during development they are loose files.
let pack = null;

export async function openPack(progress) {
  const res = await fetch('assets/pack.json');
  if (!res.ok) throw new Error(`assets/pack.json: ${res.status}`);
  const index = await res.json();
  let done = 0;
  const buffers = await Promise.all(index.packs.map(async (name) => {
    const r = await fetch(`assets/${name}`);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    const data = await r.arrayBuffer();
    progress?.(++done / index.packs.length);
    return data;
  }));
  pack = { files: index.files, buffers };
}

// everything is on the graphics card now: give the memory back
export const closePack = () => { pack = null; };

export async function readFile(url) {
  const entry = pack?.files[url];
  if (entry) return pack.buffers[entry[0]].slice(entry[1], entry[1] + entry[2]);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.arrayBuffer();
}

export const imageBlob = async (url) => new Blob([await readFile(url)], { type: 'image/webp' });

// something an <img> can load
export const imageURL = async (url) => (pack?.files[url] ? URL.createObjectURL(await imageBlob(url)) : url);

export async function loadBin(url) {
  const buf = await readFile(url);
  const len = new DataView(buf).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  const base = 4 + len;
  header.data = {};
  for (const [name, [off, size, type]] of Object.entries(header.arrays)) {
    header.data[name] = new TYPES[type](buf, base + off, size);
  }
  return header;
}

const textureCache = new Map();
let maxAnisotropy = 1;
export const setAnisotropy = (v) => { maxAnisotropy = v; };

export function loadTexture(url, { srgb = true, repeat = false, flipY = false } = {}) {
  const key = `${url}|${srgb}|${repeat}|${flipY}`;
  let p = textureCache.get(key);
  if (!p) {
    p = imageURL(url).then((src) => new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(src, (t) => {
        if (src !== url) URL.revokeObjectURL(src);
        t.flipY = flipY;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = maxAnisotropy;
        resolve(t);
      }, undefined, () => reject(new Error(`texture ${url}`)));
    }));
    textureCache.set(key, p);
  }
  return p;
}

export function geometryFrom(data, prefix = '') {
  const g = new THREE.BufferGeometry();
  const add = (name, size, key, normalized = false) => {
    const a = data[prefix + key];
    if (a) g.setAttribute(name, new THREE.BufferAttribute(a, size, normalized));
  };
  add('position', 3, 'position');
  add('normal', 3, 'normal', true);
  add('uv', 2, 'uv');
  add('uv1', 2, 'uv1');
  add('skinIndex', 4, 'skinIndex');
  add('skinWeight', 4, 'skinWeight', true);
  add('aoBaked', 1, 'ao', true);
  g.setIndex(new THREE.BufferAttribute(data[prefix + 'index'], 1));
  return g;
}
