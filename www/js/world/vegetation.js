// Forests (meshes near, billboard impostors far), rocks and wind-blown grass.
import * as THREE from 'three';
import { Model } from '../engine/models.js';
import { loadTexture } from '../core/assets.js';
import { mulberry, fbm, noise2, hash2, distToPolyline } from '../core/math.js';
import { SITES, RIVER, HALF, coastX } from './layout.js';

const CELL = 64;
const TYPES = [
  { name: 'fir_a', scale: 0.72, trunk: 0.45 }, { name: 'fir_b', scale: 0.6, trunk: 0.45 }, { name: 'pine_a', scale: 0.5, trunk: 0.5 },
  { name: 'oak_a', scale: 0.55, trunk: 0.6 }, { name: 'oak_b', scale: 0.62, trunk: 0.7 }, { name: 'bush', scale: 0.32, trunk: 0 },
  { name: 'rock_b', scale: 0.34, trunk: 2.0, rock: true },
];

const wind = { value: 0 };

function foliageMaterial(map, sway) {
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = wind;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float phase = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.11;
        float bend = max(position.y - 1.0, 0.0) * ${sway.toFixed(3)};
        transformed.x += sin(uWind * 1.3 + phase + position.y * 0.21) * bend;
        transformed.z += cos(uWind * 1.1 + phase + position.x * 0.33) * bend * 0.6;`);
  };
  m.customProgramCacheKey = () => `foliage-${sway}`;
  return m;
}

function billboardMaterial(map) {
  const m = new THREE.MeshBasicMaterial({ map, alphaTest: 0.5, color: 0xffffff });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `
      vec3 base = instanceMatrix[3].xyz;
      float scale = length(instanceMatrix[0].xyz);
      vec3 toCam = cameraPosition - base;
      vec3 side = normalize(vec3(toCam.z, 0.0, -toCam.x));
      vec3 world = base + side * position.x * scale + vec3(0.0, position.y * scale, 0.0);
      vec4 mvPosition = viewMatrix * vec4(world, 1.0);
      gl_Position = projectionMatrix * mvPosition;`);
  };
  return m;
}

export class Vegetation {
  constructor(terrain) {
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.lastDir = 0;
    this.near = 70;
    this.far = 380;
    this.grassRadius = 30;
  }

  async load(renderer) {
    const models = await Promise.all(TYPES.map((t) => Model.load(t.name)));
    this.types = TYPES.map((def, i) => {
      const model = models[i];
      const parts = model.groups.map((g) => {
        const mat = def.rock ? model.material(g, 0xffffff) : foliageMaterial(g.maps.map, def.name === 'bush' ? 0.018 : 0.006);
        const mesh = new THREE.InstancedMesh(g.geometry, mat, def.rock ? 120 : 500);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = !!def.rock;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      });
      const { quad, material } = this.impostor(renderer, model, parts);
      const far = new THREE.InstancedMesh(quad, material, 2600);
      far.frustumCulled = false;
      far.count = 0;
      this.group.add(far);
      return { def, model, parts, far };
    });
    this.scatter();
    await this.loadGrass();
  }

  // photograph the tree once; distant copies are two triangles
  impostor(renderer, model, parts) {
    const [x0, y0, z0] = model.min, [x1, y1, z1] = model.max;
    const halfW = Math.max(x1 - x0, z1 - z0) / 2, height = y1;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xc4d8ff, 0x6e5c3e, 1.35));
    const sun = new THREE.DirectionalLight(0xffedcf, 2.2);
    sun.position.set(-0.5, 0.7, 0.6);
    scene.add(sun);
    for (const p of parts) {
      const mesh = new THREE.Mesh(p.geometry, new THREE.MeshLambertMaterial({ map: p.material.map, alphaTest: 0.42, side: THREE.DoubleSide }));
      scene.add(mesh);
    }
    const cam = new THREE.OrthographicCamera(-halfW, halfW, height, 0, 0.1, 400);
    cam.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2 + 150);
    const target = new THREE.WebGLRenderTarget(128, 192, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x2a3a1c, 0);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    const quad = new THREE.PlaneGeometry(halfW * 2, height).translate(0, height / 2, 0);
    return { quad, material: billboardMaterial(target.texture) };
  }

  scatter() {
    const rnd = mulberry(1234);
    this.cells = new Map();
    this.obstacles = [];
    const sites = Object.values(SITES);
    const step = 7.5;
    for (let gz = -HALF + 6; gz < HALF - 6; gz += step) {
      for (let gx = -HALF + 6; gx < HALF - 6; gx += step) {
        const x = gx + (rnd() - 0.5) * step * 0.9, z = gz + (rnd() - 0.5) * step * 0.9;
        const pick = rnd(), size = 0.72 + rnd() * 0.56, yaw = rnd() * Math.PI * 2;
        const forest = fbm(x / 120 + 4.2, z / 120 - 1.7, 3);
        const dense = forest > 0.09;
        if (!dense && pick > 0.035) continue;
        const h = this.terrain.height(x, z);
        if (h < 1.5 || x > coastX(z) - 16 || h > 58) continue;
        const slope = Math.abs(this.terrain.height(x + 3, z) - h) + Math.abs(this.terrain.height(x, z + 3) - h);
        if (slope > 4.2) continue;
        if (this.terrain.road(x, z) < 7 || distToPolyline(x, z, RIVER) < 19) continue;
        if (sites.some((s) => (x - s.x) ** 2 + (z - s.z) ** 2 < (s.r + 12) ** 2)) continue;
        const r = rnd();
        let type;
        if (r < 0.07) type = 5;
        else if (r < 0.085 || (slope > 2.6 && r < 0.2)) type = 6;
        else if (h > 17 || noise2(x / 200, z / 200) > 0.12) type = rnd() < 0.45 ? 0 : rnd() < 0.6 ? 1 : 2;
        else type = rnd() < 0.5 ? 3 : rnd() < 0.5 ? 4 : 0;
        this.add(type, x, h - 0.15, z, yaw, size);
      }
    }
  }

  add(type, x, y, z, yaw, size) {
    const def = TYPES[type];
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { x: (Math.floor(x / CELL) + 0.5) * CELL, z: (Math.floor(z / CELL) + 0.5) * CELL, items: [] };
      this.cells.set(key, cell);
    }
    const s = def.scale * size;
    const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(s, s, s)).setPosition(x, y, z);
    cell.items.push({ type, x, z, m });
    if (def.trunk) this.obstacles.push({ x, z, r: def.trunk * size });
  }

  async loadGrass() {
    const map = await loadTexture('assets/env/tuft.webp', { flipY: true });
    const quad = new THREE.PlaneGeometry(1.45, 0.66).translate(0, 0.25, 0);
    const crossed = new THREE.BufferGeometry();
    const other = quad.clone().rotateY(Math.PI / 2);
    for (const name of ['position', 'uv']) {
      const a = quad.getAttribute(name), b = other.getAttribute(name);
      const data = new Float32Array(a.array.length + b.array.length);
      data.set(a.array);
      data.set(b.array, a.array.length);
      crossed.setAttribute(name, new THREE.BufferAttribute(data, a.itemSize));
    }
    // blades are lit like the ground they stand on
    const normals = new Float32Array(24);
    for (let i = 0; i < 8; i++) normals[i * 3 + 1] = 1;
    crossed.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    crossed.setIndex([...quad.index.array, ...[...other.index.array].map((i) => i + 4)]);
    const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.36, side: THREE.DoubleSide, color: 0xd8dcc4 });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uWind = wind;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.x += sin(uWind * 2.1 + instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.5) * 0.11 * position.y;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);');
    };
    this.grass = new THREE.InstancedMesh(crossed, mat, 3600);
    this.grass.frustumCulled = false;
    this.grass.receiveShadow = true;
    this.grass.count = 0;
    this.group.add(this.grass);
    this.grassAt = new THREE.Vector3(1e9, 0, 0);
  }

  placeGrass(focus) {
    const spacing = 1.15, radius = this.grassRadius;
    const m = new THREE.Matrix4();
    const sites = Object.values(SITES);
    const ci = Math.round(focus.x / spacing), cj = Math.round(focus.z / spacing), n = Math.ceil(radius / spacing);
    let count = 0;
    for (let j = -n; j <= n && radius > 0; j++) {
      for (let i = -n; i <= n; i++) {
        const d = Math.hypot(i, j) * spacing;
        if (d > radius || count >= 3600) continue;
        const gx = ci + i, gz = cj + j;
        const h1 = hash2(gx, gz), h2 = hash2(gz + 91, gx - 17);
        if (h1 > 0.72) continue;
        const x = (gx + h2 - 0.5) * spacing, z = (gz + h1 - 0.36) * spacing;
        const h = this.terrain.height(x, z);
        if (h < 1.2 || h > 36 || this.terrain.road(x, z) < 3.2 || noise2(x / 13, z / 13) < -0.18) continue;
        if (sites.some((s) => (x - s.x) ** 2 + (z - s.z) ** 2 < (s.r * 0.85) ** 2)) continue;
        const s = (0.55 + h2 * 0.75) * (1 - Math.max(0, (d - radius * 0.7) / (radius * 0.3)) * 0.8);
        m.makeRotationY(h2 * 9).scale({ x: s, y: s, z: s }).setPosition(x, h - 0.05, z);
        this.grass.setMatrixAt(count++, m);
      }
    }
    this.grass.count = count;
    this.grass.instanceMatrix.needsUpdate = true;
  }

  invalidate() {
    this.last.set(1e9, 0, 0);
    this.grassAt.set(1e9, 0, 0);
  }

  update(t, camera, focus) {
    wind.value = t;
    if (this.grassAt.distanceToSquared(focus) > 16) {
      this.grassAt.copy(focus);
      this.placeGrass(focus);
    }
    const e = camera.matrixWorld.elements;
    const dir = Math.atan2(-e[8], -e[10]);
    const p = camera.position;
    if (this.last.distanceToSquared(p) < 12 && Math.abs(Math.atan2(Math.sin(dir - this.lastDir), Math.cos(dir - this.lastDir))) < 0.14) return;
    this.last.copy(p);
    this.lastDir = dir;
    const fx = -e[8], fz = -e[10], fl = Math.hypot(fx, fz) || 1;
    const nearCount = this.types.map(() => 0), farCount = this.types.map(() => 0);
    const near2 = this.near * this.near, far2 = this.far * this.far;
    for (const cell of this.cells.values()) {
      const dx = cell.x - p.x, dz = cell.z - p.z, d = Math.hypot(dx, dz);
      if (d > this.far + CELL) continue;
      if (d > CELL * 1.2 && (dx * fx + dz * fz) / (d * fl) < 0.28) continue;    // behind the camera
      for (const it of cell.items) {
        const q = (it.x - p.x) ** 2 + (it.z - p.z) ** 2;
        if (q > far2) continue;
        const type = this.types[it.type];
        if (q < near2) {
          const i = nearCount[it.type];
          if (i < type.parts[0].instanceMatrix.count) {
            for (const part of type.parts) part.setMatrixAt(i, it.m);
            nearCount[it.type]++;
          }
        } else if (farCount[it.type] < 2600 && !(it.type >= 5 && q > 150 * 150)) {
          type.far.setMatrixAt(farCount[it.type]++, it.m);
        }
      }
    }
    this.types.forEach((type, i) => {
      for (const part of type.parts) {
        part.count = nearCount[i];
        part.instanceMatrix.needsUpdate = true;
      }
      type.far.count = farCount[i];
      type.far.instanceMatrix.needsUpdate = true;
    });
  }
}
