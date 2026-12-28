// Static models (buildings, ships, trees, props): geometry, materials and collision footprint.
import * as THREE from 'three';
import { loadBin, loadTexture, geometryFrom, imageBlob } from '../core/assets.js';

const DIR = 'assets/world/';
const tex = (name, srgb = true) => loadTexture(`${DIR}tex/${name}.webp`, { srgb, repeat: true });

// Team textures keep the mask in alpha (0.5..1); decode without premultiplying so colour survives.
const bitmapCache = new Map();
function teamTexture(name) {
  let p = bitmapCache.get(name);
  if (!p) {
    p = imageBlob(`${DIR}tex/${name}.webp`)
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      .then((img) => {
        const t = new THREE.Texture(img);
        t.flipY = false;
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 4;
        t.needsUpdate = true;
        return t;
      });
    bitmapCache.set(name, p);
  }
  return p;
}

const materialCache = new Map();
const detail = { value: null };           // R grit, G broad stains, B rain streaks
export const loadDetail = async () => { detail.value ||= await loadTexture(`${DIR}tex/detail.webp`, { srgb: false, repeat: true }); };

function makeMaterial(info, maps, team) {
  const key = [info.tex, info.norm, info.ao, info.mode, info.mode === 'player' ? team : 0].join('|');
  let m = materialCache.get(key);
  if (m) return m;
  m = new THREE.MeshPhongMaterial({
    map: maps.map, normalMap: maps.norm, specularMap: maps.spec, aoMap: maps.ao,
    specular: new THREE.Color(maps.spec ? 0x55504a : 0x0c0c0c), shininess: 14,
  });
  if (maps.norm) m.normalScale.set(1, -1);
  if (maps.ao) {
    maps.ao.channel = 1;
    m.aoMapIntensity = 1.0;
  }
  if (info.mode === 'cutout') {
    m.alphaTest = 0.4;
    m.side = THREE.DoubleSide;
  }
  {
    const color = new THREE.Color(team);
    m.onBeforeCompile = (s) => {
      s.uniforms.uTeam = { value: color };
      s.uniforms.uDetail = detail;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt, vFace;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vAt = (instanceMatrix * vec4(position, 1.0)).xyz;
            vFace = mat3(instanceMatrix) * normal;
            vAt.y = position.y * length(instanceMatrix[1].xyz);
          #else
            vAt = position; vFace = normal;
          #endif`);
      let f = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uTeam;\nuniform sampler2D uDetail;\nvarying vec3 vAt, vFace;');
      if (info.mode === 'player') {
        f = f.replace('#include <map_fragment>', `#include <map_fragment>
          diffuseColor.rgb *= mix(uTeam * 2.0, vec3(1.0), clamp((sampledDiffuseColor.a - 0.5) * 2.0, 0.0, 1.0));
          diffuseColor.a = 1.0;`);
      }
      // age: grit close up, damp and mud at the foot, moss on what faces the sky, rain streaks down the walls
      f = f.replace('#include <specularmap_fragment>', `
        {
          vec3 n = abs(normalize(vFace));
          vec2 at = n.y > 0.65 ? vAt.xz : n.x > n.z ? vAt.zy : vAt.xy;
          vec3 wide = texture2D(uDetail, at * 0.11).rgb;
          float grit = texture2D(uDetail, at * 0.83).r;
          float streak = texture2D(uDetail, vec2(at.x * 0.31, at.y * 0.05)).b;
          float close = 1.0 - smoothstep(14.0, 42.0, vViewPosition.z);
          diffuseColor.rgb *= mix(1.0, 0.56 + grit * 0.88, 0.75 * close + 0.12);
          diffuseColor.rgb *= 1.02 + wide.g * 0.5;
          if (n.y < 0.65) diffuseColor.rgb *= 1.0 - 0.32 * smoothstep(0.55, 0.9, streak);
          float foot = smoothstep(1.7, 0.0, vAt.y + (wide.g - 0.5) * 1.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.06, 0.04) * (0.6 + grit), foot * 0.5);
          float moss = smoothstep(0.35, 0.8, vFace.y) * smoothstep(0.5, 0.72, wide.g * 0.75 + grit * 0.3);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.075, 0.022) * (0.5 + grit), moss * 0.6);
        }
        #include <specularmap_fragment>`);
      // the baked occlusion also darkens a part of the direct light
      if (maps.ao) {
        f = f.replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.directDiffuse *= mix(1.0, texture2D(aoMap, vAoMapUv).r, 0.55);`);
      }
      s.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `static-${info.mode}-${maps.ao ? 1 : 0}`;
  }
  materialCache.set(key, m);
  return m;
}

export class Model {
  constructor(name, header, groups) {
    this.name = name;
    this.min = header.min;
    this.max = header.max;
    this.footprint = header.footprint || null;
    this.grid = header.data.grid || null;
    this.groups = groups;
  }

  material(group, team) { return makeMaterial(group.info, group.maps, team); }

  static async load(name) {
    const header = await loadBin(`${DIR}${name}.bin`);
    const groups = await Promise.all(header.groups.map(async (info, i) => {
      const geometry = geometryFrom(header.data, `g${i}_`);
      geometry.computeBoundingSphere();
      const [map, norm, spec, ao] = await Promise.all([
        info.mode === 'player' ? teamTexture(info.tex) : tex(info.tex),
        info.norm ? tex(info.norm, false) : null,
        info.spec ? tex(info.spec, false) : null,
        info.ao ? tex(info.ao, false) : null,
      ]);
      return { info, geometry, maps: { map, norm, spec, ao } };
    }));
    return new Model(name, header, groups);
  }
}
