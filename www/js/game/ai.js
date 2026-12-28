// Behaviour of one fighter: travelling (with path finding), duelling, riding down, holding a line, running for his life.
// Group decisions (battle plans, morale, volleys) live in tactics.js.
import { rand, turnTowards, angleDiff, clamp } from '../core/math.js';
import { startAttack, updateAction, dist, bearing } from './combat.js';

// steer a body (foot or mounted) toward a point at a wanted speed
export function steer(game, a, tx, tz, want, dt) {
  const b = a.body;
  const dx = tx - b.x, dz = tz - b.z;
  const d = Math.hypot(dx, dz);
  b.speed += clamp(want - b.speed, -12 * dt, (a.mount ? 5 : 9) * dt);
  if (d < 0.05) {
    b.speed = 0;
    return;
  }
  const yaw = Math.atan2(dx, dz);
  b.yaw = turnTowards(b.yaw, yaw, (a.mount ? 3.4 : 8) * dt);
  const step = Math.min(b.speed * dt, d);
  let mx = (dx / d) * step, mz = (dz / d) * step;
  if (a.mount) {
    const ahead = Math.max(0.15, Math.cos(angleDiff(b.yaw, yaw)));
    mx = Math.sin(b.yaw) * step * ahead;
    mz = Math.cos(b.yaw) * step * ahead;
  }
  const moved = game.collision.move(b, mx, mz, a.mount ? 0.5 : 0.3);
  a.stuckTime = step > 0.01 && moved < step * 0.35 ? a.stuckTime + dt : Math.max(0, a.stuckTime - dt);
}

export function stop(a, dt) {
  const b = a.body;
  b.speed = Math.max(0, b.speed - 14 * dt);
}

export function face(a, yaw, dt) {
  const b = a.body;
  b.yaw = turnTowards(b.yaw, yaw, (a.mount ? 2.6 : 7) * dt);
}

export function travel(game, a, gx, gz, speed, dt) {
  const b = a.body;
  a.losTimer -= dt;
  if (a.losTimer <= 0) {
    a.losTimer = 0.3 + rand(0, 0.2);
    a.direct = game.collision.clear(b.x, b.z, gx, gz, 0.4);
  }
  if (a.stuckTime > 0.7) {
    a.direct = false;
    a.path = null;
    a.losTimer = 1.5;
    a.stuckTime = 0;
  }
  let tx = gx, tz = gz;
  if (a.direct) a.path = null;
  else {
    if (!a.path || !a.path.length || Math.hypot(a.pathGoal.x - gx, a.pathGoal.z - gz) > 8) {
      const path = game.findPath(b.x, b.z, gx, gz);
      if (path) {
        a.path = path;
        a.pathGoal = { x: gx, z: gz };
      }
    }
    if (a.path && a.path.length) {
      if (a.path.length > 1 && Math.hypot(a.path[0][0] - b.x, a.path[0][1] - b.z) < (a.mount ? 2.4 : 1.3)) a.path.shift();
      [tx, tz] = a.path[0];
    }
  }
  steer(game, a, tx, tz, speed, dt);
}

// move in any direction while keeping the eyes on somebody
export function strafe(game, a, dx, dz, speed, dt, look) {
  const d = Math.hypot(dx, dz) || 1;
  a.speed += clamp(speed - a.speed, -14 * dt, 10 * dt);
  const moved = game.collision.move(a, (dx / d) * a.speed * dt, (dz / d) * a.speed * dt, 0.3);
  face(a, look, dt);
  a.backing = (dx / d) * Math.sin(a.yaw) + (dz / d) * Math.cos(a.yaw) < -0.25;
  a.strafing = true;
  return moved > a.speed * dt * 0.3;
}

// how many may press one man at a time; the others wait, circle and feint
// which way there is more room to fight: away from everyone near except the opponent
function elbowRoom(game, a, t, r) {
  let x = 0, z = 0;
  game.hash.near(a.x, a.z, r, (o) => {
    if (o === a || o === t || o.dead) return;
    const ex = a.x - o.x, ez = a.z - o.z, e = Math.hypot(ex, ez);
    if (e > 0.01 && e < r) { const k = (r - e) / (r * e); x += ex * k; z += ez * k; }
  });
  return [x, z, Math.hypot(x, z)];
}

