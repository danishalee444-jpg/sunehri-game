// The living world: who exists, who fights whom, capture, economy, saving and drawing.
import * as THREE from 'three';
import { Actor, Horse, KINDS } from './actors.js';
import { updateActor, travel, stop } from './ai.js';
import { damage, knockDown, dist } from './combat.js';
import { muster, campPlan, morale, reserves, updateVolley, Chatter } from './tactics.js';
import { Dialogue } from './dialogue.js';
import { Kingdom, BUILDINGS } from './kingdom.js';
import { PETITION } from './petitions.js';
import { Folk, night } from './folk.js';
import { plotPlace } from '../world/construction.js';
import { CAMPS, START_ARMY, MAX_ARMY, COSTS, LABELS, WEAPONS, FORGE } from './world.js';
import { SITES, WALLED } from '../world/layout.js';
import { rand, clamp, turnTowards, mulberry } from '../core/math.js';

const CELL = 6;
const ORDER = { guard: 0, spearman: 1, archer: 2, rider: 3 };

class Hash {
  constructor() { this.map = new Map(); }

  rebuild(actors) {
    this.map.clear();
    for (const a of actors) {
      if (a.dead || a.indoors) continue;
      const k = Math.floor(a.x / CELL) * 4096 + Math.floor(a.z / CELL);
      const list = this.map.get(k);
      if (list) list.push(a);
      else this.map.set(k, [a]);
    }
  }

  near(x, z, r, fn) {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const list = this.map.get(i * 4096 + j);
        if (list) for (const a of list) fn(a);
      }
    }
  }
}

// the dawn, night and building cries are recorded in men's voices
const manly = (a) => a.soldier || (a.folk && a.kind !== 'woman');

export class Game {
  constructor(deps) {
    Object.assign(this, deps);    // terrain, collision, settlements, types, effects, audio, hud
    this.hash = new Hash();
    this.actors = [];
    this.horses = [];
    this.time = 0;
    this.command = 'follow';
    this.formYaw = Math.PI;
    this.paths = new Map();
    this.pathBudget = 0;
    this.gold = 150;
    this.kills = 0;
    this.captured = new Set();
    this.camps = {};
    this.won = false;
    this.weapon = 'sword';
    this.festival = 0;
    this.towerIn = 0;
    this.hammerIn = 0;
    this.wishIn = 35;
    this.raidTimer = 200;
    this.raidLoot = 0;
    this.opening = 0;
    this.ambushIn = 90;
    this.battle = 0;             // 0..1 how much fighting goes on around the king
    this.danger = false;
    this.volley = null;
    this.forge = { blade: 0, mail: 0 };
    this.gore = true;
    this.freeze = 0;
    this.slow = 0;
    this.nextFinisher = 0;
    this.stepTimer = 0;
    this.talk = new Dialogue(this, this.audio, this.hud);
    this.chatter = new Chatter(this);
    this.frustum = new THREE.Frustum();
    this.sphere = new THREE.Sphere();
    this.pv = new THREE.Matrix4();
  }

  // ---------------------------------------------------------------- set-up

  start(save) {
    if (save) {
      this.gold = save.gold ?? this.gold;
      this.kills = save.kills || 0;
      this.won = !!save.won;
      for (const k of save.captured || []) if (CAMPS[k]) this.captured.add(k);
      if (WEAPONS[save.weapon]) this.weapon = save.weapon;
      this.talk.restore(save.said);
      for (const k of Object.keys(this.forge)) this.forge[k] = clamp(save.forge?.[k] | 0, 0, 3);
    }
    else this.opening = 5.5;
    const fort = SITES.fort;
    let x = save?.x ?? fort.x, z = save?.z ?? fort.z - 58;
    if (!this.collision.fits(x, z, 0.6)) { x = fort.x; z = fort.z - 58; }
    this.king = new Actor(this.types, 'king', 0, x, z, Math.PI);
    Object.assign(this.king, { stamina: 100, dodge: 0, raised: 0, riposte: 0 });
    this.actors.push(this.king);
    this.setWeapon(this.weapon);
    this.kingHorse = new Horse(this.types, 'horse_king', x + 2.6, z + 0.5, Math.PI);
    this.horses.push(this.kingHorse);

    const roster = save?.army || START_ARMY;
    for (const kind of Object.keys(START_ARMY)) for (let i = 0; i < (roster[kind] || 0); i++) this.addSoldier(kind);
    this.reform();
    for (const a of this.army()) this.regroup(a);

    this.kingdom = new Kingdom(save?.kingdom);
    this.kingdom.captured = new Set(this.captured);
    for (const b of this.kingdom.buildings) this.construction.add(b);
    this.folk = new Folk(this);

    for (const key of Object.keys(CAMPS)) {
      if (this.captured.has(key)) this.settlements.setTeam(key, 0);
      else this.spawnCamp(key);
    }
    this.spawnCivilians();
  }

  freeSpot(x, z, radius, rnd = Math.random) {
    for (let i = 0; i < 40; i++) {
      const r = radius * (0.3 + 0.7 * rnd()) + i * 0.4, a = rnd() * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (this.collision.fits(px, pz, 0.7)) return { x: px, z: pz };
    }
    return { x, z };
  }

  spawn(kind, team, x, z, yaw = rand(0, 6.28)) {
    const a = new Actor(this.types, kind, team, x, z, yaw);
    if (a.stats.horse) {
      const h = new Horse(this.types, a.stats.horse, x, z, yaw);
      this.horses.push(h);
      a.mountOn(h);
    }
    this.actors.push(a);
    return a;
  }

  addSoldier(kind) {
    const k = this.king;
    const p = this.freeSpot(k.x, k.z + 6, 7);
    const a = this.spawn(kind, 0, p.x, p.z, k.yaw);
    a.soldier = true;
    this.equip(a);
    a.hold = { x: p.x, z: p.z };
    return a;
  }

  // the smith's work: sharper blades, stronger mail
  equip(a) {
    a.power = 1 + this.forge.blade * 0.14;
    const full = a.stats.hp * (1 + this.forge.mail * 0.16);
    a.hp *= full / a.maxHp;
    a.maxHp = full;
  }

