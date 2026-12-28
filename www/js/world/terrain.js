// Heightfield, splat weights and chunked level-of-detail terrain mesh.
import * as THREE from 'three';
import { clamp, lerp, smooth, fbm, noise2, distToPolyline } from '../core/math.js';
import { loadTexture } from '../core/assets.js';
import { SIZE, HALF, SITES, RIVER, ROADS, FORD, BRIDGE, coastX } from './layout.js';

const STEP = 2;                       // metres between samples
const N = SIZE / STEP + 1;
const CHUNK = 64;                     // samples per chunk side
const CHUNKS = (N - 1) / CHUNK;

function heightAt(x, z) {
  let h = 6.5 + fbm(x / 190, z / 190, 4) * 13 + fbm(x / 42, z / 42, 3) * 2.2;
  h = Math.max(h, 1.6);
  // mountain rim in the west, north and south
  const rim = Math.max(smooth(360, 505, -x), smooth(415, 512, -z) * (1 - smooth(250, 340, x)), smooth(380, 512, z));
  if (rim > 0) h += rim * rim * (38 + Math.abs(fbm(x / 70, z / 70, 4)) * 85);
  for (const s of Object.values(SITES)) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < s.r * 1.9) h = lerp(h, s.h, smooth(s.r * 1.9, s.r * 1.1, d));
  }
  const river = distToPolyline(x, z, RIVER) + noise2(x / 23, z / 23) * 2.5;
  if (river < 48) h = Math.min(h, lerp(2.2, h, smooth(15, 48, river)));
  if (river < 17) h = lerp(h, -3.2, smooth(17, 7, river));
  const ford = Math.hypot(x - FORD.x, z - FORD.z);
  if (ford < FORD.r && h < -0.45) h = lerp(h, -0.45, smooth(FORD.r, FORD.r * 0.55, ford));
  const sea = x - coastX(z);
  if (sea > -55) {
    h = lerp(h, Math.min(h, 2.2), smooth(-55, -18, sea));
    h = lerp(h, -7, smooth(-18, 34, sea));
  }
  return h;
}