const crowdLimit = (game, t) => (t === game.king ? 3 : t.stats.boss ? 5 : t.mount ? 3 : 2);

function shootAt(game, a, t, dt) {
  const stats = a.stats, b = a.body, d = dist(b, t);
  if (d < 5 && !a.mount) {
    // cornered archer draws back while he can
    if (a.cooldown > 0.5 && strafe(game, a, b.x - t.x, b.z - t.z, stats.walk * 1.7, dt, bearing(a, t))) return;
  } else if (d > stats.range || !game.collision.clear(b.x, b.z, t.x, t.z, 0.1)) return travel(game, a, t.x, t.z, stats.run, dt);
  stop(a, dt);
  face(a, bearing(a, t), dt);
  if (a.cooldown <= 0 && Math.abs(angleDiff(b.yaw, bearing(a, t))) < 0.25 && startAttack(game, a)) a.cooldown = stats.cd * rand(0.7, 1.7) + stats.swing;
}

// horsemen do not stop to fence: they ride through, cut in passing, wheel and come again
function rideDown(game, a, t, dt) {
  const h = a.mount, stats = a.stats;
  const d = dist(h, t);
  if (!a.pass || Math.hypot(a.pass.x - h.x, a.pass.z - h.z) < 3 || (a.passTime -= dt) < 0) {
    const yaw = d > 5 ? bearing(h, t) + rand(-0.12, 0.12) : h.yaw + rand(-0.7, 0.7);
    const over = d > 5 ? d + rand(11, 17) : rand(12, 18);
    let x = h.x + Math.sin(yaw) * over, z = h.z + Math.cos(yaw) * over;
    if (!game.collision.clear(h.x, h.z, x, z, 0.8)) { x = t.x; z = t.z; }
    a.pass = { x, z };
    a.passTime = rand(2.4, 3.6);
  }
  travel(game, a, a.pass.x, a.pass.z, stats.run * (d < 14 ? 1.12 : 0.95), dt);
  if (d < stats.range + 1.6 && a.cooldown <= 0 && startAttack(game, a)) a.cooldown = stats.swing + stats.cd * rand(0.4, 1);
}