  upgrade(kind) {
    const level = this.forge[kind], cost = FORGE.costs[level];
    if (cost === undefined || !this.canRecruit()) return;
    if (this.gold < cost) return this.hud.message('Sona kam hai');
    this.gold -= cost;
    this.forge[kind]++;
    for (const a of this.army()) this.equip(a);
    this.audio.play('smith', 0.9);
    this.audio.play('coin', 0.7);
    this.hud.message(`${FORGE[kind].label}: star ${this.forge[kind]}`);
    this.save();
  }

  army() { return this.actors.filter((a) => a.soldier && !a.dead); }

  spawnCamp(key) {
    const site = SITES[key];
    const camp = { key, site, alert: 0, members: [] };
    this.camps[key] = camp;
    const rnd = mulberry(key.length * 977 + site.x);
    const walled = WALLED.find((w) => w.site === key);
    for (const [kind, n] of Object.entries(CAMPS[key].units)) {
      for (let i = 0; i < n; i++) {
        let cx = site.x, cz = site.z, spread = site.r * 0.62;
        if (kind === 'jarl') { cz = site.z - 6; spread = 3; }
        else if (walled && i % 4 === 0) { cz = site.z + walled.out[1] * (walled.half + 12); spread = 12; }
        const p = this.freeSpot(cx, cz, spread, rnd);
        const a = this.spawn(kind, 1, p.x, p.z);
        a.camp = camp;
        camp.members.push(a);
      }
    }
  }

  spawnCivilians() {
    const v = SITES.village;
    const rnd = mulberry(99);
    this.folk.populate();
    for (let i = 0; i < 9; i++) {
      const p = this.freeSpot(v.x + 40, v.z + 34, 14, rnd);
      this.spawn('sheep', 2, p.x, p.z);
    }
  }

  // ---------------------------------------------------------------- queries used by the AI

  nearest(x, z, radius, team) {
    let best = null, bd = radius * radius;
    this.hash.near(x, z, radius, (a) => {
      if (a.team !== team || a.dead) return;
      const d = (a.x - x) ** 2 + (a.z - z) ** 2;
      if (d < bd) { bd = d; best = a; }
    });
    return best;
  }

  // paths are shared by everyone starting and ending in the same neighbourhood
  findPath(ax, az, bx, bz) {
    const q = (v) => Math.round(v / 6);
    const key = `${q(ax)},${q(az)},${q(bx)},${q(bz)}`;
    let entry = this.paths.get(key);
    if (!entry || this.time - entry.t > 4) {
      if (this.pathBudget <= 0) return null;
      this.pathBudget--;
      entry = { t: this.time, path: this.collision.path(ax, az, bx, bz) };
      if (this.paths.size > 200) this.paths.clear();
      this.paths.set(key, entry);
    }
    return entry.path.map((p) => p.slice());
  }

  reform() {
    const all = this.army().sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    const foot = all.filter((a) => !a.stats.horse), riders = all.filter((a) => a.stats.horse);
    const per = 8;
    foot.forEach((a, i) => {
      const row = Math.floor(i / per), count = Math.min(per, foot.length - row * per);
      a.slot = { dx: ((i % per) - (count - 1) / 2) * 1.5, dz: 3.4 + row * 1.7 };
    });
    // the shield wall stands in front of the king, archers behind him
    const wall = foot.filter((a) => !a.stats.ranged), wide = Math.min(11, Math.max(5, Math.ceil(wall.length / 2)));
    wall.forEach((a, i) => {
      const row = Math.floor(i / wide), count = Math.min(wide, wall.length - row * wide);
      a.wallSlot = { dx: ((i % wide) - (count - 1) / 2) * 0.92, dz: -3.4 + row * 1.05 };
    });
    riders.forEach((a, i) => {
      a.slot = { dx: (i % 2 ? 1 : -1) * (per * 0.75 + 2.6 + (i % 8 > 3 ? 2 : 0)), dz: 2 + Math.floor(i / 2) * 3 };
    });
  }

  formationSlot(a, ahead = 0) {
    const k = this.king;
    const fx = Math.sin(this.formYaw), fz = Math.cos(this.formYaw);
    const s = (this.command === 'wall' && a.wallSlot) || a.slot || { dx: 0, dz: 4 };
    let x = k.x - fz * s.dx + fx * (ahead - s.dz), z = k.z + fx * s.dx + fz * (ahead - s.dz);
    for (let t = 0.25; t <= 1 && this.collision.blocked(x, z); t += 0.25) {
      x += (k.x - x) * t;
      z += (k.z - z) * t;
    }
    return { x, z };
  }

  regroup(a) {
    const s = this.formationSlot(a);
    const p = this.collision.fits(s.x, s.z, 0.4) ? s : this.freeSpot(this.king.x, this.king.z, 5);
    a.body.x = p.x;
    a.body.z = p.z;
    a.body.yaw = this.formYaw;
    a.path = null;
    a.stuckTime = 0;
    a.sync();
  }

  setCommand(cmd) {
    this.command = cmd;
    for (const a of this.army()) {
      a.think = rand(0, 0.3);
      a.path = null;
      a.losTimer = 0;
      if (cmd === 'hold') a.hold = { x: a.x, z: a.z };
      a.wall = false;
      a.blocking = false;
      a.press = false;
      if (cmd === 'charge') { a.think = rand(0, 0.9); a.cryFor = rand(0.8, 2.4); }
    }
    const k = this.king;
    this.audio.play('horn', cmd === 'charge' ? 0.6 : 0.42);
    this.talk.say({ follow: 'k_follow', charge: 'k_charge', hold: 'k_hold', wall: 'k_wall' }[cmd], k, { urgent: true });
    if (cmd === 'charge') {
      this.audio.crowd('charge0', 0.6);
      if (k.anim.has('cheer') && !k.mount && !k.action && k.speed < 0.3) k.anim.play('cheer', 1.2, true);
    } else this.talk.soldier('s_ack', { delay: 1.9, chance: 0.8 });
    if (cmd === 'wall') this.audio.play('wood', 0.8, { delay: 0.7 });
    this.hud.message({ follow: 'Fauj aapke peeche', charge: 'HAMLA! Fauj toot padi', hold: 'Fauj yahin morcha sambhalegi', wall: 'Dhaal-deewar bann rahi hai' }[cmd]);
  }

