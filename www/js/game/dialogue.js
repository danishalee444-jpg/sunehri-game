// Who says what, when. Every recorded line is spoken once in a campaign and never comes back;
// when a kind of line runs out, the men still shout, scream and roar, but nobody repeats himself.
import { rand } from '../core/math.js';

const QUIET = 1.1;               // pause between two ordinary lines
const HEARING = 34;              // only people this near speak up
const NAMES = {
  king: 'Raja', guard: 'Talwarbaaz', spearman: 'Bhaala-dhaari', archer: 'Teerandaaz', rider: 'Ghudsawar', man: 'Gaonwala', woman: 'Gaonwali',
  farmer: 'Kisaan', mason: 'Mistri', raider: 'Viking lutera', berserker: 'Berserker', huscarl: 'Huscarl', hunter: 'Viking shikari', norse_rider: 'Viking ghudsawar', jarl: 'Jarl Ragnvald',
};

export class Dialogue {
  constructor(game, audio, hud) {
    Object.assign(this, { game, audio, hud });
    this.used = new Set();
    this.freeAt = 0;
    this.wait = {};              // per kind: not before
    this.queue = [];
  }

  restore(list) { for (const i of list || []) this.used.add(i); }

  left(kind) {
    const lines = this.audio.voice?.lines;
    if (!lines) return [];
    const out = [];
    lines.forEach((l, i) => { if (l[0] === kind && !this.used.has(i)) out.push(i); });
    return out;
  }

  // the speaker who has talked least, near the king
  speaker(filter) {
    const k = this.game.king;
    let best = null, score = 1e9;
    for (const a of this.game.actors) {
      if (a.dead || a.indoors || !filter(a)) continue;
      const d = Math.hypot(a.x - k.x, a.z - k.z);
      if (d > HEARING) continue;
      const s = (a.lines || 0) * 60 + d + rand(0, 14);
      if (s < score) { score = s; best = a; }
    }
    return best;
  }

  soldier(kind, options) { return this.say(kind, this.speaker((a) => a.soldier), options); }

  // chance: how often to try at all; every: seconds before this kind may speak again; urgent: talk over others
  say(kind, who, { chance = 1, every = 0, urgent = false, delay = 0 } = {}) {
    const now = this.game.time;
    if (!who || Math.random() > chance || now < (this.wait[kind] || 0)) return false;
    if (delay) {
      this.wait[kind] = now + delay + 0.5;
      this.queue.push({ at: now + delay, kind, who, urgent });
      return true;
    }
    if (!urgent && now < this.freeAt) return false;
    const k = this.game.king;
    if (who !== k && !who.stats.boss && Math.hypot(who.x - k.x, who.z - k.z) > HEARING) return false;
    const list = this.left(kind);
    if (!list.length) return false;
    const i = list[(Math.random() * list.length) | 0];
    const [, text, seconds] = this.audio.voice.lines[i];
    this.used.add(i);
    this.wait[kind] = now + every;
    this.freeAt = now + seconds + QUIET;
    who.lines = (who.lines || 0) + 1;
    who.cryFor = Math.max(who.cryFor || 0, seconds);
    const boss = who === k || who.stats.boss;
    this.audio.speak(i, who, boss ? 1.25 : 1, boss ? 1 : 0.95 + who.look.seed * 0.1);
    this.hud.say(who.folk?.name || NAMES[who.kind] || '', text, who.team);
    return text;
  }

  // the recorded words of one petition
  wish(id, who) {
    const lines = this.audio.voice?.lines;
    const i = lines ? lines.findIndex((l) => l[0] === `p_${id}`) : -1;
    if (i < 0) return;
    this.freeAt = this.game.time + lines[i][2] + QUIET;
    this.audio.speak(i, who, 1.3, 1);
  }

  update() {
    const now = this.game.time;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      if (now < q.at || (!q.urgent && now < this.freeAt)) {
        if (now > q.at + 4) this.queue.splice(i, 1);
        continue;
      }
      this.queue.splice(i, 1);
      if (!q.who.dead) { this.wait[q.kind] = 0; this.say(q.kind, q.who, { urgent: q.urgent }); }
    }
  }
}
