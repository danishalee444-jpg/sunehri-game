// Boot, frame loop and graphics quality.
import * as THREE from 'three';
import { Contact } from './engine/contact.js';
import { setAnisotropy, openPack, closePack } from './core/assets.js';
import { Input } from './core/input.js';
import { Sound } from './core/audio.js';
import { loadUnitType } from './engine/crowd.js';
import { loadKit } from './engine/kit.js';
import { Terrain } from './world/terrain.js';
import { Environment } from './world/environment.js';
import { Weather } from './world/weather.js';
import { Vegetation } from './world/vegetation.js';
import { Settlements } from './world/settlements.js';
import { Collision } from './world/collision.js';
import { Construction } from './world/construction.js';
import { daylight } from './world/daylight.js';
import { Game, loadSave } from './game/game.js';
import { Player } from './game/player.js';
import { Effects } from './game/effects.js';
import { SITES, RIVER } from './world/layout.js';
import { distToPolyline } from './core/math.js';
import { Hud } from './ui/hud.js';

const UNITS = {
  king_sword: 1, king_axe: 1, king_spear: 1, king_bow: 1, guard: 58, spearman: 58, archer: 58, rider: 58,
  raider: 40, berserker: 24, huscarl: 36, hunter: 28, jarl: 1, norse_rider: 16, man: 24, woman: 24,
  farmer: 16, mason: 10, horse_king: 1, horse_bay: 60, horse_black: 24, sheep: 12,
};

const PRESETS = {
  low: { dpr: 0.85, shadows: 0, grass: 15, near: 42, far: 250, view: 320, units: 150, detailed: 3, detailRange: 14, mid: 12, midRange: 28 },
  medium: { dpr: 1.2, shadows: 1024, grass: 24, near: 60, far: 330, view: 400, units: 190, detailed: 7, detailRange: 18, mid: 24, midRange: 40 },
  high: { dpr: 1.75, shadows: 2048, grass: 34, near: 90, far: 430, view: 520, units: 260, detailed: 16, detailRange: 28, mid: 48, midRange: 65 },
};

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

function stored(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}

// a film look at no cost: ACES, less saturation, cool shadows and warm light
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }',
  `vec3 CustomToneMapping( vec3 color ) {
    vec3 c = ACESFilmicToneMapping( color );
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    c = mix( vec3( l ), c, 0.84 );
    return c * mix( vec3( 0.93, 0.98, 1.06 ), vec3( 1.04, 1.0, 0.94 ), smoothstep( 0.05, 0.6, l ) );
  }`);