  alert(victim, by) {
    const camp = victim.camp;
    if (!camp) return;
    if (camp.alert <= 0) {
      this.audio.at('nhorn', victim, 0.8);
      for (const m of camp.members) m.think = rand(0, 0.8);
      this.talk.say('n_alert', victim, { every: 8 });
      camp.alert = 12;
      muster(this, camp);
    }
    camp.alert = 12;
    if (by && !by.dead && !victim.target) victim.target = by;
  }

  onKill(a, from) {
    if (a.folk) {
      this.folk.lost(a);
      this.kingdom.mourn();
      this.hud.message(`Praja par hamla! ${a.folk.name} maara gaya`);
    }
    if (a.team === 1 && from && from.team === 0) {
      this.kills++;
      this.gold += from === this.king ? 6 : 3;
    }
    const t = this.talk, k = this.king;
    if (from === k) t.say('k_kill', k, { chance: 0.45, every: 7 });
    else if (from?.soldier) t.say('s_kill', from, { chance: 0.35, every: 5 });
    else if (from?.team === 1) t.say('n_kill', from, { chance: 0.4, every: 8 });
    if (a.soldier) {
      this.reform();
      if (!a.mode) t.say('s_last', a, { chance: 0.4, every: 9 });
      t.soldier('s_ally', { chance: 0.6, every: 7, delay: 1.2 });
    } else if (a.team === 1 && !a.mode && !a.stats.boss) t.say('n_last', a, { chance: 0.3, every: 10 });
    if (a === k) {
      this.hud.fallen();
      this.respawnIn = 6;
      this.volley = null;
      this.audio.sting('defeat');
      t.soldier('s_fallen', { urgent: true });
    }
    if (a.camp) {
      const camp = a.camp;
      if (a.kind === 'jarl') {
        this.hud.message('Jarl Ragnvald mara gaya!');
        this.slow = 1.3;
        this.audio.crowd('cheer', 0.7);
      }
      reserves(this, camp);
      morale(this, camp);
      if (!camp.raidCamp && camp.members.every((m) => m.dead || m.rout)) this.capture(camp.key);
    }
  }

  // a wound that did not kill
  wounded(v, from) {
    const t = this.talk;
    if (v === this.king) t.say('k_hurt', v, { chance: 0.3, every: 16 });
    else if (v.soldier) {
      t.say('s_hurt', v, { chance: 0.3, every: 7 });
      if (v.hp < v.maxHp * 0.24 && !v.rested && this.command !== 'wall') { v.rested = true; v.fallBack = rand(4, 7); }
    } else if (v.stats.boss) t.say('j_boss', v, { chance: 0.25, every: 9 });
    else if (v.team === 1) t.say('n_hurt', v, { chance: 0.25, every: 9 });
  }

  // the weight of the king's blows: a breath of stillness and a shaken view
  impact(freeze, shake) {
    this.freeze = Math.max(this.freeze, freeze);
    if (this.player) this.player.shake = Math.min(1.2, Math.max(this.player.shake, shake));
    if (shake > 0.4) navigator.vibrate?.(shake > 0.6 ? 45 : 22);
  }

  finisher() {
    if (this.time < this.nextFinisher) return;
    this.nextFinisher = this.time + 9;
    this.slow = 0.85;
  }

  // how fast time runs this frame
  flow(raw) {
    if (this.freeze > 0) { this.freeze -= raw; return 0.05; }
    if (this.slow > 0) { this.slow -= raw; return 0.28; }
    return 1;
  }

  capture(key) {
    if (this.captured.has(key)) return;
    this.captured.add(key);
    if (this.kingdom.conquered(key)) this.news('Aapne apna waada nibhaya. Praja jai-jaikar kar rahi hai!');
    const reward = CAMPS[key].reward;
    this.gold += reward;
    this.settlements.setTeam(key, 0);
    this.audio.sting('victory');
    this.audio.crowd('cheer', 0.7);
    for (const a of this.army()) { a.cryFor = rand(1, 3); if (!a.mount && !a.action && a.anim.has('cheer')) { a.anim.play('cheer', rand(0.9, 1.2), true); a.target = null; } }
    this.talk.say('k_win', this.king, { urgent: true, delay: 1.6 });
    this.talk.soldier('s_win', { delay: 5 });
    this.hud.banner(`${SITES[key].name} fateh!`, `+${reward} sona · aapka parcham lehra raha hai`);
    if (Object.keys(CAMPS).every((k) => this.captured.has(k))) {
      this.won = true;
      this.hud.victory(this.kills);
    }
    this.save();
  }

  get maxArmy() { return MAX_ARMY + this.kingdom.troops; }

  price(kind) { return Math.round(COSTS[kind] * (1 - this.kingdom.discount)); }

  recruit(kind) {
    const cost = this.price(kind);
    if (this.army().length >= this.maxArmy) return this.hud.message(`Fauj poori hai (${this.maxArmy})`);
    if (this.gold < cost) return this.hud.message('Sona kam hai. Lagaan ya jeet ka intezaar kijiye.');
    this.gold -= cost;
    const a = this.addSoldier(kind);
    this.reform();
    this.regroup(a);
    this.audio.play('coin');
    this.hud.message(`${LABELS[kind]} fauj mein shaamil`);
    this.save();
    return true;
  }

  // ---------------------------------------------------------------- the realm

  news(text) { this.hud.news(text); }

  plotAt(x, z) {
    for (const i of this.kingdom.freePlots()) {
      const p = plotPlace(i);
      if (Math.abs(x - p.x) < 5.5 && Math.abs(z - p.z) < 5.5) return i;
    }
    return -1;
  }

