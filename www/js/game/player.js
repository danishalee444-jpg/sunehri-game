// The king under player control, and the third-person camera.
import * as THREE from 'three';
import { clamp, angleDiff, turnTowards, lerp } from '../core/math.js';
import { startAttack, updateAction, bearing, dist } from './combat.js';
import { stop, body } from './ai.js';
import { orderVolley, orderFlank } from './tactics.js';

const ORDER = ['sword', 'axe', 'spear', 'bow'];

export class Player {
  constructor(game, camera) {
    this.game = game;
    this.camera = camera;
    this.yaw = game.king.yaw;
    this.pitch = 0.38;
    this.zoom = 1;
    this.dist = 6;
    this.combo = 0;
    this.blow = 0;
    this.comboTime = 0;
    this.queued = 0;
    this.stepTimer = 0;
    this.shake = 0;
    this.blockTime = 0;
    this.target = new THREE.Vector3(game.king.x, game.terrain.ground(game.king.x, game.king.z) + 1.7, game.king.z);
    this.want = new THREE.Vector3();
  }

  // open on the king with the army at his back, then swing round behind him
  intro() {
    this.introTime = 5;
    this.yaw = this.game.king.yaw + Math.PI;
  }

  // the enemy the king most likely means
  pick(range, cone) {
    const k = this.game.king;
    const aim = Math.hypot(this.mx, this.mz) > 0.2 ? Math.atan2(this.mx, this.mz) : this.yaw;
    let best = null, score = 1e9;
    this.game.hash.near(k.x, k.z, range, (o) => {
      if (o.team !== 1 || o.dead) return;
      const d = dist(k, o);
      const off = Math.abs(angleDiff(aim, bearing(k, o)));
      if (d > range || (off > cone && d > 2.2)) return;
      const s = d + off * (range > 10 ? 22 : 2);
      if (s < score) { score = s; best = o; }
    });
    return best;
  }

  attack() {
    const k = this.game.king;
    const w = k.weapon;
    if (k.helpless || k.dodge > 0) return;
    if (k.action) { this.queued = 0.45; return; }
    if (k.stamina < 8) return;
    const t = w.ranged ? this.pick(w.range, 0.7) : this.pick(k.mount ? 6 : 4.2, 1.6);
    k.target = t;
    if (!k.mount) {
      if (t) k.yaw = bearing(k, t);
      else if (w.ranged) k.yaw = this.yaw;
      else if (Math.hypot(this.mx, this.mz) > 0.2) k.yaw = Math.atan2(this.mx, this.mz);
    }
    this.combo = this.comboTime > 0 ? this.combo + 1 : 0;
    // every third blow of an unbroken string is a crushing one
    const heavy = !w.ranged && this.combo % 3 === 2;
    if (startAttack(this.game, k, { heavy, clip: w.ranged ? 0 : this.blow++ })) {
      if (heavy) { k.cryFor = 0.5; this.game.audio.play('pain', 0.35, { rate: 0.86 }); }
      // mounted blows face the enemy's side; bow shots follow the aim
      if (k.mount && w.ranged && !t) k.target = null;
      k.stamina -= w.ranged ? 9 : heavy ? 14 : 7;
      this.comboTime = k.action.dur + 0.5;
    }
  }

  act(name) {
    const g = this.game, k = g.king;
    if (k.dead) return;
    if (name === 'attack') this.attack();
    else if (name === 'mount') g.toggleMount();
    else if (name === 'weapon') {
      g.setWeapon(ORDER[(ORDER.indexOf(g.weapon) + 1) % ORDER.length]);
      g.hud.weapon(k.weapon);
    } else if (name === 'follow' || name === 'charge' || name === 'hold' || name === 'wall') g.setCommand(name);
    else if (name === 'volley') orderVolley(g);
    else if (name === 'flank') orderFlank(g);
    else if (name === 'roll') this.dodge();
  }

