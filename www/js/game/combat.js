// Attacks, parries, wounds, staggering, beheading and death.
import { angleDiff, rand, clamp } from '../core/math.js';

export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const bearing = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);

const PARRY = 0.24;              // seconds after raising the shield in which a blow is turned completely

// every weapon has several recorded blows; the same one never comes twice in a row
function chooseClip(a, want) {
  const pre = a.mount ? 'ride_attack' : 'attack';
  const names = a.type.attacks[pre];
  if (!names.length) return null;
  if (want !== undefined) return names[want % names.length];
  let n = names[(Math.random() * names.length) | 0];
  if (n === a.lastBlow && names.length > 1) n = names[(names.indexOf(n) + 1 + ((Math.random() * (names.length - 1)) | 0)) % names.length];
  return n;
}

// heavy: slower wind-up, more damage, knocks shields aside
export function startAttack(game, a, { clip, heavy = false, tempo = 1 } = {}) {
  if (a.action || a.dead || a.helpless) return false;
  const name = chooseClip(a, clip);
  if (!name) return false;
  const stats = a.weapon || a.stats;
  const info = a.type.clips[name];
  const dur = stats.swing * tempo * (heavy ? 1.22 : 1) * (a === game.king ? 1 : rand(0.9, 1.14));
  a.lastBlow = name;
  a.action = { t: 0, dur, hit: false, at: dur * (stats.ranged ? 0.68 : info.hit || 0.46), ranged: !!stats.ranged, heavy, cut: info.cut || [0, 0, 1], whoosh: false };
  a.anim.play(name, info.dur / dur, true, 0.12);
  a.blocking = false;
  return true;
}

export function updateAction(game, a, dt) {
  const act = a.action;
  if (!act) return;
  act.t += dt;
  if (!act.whoosh && !act.ranged && act.t > act.at - 0.16) {
    act.whoosh = true;
    game.audio.at(act.heavy || a.stats.boss ? 'heavy' : 'swing', a, a === game.king ? 0.5 : 0.32, { rate: a.voice });
  }
  if (!act.hit && act.t >= act.at) {
    act.hit = true;
    if (act.ranged) release(game, a);
    else strike(game, a);
  }
  if (act.t >= act.dur) a.action = null;
}

function release(game, a) {
  const stats = a.weapon || a.stats;
  const t = a.target && !a.target.dead ? a.target : null;
  const volley = a.volley;
  const yaw = a.yaw;
  const from = { x: a.x + Math.sin(yaw) * 0.5, y: a.y + (a.mount ? 2.4 : 1.55), z: a.z + Math.cos(yaw) * 0.5 };
  let to;
  const speed = 34;
  if (volley) to = { x: volley.x + rand(-4.5, 4.5), y: game.terrain.ground(volley.x, volley.z) + 0.8, z: volley.z + rand(-4.5, 4.5) };
  else if (t) {
    const flight = dist(a, t) / speed;
    const v = t.body.speed;
    to = { x: t.x + Math.sin(t.yaw) * v * flight, y: t.y + (t.mount ? 2.0 : 1.2), z: t.z + Math.cos(t.yaw) * v * flight };
  } else to = { x: from.x + Math.sin(yaw) * 30, y: from.y - 0.5, z: from.z + Math.cos(yaw) * 30 };
  game.effects.shoot(from, to, speed, a.team, stats.dmg * (a.power || 1), a, a === game.king ? 0.008 : volley ? 0.01 : 0.03, !!volley && dist(a, volley) > 16);
  game.audio.at('bow', a, 0.7);
}

function strike(game, a) {
  const stats = a.weapon || a.stats;
  const act = a.action;
  const isKing = a === game.king;
  const reach = stats.range + (a.mount ? 1.0 : 0) + 0.35;
  const arc = isKing ? (a.mount ? 2.2 : 1.25) : 0.95;
  const victims = [];
  game.hash.near(a.x, a.z, reach + 0.6, (o) => {
    // a townsman is only ever struck by the man who picked him out
    if (o.team === a.team || o.dead || (o.stats.civil && (o !== a.target || isKing))) return;
    const d = dist(a, o) - (o.mount ? 0.6 : 0);
    if (d > reach || (d > 0.8 && Math.abs(angleDiff(a.yaw, bearing(a, o))) > arc)) return;
    victims.push({ o, d: o === a.target ? -1 : d });
  });
  victims.sort((p, q) => p.d - q.d);
  const max = isKing ? (stats.cleave || 3) + (act.heavy ? 1 : 0) : a.stats.boss ? 3 : 1;
  for (const { o } of victims.slice(0, max)) {
    let dmg = stats.dmg * rand(0.85, 1.15) * (a.power || 1) * (act.heavy ? 1.75 : 1);
    if (stats.antiHorse && o.mount) dmg *= stats.antiHorse;
    if (a.riposte > game.time) dmg *= 2;
    damage(game, o, dmg, a, { heavy: act.heavy, breaks: stats.breaks, cut: act.cut });
    if (!a.action) return;                     // the blow was turned aside
  }
  if (isKing && victims.length) game.impact(act.heavy ? 0.09 : 0.045, act.heavy ? 0.5 : 0.22);
}

