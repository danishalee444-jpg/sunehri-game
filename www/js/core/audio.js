// Recorded sound: real weapon, body and crowd recordings, spoken lines, ambience and music.
import { readFile } from './assets.js';
import { clamp, rand } from './math.js';

const DIR = 'assets/audio/';
const RATE = 32000;             // decoded sample rate of effects (a third less memory than 48 kHz)
const VOICES = 28;              // simultaneous effects
const FADE = 2.6;               // seconds of overlap between loops and music tracks
const VOLUME = { master: 0.9, sfx: 0.95, voice: 1.25, bed: 0.8, music: 0.5 };

// shortest time between two sounds of the same family, so a melee stays a mix and not a wall of noise
const GAP = { clash: 0.05, wood: 0.06, cut: 0.05, gore: 0.06, swing: 0.05, step: 0.035, hoof: 0.03, pain: 0.09, scream: 0.12, arrowfly: 0.08, bow: 0.03, arrowdirt: 0.04, horn: 1, nhorn: 1 };

// plays every clip of a family once before any returns
class Bag {
  constructor(items) { this.items = items; this.left = []; this.last = -1; }

  next() {
    if (!this.left.length) {
      this.left = this.items.slice();
      for (let i = this.left.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        [this.left[i], this.left[j]] = [this.left[j], this.left[i]];
      }
      if (this.left.length > 1 && this.left[this.left.length - 1] === this.last) this.left.unshift(this.left.pop());
    }
    return (this.last = this.left.pop());
  }
}