// one man against another
export function fight(game, a, t, dt) {
  if (a.stats.ranged) return shootAt(game, a, t, dt);
  if (a.mount) return rideDown(game, a, t, dt);
  const stats = a.stats, now = game.time;
  const d = dist(a, t), look = bearing(a, t);
  const reach = stats.range + (t.mount ? 0.7 : 0);
  a.blocking = now < a.guardUntil;

  // run up until the enemy is close
  if (d > 6.5) { a.press = false; return travel(game, a, t.x, t.z, stats.run * a.pace, dt); }

  // answer a blow that is on its way: raise the shield or spring back
  const blow = t.action;
  if (blow && !blow.hit && !blow.ranged && t.target === a && a.answered !== blow && d < reach + 1.4) {
    a.answered = blow;
    const r = Math.random(), wary = stats.boss ? 0.45 : (stats.block || 0.05) * (a.wall ? 2 : 1.25);
    if (r < wary) a.guardUntil = now + rand(0.4, 0.8);
    else if (r > (a.type.shield ? 0.88 : 0.72)) { a.hop = 0.32; a.hopSide = rand(-1, 1); }
  }
  if (a.hop > 0) {
    a.hop -= dt;
    const side = a.hopSide;
    strafe(game, a, a.x - t.x - (t.z - a.z) * side, a.z - t.z + (t.x - a.x) * side, 3.6, dt, look);
    return;
  }

  if (!a.press && t.foes < crowdLimit(game, t) && a.cooldown < 0.4) { a.press = true; t.foes++; }
  if (!a.press) {
    // no room at the front: circle at a distance, looking for an opening
    const ring = 3.1 + a.look.seed * 3.4;
    // elbow room to swing: waiting men spread into a loose ring instead of a heap
    const [sx, sz, tight] = elbowRoom(game, a, t, 2.2);
    if ((a.orbitTime -= dt) < 0) { a.orbitTime = rand(0.8, 2.6); a.orbit = Math.random() < 0.3 ? 0 : Math.random() < 0.5 ? 1 : -1; }
    const out = clamp((ring - d) * 1.2, -1, 1);
    const ox = (a.x - t.x) / d, oz = (a.z - t.z) / d;
    if (tight > 0.35) strafe(game, a, ox * out * 0.5 + sx * 1.6, oz * out * 0.5 + sz * 1.6, 1.9, dt, look);
    else if (Math.abs(ring - d) < 0.5 && !a.orbit) { stop(a, dt); face(a, look, dt); } else strafe(game, a, ox * out - oz * a.orbit * 0.8, oz * out + ox * a.orbit * 0.8, d > ring + 1.5 ? 3.4 : 1.3, dt, look);
    return;
  }

  let rx, rz, tight;
  if (d > reach * 0.92) {
    const v = d > 3.4 ? stats.run * a.pace : 2.4;
    if (d < 3.6) strafe(game, a, t.x - a.x, t.z - a.z, v, dt, look);
    else travel(game, a, t.x, t.z, v, dt);
    if (d > reach || a.cooldown > 0) return;
  } else if (a.cooldown > 0.15 && !a.action && ([rx, rz, tight] = elbowRoom(game, a, t, 2.4), tight > 0.25)) {
    // a duel drifts out of the press, so the battle spreads over the field
    strafe(game, a, rx, rz, 1.7, dt, look);
  } else if (d < reach * 0.5 && a.cooldown > 0.25) strafe(game, a, a.x - t.x, a.z - t.z, 1.4, dt, look);
  else if (a.cooldown > 0.2 && a.shift) strafe(game, a, -(a.z - t.z) * a.shift, (a.x - t.x) * a.shift, 1.0, dt, look);
  else { stop(a, dt); face(a, look, dt); }

  if (a.cooldown <= 0 && !a.blocking && Math.abs(angleDiff(a.yaw, look)) < 0.6) {
    const heavy = Math.random() < (stats.heavy ?? 0.12);
    if (startAttack(game, a, { heavy })) {
      // sometimes a second blow follows at once, sometimes he waits, covers himself or gives up his place
      const r = Math.random();
      a.shift = r < 0.4 ? 1 : r < 0.8 ? -1 : 0;
      if (Math.random() < 0.3) a.cooldown = a.action.dur + 0.03;
      else {
        a.cooldown = a.action.dur + stats.cd * rand(0.35, 1.7);
        if (a.type.shield && Math.random() < 0.4) a.guardUntil = now + a.action.dur + rand(0.3, 0.9);
        if (Math.random() < 0.3 && t.foes > 1) a.press = false;
      }
    }
  }
}

// a shield in the line: keep the place, cover, strike whoever comes within reach
export function holdLine(game, a, slot, yaw, dt, danger) {
  const d = Math.hypot(slot.x - a.x, slot.z - a.z);
  const t = game.nearest(a.x, a.z, a.stats.range + 0.5, a.team === 0 ? 1 : 0);
  a.wall = d < 1.2;
  if (t && a.wall) {
    a.target = t;
    stop(a, dt);
    face(a, bearing(a, t), dt);
    a.blocking = a.cooldown > 0.1 && a.type.shield;
    if (a.cooldown <= 0 && startAttack(game, a)) a.cooldown = a.action.dur + a.stats.cd * rand(0.5, 1.5);
    return;
  }
  if (d > 3.5) { a.blocking = false; travel(game, a, slot.x, slot.z, a.stats.run * 1.1, dt); }
  else if (d > 0.3) { a.blocking = danger && a.type.shield; strafe(game, a, slot.x - a.x, slot.z - a.z, Math.min(2.6, 0.6 + d * 2), dt, yaw); }
  else { a.blocking = danger && a.type.shield; stop(a, dt); face(a, yaw, dt); }
}

