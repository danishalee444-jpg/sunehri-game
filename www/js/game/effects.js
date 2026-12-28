// Arrows, blood, sparks, dust, stains on the ground, severed heads and the king's blade trail.
import * as THREE from 'three';
import { rand, clamp } from '../core/math.js';

const MAX_ARROWS = 220;
const MAX_DROPS = 1400;
const MAX_STAINS = 860;
const POOLS = 80;                  // the first places are kept for pools under bodies
const MAX_HEADS = 10;
const TRAIL = 14;
const GRAVITY = 9.8;
const HEAD_CENTRE = 3.86;          // height of the head's middle in unit space

const Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1);
const V = new THREE.Vector3(), N = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), S = new THREE.Vector3(), M = new THREE.Matrix4();

function arrowGeometry() {
  const parts = [
    [new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5).rotateX(Math.PI / 2), 0x6b4a2a],
    [new THREE.ConeGeometry(0.03, 0.1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.45), 0x9aa0a6],
    [new THREE.BoxGeometry(0.004, 0.07, 0.14).translate(0, 0, -0.34), 0xd8d2c4],
    [new THREE.BoxGeometry(0.07, 0.004, 0.14).translate(0, 0, -0.34), 0xd8d2c4],
  ];
  const pos = [], col = [];
  const c = new THREE.Color();
  for (const [g, hex] of parts) {
    const flat = g.toNonIndexed();
    c.setHex(hex);
    for (let i = 0; i < flat.attributes.position.count; i++) {
      pos.push(flat.attributes.position.getX(i), flat.attributes.position.getY(i), flat.attributes.position.getZ(i));
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// four blood stains: two pools, a spray and scattered drops
function stainTexture() {
  const size = 512, half = size / 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const blob = (cx, cy, r, wobble) => {
    g.beginPath();
    const k = [1, 2, 3, 4].map(() => [rand(0, 6.3), rand(0.3, 1)]);
    for (let i = 0; i <= 60; i++) {
      const t = (i / 60) * Math.PI * 2;
      const q = r * (1 + wobble * k.reduce((s, [p, w], n) => s + Math.sin(t * (n + 2) + p) * w * 0.3, 0));
      g.lineTo(cx + Math.cos(t) * q, cy + Math.sin(t) * q);
    }
    g.fill();
  };
  for (let tile = 0; tile < 4; tile++) {
    const x = (tile % 2) * half, y = (tile >> 1) * half;
    g.save();
    g.beginPath();
    g.rect(x + 3, y + 3, half - 6, half - 6);
    g.clip();
    g.translate(x + half / 2, y + half / 2);
    if (tile < 2) {
      g.fillStyle = 'rgba(74,6,4,.8)';
      blob(0, 0, 84, 0.55);
      g.fillStyle = 'rgba(44,2,2,.85)';
      blob(4, 2, 62, 0.5);
      for (let i = 0; i < 26; i++) { const a = rand(0, 6.3), d = rand(82, 116); g.fillStyle = 'rgba(70,5,4,.8)'; blob(Math.cos(a) * d, Math.sin(a) * d, rand(1.5, 7), 0.3); }
    } else if (tile === 2) {
      g.fillStyle = 'rgba(82,6,5,.85)';
      for (let i = 0; i < 90; i++) {                                    // a fan of spray
        const a = rand(-0.42, 0.42), d = rand(10, 118) ** 1.0, r = rand(1, 6.5) * (1.3 - d / 130);
        g.save();
        g.rotate(a);
        g.translate(d - 60 / 2, 0);
        g.scale(rand(1.6, 4), 1);
        blob(0, 0, Math.max(0.8, r), 0.2);
        g.restore();
      }
    } else {
      g.fillStyle = 'rgba(78,6,4,.85)';
      for (let i = 0; i < 46; i++) blob(rand(-1, 1) * 86, rand(-1, 1) * 86, rand(1.2, 9) * rand(0.5, 1), 0.4);
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class Effects {
  constructor(scene, terrain) {
    this.terrain = terrain;
    this.gore = true;
    this.arrows = [];
    this.mesh = new THREE.InstancedMesh(arrowGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_ARROWS);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.makeDrops(scene);
    this.makeStains(scene);
    this.makeTrail(scene);
    this.heads = [];
    this.fountains = [];
    this.growing = [];
  }

  // ---------------------------------------------------------------- particles: stretched drops and soft puffs

  makeDrops(scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    const attr = (name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DROPS * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.aPos = attr('aPos');
    this.aVel = attr('aVel');
    this.aCol = attr('aCol');
    this.drops = [];
    const mesh = this.dropMesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec4 aPos, aVel, aCol;
        varying vec2 vUv;
        varying vec4 vCol;
        varying float vSoft;
        void main() {
          vec4 c = viewMatrix * vec4(aPos.xyz, 1.0);
          vec3 v = (viewMatrix * vec4(aVel.xyz, 0.0)).xyz;
          float speed = length(v.xy);
          vSoft = aCol.a;
          vec2 d = speed > 0.05 && vSoft < 0.5 ? v.xy / speed : vec2(0.0, 1.0);
          float stretch = vSoft < 0.5 ? min(1.0 + speed * 0.42, 5.0) : 1.0;
          c.xy += d * position.y * aPos.w * stretch + vec2(d.y, -d.x) * position.x * aPos.w * inversesqrt(stretch);
          vUv = position.xy * 2.0;
          vCol = vec4(aCol.rgb, aVel.w);
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        varying vec4 vCol;
        varying float vSoft;
        void main() {
          // falling drops taper towards the tail
          float r = vSoft < 0.5 ? length(vUv * vec2(1.35 - 0.45 * vUv.y, 1.0)) : length(vUv);
          float a = vSoft < 0.5 ? 1.0 - smoothstep(0.75, 1.0, r) : pow(max(0.0, 1.0 - r), 1.6);
          if (a * vCol.a < 0.01) discard;
          gl_FragColor = vec4(vCol.rgb * (vSoft < 0.5 ? 1.0 + 0.8 * smoothstep(0.5, 0.0, length(vUv - vec2(-0.25, 0.3))) : 1.0), a * vCol.a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    g.instanceCount = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
  }

  drop(x, y, z, vx, vy, vz, size, life, color, soft = 0, gravity = GRAVITY, stain = 0) {
    if (this.drops.length >= MAX_DROPS) this.drops.shift();
    this.drops.push({ x, y, z, vx, vy, vz, size, life, full: life, r: color[0], g: color[1], b: color[2], soft, gravity, stain });
  }

  // a wound: spray along the blow, a cloud of mist and drops that stain the ground
  blood(x, y, z, dx, dz, amount = 1) {
    if (!this.gore) amount *= 0.2;
    const n = Math.round(26 * amount);
    for (let i = 0; i < n; i++) {
      const s = rand(0.8, 4.8) * (0.7 + amount * 0.3), w = rand(-0.8, 0.8);
      const k = rand(0.5, 1.25);
      // many fine drops, a few heavy gouts
      const size = Math.random() < 0.18 ? rand(0.05, 0.085) : rand(0.014, 0.045);
      this.drop(x, y + rand(-0.12, 0.12), z, (dx - dz * w) * s, rand(-0.4, 3.2) * (0.7 + amount * 0.25), (dz + dx * w) * s,
        size, rand(0.55, 1.2), [0.115 * k, 0.002 * k, 0.0018 * k], 0, 11, this.gore && Math.random() < 0.09 ? 1 : 0);
    }
    for (let i = 0; i < Math.ceil(3 * amount); i++) {
      this.drop(x, y, z, dx * rand(0.2, 1.5), rand(0, 0.8), dz * rand(0.2, 1.5), rand(0.25, 0.55), rand(0.2, 0.4), [0.1, 0.002, 0.0015], 1, 1);
    }
  }

  // blood flung off a blade: a sheet of drops along the arc of the cut
  fling(x, y, z, dx, dz, side, amount = 1) {
    if (!this.gore) return;
    for (let i = 0, n = Math.round(14 * amount); i < n; i++) {
      const u = i / n, a = (u - 0.35) * 1.9 * side, c = Math.cos(a), q = Math.sin(a), s = rand(3.4, 5.4);
      this.drop(x, y + rand(-0.05, 0.05), z, (dx * c - dz * q) * s, 1.1 + u * 2 + rand(-0.3, 0.3), (dz * c + dx * q) * s,
        rand(0.02, 0.055), rand(0.6, 1.1), [0.11, 0.002, 0.0016], 0, 10, Math.random() < 0.16 ? 1 : 0);
    }
  }

  // an open wound keeps pumping
  spurt(x, y, z, dx, dz, k) {
    if (!this.gore) return;
    for (let i = 0; i < 3; i++) {
      const s = rand(0.7, 1.6) * k;
      this.drop(x, y, z, dx * s + rand(-0.25, 0.25), rand(0.6, 1.9) * k, dz * s + rand(-0.25, 0.25), rand(0.018, 0.05), rand(0.5, 0.9), [0.105, 0.002, 0.0015], 0, 10, Math.random() < 0.05 ? 1 : 0);
    }
  }

  sparks(x, y, z, n = 12) {
    for (let i = 0; i < n; i++) {
      this.drop(x, y, z, rand(-3.4, 3.4), rand(-0.6, 3.6), rand(-3.4, 3.4), rand(0.012, 0.028), rand(0.12, 0.34), [5.5, 2.9, 0.9], 0, 9);
    }
    this.drop(x, y, z, 0, 0, 0, 0.34, 0.08, [4, 2.6, 1.1], 1, 0);
  }

  dust(x, y, z, n = 4, size = 0.7) {
    for (let i = 0; i < n; i++) this.drop(x + rand(-0.3, 0.3), y + 0.1, z + rand(-0.3, 0.3), rand(-0.6, 0.6), rand(0.2, 0.9), rand(-0.6, 0.6), size * rand(0.6, 1.3), rand(0.5, 1), [0.23, 0.19, 0.13], 1, 0.2);
  }

  splinters(x, y, z, n = 7) {
    for (let i = 0; i < n; i++) this.drop(x, y, z, rand(-2.5, 2.5), rand(0.2, 3), rand(-2.5, 2.5), rand(0.015, 0.035), rand(0.4, 0.8), [0.16, 0.09, 0.045], 0, 11);
  }

  // ---------------------------------------------------------------- stains

  makeStains(scene) {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.stainInfo = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAINS * 2), 2);
    this.stainInfo.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aStain', this.stainInfo);
    const m = new THREE.MeshPhongMaterial({
      map: stainTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      specular: 0x160d0c, shininess: 40,
    });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aStain;\nvarying float vStain;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          vMapUv = (uv + vec2(mod(aStain.x, 2.0), floor(aStain.x / 2.0))) * 0.5;
          vStain = aStain.y;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vStain;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vStain;');
    };
    this.stains = new THREE.InstancedMesh(g, m, MAX_STAINS);
    this.stains.frustumCulled = false;
    this.stains.receiveShadow = true;
    this.stains.renderOrder = 1;
    this.stains.count = 0;
    this.nextStain = this.nextPool = 0;
    for (let i = 0; i < MAX_STAINS; i++) this.stains.setMatrixAt(i, M.makeScale(0, 0, 0));
    scene.add(this.stains);
  }

  stain(x, z, size, tile, yaw = rand(0, 6.28), alpha = 1, pool = false) {
    if (!this.gore) return -1;
    const t = this.terrain, e = 0.35;
    const y = t.ground(x, z);
    N.set(t.ground(x - e, z) - t.ground(x + e, z), 2 * e, t.ground(x, z - e) - t.ground(x, z + e)).normalize();
    Q.setFromUnitVectors(UP, N).multiply(Q2.setFromAxisAngle(UP, yaw));
    const i = pool ? this.nextPool++ % POOLS : POOLS + (this.nextStain++ % (MAX_STAINS - POOLS));
    this.growing = this.growing.filter((s) => s.i !== i);
    this.stains.setMatrixAt(i, M.compose(V.set(x, y + 0.025, z), Q, S.setScalar(size)));
    this.stains.instanceMatrix.needsUpdate = true;
    // tile row 0 is the top half of the canvas
    this.stainInfo.setXY(i, tile ^ 2, alpha);
    this.stainInfo.needsUpdate = true;
    this.stains.count = Math.max(this.stains.count, i + 1);
    return i;
  }

  // blood spreading under a body
  pool(x, z, size) {
    const i = this.stain(x, z, size * 0.15, Math.random() < 0.5 ? 0 : 1, undefined, 1, true);
    if (i < 0) return;
    this.stains.getMatrixAt(i, M);
    this.growing.push({ i, matrix: M.clone(), from: size * 0.15, to: size, t: 0 });
  }

  // ---------------------------------------------------------------- heads and spurting necks

  behead(a, dx, dz) {
    if (this.heads.length >= MAX_HEADS) this.heads.shift();
    const s = a.scale;
    this.heads.push({
      type: a.type, look: a.look, tint: a.tint, scale: s, frame: a.anim.pose.b,
      x: a.x, y: a.y + HEAD_CENTRE * s, z: a.z, vx: dx * rand(1.2, 2.8) + rand(-1, 1), vy: rand(2.6, 4.4), vz: dz * rand(1.2, 2.8) + rand(-1, 1),
      q: new THREE.Quaternion().setFromAxisAngle(UP, a.yaw), axis: new THREE.Vector3(rand(-1, 1), rand(-0.4, 0.4), rand(-1, 1)).normalize(), spin: rand(5, 11), life: 24, rest: false,
      matrix: new THREE.Matrix4(), pose: { a: a.anim.pose.b, b: a.anim.pose.b, t: 0, flash: 0 },
    });
    this.fountains.push({ a, t: 1.7, next: 0 });
  }

  updateHeads(dt) {
    for (let i = this.heads.length - 1; i >= 0; i--) {
      const h = this.heads[i];
      h.life -= dt;
      if (h.life <= 0) { this.heads.splice(i, 1); continue; }
      const floor = this.terrain.ground(h.x, h.z) + 0.13 - Math.max(0, 2 - h.life) * 0.2;
      if (!h.rest) {
        h.vy -= GRAVITY * dt;
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        h.z += h.vz * dt;
        if (Math.random() < 0.7) this.drop(h.x, h.y, h.z, rand(-0.6, 0.6), rand(-0.5, 0.8), rand(-0.6, 0.6), rand(0.025, 0.05), 0.6, [0.2, 0.004, 0.003]);
        if (h.y < floor) {
          h.y = floor;
          if (Math.abs(h.vy) > 1.2) this.stain(h.x, h.z, rand(0.35, 0.6), 3);
          h.vy = Math.abs(h.vy) * 0.32;
          h.vx *= 0.62;
          h.vz *= 0.62;
          h.spin *= 0.6;
          if (Math.hypot(h.vx, h.vz) < 0.25 && h.vy < 0.5) { h.rest = true; this.pool(h.x, h.z, 0.7); }
        }
        h.q.premultiply(Q.setFromAxisAngle(h.axis, h.spin * dt));
      } else h.y = floor;
      h.matrix.compose(V.set(h.x, h.y, h.z), h.q, S.setScalar(h.scale)).multiply(M.makeTranslation(0, -HEAD_CENTRE, 0));
    }
    for (let i = this.fountains.length - 1; i >= 0; i--) {
      const f = this.fountains[i];
      f.t -= dt;
      f.next -= dt;
      if (f.t <= 0) { this.fountains.splice(i, 1); continue; }
      if (f.next > 0) continue;
      f.next = 0.03;
      const { a } = f, beat = 0.6 + 0.4 * Math.sin(f.t * 16);
      a.neck(V);
      for (let k = 0; k < 4; k++) {
        this.drop(V.x, V.y, V.z, rand(-0.7, 0.7), rand(1.2, 3.4) * beat * Math.min(1, f.t), rand(-0.7, 0.7), rand(0.028, 0.06), rand(0.5, 0.9), [0.24, 0.004, 0.003], 0, 10, Math.random() < 0.2 ? 1 : 0);
      }
    }
  }

  // ---------------------------------------------------------------- blade trail

  makeTrail(scene) {
    const g = new THREE.BufferGeometry();
    this.trailPos = new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.trailAge = new THREE.BufferAttribute(new Float32Array(TRAIL * 2), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.trailPos);
    g.setAttribute('age', this.trailAge);
    const index = [];
    for (let i = 0; i < TRAIL - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(index);
    this.trailColor = new THREE.Color();
    this.trail = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { tint: { value: this.trailColor } },
      vertexShader: 'attribute float age; varying float vAge; void main() { vAge = age; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 tint; varying float vAge; void main() { gl_FragColor = vec4(tint, vAge * vAge * 0.42); }',
    }));
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    this.trail.renderOrder = 4;
    this.edges = [];
    scene.add(this.trail);
  }

  // follow the weapon of `a` while it cuts
  follow(a, dt) {
    for (const e of this.edges) e.age -= dt * 6;
    this.edges = this.edges.filter((e) => e.age > 0).slice(-TRAIL);
    const act = a.action;
    if (act && !act.ranged && !a.dead) {
      const p = act.t / act.dur, hit = act.at / act.dur;
      if (p > hit - 0.26 && p < hit + 0.16) {
        const e = { grip: new THREE.Vector3(), tip: new THREE.Vector3(), age: 1 };
        if (a.type.blade(a.anim.pose.b, e)) {
          e.grip.applyMatrix4(a.matrix);
          e.tip.applyMatrix4(a.matrix);
          e.grip.lerp(e.tip, 0.35);
          this.edges.push(e);
        }
      }
    }
    this.trail.visible = this.edges.length > 2;
    if (!this.trail.visible) return;
    this.trailColor.setRGB(0.85 - a.look.blood * 0.3, 0.85 - a.look.blood * 0.75, 0.9 - a.look.blood * 0.8);
    for (let i = 0; i < TRAIL; i++) {
      const e = this.edges[Math.min(i, this.edges.length - 1)];
      this.trailPos.setXYZ(i * 2, e.grip.x, e.grip.y, e.grip.z);
      this.trailPos.setXYZ(i * 2 + 1, e.tip.x, e.tip.y, e.tip.z);
      const age = e.age * (i / Math.max(1, this.edges.length - 1));
      this.trailAge.setX(i * 2, age * 0.3);
      this.trailAge.setX(i * 2 + 1, Math.min(1, age));
    }
    this.trailPos.needsUpdate = this.trailAge.needsUpdate = true;
  }

  // ---------------------------------------------------------------- arrows

  // aim so that the arrow lands on the target; `loft` picks the high arc of a volley
  shoot(from, to, speed, team, damage, owner, spread = 0.025, loft = false) {
    const dx = to.x - from.x, dz = to.z - from.z, h = to.y - from.y;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    if (loft) speed = Math.sqrt(GRAVITY * d) * 1.16;
    const v2 = speed * speed;
    const disc = v2 * v2 - GRAVITY * (GRAVITY * d * d + 2 * h * v2);
    const angle = (disc > 0 ? Math.atan((v2 + (loft ? 1 : -1) * Math.sqrt(disc)) / (GRAVITY * d)) : 0.75) + rand(-spread, spread) * 0.6;
    const heading = Math.atan2(dx, dz) + rand(-spread, spread);
    if (this.arrows.length >= MAX_ARROWS) this.arrows.shift();
    this.arrows.push({
      x: from.x, y: from.y, z: from.z,
      vx: Math.sin(heading) * Math.cos(angle) * speed, vy: Math.sin(angle) * speed, vz: Math.cos(heading) * Math.cos(angle) * speed,
      team, damage, owner, life: 9, stuck: false,
    });
  }

  update(dt, hitTest, landed) {
    let n = 0;
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.life -= dt;
      if (a.life > 0 && !a.stuck) {
        // sub-steps so fast arrows cannot skip through a body
        const steps = Math.max(1, Math.ceil((Math.hypot(a.vx, a.vy, a.vz) * dt) / 0.3));
        const h = dt / steps;
        for (let s = 0; s < steps && !a.stuck && a.life > 0; s++) {
          a.vy -= GRAVITY * h;
          a.x += a.vx * h;
          a.y += a.vy * h;
          a.z += a.vz * h;
          if (hitTest(a)) a.life = 0;
          else if (a.y < this.terrain.ground(a.x, a.z)) {
            a.stuck = true;
            a.life = 26;
            landed(a);
          }
        }
      }
      if (a.life <= 0) { this.arrows.splice(i, 1); continue; }
      V.set(a.vx, a.vy, a.vz).normalize();
      Q.setFromUnitVectors(Z, V);
      this.mesh.setMatrixAt(n++, M.compose(V.set(a.x, a.y, a.z), Q, ONE));
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;

    this.updateHeads(dt);
    for (let i = this.growing.length - 1; i >= 0; i--) {
      const g = this.growing[i];
      g.t = Math.min(1, g.t + dt / 5);
      const size = g.from + (g.to - g.from) * (1 - (1 - g.t) ** 3);
      this.stains.setMatrixAt(g.i, M.copy(g.matrix).scale(S.setScalar(size / g.from)));
      this.stains.instanceMatrix.needsUpdate = true;
      if (g.t >= 1) this.growing.splice(i, 1);
    }

    n = 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const p = this.drops[i];
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.stain && p.vy < 0 && p.y < this.terrain.ground(p.x, p.z) + 0.03) {
        this.stain(p.x, p.z, rand(0.25, 0.62), Math.random() < 0.45 ? 2 : 3, Math.atan2(-p.vz, p.vx));
        p.life = 0;
      }
      if (p.life <= 0) { this.drops.splice(i, 1); continue; }
      const fade = clamp(p.life / p.full, 0, 1);
      this.aPos.setXYZW(n, p.x, p.y, p.z, p.size * (p.soft ? 1.5 - fade * 0.5 : 0.5 + fade * 0.5));
      this.aVel.setXYZW(n, p.vx, p.vy, p.vz, p.soft ? fade * 0.55 : 1);
      this.aCol.setXYZW(n, p.r, p.g, p.b, p.soft);
      n++;
    }
    this.dropMesh.geometry.instanceCount = n;
    this.dropMesh.visible = n > 0;
    if (n) for (const a of [this.aPos, this.aVel, this.aCol]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }
}
