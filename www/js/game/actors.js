// Characters and horses: stats, body state and animation choice.
import * as THREE from 'three';
import { Animator } from '../engine/crowd.js';
import { UNIT_SCALE } from '../world/layout.js';
import { rand, clamp } from '../core/math.js';

// dmg/range/swing (seconds per attack)/cd (pause after it); block = chance to take a hit on the shield
export const KINDS = {
  king: { type: 'king_sword', hp: 460, dmg: 40, range: 1.9, swing: 0.8, cd: 0, armor: 0.3, walk: 1.8, run: 5.4, name: 'Raja' },
  guard: { type: 'guard', hp: 125, dmg: 17, range: 1.6, swing: 0.95, cd: 0.7, armor: 0.25, block: 0.35, walk: 1.6, run: 4.6 },
  spearman: { type: 'spearman', hp: 110, dmg: 18, range: 2.4, swing: 1.05, cd: 0.8, armor: 0.2, block: 0.25, walk: 1.6, run: 4.5, antiHorse: 2 },
  archer: { type: 'archer', hp: 75, dmg: 20, range: 34, swing: 1.5, cd: 1.3, armor: 0.05, walk: 1.6, run: 4.8, ranged: true },
  rider: { type: 'rider', hp: 160, dmg: 22, range: 2.6, swing: 1.0, cd: 0.8, armor: 0.3, walk: 2.2, run: 8.2, horse: 'horse_bay' },
  raider: { type: 'raider', hp: 122, dmg: 27, range: 1.6, swing: 1.0, cd: 0.85, armor: 0.08, block: 0.24, walk: 1.5, run: 4.4 },
  berserker: { type: 'berserker', hp: 165, dmg: 38, range: 1.8, swing: 1.15, cd: 0.8, armor: 0, walk: 1.6, run: 5.0, size: 1.04 },
  huscarl: { type: 'huscarl', hp: 205, dmg: 29, range: 2.3, swing: 1.05, cd: 0.9, armor: 0.3, block: 0.35, walk: 1.5, run: 4.3 },
  hunter: { type: 'hunter', hp: 80, dmg: 21, range: 30, swing: 1.6, cd: 1.7, armor: 0, walk: 1.6, run: 4.6, ranged: true },
  jarl: { type: 'jarl', hp: 2000, dmg: 52, range: 2.1, swing: 1.1, cd: 0.6, armor: 0.35, walk: 1.6, run: 4.8, size: 1.12, name: 'Jarl Ragnvald', boss: true },
  norse_rider: { type: 'norse_rider', hp: 190, dmg: 33, range: 2.4, swing: 1.0, cd: 1.0, armor: 0.2, walk: 2.2, run: 7.8, horse: 'horse_black' },
  man: { type: 'man', hp: 40, walk: 1.5, run: 3.5, civil: true },
  woman: { type: 'woman', hp: 40, walk: 1.4, run: 3.2, civil: true },
  farmer: { type: 'farmer', hp: 45, walk: 1.6, run: 3.6, civil: true },
  mason: { type: 'mason', hp: 55, walk: 1.6, run: 3.5, civil: true },
  sheep: { type: 'sheep', hp: 30, walk: 0.6, run: 2.5, civil: true },
};

// how fast each kind strikes is `swing`; heavy = share of heavy blows
Object.assign(KINDS.berserker, { heavy: 0.34 });
Object.assign(KINDS.jarl, { heavy: 0.4 });

const UP = new THREE.Vector3(0, 1, 0);
const Q = new THREE.Quaternion();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const AXIS = new THREE.Vector3();
const TILT = new THREE.Quaternion();

class Body {
  constructor(type, x, z, yaw, scale) {
    this.type = type;
    this.anim = new Animator(type);
    this.x = x;
    this.y = 0;
    this.z = z;
    this.yaw = yaw;
    this.speed = 0;
    this.scale = scale;
    this.matrix = new THREE.Matrix4();
  }

  compose() {
    this.matrix.compose(V.set(this.x, this.y, this.z), Q.setFromAxisAngle(UP, this.yaw), S.setScalar(this.scale));
    return this.matrix;
  }
}

export class Horse extends Body {
  constructor(types, kind, x, z, yaw = 0) {
    super(types[kind], x, z, yaw, UNIT_SCALE * rand(0.98, 1.03));
    this.rider = null;
    this.radius = 0.6;
    this.called = false;
  }

  animate(dt) {
    // each gait records the ground speed it was animated at, so hooves do not slide
    const v = this.speed, clips = this.type.clips;
    if (v < 0.25) this.anim.play('idle', 0.8);
    else if (v < 2.2) this.anim.play('walk', v / clips.walk.speed);
    else if (v < 5.0) this.anim.play('trot', v / clips.trot.speed);
    else this.anim.play('run', v / clips.run.speed);
    this.anim.update(dt);
  }
}