// ---------------------------------------------------------------- the king's soldiers

// a target near by, but not one already surrounded by friends
function chooseTarget(game, a, radius, team) {
  let best = null, score = 1e9;
  game.hash.near(a.x, a.z, radius, (o) => {
    if (o.team !== team || o.dead || o.stats.civil) return;
    const d = dist(a, o);
    if (d > radius) return;
    // every man looks for an opponent of his own: the fight opens into a wide front of duels
    const mine = o === a.target ? 1 : 0;
    const mob = a.stats.ranged ? 0 : Math.max(0, o.foes - (mine && a.press ? 1 : 0)) * 1.4 + (a.mount ? 0 : Math.max(0, o.hunters - mine) * 3.2);
    let s = d + mob + (o.rout ? 9 : 0) - (o === a.hurtBy ? 4 : 0) - (o === a.target ? 1.5 : 0);
    if (a.mount && o.stats.ranged) s -= 9;                       // riders hunt archers
    if (o === game.king) s -= 2.5;
    if (s < score) { score = s; best = o; }
  });
  return best;
}

function army(game, a, dt) {
  const king = game.king;
  const cmd = game.command;
  const ranged = a.stats.ranged;
  const b = a.body;

  if (a.fallBack > 0) {
    // badly wounded: out of the line for a breath
    a.fallBack -= dt;
    const s = game.formationSlot(a, -5);
    if (Math.hypot(s.x - b.x, s.z - b.z) > 1.5) travel(game, a, s.x, s.z, a.stats.run * 0.8, dt);
    else stop(a, dt);
    a.blocking = false;
    return;
  }
  if (ranged && game.volley && !king.dead) return volleyLine(game, a, dt);
  if (a.mount && a.sweep) return sweep(game, a, dt);

  if (a.think <= 0) {
    a.think = 0.25 + rand(0, 0.3);
    let radius = cmd === 'charge' ? 55 : ranged ? (cmd === 'hold' ? a.stats.range : 26) : cmd === 'hold' ? 7 : cmd === 'wall' ? 0 : 10;
    if (cmd === 'follow' && dist(a, king) > 28) radius = 0;
    let t = radius ? chooseTarget(game, a, radius, 1) : null;
    if (t && cmd === 'hold' && !ranged && Math.hypot(t.x - a.hold.x, t.z - a.hold.z) > 10) t = null;
    if (t && cmd === 'charge' && dist(t, king) > 75) t = null;
    if (t !== a.target) a.press = false;
    a.target = t;
  }
  if (cmd === 'wall' && !ranged && !a.mount) {
    a.power = 1;
    return holdLine(game, a, game.formationSlot(a), game.formYaw, dt, game.danger);
  }
  a.wall = false;
  const t = a.target;
  if (t && !t.dead) return fight(game, a, t, dt);
  a.blocking = false;
  const slot = cmd === 'hold' ? a.hold : game.formationSlot(a, cmd === 'charge' ? 9 : 0);
  const d = Math.hypot(slot.x - b.x, slot.z - b.z);
  if (d > 120 || (a.stuckTime > 2.5 && d > 40)) {
    game.regroup(a);      // hopelessly lost: rejoin behind the king
    return;
  }
  if (d > (a.mount ? 1.6 : 0.55)) {
    const fast = d > (a.mount ? 7 : 3) || king.body.speed > a.stats.walk * 1.4;
    const top = a.stats.run * (d > 12 ? 1.2 : 1);
    travel(game, a, slot.x, slot.z, fast ? top : Math.min(a.stats.walk, d * 1.5 + 0.4), dt);
  } else {
    stop(a, dt);
    face(a, game.formYaw, dt);
  }
}