// throw a man off balance: he reels away from the blow and cannot act
export function stagger(game, v, from, time, push = 0.4) {
  if (v.dead || v.mount || v.stats.civil) return;
  if (v.stats.boss) { time *= 0.35; push *= 0.3; }
  const dx = v.x - from.x, dz = v.z - from.z, d = Math.hypot(dx, dz) || 1;
  if (v !== game.king || time > 0.3) v.action = null;
  v.reel = Math.max(v.reel, time);
  v.shove = { x: (dx / d) * push * 5, z: (dz / d) * push * 5 };
  v.lean = { x: dx / d, z: dz / d, k: Math.min(1, 0.45 + push) };
  if (v.anim.has('death1') && time > 0.25) v.anim.play(Math.random() < 0.5 ? 'death1' : 'death2', rand(0.85, 1.45), true, rand(0.05, 0.13));
}

// flat on the ground, then back up again
export function knockDown(game, v, from) {
  if (v.dead || v.mount || v.stats.boss || v.stats.civil || v.down > 0) return;
  stagger(game, v, from, 0.1, 0.9);
  v.reel = 0;
  v.down = rand(1.9, 2.8);
  v.anim.play('death1', 1.35, true, 0.08);
  game.audio.at('fall', v, 0.7, { delay: 0.45 });
}

export function damage(game, v, amount, from, { breaks = false, heavy = false, arrow = false, cut = null } = {}) {
  if (v.dead) return;
  const king = game.king, near = v === king || from === king;
  if (v === king && king.dodge > 0) return;
  // a shield held in front is no use against an arrow from a tower overhead
  const facing = from && !from.high && Math.abs(angleDiff(v.yaw, bearing(v, from))) < 1.35;
  const free = !v.action && !(v.reel > 0) && !(v.down > 0);
  const guarded = v.blocking && facing;
  const chance = (v.stats.block || 0) * (v.wall ? 2.4 : 1) * (v.target === from || arrow ? 1 : 0.4);
  const caught = !v.blocking && facing && free && Math.random() < chance;
  const h = v.y + (v.mount ? 2.0 : rand(0.95, 1.45));
  const dx = from ? from.x - v.x : 0, dz = from ? from.z - v.z : 0, d = Math.hypot(dx, dz) || 1;
  const ax = -dx / d, az = -dz / d;                                   // the way the blow travels
  const { effects, audio } = game;

  // steel meets steel: both strike at once and the blades lock
  if (!arrow && !guarded && facing && v.action && !v.action.ranged && !v.mount && !heavy && Math.random() < (v === king ? 0.25 : 0.33)) {
    audio.at('clash', v, near ? 1.1 : 0.9);
    audio.at('blade', v, 0.6, { delay: 0.05 });
    effects.sparks(v.x - ax * 0.55, h, v.z - az * 0.55, 16);
    v.lean = { x: ax, z: az, k: 0.3 };
    if (from) from.lean = { x: -ax, z: -az, k: 0.3 };
    if (near) game.impact(0.03, 0.25);
    v.hurtAt = game.time;
    if (v.team === 1) game.alert(v, from);
    return;
  }

  if (guarded || caught) {
    const wood = (v.type.shield || arrow) && Math.random() < 0.5;
    const x = v.x - ax * 0.5, z = v.z - az * 0.5;
    audio.at(arrow ? 'arrowhit' : wood ? 'wood' : 'clash', v, near ? 1 : 0.75);
    if (wood) effects.splinters(x, h, z, heavy ? 12 : 5);
    if (!arrow) effects.sparks(x, h, z, wood ? 5 : 13);
    v.guard = Math.max(v.guard, 0.35);
    if (v === king && king.blocking && !arrow && game.time - king.raised < PARRY) {
      // perfect parry: the attacker is wide open
      stagger(game, from, v, 1.1, 0.5);
      king.riposte = game.time + 1.6;
      effects.sparks(x, h, z, 26);
      audio.at('clash', v, 1.1, { rate: 0.8 });
      game.impact(0.12, 0.35);
      game.hud.flash('Kaat! Ab palat ke maaro');
      return;
    }
    const through = breaks || heavy;
    amount *= through ? 0.45 : guarded ? 0.06 : 0.12;
    if (v === king) v.stamina = clamp(v.stamina - (heavy ? 22 : 8), 0, 100);
    if (heavy && !arrow) stagger(game, v, from, 0.4, 0.35);
    else {
      v.lean = { x: ax, z: az, k: 0.35 };
      if (!arrow && from && !from.stats.boss && Math.random() < 0.3) stagger(game, from, v, 0.28, 0.18);
      else if (caught && !v.stats.ranged) v.cooldown = Math.min(v.cooldown, rand(0.05, 0.35));      // strike back
    }
    if (amount < 1.5) { v.hurtAt = game.time; if (v.team === 1) game.alert(v, from); return; }
  }

  const armor = v.stats.armor || 0;
  amount *= 1 - armor;
  v.hp -= amount;
  v.hurtBy = from;
  v.hurtAt = game.time;
  const deadly = v.hp <= 0;
  const open = !(guarded || caught);
  if (open) {
    const force = clamp(amount / 26, 0.35, 1.7) * (deadly ? 1.5 : 1);
    effects.blood(v.x, h, v.z, ax, az, force);
    if (!arrow) effects.fling(v.x - ax * 0.2, h, v.z - az * 0.2, ax, az, cut && cut[0] < 0 ? -1 : 1, force);
    // what went through him lands on the ground behind
    for (let i = deadly ? 4 : Math.random() < 0.6 ? 1 : 0; i > 0; i--) {
      const r = rand(0.5, deadly ? 2.4 : 1.5), w = rand(-0.55, 0.55);
      effects.stain(v.x + (ax - az * w) * r, v.z + (az + ax * w) * r, rand(0.5, deadly ? 1.5 : 0.95), Math.random() < 0.6 ? 2 : 3, Math.atan2(-az, ax), rand(0.75, 1));
    }
    v.wound = { x: ax, z: az, h: h - v.y, t: deadly ? 2.6 : 1.1, next: 0 };
    v.look.blood = Math.min(1, v.look.blood + 0.12 + amount / v.maxHp * 0.9);
    if (from && !arrow) from.look.blood = Math.min(from === king ? 0.75 : 1, from.look.blood + 0.07);
    audio.at(arrow ? 'arrowhit' : from?.type.pierces ? 'thrust' : 'cut', v, near ? 1 : 0.8);
    if (!arrow) audio.at(armor > 0.15 && Math.random() < 0.55 ? 'blade' : 'gore', v, near ? 0.7 : 0.45);
    v.anim.pose.flash = 0.3;
    if (!deadly) {
      audio.at('pain', v, Math.random() < 0.55 || near ? 0.8 : 0, { rate: v.voice });
      v.cryFor = Math.max(v.cryFor, 0.5);
      if (heavy && !v.mount && Math.random() < 0.55) knockDown(game, v, from);
      else if (heavy || from === king || Math.random() < 0.26) stagger(game, v, from || v, heavy ? 0.6 : 0.36, heavy ? 0.7 : 0.35);
      else v.lean = { x: ax, z: az, k: 0.5 };
    }
  }
  if (v.team === 1) game.alert(v, from);
  if (v === king) { game.hud.hurt(amount / v.maxHp); game.impact(0, clamp(amount / 40, 0.2, 0.7)); }
  if (near && open && !arrow && game.gore && dist(v, king) < 3.4) game.hud.splatter(deadly ? 3 : 1);
  if (deadly) kill(game, v, from, { heavy, arrow, ax, az });
  else game.wounded(v, from);
}

