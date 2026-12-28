// What the king builds: empty plots marked with stakes, buildings that rise out of the ground inside their
// scaffolding, fields of wheat, and the torches that light the village by night.
import * as THREE from 'three';
import { SITES, PLOTS, FIELD, BUILD_SCALE } from './layout.js';
import { teamColor } from './settlements.js';
import { mulberry } from '../core/math.js';

// which model stands for which building, and how big
const LOOK = {
  ghar: { m: 'c_house', s: 1.05 }, haveli: { m: 'c_longhouse', s: 1.0 }, kuan: { m: 'well', s: 1.25 },
  bazaar: { m: 'c_market', s: 0.85 }, prarthna: { m: 'c_church', s: 0.5 }, akhada: { m: 'c_longhouse', s: 1.0 },
  burj: { m: 'n_defense_tower', s: 1.0 }, khet: null,
};
const FIELD_SIZE = 11;
const UP = new THREE.Vector3(0, 1, 0);

export function plotPlace(i) {
  const v = SITES.village, [dx, dz] = PLOTS[i];
  // fronts face the square
  return { x: v.x + dx, z: v.z + dz, yaw: Math.round(Math.atan2(-dx, -dz) / (Math.PI / 2)) * (Math.PI / 2) };
}

function canvas(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), mulberry(31));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const soilTexture = () => canvas(256, 256, (g, rnd) => {
  g.fillStyle = '#4a3624';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 21) {
    g.fillStyle = 'rgba(20,12,6,.55)';
    g.fillRect(0, y, 256, 8);
  }
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${80 + rnd() * 70},${55 + rnd() * 45},${30 + rnd() * 30},.6)`;
    g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 2);
  }
});

const wheatTexture = () => canvas(128, 128, (g, rnd) => {
  for (let i = 0; i < 26; i++) {
    const x = 8 + rnd() * 112, top = 14 + rnd() * 46, lean = (rnd() - 0.5) * 26;
    g.strokeStyle = `hsl(${42 + rnd() * 14} ${52 + rnd() * 20}% ${34 + rnd() * 20}%)`;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x, 128);
    g.quadraticCurveTo(x, 80, x + lean, top);
    g.stroke();
    g.fillStyle = `hsl(${40 + rnd() * 10} 70% ${48 + rnd() * 18}%)`;
    g.beginPath();
    g.ellipse(x + lean, top, 3.4, 12, lean * 0.02, 0, 6.3);
    g.fill();
  }
});

// two cards crossed, standing on the ground
function tuftGeometry() {
  const a = new THREE.PlaneGeometry(0.9, 0.85).translate(0, 0.42, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    g.setAttribute(name, new THREE.Float32BufferAttribute([...a.getAttribute(name).array, ...b.getAttribute(name).array], name === 'uv' ? 2 : 3));
  }
  const n = a.getAttribute('position').count;
  const front = [...a.index.array, ...[...b.index.array].map((i) => i + n)];
  const back = [];
  for (let i = 0; i < front.length; i += 3) back.push(front[i], front[i + 2], front[i + 1]);
  g.setIndex([...front, ...back]);
  // lit like the ground they grow from; both windings are listed, as a two-sided material would darken the backs
  const normal = g.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
  return g;
}

export class Construction {
  constructor(settlements, terrain, collision) {
    Object.assign(this, { settlements, terrain, collision });
    this.group = new THREE.Group();
    this.views = new Map();       // plot -> view
    const wheat = wheatTexture();
    this.wheatMat = new THREE.MeshLambertMaterial({ map: wheat, alphaTest: 0.45, color: 0xd8d0c0 });
    this.soilMat = new THREE.MeshLambertMaterial({ map: soilTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.tuft = tuftGeometry();
    this.beam = new THREE.BoxGeometry(1, 1, 1);
    this.stakes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.9, 0.16).translate(0, 0.45, 0), settlements.wood, PLOTS.length * 4);
    this.stakes.castShadow = true;
    this.group.add(this.stakes);
    this.used = new Set();
    this.markPlots();
    const v = SITES.village;
    this.baseField = this.field(v.x + FIELD[0], v.z + FIELD[1]);
    this.baseField.scale.y = 1;
    this.group.add(this.baseField);
    this.buildTorches();
  }

  markPlots() {
    const m = new THREE.Matrix4(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    PLOTS.forEach((_, i) => {
      const p = plotPlace(i);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz], k) => {
        const x = p.x + sx * 4.6, z = p.z + sz * 4.6;
        this.stakes.setMatrixAt(i * 4 + k, this.used.has(i) ? zero : m.makeTranslation(x, this.terrain.height(x, z), z));
      });
    });
    this.stakes.instanceMatrix.needsUpdate = true;
    this.stakes.computeBoundingSphere();
  }

  field(x, z) {
    const g = new THREE.Group();
    g.position.set(x, this.terrain.height(x, z), z);
    const soil = new THREE.PlaneGeometry(FIELD_SIZE, FIELD_SIZE, 11, 11).rotateX(-Math.PI / 2);
    const pos = soil.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setY(i, this.terrain.height(x + pos.getX(i), z + pos.getZ(i)) - g.position.y + 0.04);
    soil.computeVertexNormals();
    const ground = new THREE.Mesh(soil, this.soilMat);
    ground.receiveShadow = true;
    g.add(ground);
    const rows = 11, per = 13, crop = new THREE.InstancedMesh(this.tuft, this.wheatMat, rows * per);
    const rnd = mulberry(Math.round(x * 7 + z)), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), at = new THREE.Vector3();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < per; c++) {
        at.set((c / (per - 1) - 0.5) * (FIELD_SIZE - 1.4) + (rnd() - 0.5) * 0.3, 0, (r / (rows - 1) - 0.5) * (FIELD_SIZE - 1.4));
        at.y = this.terrain.height(x + at.x, z + at.z) - g.position.y;
        crop.setMatrixAt(r * per + c, m.compose(at, q.setFromAxisAngle(UP, rnd() * 3), s.setScalar(0.75 + rnd() * 0.45)));
      }
    }
    crop.computeBoundingSphere();
    crop.receiveShadow = true;
    g.add(crop);
    g.userData.crop = crop;
    return g;
  }

  scaffold(w, d, h) {
    const g = new THREE.Group();
    const bar = (x, y, z, sx, sy, sz) => {
      const m = new THREE.Mesh(this.beam, this.settlements.wood);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      g.add(m);
    };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bar((sx * w) / 2, h / 2, (sz * d) / 2, 0.16, h, 0.16);
    for (const y of [h * 0.5, h * 0.95]) {
      for (const s of [-1, 1]) {
        bar(0, y, (s * d) / 2, w, 0.12, 0.12);
        bar((s * w) / 2, y, 0, 0.12, 0.12, d);
      }
    }
    return g;
  }

  // a building ordered (or remembered from a saved game): takes its ground at once
  add(b) {
    const p = plotPlace(b.plot), look = LOOK[b.type];
    const y = this.terrain.height(p.x, p.z);
    const view = { b, x: p.x, y, z: p.z, height: 0, parts: null, frame: null, radius: 6.5 };
    if (!look) {
      view.parts = this.field(p.x, p.z);
      view.height = 3;
    } else {
      const model = this.settlements.models[look.m];
      const size = BUILD_SCALE * look.s;
      const body = new THREE.Group();
      for (const g of model.groups) {
        const mesh = new THREE.Mesh(g.geometry, model.material(g, teamColor(0)));
        mesh.castShadow = mesh.receiveShadow = true;
        body.add(mesh);
      }
      body.scale.setScalar(size);
      body.rotation.y = p.yaw;
      body.position.set(p.x, y, p.z);
      view.parts = body;
      view.height = model.max[1] * size;
      const w = (model.max[0] - model.min[0]) * size, d = (model.max[2] - model.min[2]) * size;
      this.collision.footprint(model, p.x, p.z, p.yaw, size, size);
      this.collision.updateNav(p.x, p.z, Math.max(w, d) / 2 + 2);
      view.radius = Math.max(w, d) / 2;
      if (b.done < 1) {
        view.frame = this.scaffold(w * 0.92, d * 0.92, view.height * 0.85);
        view.frame.position.set(p.x, y, p.z);
        view.frame.rotation.y = p.yaw;
        this.group.add(view.frame);
      }
    }
    this.group.add(view.parts);
    this.views.set(b.plot, view);
    this.used.add(b.plot);
    this.markPlots();
    this.progress(b);
    return view;
  }

  progress(b) {
    const v = this.views.get(b.plot);
    if (!v) return;
    if (b.type === 'khet') v.parts.userData.crop.scale.y = 0.08 + 0.92 * b.done;
    else v.parts.position.y = v.y - (1 - b.done) * v.height * 0.92;
    if (b.done >= 1 && v.frame) {
      this.group.remove(v.frame);
      v.frame = null;
    }
  }

  buildTorches() {
    const s = this.settlements, v = SITES.village, f = SITES.fort;
    const spots = [[v.x - 8, v.z - 6], [v.x + 11, v.z + 7], [v.x - 9, v.z + 12], [v.x + 9, v.z - 12],
      [f.x - 5, f.z - 40], [f.x + 5, f.z - 40], [f.x - 9, f.z - 6], [f.x + 9, f.z - 6]];
    const post = new THREE.CylinderGeometry(0.05, 0.07, 2.1, 6).translate(0, 1.05, 0);
    const posts = new THREE.InstancedMesh(post, s.wood, spots.length);
    const m = new THREE.Matrix4();
    this.flames = [];
    spots.forEach(([x, z], i) => {
      const y = this.terrain.height(x, z);
      posts.setMatrixAt(i, m.makeTranslation(x, y, z));
      this.collision.circle(x, z, 0.3);
      const flame = new THREE.Sprite(s.flameMat);
      flame.position.set(x, y + 2.35, z);
      flame.visible = false;
      this.flames.push(flame);
      this.group.add(flame);
    });
    posts.computeBoundingSphere();
    posts.castShadow = true;
    this.group.add(posts);
  }

  update(t, focus, far, dark) {
    const v = SITES.village, f = SITES.fort;
    this.group.visible = Math.min(Math.hypot(focus.x - v.x, focus.z - v.z), Math.hypot(focus.x - f.x, focus.z - f.z)) < far + 70;
    this.flames.forEach((s, i) => {
      s.visible = dark > 0.35;
      if (s.visible) s.scale.set(0.42 + Math.sin(t * 13 + i * 2) * 0.05, 0.72 + Math.sin(t * 17 + i) * 0.12, 1);
    });
  }
}