async function boot() {
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = 1.14;
  setAnisotropy(Math.min(4, renderer.capabilities.getMaxAnisotropy()));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 1, 0.25, 1400);

  let done = 0;
  const total = 7 + Object.keys(UNITS).length;
  const step = (text) => {
    done++;
    $('progress').firstElementChild.style.width = `${(done / total) * 100}%`;
    if (text) $('loadText').textContent = text;
    return new Promise((r) => setTimeout(r, 0));
  };

  if (document.documentElement.dataset.pack) {
    $('loadText').textContent = 'Game download ho raha hai…';
    await openPack((f) => { $('progress').firstElementChild.style.width = `${f * 40}%`; });
  }
  await step('Zameen aur pahad…');
  const terrain = new Terrain();
  await terrain.build();
  scene.add(terrain.group);
  await step('Aasmaan aur nadi…');
  const env = new Environment();
  await env.load(scene, terrain);
  await step('Jungle ug raha hai…');
  const vegetation = new Vegetation(terrain);
  await vegetation.load(renderer);
  scene.add(vegetation.group);
  await step('Qile aur gaon ban rahe hain…');
  const collision = new Collision(terrain);
  const settlements = new Settlements(terrain, collision);
  await settlements.load();
  scene.add(settlements.group);
  for (const o of vegetation.obstacles) collision.circle(o.x, o.z, o.r);
  const construction = new Construction(settlements, terrain, collision);
  scene.add(construction.group);
  collision.buildNav();
  await step('Kavach aur hathiyaar ban rahe hain…');
  const audio = new Sound();
  audio.load().catch((e) => console.warn('audio', e.message));      // decodes in the background, plays as soon as it is ready
  // low-end setting: half-size character textures, a quarter of the memory
  const kit = await loadKit({ size: stored('iron-crown-quality', 'auto') === 'low' ? 256 : 512,
    anisotropy: Math.min(4, renderer.capabilities.getMaxAnisotropy()) });
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflections = pmrem.fromCubemap(env.cube).texture;
  pmrem.dispose();
  await step('Fauj tayyar ho rahi hai…');

  const types = {};
  await Promise.all(Object.entries(UNITS).map(async ([name, capacity]) => {
    types[name] = await loadUnitType(name, capacity, kit);
    await step();
  }));
  for (const t of Object.values(types)) {
    t.setEnvironment(reflections);
    scene.add(...t.objects);
  }

  const input = new Input(canvas, $('stick'), $('knob'));
  const effects = new Effects(scene, terrain);
  const weather = new Weather(scene, env);

  const settings = { quality: stored('iron-crown-quality', 'auto') };
  let preset = PRESETS.medium, scale = 1;
  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, preset.dpr) * scale);
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    // keep a wide battlefield view in portrait too
    camera.fov = camera.aspect < 1 ? 72 : 56;
    camera.updateProjectionMatrix();
  };
  const apply = (p) => {
    preset = p;
    env.setShadows(p.shadows);
    vegetation.grassRadius = p.grass;
    vegetation.near = p.near;
    vegetation.far = p.far;
    vegetation.invalidate();
    env.view = p.view;
    resize();
  };
  settings.setQuality = (name) => {
    settings.quality = name;
    try { localStorage.setItem('iron-crown-quality', name); } catch { /* ignore */ }
    scale = 1;
    apply(PRESETS[name] || PRESETS.medium);
  };
  settings.fullscreen = () => {
    const el = document.documentElement;
    Promise.resolve(el.requestFullscreen?.({ navigationUI: 'hide' }))
      .then(() => screen.orientation?.lock?.('landscape'))
      .catch(() => {});
  };

  settings.gore = stored('iron-crown-gore', 'full');
  settings.setGore = (v) => {
    settings.gore = v;
    game.gore = effects.gore = v === 'full';
    try { localStorage.setItem('iron-crown-gore', v); } catch { /* ignore */ }
  };
  const hud = new Hud(input, audio, settings);
  let game, resetting = false;
  settings.reset = () => {
    resetting = true;
    try { localStorage.removeItem('iron-crown-save'); } catch { /* ignore */ }
    location.reload();
  };

  game = new Game({ contact: new Contact(scene, terrain), terrain, collision, settlements, types, effects, audio, hud, construction });
  // a republished page hands its state over; otherwise use the saved game
  game.start(window.claude?.hot?.data?.gold !== undefined ? window.claude.hot.data : loadSave());
  window.claude?.hot?.snapshot?.(() => game.snapshot());
  audio.listener = game.king;
  const player = new Player(game, camera);
  game.player = player;
  settings.setGore(settings.gore);
  hud.attach(game, vegetation);
  addEventListener('resize', resize);
  settings.setQuality(settings.quality);

  // automatic quality: trade resolution first, then detail
  let frames = 0, spent = 0, level = 'medium';
  const tune = (dt) => {
    frames++;
    spent += dt;
    if (spent < 2.5) return;
    const avg = spent / frames;
    frames = spent = 0;
    if (settings.quality !== 'auto') return;
    if (avg > 0.036) {
      if (scale > 0.72) { scale -= 0.14; resize(); }
      else if (level !== 'low') { level = level === 'high' ? 'medium' : 'low'; scale = 1; apply(PRESETS[level]); }
    } else if (avg < 0.0185) {
      if (scale < 1) { scale = Math.min(1, scale + 0.14); resize(); }
      else if (level === 'medium') { level = 'high'; scale = 0.86; apply(PRESETS.high); }
    }
  };

  const senses = { timer: 0, fight: 0, river: 0, fire: 0, village: 0, rain: 0, wind: 0 };
  let last = performance.now(), time = 0, saveTimer = 0, running = false;
  const frame = (now) => {
    const raw = Math.min(0.1, (now - last) / 1000);
    last = now;
    const dt = Math.min(raw, 0.05) * (running && !hud.paused ? game.flow(raw) : 1);
    const state = input.read();
    if (running) {
      for (const p of state.presses) {
        if (p === 'pause') hud.paused ? hud.close() : hud.open('pause');
        else if (p === 'map') hud.menu === 'map' ? hud.close() : hud.open('map');
        else if (p === 'recruit') hud.menu === 'recruit' ? hud.close() : hud.open('recruit');
        else if (p === 'court') hud.menu === 'court' ? hud.close() : hud.court.open();
        else if (p === 'use' && !hud.paused) hud.court.use();
      }
    }
    if (running && !hud.paused && !document.hidden) {
      time += dt;
      player.update(dt, state);
      game.update(dt);
      tune(raw);
      saveTimer += dt;
      if (saveTimer > 15) { saveTimer = 0; game.save(); }
    } else player.update(0, { move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, presses: [], held: new Set(), zoom: 0 });
    const k = game.king;
    env.update(time, k, camera);
    weather.update(hud.paused ? 0 : dt, time, camera, game, audio);
    terrain.update(camera.position, preset.view);
    vegetation.update(time, camera, k);
    settlements.update(time, camera.position, preset.view);
    construction.update(time, camera.position, preset.view, daylight.dark);
    game.render(camera, preset);
    renderer.render(scene, camera);
    hud.update(running ? dt : 0, player);
    if (running) {
      audio.yaw = player.yaw;
      senses.rain = weather.rain;
      senses.wind = weather.gloom;
      if ((senses.timer -= dt) < 0) {
        senses.timer = 0.4;
        Object.assign(senses, game.surroundings(SITES));
        senses.river = Math.max(0, 1 - distToPolyline(k.x, k.z, RIVER) / 45);
        senses.fire = Math.max(0, 1 - Math.sqrt(settlements.fires.reduce((b, p) => Math.min(b, (p.x - k.x) ** 2 + (p.z - k.z) ** 2), 1e6)) / 16);
      }
      audio.update(raw, senses);
    }
    requestAnimationFrame(frame);
  };

  addEventListener('pagehide', () => { if (!resetting) game.save(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !resetting) game.save(); });

  const start = () => {
    audio.unlock();
    if (matchMedia('(pointer: coarse)').matches) settings.fullscreen();
    $('loading').hidden = true;
    running = true;
    last = performance.now();
    player.intro();
    hud.banner('Iron Crown', 'Apni fauj lekar uttar ki or badhiye');
  };
  $('progress').hidden = true;
  $('loadText').textContent = matchMedia('(pointer: coarse)').matches ? 'Phone ko aada (landscape) rakhiye' : 'WASD chalna · J waar · E ghoda · Q hathiyaar';
  $('startBtn').hidden = false;
  $('startBtn').addEventListener('click', start, { once: true });
  closePack();
  window.app = { audio, weather, effects, game, player, camera, renderer, hud, input, start };
  if (params.has('autostart')) start();
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  const e = $('loadError');
  e.hidden = false;
  e.textContent = `Game load nahi ho paaya: ${err.message}. Page reload karke dekhiye.`;
});