  // a quick leap aside: nothing can touch the king while it lasts
  dodge() {
    const g = this.game, k = g.king;
    if (k.dead || k.mount || k.helpless || k.dodge > 0 || k.stamina < 18) return;
    const moving = Math.hypot(this.mx, this.mz) > 0.2;
    const yaw = moving ? Math.atan2(this.mx, this.mz) : k.yaw + Math.PI;
    k.dodge = 0.34;
    k.leap = { x: Math.sin(yaw), z: Math.cos(yaw) };
    k.action = null;
    k.stamina -= 18;
    k.lean = { x: k.leap.x, z: k.leap.z, k: 0.8 };
    g.effects.dust(k.x, k.y, k.z, 4, 0.5);
    g.audio.play('swing', 0.4, { rate: 0.7 });
  }

  update(dt, input) {
    const g = this.game, k = g.king;
    // camera angles
    this.yaw -= input.look.x * 0.0052;
    this.pitch = clamp(this.pitch + input.look.y * 0.0036, -0.12, 1.05);
    this.zoom = clamp(this.zoom + input.zoom * 0.1, 0.6, 1.7);
    this.lookIdle = input.look.x || input.look.y ? 0 : (this.lookIdle || 0) + dt;
    if (this.introTime > 0) {
      this.introTime -= dt;
      // any touch, key or order hands the camera back at once
      if (input.look.x || input.look.y || input.presses.length || Math.hypot(input.move.x, input.move.y) > 0.1) {
        this.introTime = 0;
        this.yaw = this.game.king.body.yaw;
      }
      const k2 = clamp(1 - (this.introTime - 0) / 2.6, 0, 1);
      if (this.introTime > 0) this.yaw = this.game.king.body.yaw + Math.PI * (1 - k2 * k2 * (3 - 2 * k2));
      this.swing = this.introTime > 0 ? 1 - k2 : 0;
    } else this.swing = 0;

    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const { x: ix, y: iy } = input.move;
    this.mx = fx * iy - fz * ix;
    this.mz = fz * iy + fx * ix;
    const mag = Math.min(1, Math.hypot(this.mx, this.mz));
    for (const p of input.presses) this.act(p);

    this.comboTime -= dt;
    this.queued -= dt;
    const wasUp = k.blocking;
    k.blocking = !k.dead && !k.mount && !k.action && !k.helpless && !(k.dodge > 0) && input.held.has('block') && k.stamina > 3;
    if (k.blocking && !wasUp) { k.raised = g.time; this.blockTime = 0; }
    if (k.blocking) this.blockTime += dt;
    // a short tap on the shield while moving is a leap aside
    else if (wasUp && !input.held.has('block') && this.blockTime < 0.2 && mag > 0.3) this.dodge();
    this.shake = Math.max(0, this.shake - dt * 1.9);
    const reeling = !k.dead && body(g, k, dt);
    if (reeling) k.speed = 0;
    else if (k.dodge > 0) {
      k.dodge -= dt;
      g.collision.move(k, k.leap.x * dt * 8.5, k.leap.z * dt * 8.5, 0.3);
      k.speed = 4;
    } else if (!k.dead) {
      if (input.held.has('attack') && !k.action) this.queued = 0.1;
      if (this.queued > 0 && !k.action) { this.queued = 0; this.attack(); }
      updateAction(g, k, dt);
      k.stamina = clamp(k.stamina + (k.blocking || k.action ? 7 : 24) * dt, 0, 100);
      if (k.mount) this.ride(dt, mag);
      else this.walk(dt, mag);
    } else if (k.mount) stop(k, dt);
    k.fighting = !k.dead && g.danger;

    this.footsteps(dt);
    this.follow(dt, mag);
  }

  walk(dt, mag) {
    const g = this.game, k = g.king;
    let speed = mag < 0.1 ? 0 : mag < 0.55 ? k.stats.walk : k.stats.run;
    if (k.action) speed *= k.weapon.ranged ? 0 : 0.28;
    if (k.blocking) speed = Math.min(speed, 1.2);
    k.speed += clamp(speed - k.speed, -22 * dt, 14 * dt);
    if (mag > 0.1 && k.speed > 0.05) {
      const dir = Math.atan2(this.mx, this.mz);
      if (!k.action && !k.blocking) k.yaw = turnTowards(k.yaw, dir, 11 * dt);
      g.collision.move(k, Math.sin(dir) * k.speed * dt, Math.cos(dir) * k.speed * dt, 0.3);
    }
    if (k.action && k.target && !k.target.dead) k.yaw = turnTowards(k.yaw, bearing(k, k.target), 9 * dt);
    if (k.blocking) {
      // the shield turns to the nearest threat
      const foe = g.nearest(k.x, k.z, 5, 1);
      k.yaw = turnTowards(k.yaw, foe ? bearing(k, foe) : this.yaw, 7 * dt);
      k.backing = this.mx * Math.sin(k.yaw) + this.mz * Math.cos(k.yaw) < -0.1;
    }
  }

