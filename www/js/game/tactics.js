// Group behaviour: battle plans of the northmen, their courage, volleys, the flanking ride and who shouts when.
import { rand } from '../core/math.js';

const RANK = { huscarl: 0, raider: 1, jarl: 2, berserker: 3, norse_rider: 4, hunter: 5 };

// ---------------------------------------------------------------- northmen

// the alarm is raised: men run together into a shield wall across the king's path
export function muster(game, camp) {
  const k = game.king, men = camp.members.filter((m) => !m.dead && !m.rout);
  if (camp.plan || (camp.raidCamp && !camp.line) || men.length < 5) return;
  const c = men.reduce((s, m) => ({ x: s.x + m.x / men.length, z: s.z + m.z / men.length }), { x: 0, z: 0 });
  const yaw = Math.atan2(k.x - c.x, k.z - c.z), fx = Math.sin(yaw), fz = Math.cos(yaw);
  const gap = Math.hypot(k.x - c.x, k.z - c.z);
  const ahead = Math.min(9, gap * 0.35);
  camp.plan = { phase: 'form', t: 0, limit: rand(6.5, 9.5), yaw, start: men.length };
  const post = (a, side, back) => {
    const x = c.x + fx * (ahead - back) - fz * side, z = c.z + fz * (ahead - back) + fx * side;
    a.post = game.collision.fits(x, z, 0.35) ? { x, z } : null;
  };
  const line = men.filter((m) => m.kind === 'huscarl' || m.kind === 'raider').sort((a, b) => RANK[a.kind] - RANK[b.kind]);
  const width = Math.min(12, Math.ceil(line.length / (line.length > 9 ? 2 : 1)));
  line.forEach((a, i) => post(a, ((i % width) - (width - 1) / 2) * 0.95, Math.floor(i / width) * 1.1));
  const row = (list, step, back) => list.forEach((a, i) => post(a, (i - (list.length - 1) / 2) * step, back));
  row(men.filter((m) => m.kind === 'hunter'), 2.1, 5);
  row(men.filter((m) => m.kind === 'berserker'), 2.6, 3);
  row(men.filter((m) => m.stats.boss), 1, 2.4);
  men.filter((m) => m.kind === 'norse_rider').forEach((a, i) => post(a, (i % 2 ? 1 : -1) * (12 + i), 2));
  for (const a of men) a.taunt = 0;
}

export function campPlan(game, camp, dt) {
  const p = camp.plan;
  if (!p) return;
  const men = camp.members.filter((m) => !m.dead && !m.rout);
  if (camp.alert <= 0) {                               // everybody calmed down again
    camp.plan = null;
    for (const m of men) m.post = null;
    return;
  }
  if (p.phase !== 'form') return;
  p.t += dt;
  // bang the shields, dare them to come
  if (p.t > 2.2 && (p.shout = (p.shout ?? 0) - dt) < 0) {
    p.shout = rand(0.5, 1.4);
    const a = men[(Math.random() * men.length) | 0];
    if (a && !a.action && !a.mount && a.post && Math.hypot(a.x - a.post.x, a.z - a.post.z) < 1.5) {
      a.taunt = 1.5;
      a.cryFor = 1.3;
      if (a.anim.has('cheer') && Math.random() < 0.6) a.anim.play('cheer', 1.1, true);
      game.audio.at(Math.random() < 0.5 ? 'wood' : 'drum', a, 0.8);
      game.talk.say('n_cry', a, { chance: 0.6, every: 2.5 });
    }
  }
  // wild men do not wait for orders
  for (const m of men) if (m.kind === 'berserker' && p.t > 3 && m.post && Math.random() < dt * 0.35) { m.post = null; m.cryFor = 1.5; game.audio.at('scream', m, 0.8, { rate: m.voice }); }
  const near = men.some((m) => m.post && game.nearest(m.x, m.z, 6, 0));
  if (p.t > p.limit || near || men.length < p.start - 2) {
    p.phase = 'charge';
    for (const m of men) { m.post = null; m.think = rand(0, 0.5); m.cryFor = rand(0.8, 2.2); }
    game.audio.crowd('charge1', 0.8, men[0]);
    game.audio.at('nhorn', men[0], 0.9);
    game.talk.say('n_cry', men[(Math.random() * men.length) | 0], { delay: 0.8 });
  }
}

// losses and a dead leader break the rest
export function morale(game, camp) {
  const all = camp.members.length, men = camp.members.filter((m) => !m.dead && !m.rout);
  if (!men.length || camp.broken) return;
  const leader = camp.members.find((m) => m.stats.boss);
  if (leader && !leader.dead) return;
  const lost = 1 - men.length / all;
  if (lost < (leader ? 0.45 : 0.68)) return;
  camp.broken = true;
  let first = null;
  for (const m of men) {
    if (m.kind === 'berserker' || Math.random() < 0.35) continue;
    m.rout = true;
    m.routAt = game.time;
    m.action = null;
    m.target = null;
    m.think = rand(0, 0.5);
    m.press = false;
    m.post = null;
    first ||= m;
  }
  if (!first) return;
  game.hud.message('Dushman ki himmat toot gayi! Bhaag rahe hain');
  game.talk.say('n_flee', first, { urgent: true });
  game.talk.soldier('s_rout', { delay: 2.4 });
}