  // the king orders a building; without a plot it goes to the first free one
  order(type, plot) {
    const why = this.kingdom.refusal(type, this.gold);
    if (why) {
      this.hud.message(why);
      return false;
    }
    const free = this.kingdom.freePlots();
    const at = free.includes(plot) ? plot : free[0];
    this.gold -= BUILDINGS[type].cost;
    this.construction.add(this.kingdom.start(type, at));
    this.audio.play('wood', 0.8);
    this.audio.play('coin', 0.7, { delay: 0.2 });
    this.hud.message(`${BUILDINGS[type].label} ban raha hai`);
    this.talk.say('k_build', this.king, { chance: 0.8 });
    // the masons drop what they are doing
    for (const a of this.folk.list) if (a.kind === 'mason') a.folk.spot = null;
    this.save();
    return true;
  }

  setTax(level) {
    const was = this.kingdom.tax;
    if (level === was) return;
    this.kingdom.setTax(level);
    this.talk.say(level > was ? 'k_tax_up' : 'k_tax_down', this.king, { urgent: true });
    this.save();
  }

  petitionWho(id) { return PETITION[id].who; }

  // whoever brings the wish says it aloud
  speakWish(id, a) {
    const who = a || this.talk.speaker((o) => (PETITION[id].who === 'guard' ? o.soldier : o.folk)) || this.king;
    this.talk.wish(id, who);
  }

  decide(id, index) {
    const choice = PETITION[id].choices[index];
    const why = this.kingdom.blocked(choice, this.gold);
    if (why) {
      this.hud.message(why);
      return false;
    }
    const who = this.folk.list.find((a) => a.petition === id);
    if (!this.kingdom.decide(id, index, this.gold)) return false;
    this.gold = Math.max(0, this.gold + (choice.gold || 0));
    if (choice.build) this.order(choice.build);
    if (choice.soldier) this.enlist(choice.soldier);
    if (choice.heal) for (const a of [this.king, ...this.army()]) a.hp = a.maxHp;
    if (choice.fair) this.celebrate();
    const happy = choice.happy || 0;
    if (who) {
      who.petition = null;
      who.folk.spot = null;
      const sex = who.kind === 'woman' ? 'f' : 'm';
      if (happy > 2) who.anim.play('cheer', 1, true);
      this.talk.say(`${happy >= 0 ? 'c_thanks' : 'c_upset'}_${sex}`, who, { delay: 0.4, urgent: true });
    }
    this.hud.message(happy > 0 ? `Khushi +${happy}` : happy < 0 ? `Khushi −${-happy}` : 'Faisla ho gaya');
    this.save();
    return true;
  }

  enlist(kind) {
    if (this.army().length >= this.maxArmy) return;
    const a = this.addSoldier(kind);
    this.reform();
    this.regroup(a);
  }

  holdFair() {
    const why = this.kingdom.fairRefusal(this.gold);
    if (why) {
      this.hud.message(why);
      return false;
    }
    this.gold -= this.kingdom.holdFair(this.gold);
    this.celebrate();
    this.save();
    return true;
  }

  celebrate() {
    this.festival = 45;
    for (const a of this.folk.list) a.folk.spot = null;
    this.audio.sting('victory');
    this.audio.crowd('cheer', 0.8, SITES.village);
    this.hud.banner('Mela!', 'Devgarh mein jashn ho raha hai');
  }

  // a present from the king's own hand
  gift(a) {
    if (this.gold < 10 || a.folk.gift === this.kingdom.day) return;
    this.gold -= 10;
    a.folk.gift = this.kingdom.day;
    a.folk.mood = Math.min(30, a.folk.mood + 12);
    this.kingdom.happiness = Math.min(100, this.kingdom.happiness + 0.6);
    a.anim.play('cheer', 1, true);
    this.audio.play('coin', 0.8);
    this.talk.say(a.kind === 'woman' ? 'c_thanks_f' : 'c_thanks_m', a, { urgent: true });
  }

  // daybreak: the accounts are made up
  dawn() {
    const r = this.kingdom.newDay(this.army().length);
    this.gold = Math.max(0, this.gold + r.gold);
    this.hud.banner(`Din ${r.day}`, `Sona ${r.gold >= 0 ? '+' : '−'}${Math.abs(r.gold)} · Anaj ${r.food >= 0 ? '+' : '−'}${Math.abs(r.food)} · Khushi ${Math.round(this.kingdom.happiness)}`);
    this.audio.play('coin', 0.7, { delay: 0.6 });
    for (const e of r.events) {
      if (e.news) this.news(e.news);
      if (e.soldier) this.enlist(e.soldier);
    }
    if (r.arrived > 0) this.news(`${r.arrived} naye log Devgarh mein basne aaye`);
    if (r.arrived < 0) this.news(`${-r.arrived} log rajya chhod gaye`);
    if (this.kingdom.food <= 0) this.news('Kothaar khaali hain! Khet lagwayein');
    if (this.kingdom.happiness < 15) this.news('Praja baghawat par utar aayi hai!');
    if (r.wishes) this.news(`Darbar mein ${r.wishes} nayi fariyaad`);
    this.talk.say('c_dawn', this.talk.speaker(manly), { delay: 2.5 });
    this.save();
  }

  realm(dt) {
    const k = this.kingdom, king = this.king;
    const dark = night(k.hour);
    if (k.advance(dt)) this.dawn();
    if (!dark && night(k.hour)) this.talk.say('c_night', this.talk.speaker(manly));
    this.festival = Math.max(0, this.festival - dt);

    const finished = k.work(dt);
    this.hammerIn -= dt;
    for (const b of k.buildings) {
      if (b.done >= 1 && !finished.includes(b)) continue;
      this.construction.progress(b);
      if (b.done >= 1) continue;
      const p = plotPlace(b.plot);
      if (this.hammerIn <= 0 && Math.hypot(p.x - king.x, p.z - king.z) < 45) {
        this.hammerIn = rand(0.45, 0.9);
        this.audio.at(Math.random() < 0.6 ? 'wood' : 'blade', p, 0.35, { rate: rand(0.7, 0.9) });
        this.effects.dust(p.x + rand(-3, 3), this.terrain.ground(p.x, p.z), p.z + rand(-3, 3), 3, 0.8);
      }
    }
    for (const b of finished) {
      this.news(`${BUILDINGS[b.type].label} tayyar ho gaya`);
      this.audio.play('horn', 0.35);
      this.talk.say('c_built', this.talk.speaker((a) => a.kind === 'mason') || this.talk.speaker(manly), { delay: 1 });
      this.save();
    }
    this.towers(dt);

    // the first petitioner waits for the king to come home
    if ((this.wishIn -= dt) <= 0) {
      this.wishIn = 70;
      const home = Object.values(SITES).some((s) => s.team === 0 && Math.hypot(king.x - s.x, king.z - s.z) < s.r + 20);
      if (home && !this.danger && !k.pending.length && k.hear(1)) this.news('Ek fariyaadi aapse milna chahta hai (Darbar)');
    }
  }

