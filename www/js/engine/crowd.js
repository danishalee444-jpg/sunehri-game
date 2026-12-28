// Instanced skinned-crowd renderer: one draw call per unit type and level of detail, animation read
// from a bone texture, materials from the shared kit (engine/kit.js).
import * as THREE from 'three';
import { loadBin } from '../core/assets.js';

const PARS = /* glsl */`
uniform float uShave;
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec4 iAnim;            // frameA, frameB, mix, flash
attribute vec4 kMat;             // layer, metal * 255, rough * 128, flags
attribute vec4 kTint;            // rgb, baked occlusion
attribute vec4 mA;               // face morph A xyz, battle cry y
attribute vec4 mB;               // face morph B xyz, battle cry z
attribute vec4 iLook;            // blood, personal seed, mode (1 beheaded, 2 head alone), battle cry
uniform highp sampler2D boneTex;
#define MORPH 0.2
#define NECK 3.47
bool has(int bit) { return (int(kMat.w + 0.5) & bit) != 0; }
float luck(float k) { return fract(sin(iLook.y * 91.7 + k * 47.13) * 43758.5453); }
// a personal face, an open mouth, a missing head
vec3 shaped(vec3 p, float shave) {
  if (has(4)) {
    p += (mA.xyz * (luck(1.0) * 1.7 - 0.7) + mB.xyz * (luck(2.0) * 1.7 - 0.6) + vec3(0.0, mA.w, mB.w) * iLook.w) * MORPH;
    if (iLook.z > 0.5 && iLook.z < 1.5) p = has(2) ? vec3(0.0, NECK - 0.2, 0.0) : vec3(p.x * 0.4, NECK - 0.02, p.z * 0.4);
  } else if (iLook.z > 1.5) p = vec3(0.0, NECK + 0.06, 0.0);
  if ((has(8) && luck(5.0) < shave) || (has(16) && luck(6.0) < shave * 0.8)) p = vec3(0.0, NECK + 0.1, 0.0);
  return p;
}
void addBone(float bone, float w, inout vec4 r0, inout vec4 r1, inout vec4 r2) {
  int x = int(bone) * 3;
  int a = int(iAnim.x), b = int(iAnim.y);
  r0 += w * mix(texelFetch(boneTex, ivec2(x,     a), 0), texelFetch(boneTex, ivec2(x,     b), 0), iAnim.z);
  r1 += w * mix(texelFetch(boneTex, ivec2(x + 1, a), 0), texelFetch(boneTex, ivec2(x + 1, b), 0), iAnim.z);
  r2 += w * mix(texelFetch(boneTex, ivec2(x + 2, a), 0), texelFetch(boneTex, ivec2(x + 2, b), 0), iAnim.z);
}
`;

const SKIN = /* glsl */`
vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
addBone(skinIndex.x, skinWeight.x, r0, r1, r2);
if (skinWeight.y > 0.0) addBone(skinIndex.y, skinWeight.y, r0, r1, r2);
if (skinWeight.z > 0.0) addBone(skinIndex.z, skinWeight.z, r0, r1, r2);
if (skinWeight.w > 0.0) addBone(skinIndex.w, skinWeight.w, r0, r1, r2);
`;

const POSITION = /* glsl */`
vec4 p4 = vec4(shaped(position, uShave), 1.0);
vec3 transformed = vec3(dot(r0, p4), dot(r1, p4), dot(r2, p4));
`;

const VARYINGS = /* glsl */`
varying vec2 vKitUv;
varying vec4 vTint;              // linear rgb, occlusion
varying vec2 vSurf;              // metal, roughness scale
flat varying float vLayer;
flat varying float vFlags;
varying float vFlash;
flat varying vec2 vWound;        // blood level, personal offset
varying vec3 vBody;              // bind-pose position: blood and mud stick to the body
`;

const FRAGMENT_PARS = /* glsl */`
uniform highp sampler2DArray kitColor;
uniform highp sampler2DArray kitSurf;
`;