// the Jarl calls his house guard when half his men lie dead
export function reserves(game, camp) {
  if (camp.key !== 'jarl' || camp.reserves) return;
  const boss = camp.members.find((m) => m.stats.boss);
  if (!boss || boss.dead || (camp.members.filter((m) => m.dead).length < camp.members.length * 0.45 && boss.hp > boss.maxHp * 0.6)) return;
  camp.reserves = true;
  for (let i = 0; i < 7; i++) {
    const p = game.freeSpot(camp.site.x, camp.site.z - 14, 9);
    const a = game.spawn(i % 3 === 2 ? 'berserker' : 'huscarl', 1, p.x, p.z);
    a.camp = camp;
    a.cryFor = 2;
    camp.members.push(a);
  }
  game.audio.at('nhorn', boss, 1.2);
  game.audio.crowd('charge1', 0.8, boss);
  game.hud.banner('Jarl ke angrakshak!', 'Gadh ke andar se aur Viking nikal aaye');
}

// ---------------------------------------------------------------- the king's orders

export function orderVolley(game) {
  const men = game.army().filter((a) => a.stats.ranged);
  if (!men.length) return game.hud.message('Aapke paas teerandaaz nahi hain');
  if (game.volley || game.time < (game.volleyReady || 0)) return game.hud.message('Teerandaaz teer chadha rahe hain…');
  const k = game.king;
  // the thickest crowd of enemies within bowshot
  let best = null, score = 0;
  for (const a of game.actors) {
    if (a.team !== 1 || a.dead || a.rout) continue;
    const d = Math.hypot(a.x - k.x, a.z - k.z);
    if (d > 62) continue;
    let n = 1 - d / 200;
    game.hash.near(a.x, a.z, 6, (o) => { if (o.team === 1) n++; else if (o.team === 0) n -= 1.5; });
    if (n > score) { score = n; best = a; }
  }
  if (!best) return game.hud.message('Teer ki pahunch mein koi dushman nahi');
  game.volley = { x: best.x, z: best.z, target: best, loose: game.time, rounds: 3, next: 1.3 };
  for (const a of men) { a.lag = rand(0, 0.3); a.action = null; a.loosed = 0; }
  game.audio.play('horn', 0.45);
  game.talk.say('k_volley', k, { urgent: true });
  game.hud.message('Teeron ki baarish!');
}

export function updateVolley(game, dt) {
  const v = game.volley;
  if (!v) return;
  if (!v.target.dead) { v.x = v.target.x; v.z = v.target.z; }
  v.next -= dt;
  if (v.next > 0) return;
  v.rounds--;
  v.next = 1.65;
  v.loose = game.time;
  if (v.rounds <= 0) { game.volley = null; game.volleyReady = game.time + 9; }
}

export function orderFlank(game) {
  const men = game.army().filter((a) => a.mount && !a.stats.ranged);
  if (!men.length) return game.hud.message('Aapke paas ghudsawar nahi hain');
  const k = game.king;
  const foe = game.nearest(k.x, k.z, 70, 1);
  if (!foe) return game.hud.message('Aas-paas koi dushman nahi');
  // centre of the enemy near the chosen man, then two wide arcs round it
  let x = 0, z = 0, n = 0;
  game.hash.near(foe.x, foe.z, 14, (o) => { if (o.team === 1) { x += o.x; z += o.z; n++; } });
  x /= n;
  z /= n;
  const yaw = Math.atan2(x - k.x, z - k.z), fx = Math.sin(yaw), fz = Math.cos(yaw);
  men.forEach((a, i) => {
    const s = i % 2 ? 1 : -1, w = 20 + (i >> 1) * 2;
    const at = (side, ahead) => ({ x: x + fx * ahead - fz * side * s, z: z + fz * ahead + fx * side * s });
    const points = [at(w, -10), at(w, 8), at(w * 0.4, 20), at(-2 + i, 0), at(-6, -14)].filter((p) => !game.collision.blocked(p.x, p.z));
    a.sweep = { points, time: 13 };
    a.path = null;
    a.action = null;
  });
  game.audio.play('horn', 0.45);
  game.audio.at('neigh', men[0], 1);
  game.talk.say('k_flank', k, { urgent: true });
  game.hud.message('Ghudsawar peeche se gher rahe hain');
}

// ---------------------------------------------------------------- voices of the army

export class Chatter {
  constructor(game) {
    this.game = game;
    this.timer = 0;
    this.calm = 0;
    this.sawEnemy = false;
  }

  update(dt) {
    const g = this.game, k = g.king;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.7;
    const t = g.talk;
    const foe = g.nearest(k.x, k.z, 42, 1);
    if (foe) {
      if (!this.sawEnemy) t.soldier('s_spot', { every: 25 });
      this.sawEnemy = true;
      this.calm = 0;
      const boss = foe.stats.boss ? foe : g.camps.jarl?.members.find((m) => m.stats.boss && !m.dead && Math.hypot(m.x - k.x, m.z - k.z) < 30);
      if (boss) t.say('j_boss', boss, { every: 9 });
      if (g.battle > 0.25) {
        if (Math.random() < 0.6) t.soldier('s_cry', { every: 3.4 });
        else t.say('n_cry', t.speaker((a) => a.team === 1 && !a.rout), { every: 4.5 });
        // wordless roars never run out
        const a = t.speaker((o) => o.team !== 2 && o !== k && (o.press || o.camp?.plan));
        if (a && Math.random() < 0.5) { a.cryFor = 0.8; g.audio.at('pain', a, 0.55, { rate: a.voice * 0.92 }); }
      }
      if (k.hp < k.maxHp * 0.3 && !k.dead) { if (!t.soldier('s_king', { every: 20 })) t.say('k_hurt', k, { every: 14 }); }
      return;
    }
    this.sawEnemy = false;
    this.calm += 0.7;
    if (this.calm > 9 && !k.dead) {
      if (t.soldier('s_march', { every: rand(17, 34) })) return;
      const villager = t.speaker((a) => (a.kind === 'man' || a.kind === 'woman') && Math.hypot(a.x - k.x, a.z - k.z) < 9);
      if (villager) t.say(villager.kind === 'man' ? 'v_man' : 'v_woman', villager, { every: 14 });
    }
  }
}
