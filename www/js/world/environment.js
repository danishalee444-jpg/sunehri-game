// Sun, sky, fog, shadow camera and the sea/river water.
import * as THREE from 'three';
import { loadTexture } from '../core/assets.js';
import { loadSky } from './skybox.js';
import { SIZE } from './layout.js';

export const SUN_DIR = new THREE.Vector3(-0.48, 0.66, 0.42).normalize();
export const FOG_COLOR = new THREE.Color(0x9fb0bb);

const AHEAD = new THREE.Vector3();

export class Environment {
  async load(scene, terrain) {
    this.cube = await loadSky();
    scene.background = this.cube;
    scene.fog = new THREE.Fog(FOG_COLOR, 90, 430);
    this.fog = scene.fog;
    this.view = 430;

    scene.add(new THREE.HemisphereLight(0xc4d8ff, 0x6e5c3e, 1.25));
    this.sun = new THREE.DirectionalLight(0xffe7c2, 2.55);
    this.sun.shadow.mapSize.set(1024, 1024);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -28;
    c.right = c.top = 28;
    c.near = 1;
    c.far = 220;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    const normals = await loadTexture('assets/env/water_n.webp', { srgb: false, repeat: true });
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        time: { value: 0 }, light: { value: 1 }, sunDir: { value: SUN_DIR }, sky: { value: null }, normals: { value: null }, heights: { value: null },
      }]),
      vertexShader: /* glsl */`
        #include <fog_pars_vertex>
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          vec4 mvPosition = viewMatrix * w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */`
        #include <fog_pars_fragment>
        uniform float time, light;
        uniform vec3 sunDir;
        uniform samplerCube sky;
        uniform sampler2D normals, heights;
        varying vec3 vWorld;
        void main() {
          vec2 huv = (vWorld.xz + ${(SIZE / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
          float inMap = step(0.0, huv.x) * step(huv.x, 1.0) * step(0.0, huv.y) * step(huv.y, 1.0);
          float depth = mix(7.0, -texture2D(heights, huv * ${(512 / 513).toFixed(6)} + ${(0.5 / 513).toFixed(6)}).r, inMap);
          if (depth < -0.05) discard;
          vec2 a = texture2D(normals, vWorld.xz / 11.0 + vec2(time * 0.031, time * 0.017)).xy * 2.0 - 1.0;
          vec2 b = texture2D(normals, vWorld.zx / 27.0 - vec2(time * 0.013, time * 0.021)).xy * 2.0 - 1.0;
          vec3 n = normalize(vec3((a.x + b.x) * 0.28, 1.0, (a.y + b.y) * 0.28));
          vec3 v = normalize(cameraPosition - vWorld);
          float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
          vec3 r = reflect(-v, n);
          r.y = abs(r.y);
          vec3 refl = textureCube(sky, vec3(-r.x, r.y, r.z)).rgb;
          vec3 body = mix(vec3(0.075, 0.12, 0.09), vec3(0.008, 0.035, 0.055), smoothstep(0.2, 3.5, depth));
          vec3 col = mix(body, refl, fres * 0.85);
          col += vec3(1.0, 0.9, 0.7) * pow(max(dot(r, sunDir), 0.0), 220.0) * 2.0;
          float foam = smoothstep(0.55, 0.05, depth) * smoothstep(0.1, 0.7, a.x + b.y + 0.55 + 0.3 * sin(depth * 18.0 - time * 2.0));
          col = mix(col, vec3(0.72, 0.76, 0.74), foam * 0.6);
          float alpha = clamp(smoothstep(-0.05, 1.1, depth) * 0.82 + fres * 0.4 + foam * 0.4, 0.0, 0.96);
          gl_FragColor = vec4(col * max(light, 0.3), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }));
    this.water.material.uniforms.sky.value = this.cube;
    this.water.material.uniforms.normals.value = normals;
    this.water.material.uniforms.heights.value = terrain.heightTexture();
    this.water.frustumCulled = false;
    scene.add(this.water);
  }

  update(t, focus, camera) {
    this.water.material.uniforms.time.value = t;
    // keep the shadow box around the player and ahead of the view, snapped to texels so edges do not crawl
    const texel = 56 / this.sun.shadow.mapSize.x;
    camera.getWorldDirection(AHEAD).setY(0).normalize();
    const x = Math.round((focus.x + AHEAD.x * 13) / texel) * texel, z = Math.round((focus.z + AHEAD.z * 13) / texel) * texel;
    this.sun.target.position.set(x, focus.y, z);
    this.sun.position.set(x, focus.y, z).addScaledVector(SUN_DIR, 110);
  }

  setShadows(size) {
    this.sun.castShadow = size > 0;
    if (size && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }
}