  // archers on the watchtowers shoot at whoever comes near
  towers(dt) {
    if ((this.towerIn -= dt) > 0) return;
    this.towerIn = 1.3;
    for (const view of this.construction.views.values()) {
      if (view.b.type !== 'burj' || view.b.done < 1) continue;
      const foe = this.nearest(view.x, view.z, 38, 1);
      if (!foe || foe.rout) continue;
      const from = { x: view.x, y: view.y + view.height * 0.86, z: view.z };
      const owner = { ...from, team: 0, high: true, dead: true, stats: {}, type: { pierces: true }, look: { blood: 0 } };
      // lead a moving man, as the bowmen do
      const lead = (foe.body.speed * Math.hypot(foe.x - from.x, foe.z - from.z)) / 34;
      const to = { x: foe.x + Math.sin(foe.yaw) * lead, y: foe.y + (foe.mount ? 2 : 1.2), z: foe.z + Math.cos(foe.yaw) * lead };
      this.effects.shoot(from, to, 34, 0, 24, owner, 0.018);
      this.audio.at('bow', view, 0.6);
    }
  }

  canRecruit() {
    return ['fort', 'village'].some((k) => Math.hypot(this.king.x - SITES[k].x, this.king.z - SITES[k].z) < SITES[k].r + 8);
  }

  // ---------------------------------------------------------------- the king

  setWeapon(name) {
    this.weapon = name;
    const k = this.king;
    const w = WEAPONS[name];
    k.weapon = w;
    k.action = null;
    k.anim.setType(this.types[w.type]);
    k.type = this.types[w.type];
    if (k.mount) k.anim.play('ride_idle', 1, true);
  }

  toggleMount() {
    const k = this.king;
    if (k.dead) return;
    if (k.mount) {
      const h = k.mount;
      k.dismount();
      for (const side of [1.1, -1.1, 1.8, -1.8]) {
        const x = h.x + Math.cos(h.yaw) * side, z = h.z - Math.sin(h.yaw) * side;
        if (this.collision.fits(x, z, 0.35)) { k.x = x; k.z = z; break; }
      }
      h.speed = 0;
      return;
    }
    let best = null, bd = 3.4;
    for (const h of this.horses) {
      if (h.rider) continue;
      const d = Math.hypot(h.x - k.x, h.z - k.z);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) {
      k.x = best.x;
      k.z = best.z;
      k.action = null;
      k.mountOn(best);
      this.audio.at('neigh', best, 0.8);
      this.talk.say('k_mount', k, { chance: 0.6, delay: 0.9 });
      return;
    }
    const h = this.kingHorse;
    if (Math.hypot(h.x - k.x, h.z - k.z) > 55) {
      const p = this.freeSpot(k.x - Math.sin(k.yaw) * 22, k.z - Math.cos(k.yaw) * 22, 5);
      h.x = p.x;
      h.z = p.z;
    }
    h.called = true;
    this.audio.play('whistle');
    this.hud.message('Ghoda bulaya gaya');
  }

  updateHorses(dt) {
    for (let i = this.horses.length - 1; i >= 0; i--) {
      const h = this.horses[i];
      if (h.rider) continue;
      // loose horses wander off once nobody is near
      h.loose = (h.loose || 0) + dt;
      if (h !== this.kingHorse && h.loose > 60 && Math.hypot(h.x - this.king.x, h.z - this.king.z) > 45) {
        this.horses.splice(i, 1);
        continue;
      }
      if (h.called) {
        const d = Math.hypot(h.x - this.king.x, h.z - this.king.z);
        const driver = h.driver || (h.driver = { body: h, mount: h, losTimer: 0, stuckTime: 0, direct: true, path: null });
        if (d > 2.6) travel(this, driver, this.king.x, this.king.z, d > 8 ? 9 : 3, dt);
        else {
          h.called = false;
          h.speed = 0;
        }
      } else stop({ body: h }, dt);
      h.y = this.terrain.ground(h.x, h.z);
    }
  }

  // fast horses knock enemies down
  trample() {
    for (const a of this.actors) {
      const h = a.mount;
      if (!h || a.dead || h.speed < 6.2) continue;
      const fx = Math.sin(h.yaw), fz = Math.cos(h.yaw);
      this.hash.near(h.x + fx, h.z + fz, 1.4, (o) => {
        if (o.dead || o.mount || o.team === a.team || o.team === 2 || this.time - (o.trampled || -9) < 1.2) return;
        if (Math.hypot(o.x - h.x - fx, o.z - h.z - fz) > 1.15) return;
        o.trampled = this.time;
        damage(this, o, a === this.king ? 34 : 13, a);
        this.audio.at('fall', o, 0.9);
        this.effects.dust(o.x, o.y, o.z, 5, 0.9);
        if (!o.dead && (a === this.king || Math.random() < 0.55)) knockDown(this, o, a);
      });
    }
  }

