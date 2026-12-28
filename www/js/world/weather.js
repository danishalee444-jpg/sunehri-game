// Weather: long clear spells, clouds, then rain with thunder. A storm always stands over the Jarl's gadh until it falls.
import * as THREE from 'three';
import { clamp, lerp, rand } from '../core/math.js';
import { SITES } from './layout.js';
import { daylight, setHour } from './daylight.js';

const DROPS = 1500, BOX = 24;
const STORM = { sun: new THREE.Color(0xb9c6d6), fog: new THREE.Color(0x5b666f) };

export class Weather {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.rain = 0;               // how hard it falls
    this.gloom = 0;              // how dark the sky is
    this.next = 170;
    this.raining = false;
    this.flash = 0;
    this.bolt = 9;
    this.hemi = scene.children.find((o) => o.isHemisphereLight);
    const pos = new Float32Array(DROPS * 6), end = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const p = [Math.random() * BOX, Math.random() * BOX, Math.random() * BOX];
      pos.set([...p, ...p], i * 6);
      end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tail', new THREE.BufferAttribute(end, 1));
    this.streaks = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { time: { value: 0 }, eye: { value: new THREE.Vector3() }, amount: { value: 0 } },
      vertexShader: /* glsl */`
        attribute float tail;
        uniform float time;
        uniform vec3 eye;
        varying float vA;
        void main() {
          vec3 p = position + vec3(time * 2.2, -time * (17.0 + fract(position.x * 7.3) * 5.0), 0.0);
          p = mod(p - eye, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)} + eye;
          p += vec3(-0.06, 0.5, 0.0) * tail;
          vA = 1.0 - tail;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: 'uniform float amount; varying float vA; void main() { gl_FragColor = vec4(0.72, 0.8, 0.88, (0.12 + vA * 0.4) * amount); }',
    }));
    this.streaks.frustumCulled = false;
    this.streaks.visible = false;
    this.streaks.renderOrder = 5;
    scene.add(this.streaks);
  }

  update(dt, time, camera, game, audio) {
    this.next -= dt;
    if (this.next < 0) {
      this.raining = !this.raining;
      this.next = this.raining ? rand(60, 95) : rand(150, 260);
    }
    const k = game.king, j = SITES.jarl;
    const omen = game.captured.has('jarl') ? 0 : clamp(1.35 - Math.hypot(k.x - j.x, k.z - j.z) / 130, 0, 1);
    const want = Math.max(this.raining ? 1 : 0, omen);
    this.gloom += clamp(want - this.gloom, -dt / 14, dt / 14);
    this.rain = clamp((this.gloom - 0.55) / 0.45, 0, 1);

    if (this.gloom > 0.9 && (this.bolt -= dt) < 0) {
      this.bolt = rand(9, 26);
      this.flash = 1;
      audio.crowd('thunder', rand(0.5, 1));
    }
    this.flash = Math.max(0, this.flash - dt * 3.2);
    const f = this.flash > 0 ? this.flash * (Math.sin(this.flash * 40) > -0.2 ? 1 : 0.2) : 0;

    const g = this.gloom;
    const day = setHour(game.kingdom.hour);
    this.env.sun.intensity = day.sun * lerp(1, 0.42, g) + f * 1.5;
    this.env.sun.color.copy(day.sunColor).lerp(STORM.sun, g * (1 - day.dark));
    this.hemi.intensity = day.hemi * lerp(1, 0.8, g) + f * 2.2;
    this.env.fog.color.copy(day.fog).lerp(STORM.fog, g * (1 - day.dark));
    this.env.fog.far = this.env.view * lerp(1, 0.72, g);
    this.env.fog.near = this.env.view * lerp(0.36, 0.14, g);
    this.scene.backgroundIntensity = day.sky * lerp(1, 0.42, g) + f * 0.6;
    this.env.water.material.uniforms.light.value = day.sky;

    this.streaks.visible = this.rain > 0.02;
    if (this.streaks.visible) {
      const u = this.streaks.material.uniforms;
      u.time.value = time % 1000;
      u.eye.value.copy(camera.position);
      u.amount.value = this.rain;
    }
  }
}