export function kill(game, a, from, { heavy = false, arrow = false, ax = 0, az = 1 } = {}) {
  const { effects, audio } = game;
  a.hp = 0;
  a.dead = true;
  a.action = null;
  a.blocking = false;
  a.target = null;
  a.reel = 0;
  a.shove = { x: ax * (heavy ? 4 : 1.8), z: az * (heavy ? 4 : 1.8) };
  a.anim.pose.flash = 0;
  if (a.mount) {
    const h = a.mount;
    a.dismount();
    const side = rand(0, 1) < 0.5 ? 1 : -1;
    a.x = h.x + Math.cos(h.yaw) * 1.1 * side;
    a.z = h.z - Math.sin(h.yaw) * 1.1 * side;
    h.speed = 0;
    h.bolt = rand(3, 6);
    audio.at('neigh', h, 0.8);
  }
  const names = ['death1', 'death2'].filter((n) => a.anim.has(n));
  if (names.length && !(a.down > 0)) a.anim.play(names[(Math.random() * names.length) | 0], rand(0.95, 1.25), true, 0.1);
  a.down = 0;
  a.look.blood = Math.max(a.look.blood, rand(0.62, 0.95));
  if (!a.stats.civil) {
    const blade = !arrow && from && !from.type.pierces;
    const clean = game.gore && blade && a !== game.king && !a.stats.boss && Math.random() < (from === game.king ? (heavy ? 0.6 : 0.3) : from.stats.boss ? 0.4 : 0.14);
    if (clean) {
      a.mode = 1;
      a.cryFor = 0;
      effects.behead(a, ax, az);
      audio.at('splat', a, 1.1);
      audio.at('snap', a, 0.9);
      if (from === game.king) game.finisher();
    } else {
      audio.at('scream', a, from === game.king ? 1.05 : 0.9, { rate: a.voice });
      a.cryFor = 1.4;
    }
    audio.at('fall', a, 0.8, { delay: 0.55 });
    a.bleed = rand(0.7, 1.1);                  // the pool starts where he comes to rest
  }
  game.onKill(a, from);
}