  separate() {
    for (const a of this.actors) {
      if (a.dead || a.indoors) continue;
      const b = a.body;
      const ra = a.mount ? 0.75 : a.radius;
      // men with drawn swords need more room than men on the march
      const loose = a.press && !a.wall && !a.post;
      this.hash.near(a.x, a.z, ra + 0.8, (o) => {
        if (o === a || o.dead) return;
        const c = o.body;
        const min = (ra + (o.mount ? 0.75 : o.radius)) * (loose && !o.mount && o !== a.target ? 1.6 : 1);
        let dx = b.x - c.x, dz = b.z - c.z;
        let d = Math.hypot(dx, dz);
        if (d >= min) return;
        if (d < 0.001) { dx = rand(-1, 1); dz = rand(-1, 1); d = Math.hypot(dx, dz); }
        // the king and horses are heavy: others make way
        const w = a === this.king ? 0.1 : o === this.king ? 0.9 : a.mount && !o.mount ? 0.15 : 0.5;
        const push = ((min - d) / d) * w * 0.6;
        this.collision.move(b, dx * push, dz * push, 0.25);
      });
    }
  }

  // ---------------------------------------------------------------- frame

  update(dt) {
    this.time += dt;
    this.pathBudget = 2;
    const k = this.king;
    this.hash.rebuild(this.actors);
    if (k.body.speed > 1) this.formYaw = turnTowards(this.formYaw, k.body.yaw, 1.4 * dt);
    for (const camp of Object.values(this.camps)) if (camp.alert > 0) {
      camp.alert -= dt;
      if (this.nearest(camp.site.x, camp.site.z, camp.site.r + 40, 0)) camp.alert = Math.max(camp.alert, 4);
    }

    for (const a of this.actors) a.foes = a.hunters = 0;
    for (const a of this.actors) {
      if (a.dead || !a.target) continue;
      if (a.press) a.target.foes++;
      if (!a.stats.ranged && !a.mount) a.target.hunters++;
    }

    for (let i = this.actors.length - 1; i >= 0; i--) {
      const a = this.actors[i];
      if (a.rout && !a.dead && (this.time - a.routAt > 16 || dist(a, k) > 90) && dist(a, k) > 26) { this.actors.splice(i, 1); continue; }
      const awake = a.soldier || a === k || a.raid || (a.folk && this.raidCamp?.sack) || a.camp?.alert > 0 || (a.x - k.x) ** 2 + (a.z - k.z) ** 2 < 150 * 150;
      if (a.dead) {
        a.deadTime += dt;
        if (a.shove) {
          this.collision.move(a, a.shove.x * dt, a.shove.z * dt, 0.3);
          a.shove.x *= 1 - dt * 5;
          a.shove.z *= 1 - dt * 5;
          if (a.deadTime > 0.8) a.shove = null;
        }
        if (a.bleed && a.deadTime > 1.1) { a.compose(); a.neck(this.sphere.center); this.effects.pool((this.sphere.center.x + a.x) / 2, (this.sphere.center.z + a.z) / 2, a.bleed * 2); a.bleed = 0; }
        if (a !== k && a.deadTime > (this.gore ? 55 : 28)) this.actors.splice(i, 1);
        else {
          a.y = this.terrain.ground(a.x, a.z) - Math.max(0, a.deadTime - (this.gore ? 49 : 22)) * 0.12;
          a.animate(dt);
        }
        continue;
      }
      if (!awake || a.indoors) continue;
      updateActor(this, a, dt);
      a.sync();
    }
    this.folk.tick(dt);
    this.updateHorses(dt);
    this.warfare(dt);
    this.separate();
    this.trample();
    for (const h of this.horses) {
      h.y = this.terrain.ground(h.x, h.z);
      h.animate(dt);
    }
    for (const a of this.actors) {
      if (a.dead || a.indoors) continue;
      if (a.mount) a.sync();
      else a.y = this.terrain.ground(a.x, a.z);
      a.animate(dt);
    }

    this.effects.update(dt, (arrow) => this.arrowHit(arrow), (arrow) => this.audio.at('arrowdirt', arrow, 0.6));
    this.bleed(dt);
    k.compose();
    this.effects.follow(k, dt);
    this.economy(dt);
    this.realm(dt);
    this.raid(dt);
    if (k.dead && (this.respawnIn -= dt) <= 0) this.respawn();
  }

  // fresh wounds pump with the heartbeat, weaker each time
  bleed(dt) {
    for (const a of this.actors) {
      if (!a.dead && !a.stats.civil && a.hp < a.maxHp * 0.45 && a.body.speed > 0.5 && (a.drip = (a.drip || 0) - dt) <= 0) {
        a.drip = rand(0.2, 0.55);
        if (Math.hypot(a.x - this.king.x, a.z - this.king.z) < 30) this.effects.stain(a.x + rand(-0.2, 0.2), a.z + rand(-0.2, 0.2), rand(0.16, 0.36), Math.random() < 0.5 ? 2 : 3);
      }
      const w = a.wound;
      if (!w || (w.t -= dt) <= 0) { a.wound = null; continue; }
      if ((w.next -= dt) > 0 || Math.hypot(a.x - this.king.x, a.z - this.king.z) > 26) continue;
      w.next = 0.09 + 0.22 * (Math.sin(this.time * 7 + a.look.seed * 9) < 0 ? 1 : 0);
      const h = a.dead || a.down > 0 ? Math.max(0.18, w.h * clamp(w.t / 2.6 - 0.45, 0, 1)) : w.h;
      this.effects.spurt(a.x, a.y + h, a.z, -w.x * 0.6, -w.z * 0.6, clamp(w.t * 0.75, 0.35, 1.2));
    }
  }