export class Actor extends Body {
  constructor(types, kind, team, x, z, yaw = 0) {
    const stats = KINDS[kind];
    super(types[stats.type], x, z, yaw, UNIT_SCALE * (stats.size || 1) * (kind === 'king' ? 1.03 : rand(0.96, 1.03)));
    this.kind = kind;
    this.stats = stats;
    this.team = team;
    this.hp = this.maxHp = stats.hp;
    this.radius = 0.34;
    this.action = null;
    this.cooldown = rand(0, 0.5);
    this.dead = false;
    this.deadTime = 0;
    this.blocking = false;
    this.mount = null;
    this.target = null;
    this.think = rand(0, 0.4);
    this.path = null;
    this.losTimer = 0;
    this.direct = true;
    this.stuckTime = 0;
    this.home = { x, z };
    const v = kind === 'king' ? 1 : rand(0.86, 1.08);
    this.tint = new THREE.Color(v * rand(0.96, 1.04), v, v * rand(0.95, 1.03));
    // his own face, complexion, hair and voice
    this.look = { blood: 0, seed: kind === 'king' ? 0.42 : Math.random(), cry: 0 };
    this.indoors = false;
    this.voice = kind === 'jarl' ? 0.8 : kind === 'berserker' ? rand(0.78, 0.95) : kind === 'woman' ? rand(0.95, 1.12) : rand(0.84, 1.16);
    this.pace = rand(0.9, 1.1);
    this.stance = `ready${1 + ((Math.random() * 3) | 0)}`;
    if (!this.anim.has(this.stance)) this.stance = this.anim.has('ready1') ? 'ready1' : 'idle';
    this.mode = 0;               // 1 = beheaded
    this.cryFor = 0;
    this.foes = 0;               // enemies pressing him right now
    this.hunters = 0;            // enemies who have chosen him
    this.press = false;
    this.guardUntil = 0;
    this.guard = 0;              // seconds the shield stays up after a caught blow
    this.reel = 0;
    this.down = 0;
    this.hop = 0;
    this.orbit = 1;
    this.orbitTime = 0;
    this.fallBack = 0;
    this.lean = null;
    this.shove = null;
  }

  get helpless() { return this.reel > 0 || this.down > 0; }

  // world position of the neck in the current pose
  neck(out) { return this.type.neck(this.anim.pose.b, out).applyMatrix4(this.matrix); }

  get body() { return this.mount || this; }

  mountOn(horse) {
    this.mount = horse;
    horse.rider = this;
    horse.called = false;
    this.anim.play('ride_idle', 1, true);
    this.sync();
  }

  dismount() {
    const h = this.mount;
    if (!h) return;
    this.mount = null;
    h.rider = null;
    this.yaw = h.yaw;
    this.speed = 0;
    this.anim.play('idle', 1, true);
  }

  sync() {
    const h = this.mount;
    if (!h) return;
    this.x = h.x;
    this.y = h.y;
    this.z = h.z;
    this.yaw = h.yaw;
    this.speed = h.speed;
  }

  animate(dt) {
    const a = this.anim, look = this.look;
    this.cryFor -= dt;
    const cry = this.dead ? (this.mode ? 0 : clamp(this.cryFor, 0, 1)) : this.cryFor > 0 ? 1 : this.action && !this.action.ranged ? 0.55 : 0;
    look.cry += (cry - look.cry) * Math.min(1, dt * 11);
    if (this.lean && (this.lean.k -= dt * 2.6) <= 0) this.lean = null;
    if (this.dead || this.down > 0 || this.reel > 0) {
      // falling, reeling and getting up are started by the blow
    } else if (this.action) {
      // attack clip already playing
    } else if (this.mount) {
      if (this.speed < 0.3) a.play('ride_idle');
      else if (this.speed < 3) a.play('ride_walk', this.speed / 2);
      else a.play('ride_run', Math.min(1.3, this.speed / 8));
    } else if (a.name === 'cheer' && !a.done && this.speed < 0.3 && !this.blocking) {
      // shaking the weapon at the enemy
    } else if ((this.blocking || this.guard > 0) && a.has('block')) {
      if (this.speed < 0.3 || !a.has('bwalk')) a.play('block', 1, false, 0.09);
      else a.play('bwalk', (this.backing ? -1 : 1) * Math.max(0.5, this.speed / 1.4), false, 0.12);
    } else if (this.speed < 0.2 && this.act && a.has(this.act)) a.play(this.act, this.pace, false, 0.35);
    else if (this.speed < 0.2) a.play(this.fighting ? this.stance : 'idle', this.fighting ? this.pace : 0.9, false, 0.2);
    else if (this.speed < 2.9 || this.strafing) a.play('walk', (this.strafing && this.backing ? -1 : 1) * Math.min(2, this.speed / 1.5));
    else a.play('run', this.speed / 4.6);
    a.update(dt);
  }

  // world matrix; a rider hangs from the saddle point of the horse's current frame
  compose() {
    if (!this.mount) {
      super.compose();
      if (this.lean) {
        // the body gives way to the blow
        TILT.setFromAxisAngle(AXIS.set(this.lean.z, 0, -this.lean.x), Math.sin(Math.min(1, this.lean.k) * Math.PI * 0.5) * 0.3);
        this.matrix.compose(V, TILT.multiply(Q), S);
      }
      return this.matrix;
    }
    const h = this.mount;
    h.type.anchor('rider', h.anim.frame, this.matrix);
    return this.matrix.premultiply(h.matrix);
  }
}