// archers loose together on the king's word
function volleyLine(game, a, dt) {
  const v = game.volley;
  stop(a, dt);
  face(a, bearing(a, v), dt);
  a.volley = v;
  if (v.loose !== a.loosed && Math.abs(angleDiff(a.yaw, bearing(a, v))) < 0.4) {
    if ((a.lag -= dt) > 0) return;
    if (startAttack(game, a, { tempo: 0.9 })) { a.loosed = v.loose; a.lag = rand(0, 0.35); }
  }
}

// riders swing wide round the enemy and strike from behind
function sweep(game, a, dt) {
  const s = a.sweep, h = a.mount, p = s.points[0];
  if (!p || (s.time -= dt) < 0) { a.sweep = null; a.pass = null; a.think = 0; return; }
  if (Math.hypot(p.x - h.x, p.z - h.z) < 4) s.points.shift();
  else travel(game, a, p.x, p.z, a.stats.run * 1.2, dt);
  const t = game.nearest(a.x, a.z, a.stats.range + 1.4, 1);
  if (t && a.cooldown <= 0) { a.target = t; if (startAttack(game, a)) a.cooldown = a.stats.swing + 0.3; }
}

// ---------------------------------------------------------------- northmen

function flee(game, a, dt) {
  const b = a.body, k = game.king;
  if (a.think <= 0 || !a.refuge) {
    a.think = 1.2;
    const yaw = Math.atan2(b.x - k.x, b.z - k.z) + rand(-0.5, 0.5);
    a.refuge = { x: clamp(b.x + Math.sin(yaw) * 30, -490, 490), z: clamp(b.z + Math.cos(yaw) * 30, -490, 490) };
  }
  a.blocking = false;
  travel(game, a, a.refuge.x, a.refuge.z, a.stats.run * 1.04, dt);
}

function victim(game, a, radius) {
  let best = null, bd = radius;
  game.hash.near(a.x, a.z, radius, (o) => {
    if (o.dead || !o.folk) return;
    const d = dist(a, o);
    if (d < bd) { bd = d; best = o; }
  });
  return best;
}

function enemy(game, a, dt) {
  const camp = a.camp, plan = camp.plan;
  const b = a.body;
  if (a.rout) return flee(game, a, dt);
  const awake = camp.alert > 0;
  if (a.think <= 0) {
    a.think = 0.3 + rand(0, 0.3);
    const t = chooseTarget(game, a, awake ? (a.stats.ranged ? 45 : 38) : a.raid ? 26 : 22, 0);
    let next = t && (a.raid || Math.hypot(t.x - a.home.x, t.z - a.home.z) < 95) ? t : null;
    // raiders who came to plunder cut down whoever they find
    if (!next && camp.sack && !a.stats.ranged) next = victim(game, a, 24);
    if (next !== a.target) a.press = false;
    a.target = next;
    if (a.target) game.alert(a, a.target);
  }
  const t = a.target;
  if (plan?.phase === 'form' && a.post && awake) {
    // first the line, then the slaughter
    if (a.stats.ranged && t && !t.dead && Math.hypot(a.post.x - b.x, a.post.z - b.z) < 3) return shootAt(game, a, t, dt);
    if (!a.mount && !a.stats.ranged) {
      if (a.taunt > 0) { a.taunt -= dt; stop(a, dt); face(a, plan.yaw, dt); return; }
      return holdLine(game, a, a.post, plan.yaw, dt, true);
    }
    const d = Math.hypot(a.post.x - b.x, a.post.z - b.z);
    if (d > 2) travel(game, a, a.post.x, a.post.z, a.stats.run, dt);
    else { stop(a, dt); face(a, plan.yaw, dt); }
    return;
  }
  a.wall = false;
  if (t && !t.dead) return fight(game, a, t, dt);
  a.blocking = false;
  if (a.raid) {
    travel(game, a, a.raid.x + a.offset.x, a.raid.z + a.offset.z, camp.line ? a.stats.run * 0.8 : a.stats.walk * 1.4, dt);
    return;
  }
  const d = Math.hypot(a.home.x - b.x, a.home.z - b.z);
  if (awake && d < 1.5) {
    stop(a, dt);
    return;
  }
  if (d > 4) travel(game, a, a.home.x, a.home.z, a.stats.walk * (awake ? 2 : 1), dt);
  else {
    if (a.hp < a.maxHp) a.hp = Math.min(a.maxHp, a.hp + a.maxHp * 0.05 * dt);
    wander(game, a, 3, dt);
  }
}