const SAMPLE = /* glsl */`
vec3 kitAt = vec3(vKitUv, vLayer);
vec4 texel = texture(kitColor, kitAt);
vec3 surf = texture(kitSurf, kitAt).rgb;
bool isHair = flag(2);
if (isHair) {
  // thin strands fade out in the smaller mip levels: give the coverage back
  vec2 dx = dFdx(vKitUv * 512.0), dy = dFdy(vKitUv * 512.0);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float cover = texel.a * (1.0 + lod * 0.35);
  if (cover < 0.3) discard;
  diffuseColor.a = clamp((cover - 0.3) * 2.2, 0.0, 1.0);
}
diffuseColor.rgb = texel.rgb * vTint.rgb * mix(1.0, vTint.a, 0.9);
if (isHair) {
  // separate strands running down from the crown
  float around = atan(vBody.x, vBody.z + 0.02) * 1.9;
  float strand = texture(kitColor, vec3(around, vBody.y * 0.13 + around * 0.2, float(SPLAT))).b * 0.6 + texture(kitColor, vec3(around * 2.7, vBody.y * 0.21, float(SPLAT))).g * 0.4;
  diffuseColor.rgb *= 0.3 + 1.5 * smoothstep(0.12, 0.88, strand);
  surf.b = mix(surf.b, 1.0, 0.35);
}
if (flag(1)) diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.8);
float wet = 0.0;
#ifdef GORE
{
  vec2 at = vec2(vBody.x + vBody.z * 0.83, -vBody.y) * 0.31 + vWound.y;
  vec3 mess = texture(kitColor, vec3(at, float(SPLAT))).rgb;
  // mud climbs from the ground
  float mud = smoothstep(1.5, -0.1, vBody.y - mess.g * 1.3) * uMud;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.06, 0.04) * (0.6 + mess.b), mud * 0.75);
  float level = vWound.x * (flag(32) ? 0.95 : 0.64);
  wet = smoothstep(1.02 - level, 1.16 - level, sqrt(mess.r)) * step(0.01, level);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.003, 0.002) * (0.4 + 0.9 * mess.b), wet * 0.93);
  surf.b = mix(surf.b, 0.5, wet);
}
#endif
`;

// tangent frame from screen-space derivatives, so meshes need no tangents
const BUMP = /* glsl */`
{
  vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition);
  vec2 duv1 = dFdx(vKitUv), duv2 = dFdy(vKitUv);
  vec3 p2 = cross(dp2, normal), p1 = cross(normal, dp1);
  vec3 T = p2 * duv1.x + p1 * duv2.x;
  vec3 B = p2 * duv1.y + p1 * duv2.y;
  float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec2 n = surf.rg * 2.0 - 1.0;
  normal = normalize((T * n.x + B * n.y) * k + normal * sqrt(max(1.0 - dot(n, n), 0.04)));
}
`;

const PEOPLE = /* glsl */`
uniform float uFaces[4];
uniform vec3 uToneA, uToneB, uHair[3];
`;

function patch(material, uniforms, { bump, rim, gore, defines, key }) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${defines}${PARS}\n${PEOPLE}${VARYINGS}`)
      .replace('#include <beginnormal_vertex>', `${SKIN}
        vec3 objectNormal = vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal));`)
      .replace('#include <begin_vertex>', `${POSITION}
        vKitUv = uv;
        vTint = vec4(pow(kTint.rgb, vec3(2.2)), kTint.a);
        float layerAt = kMat.x;
        #ifdef PEOPLE
        if (has(1)) {
          // one of four skins, then a personal complexion
          if (layerAt < 2.5) layerAt = uFaces[int(luck(3.0) * 3.999)];
          vTint.rgb *= mix(uToneA, uToneB, luck(4.0));
        } else if (has(2) && layerAt != float(LASH)) {
          float h = luck(7.0) * 2.999;
          vTint.rgb = uHair[int(h)] * (0.8 + 0.4 * fract(h * 7.0)) * (layerAt == float(BROW) ? 0.55 : 1.0);
        }
        if (iLook.z > 0.5 && iLook.z < 1.5 && has(4)) vTint = vec4(0.14, 0.006, 0.004, 1.0);
        #endif
        vWound = vec2(iLook.x, fract(iLook.y * 7.31));
        vBody = position;
        vSurf = vec2(kMat.y / 255.0, kMat.z / 128.0);
        vLayer = layerAt;
        vFlags = kMat.w;
        vFlash = iAnim.w;`);
    let f = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${defines}${gore ? '#define GORE\n' : ''}uniform float uMud;\n${FRAGMENT_PARS}\n${VARYINGS}\nbool flag(int bit) { return (int(vFlags + 0.5) & bit) != 0; }`)
      .replace('#include <map_fragment>', SAMPLE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(surf.b * vSurf.y, 0.07, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.x * 0.76 * (1.0 - wet);')
      .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace(
        'iblIrradiance += getIBLIrradiance( geometryNormal );', 'iblIrradiance += getIBLIrradiance( geometryNormal ) * 0.35;'))
      .replace('#include <opaque_fragment>', `
        float fres = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
        outgoingLight += diffuseColor.rgb * vec3(0.75, 0.85, 1.0) * fres * ${rim.toFixed(2)};
        #if NUM_DIR_LIGHTS > 0
        if (flag(1)) {
          // light bleeds red through skin where it turns away from the sun
          float turn = dot(normal, directionalLights[0].direction);
          float seep = smoothstep(-0.4, 0.1, turn) * (1.0 - smoothstep(0.1, 0.65, turn));
          outgoingLight += diffuseColor.rgb * directionalLights[0].color * vec3(0.062, 0.02, 0.011) * seep * vTint.a;
          outgoingLight += diffuseColor.rgb * vec3(0.055, 0.03, 0.022) * vTint.a;
        }
        #endif
        outgoingLight = mix(outgoingLight, vec3(0.55, 0.05, 0.03), vFlash * 0.45);
        #include <opaque_fragment>`);
    if (bump) f = f.replace('#include <normal_fragment_maps>', BUMP);
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => key;
}

