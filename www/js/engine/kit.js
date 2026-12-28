// The shared character materials as two texture arrays, cut out of the sheets made by tools/kit.py.
// colour: rgb + hair alpha (sRGB). surface: normal xy + roughness.
import * as THREE from 'three';
import { imageBlob, readFile } from '../core/assets.js';

async function pixels(url, cols, rows, size) {
  const bitmap = await createImageBitmap(await imageBlob(url), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cw = bitmap.width / cols, ch = bitmap.height / rows;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const layer = (i) => {
    g.drawImage(bitmap, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch, 0, 0, size, size);
    return g.getImageData(0, 0, size, size).data;
  };
  return { layer, close: () => bitmap.close() };
}

function arrayTexture(data, size, depth, srgb, anisotropy) {
  const t = new THREE.DataArrayTexture(data, size, size, depth);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export async function loadKit({ size = 512, anisotropy = 4, base = 'assets/kit/' } = {}) {
  const info = JSON.parse(new TextDecoder().decode(await readFile(`${base}kit.json`)));
  const rows = Math.ceil(info.layers / info.cols);
  const surfSize = Math.min(size, 256);
  const [color, mask, surf] = await Promise.all([
    pixels(`${base}color.webp`, info.cols, rows, size),
    pixels(`${base}mask.webp`, info.cols, rows, size),
    pixels(`${base}surf.webp`, info.cols, rows, surfSize),
  ]);
  const colorData = new Uint8Array(size * size * 4 * info.layers);
  const surfData = new Uint8Array(surfSize * surfSize * 4 * info.layers);
  for (let i = 0; i < info.layers; i++) {
    const rgb = color.layer(i);
    const alpha = mask.layer(i);
    for (let p = 0; p < rgb.length; p += 4) rgb[p + 3] = alpha[p];
    colorData.set(rgb, i * size * size * 4);
    surfData.set(surf.layer(i), i * surfSize * surfSize * 4);
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));   // keep the loading bar alive
  }
  for (const s of [color, mask, surf]) s.close();
  return {
    layers: Object.fromEntries(info.names.map((n, i) => [n, i])),
    color: arrayTexture(colorData, size, info.layers, true, anisotropy),
    surf: arrayTexture(surfData, surfSize, info.layers, false, anisotropy),
  };
}
