// Forts, village, camps: instanced buildings, plus procedural bridge, tents, fires and banners.
import * as THREE from 'three';
import { Model, loadDetail } from '../engine/models.js';
import { loadTexture } from '../core/assets.js';
import { mulberry } from '../core/math.js';
import { SITES, PLACEMENTS, BUILD_SCALE, BRIDGE, ROYAL, NORSE } from './layout.js';

const PROCEDURAL = new Set(['tent', 'fire', 'banner']);
export const teamColor = (team) => (team === 0 ? ROYAL : NORSE);

function canvasTexture(w, h, draw, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function grain(g, w, h, amount, seed = 3) {
  const rnd = mulberry(seed);
  const img = g.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const k = 1 + (rnd() - 0.5) * amount;
    img.data[i] *= k;
    img.data[i + 1] *= k;
    img.data[i + 2] *= k;
  }
  g.putImageData(img, 0, 0);
}

export const woodTexture = () => canvasTexture(256, 256, (g, w, h) => {
  const rnd = mulberry(11);
  for (let i = 0; i < 8; i++) {
    const l = 24 + rnd() * 12;
    g.fillStyle = `hsl(28 34% ${l}%)`;
    g.fillRect(0, i * 32, w, 32);
    g.strokeStyle = 'rgba(30,16,6,.35)';
    for (let k = 0; k < 14; k++) {
      const y = i * 32 + 3 + rnd() * 26;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(w * 0.33, y + rnd() * 5 - 2.5, w * 0.66, y + rnd() * 5 - 2.5, w, y);
      g.stroke();
    }
    g.fillStyle = 'rgba(20,10,4,.7)';
    g.fillRect(0, i * 32, w, 2);
  }
  grain(g, w, h, 0.25);
}, true);

function clothTexture(team) {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#b8a888';
    g.fillRect(0, 0, w, h);
    g.fillStyle = team === 0 ? '#7e2023' : '#2a3f58';
    for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 26, h);
    const shade = g.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(40,28,14,.45)');
    g.fillStyle = shade;
    g.fillRect(0, 0, w, h);
    grain(g, w, h, 0.22, 5);
  });
}