function depthMaterial(boneTex, uShave) {
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.boneTex = { value: boneTex };
    shader.uniforms.uShave = uShave;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      // hair cards would only speckle the face with shadow: collapse them
      .replace('#include <begin_vertex>', `${SKIN}${POSITION}
        vec3 n = vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal));
        transformed -= normalize(n + 1e-5) * 0.03;
        if (has(2)) transformed = vec3(0.0);`);
  };
  depth.customProgramCacheKey = () => 'crowd-depth';
  return depth;
}

const ATTRIBUTES = [
  ['position', 3, 'position'], ['normal', 3, 'normal', true], ['uv', 2, 'uv'], ['skinIndex', 4, 'skinIndex'],
  ['skinWeight', 4, 'skinWeight', true], ['kMat', 4, 'mat'], ['kTint', 4, 'tint', true],
  ['mA', 4, 'mA', true], ['mB', 4, 'mB', true],
];

// who has which skin, complexion and hair: [face layers], tone range, three hair colours (sRGB)
const c = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const FOLK = {
  royal: { faces: ['face_brown', 'face_brown_young', 'face_brown', 'face_brown_old'], tone: [c(0.98, 0.92, 0.88), c(0.70, 0.60, 0.53)], hair: [c(0.13, 0.10, 0.09), c(0.20, 0.14, 0.10), c(0.27, 0.19, 0.13)], shave: 0.3 },
  norse: { faces: ['face_scar', 'face_mid', 'face_old', 'face_scar'], tone: [c(1.05, 0.98, 0.94), c(0.90, 0.80, 0.74)], hair: [c(0.62, 0.45, 0.26), c(0.46, 0.24, 0.12), c(0.36, 0.28, 0.21)], shave: 0.05 },
  king: { faces: ['face_brown', 'face_brown', 'face_brown', 'face_brown'], tone: [c(0.90, 0.82, 0.77), c(0.90, 0.82, 0.77)], hair: [c(0.13, 0.10, 0.08), c(0.13, 0.10, 0.08), c(0.13, 0.10, 0.08)], shave: 0 },
  jarl: { faces: ['face_scar', 'face_scar', 'face_scar', 'face_scar'], tone: [c(0.98, 0.9, 0.86), c(0.98, 0.9, 0.86)], hair: [c(0.62, 0.60, 0.57), c(0.62, 0.60, 0.57), c(0.62, 0.60, 0.57)], shave: 0 },
};
const FOLK_OF = { guard: 'royal', spearman: 'royal', archer: 'royal', rider: 'royal', man: 'royal', woman: 'royal', jarl: 'jarl' };
const folkOf = (name) => FOLK[name.startsWith('king') ? 'king' : FOLK_OF[name] || 'norse'];
export const GORE = { value: true };

// several levels of a unit in one buffer, one index range each
// the bone slot that carries the head
function headSlot(d) {
  const { mat, skinIndex: ji, skinWeight: jw } = d;
  for (let v = 0; v < mat.length / 4; v++) if (mat[v * 4 + 3] & 4 && jw[v * 4] > 250) return ji[v * 4];
  return 0;
}