async function openBank(name) {
  const buf = await readFile(`${DIR}${name}.bin`);
  const len = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
  head.bytes = (i) => buf.slice(4 + len + head.spans[i][0], 4 + len + head.spans[i][0] + head.spans[i][1]);
  return head;
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.listener = null;
    this.yaw = 0;
    this.last = {};
    this.active = [];
    this.bags = {};
    this.buffers = [];
    this.loops = {};
    this.battle = 0;
    this.mood = 'peace';
    this.talking = 0;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    this.decoder = OAC ? new OAC(1, 1, RATE) : null;
    // no sound while the game is in the background
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.ctx?.suspend();
      else this.ctx?.resume();
    });
  }

  // fetch and decode; the game may start before this finishes
  async load() {
    if (!this.decoder) return;
    const sfx = await openBank('sfx');
    for (const [name, list] of Object.entries(sfx.groups)) this.bags[name] = new Bag(list);
    const todo = sfx.spans.map((_, i) => i);
    const worker = async () => {
      for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
        this.buffers[i] = await this.decode(sfx.bytes(i)).catch(() => null);
      }
    };
    await Promise.all(Array.from({ length: 16 }, worker));
    this.beds = await openBank('beds');
    // battle cries and the talk of village and court, numbered one after the other
    const [cries, court] = await Promise.all([openBank('voice'), openBank('court')]);
    const n = cries.lines.length;
    this.voice = { lines: cries.lines.concat(court.lines), bytes: (i) => (i < n ? cries.bytes(i) : court.bytes(i - n)) };
    this.music = await openBank('music');
    this.ready = true;
  }

  decode(bytes) { return new Promise((ok, no) => { this.decoder.decodeAudioData(bytes, ok, no); }); }

  // must be called from a tap or key press
  unlock() {
    if (this.ctx) return this.ctx.resume();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC({ latencyHint: 'interactive' }));
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : VOLUME.master;
    const limiter = (this.limiter = c.createDynamicsCompressor());
    limiter.threshold.value = -14;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.18;
    // rounds off what still sticks out, so nothing ever crackles on a phone speaker
    const soft = (this.output = c.createWaveShaper()), curve = new Float32Array(2049);
    for (let i = 0; i <= 2048; i++) {
      const x = (i / 1024 - 1) * 1.6, m = Math.abs(x);
      curve[i] = Math.sign(x) * (m < 0.7 ? m : 0.7 + 0.27 * Math.tanh((m - 0.7) / 0.27));
    }
    soft.curve = curve;
    const trim = c.createGain();
    trim.gain.value = 1 / 1.6;
    this.master.connect(limiter).connect(trim).connect(soft).connect(c.destination);
    this.bus = {};
    for (const name of ['sfx', 'voice', 'bed', 'music']) {
      this.bus[name] = c.createGain();
      this.bus[name].gain.value = VOLUME[name];
      if (name === 'sfx') {
        // more edge on steel
        const edge = c.createBiquadFilter();
        edge.type = 'highshelf';
        edge.frequency.value = 3800;
        edge.gain.value = 5;
        this.bus[name].connect(edge).connect(this.master);
      } else this.bus[name].connect(this.master);
    }
    // open country: a short tail with two far echoes
    const len = (c.sampleRate * 1.3) | 0, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) {
        const t = i / c.sampleRate;
        const echo = Math.exp(-(((t - 0.19 - ch * 0.03) / 0.02) ** 2)) * 1.4 + Math.exp(-(((t - 0.43 + ch * 0.04) / 0.035) ** 2)) * 0.9;
        low += ((Math.random() * 2 - 1) - low) * 0.32;
        d[i] = low * (Math.exp(-t * 6.5) * 0.7 + echo * Math.exp(-t * 2));
      }
    }
    this.reverb = c.createConvolver();
    this.reverb.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.master);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : VOLUME.master, this.ctx.currentTime, 0.05);
  }

  // distance, direction and air: [gain, pan, lowpass frequency]
  place(o) {
    const l = this.listener;
    if (!l || !o || o === l) return [1, 0, 0];
    const dx = o.x - l.x, dz = o.z - l.z, d = Math.hypot(dx, dz);
    if (d > 95) return null;
    // right-hand side of the camera is positive
    const side = (-dx * Math.cos(this.yaw) + dz * Math.sin(this.yaw)) / Math.max(d, 1);
    return [1 / (1 + (d / 8.5) ** 1.55), clamp(side * Math.min(1, d / 5), -1, 1) * 0.8, d > 16 ? Math.max(900, 15000 * Math.exp(-d / 26)) : 0];
  }

  chain(source, bus, [gain, pan, air], volume, echo) {
    const c = this.ctx, g = c.createGain();
    g.gain.value = gain * volume;
    let node = source;
    if (air) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = air;
      node = node.connect(f);
    }
    node = node.connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      node = node.connect(p);
    }
    node.connect(this.bus[bus]);
    if (echo) {
      const s = c.createGain();
      s.gain.value = echo;
      g.connect(s).connect(this.reverb);
    }
    return g;
  }

  // one effect; `rate` shifts pitch, so every man screams in his own voice
  at(name, where, volume = 1, { rate = rand(0.92, 1.09), delay = 0, echo = 0.16 } = {}) {
    const c = this.ctx, bag = this.bags[name];
    if (!c || !bag || c.state !== 'running') return;
    const now = c.currentTime;
    if (now - (this.last[name] ?? -9) < (GAP[name] ?? 0.02)) return;
    const spot = this.place(where);
    if (!spot || spot[0] * volume < 0.012) return;
    const buffer = this.buffers[bag.next()];
    if (!buffer) return;
    this.active = this.active.filter((v) => v.end > now);
    if (this.active.length >= VOICES) {
      const weak = this.active.reduce((a, b) => (a.loud < b.loud ? a : b));
      if (weak.loud > spot[0] * volume) return;
      weak.node.stop();
      weak.end = 0;
    }
    this.last[name] = now;
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    this.chain(s, 'sfx', spot, volume, echo * (0.6 + (1 - spot[0]) * 1.2));
    s.start(now + delay);
    this.active.push({ node: s, loud: spot[0] * volume, end: now + delay + buffer.duration / rate });
  }

  play(name, volume = 1, options) { this.at(name, null, volume, options); }

  // a spoken line by index of the voice bank; resolves to its length in seconds (0 = not played)
  async speak(index, who, volume = 1, rate = 1) {
    const c = this.ctx;
    if (!c || !this.voice || c.state !== 'running') return 0;
    const spot = this.place(who);
    if (!spot) return 0;
    const buffer = await this.decode(this.voice.bytes(index)).catch(() => null);
    if (!buffer) return 0;
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    this.chain(s, 'voice', [Math.max(0.3, spot[0] ** 0.6), spot[1] * 0.7, spot[2] && Math.max(2600, spot[2])], volume, 0.2);
    s.start();
    const t = buffer.duration / rate;
    this.talking = Math.max(this.talking, c.currentTime + t);
    return t;
  }

  // a big one-shot crowd recording (war cry, cheer, thunder)
  async crowd(name, volume = 1, where = null) {
    const list = this.beds?.groups[name];
    const spot = this.ctx && this.place(where);
    if (!list || !spot) return;
    this.bags[`bed-${name}`] ||= new Bag(list);
    const buffer = await this.decode(this.beds.bytes(this.bags[`bed-${name}`].next())).catch(() => null);
    if (!buffer) return;
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    this.chain(s, 'bed', spot, volume, 0.35);
    s.start();
  }

  // an endless layer whose volume follows the game; decoded only when first heard
  layer(name, level) {
    if (!this.beds) return;
    let l = this.loops[name];
    if (!l) {
      if (level < 0.02) return;
      l = this.loops[name] = { gain: this.ctx.createGain(), next: 0, level: 0 };
      l.gain.gain.value = 0;
      l.gain.connect(this.bus.bed);
      this.decode(this.beds.bytes(this.beds.groups[name][0])).then((b) => { l.buffer = b; }).catch(() => {});
    }
    if (Math.abs(level - l.level) > 0.01) {
      l.level = level;
      l.gain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.7);
    }
    const now = this.ctx.currentTime;
    if (!l.buffer || level < 0.02 || now < l.next - 0.3) return;
    this.overlap(l.buffer, l.gain, Math.max(now, l.next), Math.min(FADE, l.buffer.duration / 4));
    l.next = Math.max(now, l.next) + l.buffer.duration - Math.min(FADE, l.buffer.duration / 4);
  }

  overlap(buffer, out, at, fade) {
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain(), end = at + buffer.duration;
    s.buffer = buffer;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(1, at + fade);
    g.gain.setValueAtTime(1, end - fade);
    g.gain.linearRampToValueAtTime(0, end);
    s.connect(g).connect(out);
    s.start(at);
    return { s, g };
  }

  // music follows the mood: one track plays, the next fades in under it
  async score() {
    if (!this.music || this.loadingTrack) return;
    const now = this.ctx.currentTime, t = this.track;
    const change = !t || t.mood !== this.mood;
    if (!change && now < t.end - FADE - 0.5) return;
    if (t?.sting && now < t.end - FADE) return;
    if (change && t && now - t.start < 5) return;           // do not flicker between moods
    this.loadingTrack = true;
    const mood = this.mood;
    this.bags[`music-${mood}`] ||= new Bag(this.music.groups[mood]);
    const buffer = await this.decode(this.music.bytes(this.bags[`music-${mood}`].next())).catch(() => null);
    this.loadingTrack = false;
    if (!buffer) return;
    const start = this.ctx.currentTime + 0.05;
    if (t && t.end > start + 0.4) {
      t.g.gain.cancelScheduledValues(start);
      t.g.gain.setTargetAtTime(0, start, 0.8);
      t.s.stop(start + 4);
    }
    const next = this.overlap(buffer, this.bus.music, start, change ? 1.2 : FADE);
    this.track = { ...next, mood, start, end: start + buffer.duration, sting: mood === 'victory' || mood === 'defeat' };
    if (this.track.sting) this.mood = 'peace';
  }

  // scene: { fight 0..1, boss, danger, river, fire, village, rain, wind }
  update(dt, scene) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.ready) return;
    const now = this.ctx.currentTime;
    this.battle += (scene.fight - this.battle) * Math.min(1, dt * (scene.fight > this.battle ? 1.6 : 0.35));
    const b = this.battle;
    const calm = 1 - b;
    this.layer('battle0', clamp(b * 1.5, 0, 0.75));
    this.layer('battle1', clamp(b * 2 - 0.8, 0, 0.8));
    this.layer('birds', calm * 0.4 * (1 - scene.rain));
    this.layer('wind', 0.16 + scene.wind * 0.4);
    this.layer('river', scene.river * 0.7);
    this.layer('fire', scene.fire * 0.7);
    this.layer('village', scene.village * calm * 0.5);
    this.layer('rain', scene.rain * 0.75);
    if (this.mood !== 'victory' && this.mood !== 'defeat') {
      this.mood = scene.boss ? 'boss' : b > 0.22 || (this.mood === 'battle' && b > 0.08) ? 'battle' : scene.danger ? 'tension' : 'peace';
    }
    // speech pushes the music down
    const duck = now < this.talking ? 0.45 : 1;
    if (duck !== this.duck) {
      this.duck = duck;
      this.bus.music.gain.setTargetAtTime(VOLUME.music * duck, now, duck < 1 ? 0.08 : 0.5);
      this.bus.bed.gain.setTargetAtTime(VOLUME.bed * (duck < 1 ? 0.75 : 1), now, 0.2);
    }
    this.score();
  }

  sting(mood) { this.mood = mood; if (this.track) this.track.start = -9; }
}