  // battle plans, courage, volleys, voices and the king's surroundings
  warfare(dt) {
    const k = this.king;
    let men = 0;
    this.hash.near(k.x, k.z, 30, (a) => {
      if (a.dead || a.team === 2 || a.rout) return;
      if (a.action || a.press || this.time - (a.hurtAt || -9) < 2) men++;
    });
    const foe = this.nearest(k.x, k.z, 30, 1);
    this.danger = !!foe && (!foe.rout || dist(foe, k) < 8);
    this.battle += ((this.danger ? Math.min(1, men / 14) : 0) - this.battle) * Math.min(1, dt * 1.5);
    for (const camp of Object.values(this.camps)) campPlan(this, camp, dt);
    if (this.raidCamp) campPlan(this, this.raidCamp, dt);
    updateVolley(this, dt);
    this.chatter.update(dt);
    this.talk.update();
    // men in a fight stand ready; blood dries and wears off
    const home = this.canRecruit();
    for (const a of this.actors) {
      if (a.dead || a.stats.civil) continue;
      if (a !== k) a.fighting = !!(a.target && !a.target.dead) || (a.camp ? a.camp.alert > 0 : this.danger);
      if (!this.gore) a.look.blood = 0;
      else if (a.look.blood > 0) a.look.blood = Math.max(0, a.look.blood - dt * (home && !this.danger ? 0.05 : 0.0035));
    }
    // the sound of marching men and horses
    if ((this.stepTimer -= dt) > 0) return;
    this.stepTimer = rand(0.05, 0.11);
    for (let i = 0; i < 5; i++) {
      const a = this.actors[(Math.random() * this.actors.length) | 0];
      if (a === k || a.dead || a.body.speed < 1 || dist(a, k) > 26) continue;
      this.audio.at(a.mount ? 'hoof' : 'step', a, a.mount ? 0.5 : 0.32);
      break;
    }
  }

  // what the sound engine needs to know about this place
  surroundings(sites) {
    const k = this.king, near = (key, r) => clamp(1 - Math.hypot(k.x - sites[key].x, k.z - sites[key].z) / (sites[key].r + r), 0, 1);
    const boss = this.camps.jarl?.members.find((m) => m.stats.boss);
    return {
      fight: this.battle,
      boss: !!boss && !boss.dead && dist(boss, k) < 40 && this.camps.jarl.alert > 0,
      danger: !!this.nearest(k.x, k.z, 75, 1),
      village: Math.max(near('village', 25), near('fort', 5) * 0.6),
    };
  }

  arrowHit(arrow) {
    if (this.collision.wall(arrow.x, arrow.z) && arrow.y < this.terrain.height(arrow.x, arrow.z) + 2.2) {
      arrow.stuck = true;
      arrow.life = 20;
      this.audio.at('arrowdirt', arrow, 0.6);
      return false;
    }
    let hit = null;
    this.hash.near(arrow.x, arrow.z, 1.3, (a) => {
      if (hit || a.dead || a.team === arrow.team || a.team === 2) return;
      const top = a.y + (a.mount ? 2.7 : 1.9);
      if (arrow.y < a.y + 0.1 || arrow.y > top) return;
      if (Math.hypot(a.x - arrow.x, a.z - arrow.z) < (a.mount ? 0.85 : 0.45)) hit = a;
    });
    if (!hit) return false;
    damage(this, hit, arrow.damage * rand(0.85, 1.15), arrow.owner, { arrow: true });
    return true;
  }

  economy(dt) {
    // rest at home: wounds close
    const k = this.king;
    const calm = this.time - (k.hurtAt || -99) > 7;
    if (!k.dead && calm) k.hp = Math.min(k.maxHp, k.hp + (this.canRecruit() ? 30 : 7) * dt);
    const home = this.canRecruit();
    for (const a of this.actors) {
      if (a.soldier && !a.dead && this.time - (a.hurtAt || -99) > 7) a.hp = Math.min(a.maxHp, a.hp + (home ? 12 : 3) * dt);
    }
  }

  // a war party outside the camps: the opening attack, raids on the village, ambushes on the road
  warband({ from, spread = 8, goal, units, label, title, sub, reward, won, sack = false, line = false }) {
    const band = { key: 'raid', site: goal, alert: 0, members: [], raidCamp: true, label, reward, won, sack, line };
    for (const [kind, n] of Object.entries(units)) {
      for (let i = 0; i < n; i++) {
        const p = this.freeSpot(from.x, from.z, spread);
        const a = this.spawn(kind, 1, p.x, p.z, Math.atan2(goal.x - p.x, goal.z - p.z));
        a.camp = band;
        a.raid = goal;
        a.offset = { x: rand(-10, 10), z: rand(-10, 10) };
        a.cryFor = rand(0, 2);
        band.members.push(a);
      }
    }
    this.raidCamp = band;
    this.raidLoot = 0;
    this.audio.play('nhorn', 0.9);
    this.hud.banner(title, sub);
    if (this.kingdom.count('burj')) this.news('Burj se awaaz aayi: dushman dikh gaya!');
    return band;
  }