function mergedGeometry(d, prefixes) {
  const geo = new THREE.BufferGeometry();
  const counts = prefixes.map((p) => d[p + 'position'].length / 3);
  const total = counts.reduce((a, b) => a + b, 0);
  for (const [name, size, key, normalized = false] of ATTRIBUTES) {
    const data = new d[prefixes[0] + key].constructor(total * size);
    let at = 0;
    for (const p of prefixes) {
      data.set(d[p + key], at);
      at += d[p + key].length;
    }
    geo.setAttribute(name, new THREE.BufferAttribute(data, size, normalized));
  }
  const length = prefixes.reduce((a, p) => a + d[p + 'index'].length, 0);
  const index = new (total < 65536 ? Uint16Array : Uint32Array)(length);
  let at = 0, base = 0;
  prefixes.forEach((p, i) => {
    for (const v of d[p + 'index']) index[at++] = v + base;
    base += counts[i];
  });
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

export class UnitType {
  constructor(name, header, kit, capacity) {
    this.name = name;
    this.header = header;
    this.clips = header.clips;
    this.height = header.height;
    this.capacity = capacity;
    const d = header.data;
    const blows = (pre) => Object.keys(this.clips).filter((n) => new RegExp(`^${pre}\\d+$`).test(n));
    this.attacks = { attack: blows('attack'), ride_attack: blows('ride_attack') };
    this.shield = /^(king_sword|king_spear|guard|spearman|raider|huscarl|rider|norse_rider)$/.test(name);
    this.pierces = /^(king_spear|king_bow|spearman|huscarl|rider|archer|hunter)$/.test(name);
    this.headSlot = headSlot(d);

    const boneTex = new THREE.DataTexture(d.bones, header.slots * 3, header.frames, THREE.RGBAFormat, THREE.HalfFloatType);
    boneTex.needsUpdate = true;

    const beast = this.beast = name.startsWith('horse') || name === 'sheep';
    const folk = folkOf(name), L = kit.layers;
    this.shave = { value: folk.shave };
    const uniforms = {
      boneTex: { value: boneTex }, kitColor: { value: kit.color }, kitSurf: { value: kit.surf }, uShave: this.shave,
      uFaces: { value: folk.faces.map((f) => L[name === 'woman' ? 'face_brown_female' : f]) },
      uToneA: { value: folk.tone[0] }, uToneB: { value: folk.tone[1] }, uHair: { value: folk.hair }, uMud: { value: beast ? 0.35 : name.startsWith('king') ? 0.25 : 0.7 },
    };
    const defines = `#define SPLAT ${L.splat}\n#define BROW ${L.brow}\n#define LASH ${L.lash}\n${beast ? '' : '#define PEOPLE\n'}`;
    const material = (bump) => {
      const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
      const rim = beast ? 0.55 : 0.18;
      patch(m, uniforms, { bump, rim, defines, gore: true, key: `crowd-${bump}-${rim}` });
      return m;
    };
    const near = material(true), far = material(false);
    this.materials = [near, far];
    const depth = depthMaterial(boneTex, this.shave);

    // levels of detail share the bone table
    this.levels = ['', 'l1_', 'l2_'].filter((prefix) => d[prefix + 'index']).map((prefix, level) => {
      // near and middle models carry the far model too: it is what gets drawn into the shadow map
      const caster = level < 2 && d.l2_index ? 'l2_' : null;
      const geo = mergedGeometry(d, caster ? [prefix, caster] : [prefix]);
      const main = d[prefix + 'index'].length;
      geo.setDrawRange(0, main);
      const anim = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      anim.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iAnim', anim);
      const look = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      look.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iLook', look);
      const mesh = new THREE.InstancedMesh(geo, level < 2 ? near : far, capacity);
      mesh.customDepthMaterial = depth;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      mesh.frustumCulled = false;
      mesh.castShadow = level < 2;
      if (caster) {
        const cheap = d[caster + 'index'].length;
        mesh.onBeforeShadow = () => geo.setDrawRange(main, cheap);
        mesh.onAfterShadow = () => geo.setDrawRange(0, main);
      }
      mesh.count = 0;
      return { mesh, anim, look };
    });
  }

  get objects() { return this.levels.map((l) => l.mesh); }

  // metals and leather pick up the sky (a PMREM-filtered environment)
  setEnvironment(texture) {
    for (const m of this.materials) {
      m.envMap = texture;
      m.envMapIntensity = 0.9;
      m.needsUpdate = true;
    }
  }

  begin() { for (const l of this.levels) l.mesh.count = 0; }

  push(matrix, pose, level = 0, color = null, look = PLAIN, mode = 0) {
    const l = this.levels[Math.min(level, this.levels.length - 1)];
    const i = l.mesh.count;
    if (i >= this.capacity) return;
    l.mesh.setMatrixAt(i, matrix);
    l.mesh.setColorAt(i, color || WHITE);
    l.anim.setXYZW(i, pose.a, pose.b, pose.t, pose.flash);
    l.look.setXYZW(i, look.blood, look.seed, mode, look.cry);
    l.mesh.count = i + 1;
  }

  end() {
    for (const { mesh, anim, look } of this.levels) {
      const n = mesh.count;
      mesh.visible = n > 0;
      if (!n) continue;
      for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3], [anim, 4], [look, 4]]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n * size);
        attr.needsUpdate = true;
      }
    }
  }

  // where the neck is at a frame, in unit space
  neck(frame, out) {
    const { bones } = this.header.data, half = THREE.DataUtils.fromHalfFloat;
    const at = (Math.round(frame) * this.header.slots + this.headSlot) * 12;
    const row = (r) => half(bones[at + r * 4 + 1]) * 3.47 + half(bones[at + r * 4 + 3]);
    return out.set(row(0), row(1), row(2));
  }

  // grip and tip of the weapon at a frame, in unit space: [grip xyz, tip xyz]
  blade(frame, out) {
    const b = this.header.data.blade;
    if (!b) return false;
    const i = Math.round(frame) * 6;
    out.grip.set(b[i], b[i + 1], b[i + 2]);
    out.tip.set(b[i + 3], b[i + 4], b[i + 5]);
    return true;
  }

  // anchor matrix (rider seat etc.) at a given frame
  anchor(name, frame, out) {
    return out.fromArray(this.header.data['anchor_' + name], Math.round(frame) * 16);
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const PLAIN = { blood: 0, seed: 0.31, cry: 0 };

export async function loadUnitType(name, capacity, kit, base = 'assets/units/') {
  return new UnitType(name, await loadBin(`${base}${name}.bin`), kit, capacity);
}

// Playback state for one character, with a short cross-fade when the clip changes.
export class Animator {
  constructor(type, clip = 'idle') {
    this.type = type;
    this.name = null;
    this.pose = { a: 0, b: 0, t: 0, flash: 0 };
    this.fade = 0;
    this.from = 0;
    this.time = 0;
    this.speed = 1;
    this.play(type.clips[clip] ? clip : Object.keys(type.clips)[0], 1, true);
    this.time = Math.random() * this.clip.dur;
    this.sample();
  }

  has(name) { return !!this.type.clips[name]; }

  play(name, speed = 1, restart = false, fade = 0.16) {
    this.speed = speed;
    if (this.name === name && !restart) return;
    const clip = this.type.clips[name];
    if (!clip) return;
    this.from = this.pose.t > 0.5 ? this.pose.b : this.pose.a;
    this.fade = this.fadeTime = this.name ? fade : 0;
    this.name = name;
    this.clip = clip;
    this.time = 0;
  }

  setType(type) {
    if (this.type === type) return;
    this.type = type;
    const name = type.clips[this.name] ? this.name : 'idle';
    this.name = null;
    this.play(name, 1, true);
    this.fade = 0;
    this.sample();
  }

  get progress() { return this.clip.loop ? (((this.time / this.clip.dur) % 1) + 1) % 1 : Math.max(0, Math.min(this.time / this.clip.dur, 1)); }

  // play the current clip backwards: a fallen man gets up again
  rewind(speed) { this.time = Math.min(this.time, this.clip.dur); this.speed = -speed; }

  get done() { return !this.clip.loop && this.time >= this.clip.dur; }
  get frame() { return this.pose.b; }

  update(dt) {
    this.time += dt * this.speed;
    if (this.fade > 0) this.fade = Math.max(0, this.fade - dt);
    this.sample();
  }

  sample() {
    const c = this.clip;
    const f = this.progress * (c.count - 1);
    const i = Math.floor(f);
    const p = this.pose;
    if (this.fade > 0) {
      p.a = this.from;
      p.b = c.start + i;
      p.t = 1 - this.fade / this.fadeTime;
    } else {
      p.a = c.start + i;
      p.b = c.start + Math.min(i + 1, c.count - 1);
      p.t = f - i;
    }
  }
}