function flagTexture(team) {
  return canvasTexture(128, 192, (g, w, h) => {
    g.fillStyle = team === 0 ? '#8d1b22' : '#223752';
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(w, 0);
    g.lineTo(w, h);
    g.lineTo(w / 2, h - 34);
    g.lineTo(0, h);
    g.fill();
    g.strokeStyle = '#c9a24a';
    g.lineWidth = 7;
    g.stroke();
    g.fillStyle = team === 0 ? '#e6bd55' : '#e8e4d8';
    g.beginPath();
    if (team === 0) {
      // crown
      [[30, 108], [24, 52], [46, 76], [64, 40], [82, 76], [104, 52], [98, 108]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
      g.fillRect(30, 112, 68, 12);
    } else {
      // raven
      [[20, 56], [52, 70], [64, 52], [76, 64], [92, 62], [78, 74], [86, 96], [116, 112], [78, 108], [66, 136], [56, 106], [28, 116], [48, 90]]
        .forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
    }
  });
}

function mergeQuads(quads) {
  const pos = [], uv = [], index = [];
  for (const q of quads) {
    const base = pos.length / 3;
    q.p.forEach((p) => pos.push(...p));
    q.uv.forEach((t) => uv.push(...t));
    index.push(base, base + 1, base + 2);
    if (q.p.length === 4) index.push(base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function tentGeometry() {
  const w = 2.2, h = 2.4, d = 2.0;
  return mergeQuads([
    { p: [[-w, 0, d], [-w, 0, -d], [0, h, -d], [0, h, d]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
    { p: [[w, 0, -d], [w, 0, d], [0, h, d], [0, h, -d]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
    { p: [[-w, 0, -d], [w, 0, -d], [0, h, -d]], uv: [[0, 0], [1, 0], [0.5, 1]] },
    { p: [[w, 0, d], [0.55, 0, d], [0, h, d]], uv: [[1, 0], [0.65, 0], [0.5, 1]] },
    { p: [[-0.55, 0, d], [-w, 0, d], [0, h, d]], uv: [[0.35, 0], [0, 0], [0.5, 1]] },
  ]);
}

export class Settlements {
  constructor(terrain, collision) {
    this.terrain = terrain;
    this.collision = collision;
    this.group = new THREE.Group();
    this.sites = {};
    this.banners = {};
    this.fires = [];
    this.wind = { value: 0 };
    this.parts = new Map();      // repeated small meshes, instanced after placement
  }

  instance(parent, geometry, material, position, yaw = 0) {
    let byShape = this.parts.get(parent);
    if (!byShape) this.parts.set(parent, (byShape = new Map()));
    let entry = byShape.get(geometry);
    if (!entry) byShape.set(geometry, (entry = { material, matrices: [] }));
    entry.matrices.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(position));
  }

  flush() {
    for (const [parent, byShape] of this.parts) {
      for (const [geometry, { material, matrices }] of byShape) {
        const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.computeBoundingSphere();
        mesh.castShadow = true;
        parent.add(mesh);
      }
    }
    this.parts.clear();
  }

  async load() {
    const names = new Set();
    for (const list of Object.values(PLACEMENTS)) for (const p of list) if (!PROCEDURAL.has(p.m)) names.add(p.m);
    const models = {};
    await loadDetail();
    await Promise.all([...names].map(async (n) => { models[n] = await Model.load(n); }));
    this.models = models;

    const wood = woodTexture();
    this.wood = new THREE.MeshLambertMaterial({ map: wood });
    this.cloth = [0, 1].map((t) => new THREE.MeshLambertMaterial({ map: clothTexture(t), side: THREE.DoubleSide }));
    this.flags = [0, 1].map((t) => this.flagMaterial(flagTexture(t)));

    for (const [key, list] of Object.entries(PLACEMENTS)) this.buildSite(key, list);
    await this.buildBridge();
    this.buildFlames();
    this.flush();
  }

  flagMaterial(map) {
    const m = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.5 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uWind = this.wind;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.z += sin(uWind * 3.4 - position.x * 4.0 + position.y * 1.7) * 0.16 * (position.x + 0.05);`);
    };
    m.customProgramCacheKey = () => 'flag';
    return m;
  }

  buildSite(key, list) {
    const site = SITES[key];
    const group = new THREE.Group();
    this.sites[key] = { site, group };
    this.banners[key] = [];
    this.group.add(group);
    const byModel = new Map();
    const up = new THREE.Vector3(0, 1, 0);
    for (const p of list) {
      const x = site.x + p.x, z = site.z + p.z;
      const y = p.water ? -0.25 : this.terrain.height(x, z);
      if (p.m === 'tent') this.tent(group, key, x, y, z, p.r);
      else if (p.m === 'fire') this.campfire(group, x, y, z);
      else if (p.m === 'banner') this.banner(group, key, x, y, z);
      else {
        const size = BUILD_SCALE * (p.s || 1), sx = size * (p.sx || 1);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, p.r),
          new THREE.Vector3(sx, size, size));
        if (!byModel.has(p.m)) byModel.set(p.m, []);
        byModel.get(p.m).push(m);
        if (!p.water) this.collision.footprint(this.models[p.m], x, z, p.r, sx, size, p.gap, /wall_(long|gate)/.test(p.m) ? 0.5 : 0);
      }
    }
    for (const [name, matrices] of byModel) {
      const model = this.models[name];
      for (const g of model.groups) {
        const mesh = new THREE.InstancedMesh(g.geometry, model.material(g, teamColor(site.team)), matrices.length);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.computeBoundingSphere();
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { model, group: g, site: key };
        group.add(mesh);
      }
    }
    // flags at the gate of walled places
    if (key === 'fort') for (const s of [-1, 1]) this.banner(group, key, site.x + s * 8, this.terrain.height(site.x + s * 8, site.z - 49), site.z - 49);
    if (key === 'jarl') for (const s of [-1, 1]) this.banner(group, key, site.x + s * 8, this.terrain.height(site.x + s * 8, site.z + 51), site.z + 51);
  }

  tent(group, key, x, y, z, r) {
    const mesh = new THREE.Mesh(this.tentGeo || (this.tentGeo = tentGeometry()), this.cloth[SITES[key].team]);
    mesh.position.set(x, y, z);
    mesh.rotation.y = r;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.cloth = true;
    group.add(mesh);
    const c = Math.cos(r), s = Math.sin(r);
    for (let t = -1.4; t <= 1.4; t += 0.7) this.collision.circle(x + s * t, z + c * t, 1.5);
  }

  campfire(group, x, y, z) {
    this.logGeo ||= new THREE.CylinderGeometry(0.11, 0.13, 1.3, 7).rotateZ(Math.PI / 2 - 0.35).translate(0.35, 0.22, 0);
    const at = new THREE.Vector3(x, y, z);
    for (let i = 0; i < 5; i++) this.instance(group, this.logGeo, this.wood, at, (i / 5) * Math.PI * 2);
    this.fires.push(new THREE.Vector3(x, y, z));
    this.collision.circle(x, z, 0.8);
  }

  banner(group, key, x, y, z) {
    this.poleGeo ||= new THREE.CylinderGeometry(0.06, 0.08, 4.6, 7).translate(0, 2.3, 0);
    this.instance(group, this.poleGeo, this.wood, new THREE.Vector3(x, y, z));
    this.flagGeo ||= new THREE.PlaneGeometry(1.2, 1.8, 10, 6).translate(0.66, 3.6, 0);
    const flag = new THREE.Mesh(this.flagGeo, this.flags[SITES[key].team]);
    flag.position.set(x, y, z);
    this.banners[key].push(flag);
    group.add(flag);
    this.collision.circle(x, z, 0.3);
  }

  async buildBridge() {
    const rock = await loadTexture('assets/env/rock.webp', { repeat: true });
    const stone = new THREE.MeshLambertMaterial({ map: rock });
    const { x, z, length, width, deck } = BRIDGE;
    const half = length / 2 + 6;
    const planks = [];
    const deckAt = (dz) => this.terrain.ground(x, z + dz) - 0.02;
    const step = 1.5;
    for (let dz = -half; dz < half; dz += step) {
      const a = deckAt(dz), b = deckAt(dz + step);
      const w = width / 2;
      planks.push({ p: [[-w, a, dz], [-w, b, dz + step], [w, b, dz + step], [w, a, dz]], uv: [[0, 0], [0, 0.375], [2, 0.375], [2, 0]] });
      for (const s of [-w, w]) {
        planks.push({ p: [[s, a - 0.5, dz], [s, b - 0.5, dz + step], [s, b, dz + step], [s, a, dz]], uv: [[0, 0], [0.4, 0], [0.4, 0.15], [0, 0.15]] });
      }
    }
    const mesh = new THREE.Mesh(mergeQuads(planks), new THREE.MeshLambertMaterial({ map: this.wood.map, side: THREE.DoubleSide }));
    mesh.position.set(x, 0, z);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    const post = new THREE.BoxGeometry(0.22, 1.2, 0.22);
    const rail = new THREE.BoxGeometry(0.14, 0.14, 3.02);
    for (let dz = -length / 2; dz <= length / 2; dz += 3) {
      for (const s of [-1, 1]) {
        const p = new THREE.Vector3(x + s * (width / 2 - 0.15), deck + 0.55, z + dz);
        this.instance(this.group, post, this.wood, p);
        this.collision.circle(x + s * width / 2, z + dz, 0.4);
        if (dz < length / 2) {
          this.instance(this.group, rail, this.wood, new THREE.Vector3(p.x, deck + 1.1, z + dz + 1.5));
          this.collision.circle(x + s * width / 2, z + dz + 1.5, 0.4);
        }
      }
    }
    for (let dz = -length / 2 + 6; dz <= length / 2 - 6; dz += 10) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(width - 0.6, deck + 4, 1.8), stone);
      pier.position.set(x, (deck - 4.5) / 2, z + dz);
      pier.castShadow = true;
      this.group.add(pier);
    }
  }

  // camp fires: crossed flame sprites that flicker, plus one real light that follows the nearest
  buildFlames() {
    const flame = canvasTexture(64, 128, (g) => {
      const grad = g.createRadialGradient(32, 92, 2, 32, 82, 46);
      grad.addColorStop(0, 'rgba(255,244,190,1)');
      grad.addColorStop(0.35, 'rgba(255,166,40,.9)');
      grad.addColorStop(1, 'rgba(180,30,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(32, 4);
      g.bezierCurveTo(44, 50, 62, 70, 56, 100);
      g.bezierCurveTo(50, 126, 14, 126, 8, 100);
      g.bezierCurveTo(2, 70, 22, 54, 32, 4);
      g.fill();
    });
    this.flameMat = new THREE.SpriteMaterial({ map: flame, blending: THREE.AdditiveBlending, depthWrite: false });
    this.flames = [];
    for (const p of this.fires) {
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Sprite(this.flameMat);
        s.position.set(p.x + (i - 1) * 0.16, p.y + 0.62, p.z + (i === 1 ? 0.1 : -0.06));
        s.userData = { base: s.position.y, phase: i * 2.1 + p.x };
        this.flames.push(s);
        this.group.add(s);
      }
    }
    this.fireLight = new THREE.PointLight(0xff8a30, 0, 16, 1.6);
    this.group.add(this.fireLight);
  }

  // a captured place raises the king's colours
  setTeam(key, team) {
    this.sites[key].group.children.forEach((mesh) => {
      const u = mesh.userData;
      if (u.model) mesh.material = u.model.material(u.group, teamColor(team));
      if (u.cloth) mesh.material = this.cloth[team];
    });
    for (const f of this.banners[key]) f.material = this.flags[team];
  }

  update(t, focus, far) {
    this.wind.value = t;
    for (const { site, group } of Object.values(this.sites)) {
      group.visible = Math.hypot(focus.x - site.x, focus.z - site.z) < far + site.r;
    }
    for (const s of this.flames) {
      const k = Math.sin(t * 11 + s.userData.phase) * 0.5 + Math.sin(t * 17 + s.userData.phase * 2) * 0.5;
      s.scale.set(0.62 + k * 0.08, 1.15 + k * 0.28, 1);
      s.position.y = s.userData.base + k * 0.07;
    }
    let near = null, best = 1e9;
    for (const p of this.fires) {
      const d = p.distanceToSquared(focus);
      if (d < best) { best = d; near = p; }
    }
    if (near) {
      this.fireLight.position.set(near.x, near.y + 1.2, near.z);
      this.fireLight.intensity = best < 3600 ? 6.5 + Math.sin(t * 13) * 1.2 : 0;
    }
  }
}