export function wander(game, a, radius, dt) {
  a.idle = (a.idle ?? rand(0, 6)) - dt;
  if (a.idle <= 0) {
    a.idle = rand(4, 12);
    const h = a.home;
    a.goal = Math.random() < 0.55 ? { x: h.x + rand(-radius, radius), z: h.z + rand(-radius, radius) } : null;
  }
  const b = a.body;
  if (a.goal && Math.hypot(a.goal.x - b.x, a.goal.z - b.z) > 0.4) {
    steer(game, a, a.goal.x, a.goal.z, a.stats.walk * 0.85, dt);
    if (a.stuckTime > 0.5) {
      a.goal = null;
      a.stuckTime = 0;
    }
  } else stop(a, dt);
}

// the king's people live their own day; the sheep merely run from drawn swords
function civilian(game, a, dt) {
  if (a.folk) return game.folk.update(a, dt);
  if (a.think <= 0) {
    a.think = 0.6 + rand(0, 0.5);
    const foe = game.nearest(a.x, a.z, 16, 1);
    a.scare = foe ? { x: a.x * 2 - foe.x, z: a.z * 2 - foe.z } : null;
  }
  if (a.scare) steer(game, a, a.scare.x, a.scare.z, a.stats.run, dt);
  else wander(game, a, 6, dt);
}

// what the body does by itself: being shoved, reeling, getting up. Returns true while he cannot act.
export function body(game, a, dt) {
  const s = a.shove;
  if (s) {
    if (!a.mount) game.collision.move(a, s.x * dt, s.z * dt, 0.3);
    const f = Math.max(0, 1 - dt * 7);
    s.x *= f;
    s.z *= f;
    if (Math.hypot(s.x, s.z) < 0.15) a.shove = null;
  }
  a.guard = Math.max(0, a.guard - dt);
  if (a.down > 0) {
    const was = a.down;
    a.down -= dt;
    a.speed = 0;
    if (was > 0.85 && a.down <= 0.85) a.anim.rewind(1.5);
    if (a.down <= 0) a.reel = 0;
    return true;
  }
  if (a.reel > 0) {
    a.reel -= dt;
    a.speed = 0;
    return true;
  }
  return false;
}

export function updateActor(game, a, dt) {
  if (a.dead) return;
  a.cooldown -= dt;
  a.think -= dt;
  a.strafing = false;
  a.anim.pose.flash = Math.max(0, a.anim.pose.flash - dt * 3);
  if (a === game.king) return;
  if (body(game, a, dt)) return;
  if (a.action) {
    if (a.volley && game.volley) face(a, bearing(a, a.volley), dt);
    else if (a.target && !a.target.dead) face(a, bearing(a, a.target), dt * 0.7);
    if (a.mount) steer(game, a, a.x + Math.sin(a.mount.yaw) * 3, a.z + Math.cos(a.mount.yaw) * 3, a.mount.speed * (a.stats.ranged ? 0.6 : 1), dt);
    else {
      // step into the blow
      a.speed = Math.max(0, a.speed - 14 * dt);
      const t = a.target;
      if (!a.action.ranged && !a.wall && t && !t.dead && a.action.t < a.action.at && dist(a, t) > 1.05) game.collision.move(a, Math.sin(a.yaw) * dt * 1.3, Math.cos(a.yaw) * dt * 1.3, 0.3);
    }
    updateAction(game, a, dt);
    return;
  }
  if (!game.volley) a.volley = null;
  if (a.stats.civil) civilian(game, a, dt);
  else if (a.team === 0) army(game, a, dt);
  else enemy(game, a, dt);
}