  ride(dt, mag) {
    const g = this.game, k = g.king, h = k.mount;
    let want = 0;
    if (mag > 0.1) {
      const dir = Math.atan2(this.mx, this.mz);
      const off = angleDiff(h.yaw, dir);
      h.yaw = turnTowards(h.yaw, dir, lerp(3.4, 1.9, clamp(h.speed / 10, 0, 1)) * dt);
      want = mag < 0.45 ? 2 : mag < 0.82 ? 5 : 10.5;
      if (Math.abs(off) > 2.3) want = 1.2;
    }
    h.speed += clamp(want - h.speed, -9 * dt, 4.5 * dt);
    if (h.speed > 0.05) {
      const moved = g.collision.move(h, Math.sin(h.yaw) * h.speed * dt, Math.cos(h.yaw) * h.speed * dt, 0.55);
      if (moved < h.speed * dt * 0.3) h.speed *= 0.8;
    } else h.speed = 0;
    k.sync();
  }

  footsteps(dt) {
    const k = this.game.king;
    const speed = k.body.speed;
    if (speed < 0.5 || k.dead) return;
    this.stepTimer -= dt;
    if (this.stepTimer > 0) return;
    if (k.mount) {
      this.stepTimer = speed > 6 ? 0.16 : 0.3;
      this.game.audio.play('hoof', 0.55);
      if (speed > 6) this.game.effects.dust(k.x, k.y, k.z, 2, 0.8);
    } else {
      this.stepTimer = speed > 3 ? 0.31 : 0.52;
      this.game.audio.play('step', 0.45);
    }
  }

  follow(dt, mag) {
    const g = this.game, k = g.king, cam = this.camera;
    const mounted = !!k.mount;
    // the camera drifts behind a moving king when the player is not looking around
    if (mag > 0.3 && this.lookIdle > 1.2 && !k.action) {
      const off = angleDiff(this.yaw, k.body.yaw);
      if (Math.abs(off) < 2.4) this.yaw += off * Math.min(1, dt * (mounted ? 1.4 : 0.55));
    }
    const ground = g.terrain.ground(k.x, k.z);
    this.want.set(k.x, ground + (mounted ? 2.55 : 1.75), k.z);
    this.target.x = this.want.x;
    this.target.z = this.want.z;
    this.target.y = lerp(this.target.y, this.want.y, Math.min(1, dt * 10));

    const dist = (mounted ? 8.6 : 6.2) * this.zoom * (1 + (this.swing || 0) * 0.5);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    let free = dist;
    for (let d = 1.2; d <= dist; d += 0.4) {
      const x = this.target.x - fx * cp * d, z = this.target.z - fz * cp * d, y = this.target.y + sp * d;
      if (g.collision.wall(x, z) && y < g.terrain.height(x, z) + 4.5) { free = Math.max(1.6, d - 0.5); break; }
    }
    this.dist = free < this.dist ? free : lerp(this.dist, free, Math.min(1, dt * 3));
    cam.position.set(this.target.x - fx * cp * this.dist, this.target.y + sp * this.dist, this.target.z - fz * cp * this.dist);
    cam.position.y = Math.max(cam.position.y, g.terrain.height(cam.position.x, cam.position.z) + 0.45, 0.45);
    if (this.shake > 0) {
      const s = this.shake * this.shake * 0.22;
      cam.position.x += (Math.random() - 0.5) * s;
      cam.position.y += (Math.random() - 0.5) * s;
      cam.position.z += (Math.random() - 0.5) * s;
    }
    cam.lookAt(this.target.x + fx * 1.2, this.target.y - 0.05, this.target.z + fz * 1.2);
    cam.updateMatrixWorld();
  }
}