  raid(dt) {
    const band = this.raidCamp, k = this.king;
    if (band) {
      const alive = band.members.filter((m) => !m.dead && !m.rout);
      if (!alive.length) {
        this.raidCamp = null;
        this.ambushIn = rand(70, 120);
        this.gold += band.reward;
        this.hud.banner(band.won, `+${band.reward} sona inaam`);
        this.audio.crowd('cheer', 0.7);
        this.talk.soldier('s_win', { delay: 2 });
        for (const a of this.army()) if (!a.mount && !a.action && a.anim.has('cheer') && Math.random() < 0.6) a.anim.play('cheer', rand(0.9, 1.2), true);
        this.save();
      } else if (band.sack && alive.some((m) => Math.hypot(m.x - band.site.x, m.z - band.site.z) < 40)) {
        this.raidLoot += dt;
        if (this.raidLoot > 60) {
          this.raidLoot = 0;
          this.gold = Math.max(0, this.gold - 100);
          this.hud.message('Lutere gaon se 100 sona loot rahe hain!');
        }
      } else if (!band.sack && Math.hypot(alive[0].x - k.x, alive[0].z - k.z) > 170) {
        // nobody left to fight here: the party goes its own way
        for (const m of alive) this.actors.splice(this.actors.indexOf(m), 1);
        this.raidCamp = null;
      }
      return;
    }

    // a new reign begins with an attack on the castle road
    if (this.opening > 0) {
      if ((this.opening -= dt) > 0) return;
      const goal = { x: k.x, z: k.z, r: 20 };
      this.warband({
        from: { x: SITES.fort.x + 6, z: SITES.fort.z - 124 }, goal, line: true, units: { raider: 9, huscarl: 1, berserker: 2, hunter: 2 },
        label: 'Qila bachaiye', title: 'Viking hamla!', sub: 'Uttar ki sadak se lutere aa rahe hain', reward: 100, won: 'Pehli jeet!',
      });
      this.talk.soldier('s_spot', { urgent: true, delay: 1.4 });
      this.hud.hints([
        [4.5, '“Hamla!” dabakar poori fauj ko chhod dijiye'],
        [6, 'Bada laal button: talwar · lagataar teesra waar sabse bhaari'],
        [7, 'Dhaal theek waqt par uthaiye, dushman ladkhada jayega'],
      ]);
      return;
    }

    if (this.captured.size >= 1 && !this.captured.has('harbour') && (this.raidTimer -= dt) <= 0) {
      this.raidTimer = 330;
      this.warband({
        from: { x: SITES.harbour.x - 55, z: SITES.harbour.z + 4 }, goal: SITES.village, sack: true, units: { raider: 7, hunter: 2, berserker: 2 },
        label: 'Gaon bachaiye', title: 'Viking hamla!', sub: 'Lutere Devgarh gaon ki taraf badh rahe hain', reward: 120, won: 'Gaon bach gaya!',
      });
      this.talk.say('v_raid', this.talk.speaker((a) => a.kind === 'man' || a.kind === 'woman' || a.soldier), { urgent: true });
      return;
    }

    // the wilds are not safe either
    if (this.won || k.dead || this.danger || k.body.speed < 2) return;
    if ((this.ambushIn -= dt) > 0) return;
    this.ambushIn = 6;
    if (Object.values(SITES).some((s) => Math.hypot(k.x - s.x, k.z - s.z) < s.r + 62)) return;
    const yaw = k.body.yaw + (Math.random() < 0.5 ? 1 : -1) * rand(0.5, 1.1), d = rand(40, 50);
    const from = { x: k.x + Math.sin(yaw) * d, z: k.z + Math.cos(yaw) * d };
    if (this.terrain.height(from.x, from.z) < 1.5 || !this.collision.fits(from.x, from.z, 0.7)) return;
    const n = Math.min(this.captured.size, 3);
    this.warband({
      from, spread: 6, goal: { x: k.x, z: k.z, r: 20 }, units: { raider: 5 + n, berserker: 1 + n, hunter: 2, huscarl: n },
      label: 'Ghaat todiye', title: 'Ghaat lagi hai!', sub: 'Jungle se Viking toot pade', reward: 60 + n * 20, won: 'Ghaat naakaam!',
    }).alert = 25;
    this.audio.crowd('charge1', 0.7, from);
    this.talk.soldier('s_spot', { urgent: true, delay: 0.8 });
  }

  respawn() {
    const k = this.king;
    const home = SITES.fort;
    k.dead = false;
    Object.assign(k, { mode: 0, reel: 0, down: 0, dodge: 0, shove: null, bleed: 0 });
    k.look.blood = 0;
    k.deadTime = 0;
    k.hp = k.maxHp;
    k.stamina = 100;
    k.x = home.x;
    k.z = home.z - 20;
    k.yaw = this.formYaw = Math.PI;
    k.anim.play('idle', 1, true);
    this.gold = Math.floor(this.gold * 0.85);
    this.kingHorse.x = k.x + 2.5;
    this.kingHorse.z = k.z;
    this.command = 'follow';
    for (const a of this.army()) this.regroup(a);
    for (const camp of Object.values(this.camps)) { camp.alert = 0; camp.plan = null; }
    this.hud.revived();
  }

  // ---------------------------------------------------------------- drawing and saving

  render(camera, quality) {
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    for (const t of Object.values(this.types)) t.begin();
    const list = [];
    const add = (o, radius) => {
      const d = Math.hypot(o.x - camera.position.x, o.z - camera.position.z);
      if (d > quality.units || (d < 1.5 && o !== this.king && o !== this.king.mount)) return;      // never look through a man's chest
      this.sphere.center.set(o.x, o.y + 1.2, o.z);
      this.sphere.radius = d < 25 ? radius + 3 : radius;
      if (this.frustum.intersectsSphere(this.sphere)) list.push({ o, d });
    };
    for (const h of this.horses) {
      h.compose();
      add(h, 2.6);
    }
    for (const a of this.actors) if (!a.indoors) add(a, 1.8);
    list.sort((a, b) => a.d - b.d);
    let near = 0, mid = 0;
    this.contact.begin(quality.shadows > 0);
    for (const { o, d } of list) {
      // nearest first: full model, then a lighter one, then the distant one
      let level = 2;
      if (o === this.king || o === this.king.mount || (near < quality.detailed && d < quality.detailRange)) {
        level = 0;
        near++;
      } else if (mid < quality.mid && d < quality.midRange) {
        level = 1;
        mid++;
      }
      if (o.rider === undefined) o.compose();
      o.type.push(o.matrix, o.anim.pose, level, o.tint, o.look, o.mode || 0);
      if (o.rider !== undefined) this.contact.add(o.x, o.z, o.yaw, 1.3, 2.9, d);
      else if (!o.mount) this.contact.add(o.x, o.z, o.yaw, o.dead ? 1.7 : 1.15, o.dead ? 2.0 : 1.15, d);
    }
    this.contact.end();
    for (const h of this.effects.heads) h.type.push(h.matrix, h.pose, 0, h.tint, h.look, 2);
    for (const t of Object.values(this.types)) t.end();
  }

  snapshot() {
    const army = {};
    for (const a of this.army()) army[a.kind] = (army[a.kind] || 0) + 1;
    return {
      said: [...this.talk.used], forge: this.forge,
      gold: this.gold, kills: this.kills, won: this.won, weapon: this.weapon,
      captured: [...this.captured], army, kingdom: this.kingdom.snapshot(), x: +this.king.x.toFixed(1), z: +this.king.z.toFixed(1),
    };
  }

  save() {
    try { localStorage.setItem('iron-crown-save', JSON.stringify(this.snapshot())); } catch { /* storage unavailable */ }
  }
}

export function loadSave() {
  try { return JSON.parse(localStorage.getItem('iron-crown-save')); } catch { return null; }
}

export { KINDS };