export class Terrain {
  constructor() {
    this.heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) this.heights[j * N + i] = heightAt(i * STEP - HALF, j * STEP - HALF);
    }
    this.splat = new Uint8Array(N * N * 4);        // dirt, rock, sand, snow
    this.roadDist = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) this.computeSplat(i, j);
    }
    this.group = new THREE.Group();
    this.chunks = [];
  }

  computeSplat(i, j) {
    const x = i * STEP - HALF, z = j * STEP - HALF, k = j * N + i;
    const h = this.heights[k];
    const [nx, ny, nz] = this.sampleNormal(i, j);
    let road = 1e9;
    for (const r of ROADS) road = Math.min(road, distToPolyline(x, z, r));
    this.roadDist[k] = road;
    let dirt = smooth(4.6, 1.8, road + noise2(x / 6, z / 6) * 1.6);
    for (const [key, s] of Object.entries(SITES)) {
      const d = Math.hypot(x - s.x, z - s.z) + noise2(x / 11, z / 11) * 9;
      const strength = key === 'village' ? 0.55 : 0.85;
      dirt = Math.max(dirt, smooth(s.r * 1.02, s.r * 0.6, d) * strength * clamp(0.75 + noise2(x / 9, z / 9), 0, 1));
    }
    const rock = Math.max(smooth(0.86, 0.68, ny), smooth(36, 52, h) * 0.6);
    const sand = Math.max(smooth(1.5, 0.3, h + noise2(x / 8, z / 8) * 0.5), 0);
    const snow = smooth(37, 50, h + noise2(x / 27, z / 27) * 7) * smooth(0.45, 0.75, ny);
    this.splat.set([dirt * 255, rock * 255, sand * 255, snow * 255], k * 4);
    return [nx, ny, nz];
  }

  sampleNormal(i, j) {
    const H = this.heights;
    const l = H[j * N + Math.max(i - 1, 0)], r = H[j * N + Math.min(i + 1, N - 1)];
    const u = H[Math.max(j - 1, 0) * N + i], d = H[Math.min(j + 1, N - 1) * N + i];
    const nx = l - r, ny = 2 * STEP, nz = u - d;
    const len = Math.hypot(nx, ny, nz);
    return [nx / len, ny / len, nz / len];
  }

  height(x, z) {
    const fx = clamp((x + HALF) / STEP, 0, N - 1.001), fz = clamp((z + HALF) / STEP, 0, N - 1.001);
    const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, H = this.heights;
    return lerp(lerp(H[j * N + i], H[j * N + i + 1], a), lerp(H[(j + 1) * N + i], H[(j + 1) * N + i + 1], a), b);
  }

  // walkable height: the bridge deck sits above the river bed
  ground(x, z) {
    const h = this.height(x, z);
    const dx = Math.abs(x - BRIDGE.x), dz = Math.abs(z - BRIDGE.z);
    if (dx < BRIDGE.width / 2 && dz < BRIDGE.length / 2 + 6) {
      const ramp = clamp((BRIDGE.length / 2 + 6 - dz) / 6, 0, 1);
      return Math.max(h, lerp(h, BRIDGE.deck, ramp));
    }
    return h;
  }

  road(x, z) {
    const i = Math.round(clamp((x + HALF) / STEP, 0, N - 1)), j = Math.round(clamp((z + HALF) / STEP, 0, N - 1));
    return this.roadDist[j * N + i];
  }

  heightTexture() {
    const data = new Uint16Array(N * N);
    for (let k = 0; k < N * N; k++) data[k] = THREE.DataUtils.toHalfFloat(this.heights[k]);
    const t = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  async material() {
    const load = (n, srgb = true) => loadTexture(`assets/env/${n}.webp`, { srgb, repeat: true });
    const [grass, meadow, dirt, rock, sand, snow, grassN, dirtN, rockN] = await Promise.all([
      load('grass'), load('meadow'), load('dirt'), load('rock'), load('sand'), load('snow'),
      load('grass_n', false), load('dirt_n', false), load('rock_n', false),
    ]);
    const mat = new THREE.MeshLambertMaterial();
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        tGrass: { value: grass }, tMeadow: { value: meadow }, tDirt: { value: dirt }, tRock: { value: rock },
        tSand: { value: sand }, tSnow: { value: snow }, tGrassN: { value: grassN }, tDirtN: { value: dirtN }, tRockN: { value: rockN },
      });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec3 vWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;\nvWorld = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec4 vSplat;
          varying vec3 vWorld;
          uniform sampler2D tGrass, tMeadow, tDirt, tRock, tSand, tSnow, tGrassN, tDirtN, tRockN;`)
        .replace('#include <map_fragment>', `
          vec2 uv = vWorld.xz / 4.2;
          float macro = texture2D(tMeadow, vWorld.xz / 93.0).g * 2.4;
          // up close the plain tile; from afar larger turned copies, so no pattern lines up
          float away = smoothstep(14.0, 70.0, distance(vWorld, cameraPosition));
          vec2 turned = mat2(0.819, 0.574, -0.574, 0.819) * vWorld.xz;
          vec3 grassy = mix(texture2D(tGrass, uv).rgb, texture2D(tGrass, turned / 19.0).rgb, away * 0.75);
          vec3 herbs = mix(texture2D(tMeadow, uv * 0.71).rgb, texture2D(tMeadow, turned / 31.0).rgb, away * 0.75);
          vec3 ground = mix(grassy, herbs, smoothstep(0.34, 0.66, macro));
          ground *= 0.72 + 0.75 * texture2D(tGrass, vWorld.xz / 37.0).g;
          // worn, dry and lush stretches across the land
          vec3 wide = texture2D(tMeadow, turned / 211.0).rgb;
          float lush = smoothstep(0.16, 0.42, wide.g);
          ground *= mix(vec3(1.02, 0.86, 0.72), vec3(0.72, 0.86, 0.7), lush);
          vec3 cDirt = texture2D(tDirt, uv * 0.9).rgb;
          vec3 cRock = mix(texture2D(tRock, uv * 0.33).rgb, texture2D(tRock, vec2(vWorld.x + vWorld.z, vWorld.y * 2.0) / 17.0).rgb, 0.5);
          float wDirt = smoothstep(0.25, 0.75, vSplat.x + (cDirt.r - 0.2) * 0.9 * step(0.02, vSplat.x));
          float wRock = smoothstep(0.2, 0.8, vSplat.y + (cRock.g - 0.18) * 0.8 * step(0.02, vSplat.y));
          ground = mix(ground, cDirt, wDirt);
          ground = mix(ground, texture2D(tSand, uv).rgb * 0.8, vSplat.z);
          ground = mix(ground, cRock, wRock);
          ground = mix(ground, texture2D(tSnow, uv * 0.5).rgb, vSplat.w);
          diffuseColor.rgb = ground;`)
        .replace('#include <normal_fragment_maps>', `
          vec2 nG = texture2D(tGrassN, uv).xy * 2.0 - 1.0;
          vec2 nD = texture2D(tDirtN, uv * 0.9).xy * 2.0 - 1.0;
          vec2 nR = texture2D(tRockN, uv * 0.33).xy * 2.0 - 1.0;
          vec2 bump = mix(mix(nG, nD, wDirt), nR * 1.6, wRock) * (1.0 - vSplat.w * 0.8);
          normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, -bump.y, 0.0)).xyz * 0.75);`);
    };
    return mat;
  }

  geometry(ci, cj, step) {
    const n = CHUNK / step + 1;
    const ring = (n - 1) * 4;
    const count = n * n + ring;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), splat = new Uint8Array(count * 4);
    const put = (v, i, j, drop) => {
      const gi = ci * CHUNK + i * step, gj = cj * CHUNK + j * step, k = gj * N + gi;
      pos.set([gi * STEP - HALF, this.heights[k] - drop, gj * STEP - HALF], v * 3);
      nrm.set(this.sampleNormal(gi, gj), v * 3);
      splat.set(this.splat.subarray(k * 4, k * 4 + 4), v * 4);
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) put(j * n + i, i, j, 0);
    const index = [];
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      }
    }
    // skirt hides cracks between levels of detail
    const edge = [];
    for (let i = 0; i < n - 1; i++) edge.push([i, 0]);
    for (let j = 0; j < n - 1; j++) edge.push([n - 1, j]);
    for (let i = n - 1; i > 0; i--) edge.push([i, n - 1]);
    for (let j = n - 1; j > 0; j--) edge.push([0, j]);
    edge.forEach(([i, j], k) => put(n * n + k, i, j, 2.5));
    for (let k = 0; k < ring; k++) {
      const [i, j] = edge[k], [i2, j2] = edge[(k + 1) % ring];
      const a = j * n + i, b = j2 * n + i2, c = n * n + k, d = n * n + ((k + 1) % ring);
      index.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('splat', new THREE.BufferAttribute(splat, 4, true));
    g.setIndex(index);
    g.computeBoundingSphere();
    return g;
  }

  async build() {
    const mat = await this.material();
    for (let cj = 0; cj < CHUNKS; cj++) {
      for (let ci = 0; ci < CHUNKS; ci++) {
        const mesh = new THREE.Mesh(undefined, mat);
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.chunks.push({ ci, cj, mesh, lods: {}, step: 0,
          x: (ci + 0.5) * CHUNK * STEP - HALF, z: (cj + 0.5) * CHUNK * STEP - HALF });
      }
    }
  }

  update(focus, far) {
    for (const c of this.chunks) {
      const d = Math.hypot(focus.x - c.x, focus.z - c.z);
      c.mesh.visible = d < far + 120;
      if (!c.mesh.visible) continue;
      const step = d < 150 ? 1 : d < 300 ? 2 : 4;
      if (step !== c.step) {
        c.step = step;
        c.mesh.geometry = c.lods[step] || (c.lods[step] = this.geometry(c.ci, c.cj, step));
      }
    }
  }
}
