// The king's people: names, trades, the round of their day, fear, homage and what they want.
import { travel, stop, face } from './ai.js';
import { SITES, PLACEMENTS, PLOTS, FIELD } from '../world/layout.js';
import { rand, clamp } from '../core/math.js';

const MEN = ['Ramu', 'Harish', 'Bhola', 'Kedar', 'Mohan', 'Gopal', 'Shankar', 'Dinu', 'Balram', 'Chandan', 'Jagat', 'Lakhan', 'Nandu', 'Prakash', 'Suraj', 'Tej', 'Umed', 'Vikram', 'Yogesh', 'Arjun', 'Bhanu', 'Devraj', 'Girdhar', 'Hemant', 'Ishwar', 'Kishan'];
const WOMEN = ['Sita', 'Radha', 'Kamla', 'Gauri', 'Meera', 'Laxmi', 'Phoolwati', 'Tara', 'Durga', 'Savitri', 'Champa', 'Janki', 'Kesar', 'Moti', 'Parvati', 'Rukmini', 'Sundari', 'Tulsi', 'Usha', 'Ganga', 'Yashoda', 'Lata', 'Bhanumati', 'Indira'];
const ROLES = ['farmer', 'woman', 'man', 'farmer', 'woman', 'mason', 'woman', 'farmer', 'man', 'woman'];
export const TRADE = { farmer: 'Kisaan', mason: 'Mistri', man: 'Dukaandar', woman: 'Gharasthi' };
const COURT = ['man', 'woman', 'man', 'woman'];       // those who live inside the castle
const HOUSES = /^c_(house|longhouse)$/;

export const isFemale = (a) => a.kind === 'woman';
export const night = (hour) => hour >= 20.3 || hour < 5.6;

export class Folk {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.made = 0;
    this.timer = 0;
  }

  get kingdom() { return this.game.kingdom; }

  houses(site) {
    const s = SITES[site];
    const out = PLACEMENTS[site].filter((p) => HOUSES.test(p.m)).map((p) => ({ x: s.x + p.x, z: s.z + p.z }));
    if (site === 'village') {
      for (const b of this.kingdom.buildings) {
        if (b.done >= 1 && (b.type === 'ghar' || b.type === 'haveli')) out.push({ x: s.x + PLOTS[b.plot][0], z: s.z + PLOTS[b.plot][1] });
      }
    }
    return out;
  }

  add(role, site = 'village') {
    const g = this.game, i = this.made++;
    const houses = this.houses(site);
    const house = houses[i % houses.length];
    const home = g.freeSpot(house.x, house.z, 7);
    const pool = role === 'woman' ? WOMEN : MEN;
    let name = pool[(Math.random() * pool.length) | 0];
    for (let k = 0; k < 12 && this.list.some((a) => a.folk.name === name); k++) name = pool[(pool.indexOf(name) + 1) % pool.length];
    const start = night(this.kingdom.hour) ? home : g.freeSpot(SITES[site].x, SITES[site].z, 24);
    const a = g.spawn(role, 2, start.x, start.z);
    a.folk = { name, site, home, index: i, family: 2 + ((Math.random() * 6) | 0), mood: rand(-14, 14), until: 0, spot: null, hold: 0, cheered: 0, fear: 0 };
    a.indoors = night(this.kingdom.hour);
    this.list.push(a);
    return a;
  }

  get wanted() { return clamp(Math.round(this.kingdom.pop * 0.6), 12, 34); }

  // more or fewer people walk the streets as the village grows or empties
  sync() {
    const village = this.list.filter((a) => a.folk.site === 'village');
    for (let n = village.length; n < this.wanted; n++) this.add(ROLES[this.made % ROLES.length]);
    let extra = village.length - this.wanted;
    const k = this.game.king;
    for (let i = village.length - 1; i >= 0 && extra > 0; i--) {
      const a = village[i];
      if (a.petition || (!a.indoors && Math.hypot(a.x - k.x, a.z - k.z) < 40)) continue;
      this.remove(a);
      extra--;
    }
  }

  populate() {
    for (const role of COURT) this.add(role, 'fort');
    this.sync();
  }

  remove(a) {
    this.list.splice(this.list.indexOf(a), 1);
    const i = this.game.actors.indexOf(a);
    if (i >= 0) this.game.actors.splice(i, 1);
  }

  lost(a) {
    const i = this.list.indexOf(a);
    if (i >= 0) this.list.splice(i, 1);
  }

  // ---------------------------------------------------------------- the day's round

  spot(x, z, radius, anim, dur, look = null) {
    const p = this.game.freeSpot(x, z, radius);
    return { x: p.x, z: p.z, anim, dur, yaw: look ? Math.atan2(look.x - p.x, look.z - p.z) : rand(0, 6.28) };
  }

  plan(a) {
    const g = this.game, f = a.folk, h = this.kingdom.hour;
    const s = SITES[f.site];
    const at = (dx, dz) => ({ x: s.x + dx, z: s.z + dz });
    const leisure = () => ['talk', 'idle2', 'idle3', 'idle'][(Math.random() * 4) | 0];
    const home = (anim = 'idle', dur = 8) => this.spot(f.home.x, f.home.z, 2, anim, dur);
    if (night(h)) {
      // a few keep watch by the fire and talk
      if (f.site === 'village' && f.index % 7 === 0) return this.spot(s.x + 1, s.z + 2, 4, leisure(), 14, at(1, 2));
      return { ...home(), indoors: true };
    }
    if (f.site === 'fort') {
      const c = at(-6, -14);
      return this.spot(c.x, c.z, 12, f.index % 2 ? 'pray' : leisure(), rand(9, 18), Math.random() < 0.5 ? c : null);
    }
    if (h < 7.2) {
      const church = at(-42, -38);
      return f.index % 3 === 0 ? this.spot(church.x, church.z, 9, 'pray', rand(10, 16), church) : home('idle2', 7);
    }
    if ((h >= 12.2 && h < 13.2) || h >= 17.8) {
      const square = at(1, 2);
      return this.spot(square.x, square.z, 11, leisure(), rand(7, 15), square);
    }
    switch (a.kind) {
      case 'farmer': {
        const fields = [at(...FIELD), ...this.kingdom.buildings.filter((b) => b.type === 'khet' && b.done >= 1).map((b) => at(...PLOTS[b.plot]))];
        const c = fields[f.index % fields.length];
        return { x: c.x + rand(-4.5, 4.5), z: c.z + rand(-4.5, 4.5), anim: 'work', dur: rand(28, 55), yaw: rand(0, 6.28) };
      }
      case 'mason': {
        const sites = this.kingdom.buildings.filter((b) => b.done < 1);
        if (sites.length) {
          const b = sites[f.index % sites.length];
          const c = at(...PLOTS[b.plot]);
          const yaw = rand(0, 6.28), r = b.type === 'khet' || b.type === 'kuan' ? 3.5 : 6.4;
          return { x: c.x + Math.sin(yaw) * r, z: c.z + Math.cos(yaw) * r, anim: 'work', dur: rand(18, 30), yaw: yaw + Math.PI };
        }
        const wood = at(-18, -4);
        return this.spot(wood.x, wood.z, 3, 'chop', rand(24, 40), wood);
      }
      case 'woman': {
        const r = Math.random();
        const well = at(14, -4), market = at(1, 2);
        if (r < 0.34) return this.spot(well.x, well.z, 3, 'work', rand(14, 24), well);
        if (r < 0.67) return this.spot(market.x, market.z, 7, 'talk', rand(16, 30), market);
        return home('work', rand(18, 32));
      }
      default: {
        const market = at(1, 2);
        return Math.random() < 0.65 ? this.spot(market.x, market.z, 8, leisure(), rand(16, 32), market) : home(leisure(), 18);
      }
    }
  }

  // one frame of one villager
  update(a, dt) {
    const g = this.game, f = a.folk, k = g.king;
    if (a.think <= 0) {
      a.think = 0.5 + rand(0, 0.4);
      const foe = g.nearest(a.x, a.z, 17, 1);
      if (foe) {
        if (!f.fear && a.kind !== 'mason' && Math.random() < 0.3) { g.audio.at(isFemale(a) ? 'wscream' : 'pain', a, 0.9, { rate: a.voice }); a.cryFor = 1.2; }
        f.fear = 6;
      }
    }
    f.until -= dt;
    f.hold -= dt;
    a.act = null;
    if (f.fear > 0) {
      f.fear -= dt;
      f.spot = null;
      if (Math.hypot(f.home.x - a.x, f.home.z - a.z) > 1.6) return travel(g, a, f.home.x, f.home.z, a.stats.run, dt);
      stop(a, dt);
      a.indoors = true;
      return;
    }
    const toKing = Math.hypot(k.x - a.x, k.z - a.z), look = Math.atan2(k.x - a.x, k.z - a.z);
    // someone with a wish comes up to the king when he is near and not fighting
    if (a.petition && !k.dead && !g.danger && toKing < 36) {
      if (toKing > 2.6) return travel(g, a, k.x, k.z, toKing > 9 ? 2.4 : a.stats.walk, dt);
      stop(a, dt);
      face(a, look, dt);
      a.act = 'talk';
      return;
    }
    // a fair, or a mob at its wits' end: everybody makes for the square and shouts
    const rising = this.kingdom.happiness < 15;
    if ((g.festival > 0 || (rising && !night(this.kingdom.hour))) && f.site === 'village') {
      const s = SITES.village;
      if (!f.spot || !f.spot.crowd) f.spot = { ...this.spot(s.x + 1, s.z + 2, 9, 'talk', 30, { x: s.x + 1, z: s.z + 2 }), crowd: true };
      if (Math.hypot(f.spot.x - a.x, f.spot.z - a.z) > 0.8 && a.stuckTime < 0.6) return travel(g, a, f.spot.x, f.spot.z, g.festival > 0 ? 1.6 : 2.6, dt);
      stop(a, dt);
      face(a, f.spot.yaw, dt);
      if (a.anim.name !== 'cheer' || a.anim.done) { if (Math.random() < dt * (rising ? 0.7 : 0.3)) a.anim.play('cheer', rand(0.8, 1.2), true); else a.act = 'talk'; }
      return;
    }
    if (f.spot?.crowd) f.spot = null;
    if (f.hold > 0) {
      stop(a, dt);
      face(a, look, dt);
      a.act = 'talk';
      return;
    }
    // homage: they turn to him as he passes, and cheer a king they love
    if (toKing < 4.2 && !k.dead && a.speed < 1.4) {
      stop(a, dt);
      face(a, look, dt);
      if (this.kingdom.happiness >= 64 && g.time - f.cheered > 40 && Math.random() < dt * 0.5 && a.anim.has('cheer')) {
        f.cheered = g.time;
        a.anim.play('cheer', rand(0.9, 1.15), true);
      }
      return;
    }
    if (!f.spot || (f.until <= 0 && f.spot.there)) {
      f.spot = this.plan(a);
      f.until = f.spot.dur;
    }
    const s = f.spot, d = Math.hypot(s.x - a.x, s.z - a.z);
    if (!s.there && d > 0.7) {
      travel(g, a, s.x, s.z, a.stats.walk, dt);
      if (a.stuckTime > 0.5 && d < 3) s.there = true;
      f.until = s.dur;
      return;
    }
    s.there = true;
    stop(a, dt);
    face(a, s.yaw, dt);
    if (s.indoors) a.indoors = true;
    else a.act = s.anim;
  }

  // a few times a second: who goes in, who comes out, and those too far away to be walked
  tick(dt) {
    if ((this.timer -= dt) > 0) return;
    this.timer = 0.5;
    const g = this.game, k = g.king, h = this.kingdom.hour;
    const phase = night(h) ? 'night' : h < 7.2 ? 'dawn' : (h >= 12.2 && h < 13.2) || h >= 17.8 ? 'evening' : 'day';
    if (phase !== this.phase) {
      this.phase = phase;
      // the hour has turned: everybody thinks again, not all in the same breath
      for (const a of this.list) a.folk.until = Math.min(a.folk.until, rand(0, 4));
      for (const a of this.list) if (a.folk.spot) a.folk.spot.there = true;
    }
    this.sync();
    for (const a of this.list) {
      const f = a.folk;
      if (a.indoors) {
        f.fear = Math.max(0, f.fear - 0.5);
        const out = (!night(h) || f.index % 7 === 0 || a.petition || g.festival > 0) && !f.fear && !g.nearest(f.home.x, f.home.z, 30, 1);
        if (out) {
          a.indoors = false;
          f.spot = null;
          a.x = f.home.x;
          a.z = f.home.z;
          a.y = g.terrain.ground(a.x, a.z);
        }
      } else if (Math.hypot(a.x - k.x, a.z - k.z) > 120 && !a.petition) {
        // nobody is looking: they are simply where they ought to be
        const s = this.plan(a);
        a.x = s.x;
        a.z = s.z;
        a.yaw = s.yaw;
        a.indoors = !!s.indoors;
        f.spot = { ...s, there: true };
        f.until = s.dur;
      }
    }
    this.petitioners();
  }

  // every waiting wish has a face in the crowd
  petitioners() {
    const waiting = new Set(this.kingdom.pending.map((p) => p.id));
    for (const a of this.list) if (a.petition && !waiting.has(a.petition)) a.petition = null;
    for (const id of waiting) {
      if (this.list.some((a) => a.petition === id)) continue;
      const who = this.game.petitionWho(id);
      if (who === 'guard') continue;                   // a soldier brings it to court
      const free = this.list.filter((a) => !a.petition && a.folk.site === 'village' && isFemale(a) === (who === 'woman'));
      const a = free[(Math.random() * free.length) | 0];
      if (a) a.petition = id;
    }
  }

  // the nearest villager the king can speak with
  near(radius = 3.6) {
    const k = this.game.king;
    let best = null, score = 1e9;
    for (const a of this.list) {
      if (a.dead || a.indoors || a.folk.fear > 0) continue;
      const d = Math.hypot(a.x - k.x, a.z - k.z) - (a.petition ? 2 : 0);
      if (d < radius && d < score) { score = d; best = a; }
    }
    return best;
  }

  // what weighs on this one's mind
  concern(a) {
    const k = this.kingdom;
    if (this.game.raidCamp) return 'Viking aa rahe hain, Maharaj! Hamein bachaiye!';
    if (k.food <= 0) return 'Ghar mein anaj ka ek daana nahi, bachche bhookhe hain.';
    if (k.tax === 3) return 'Lagaan bahut bhaari hai, ghar chalana mushkil ho gaya.';
    if (k.pop > k.capacity - 4) return 'Rehne ko jagah nahi bachi. Naye ghar chahiye.';
    const lacks = [];
    if (!k.count('kuan')) lacks.push('Paani door se lana padta hai. Paas mein ek kuan ban jaye.');
    if (!k.count('burj')) lacks.push('Raat ko darr lagta hai. Pehre ka burj ho to chain se soyein.');
    if (!k.count('prarthna')) lacks.push('Prarthna ghar ban jaye to mann ko shaanti mile.');
    if (!k.count('bazaar')) lacks.push('Bazaar lag jaye to hamara maal bikne lage.');
    if (k.count('khet') < 2) lacks.push('Do-teen khet aur jut jayein to kothaar kabhi khaali na ho.');
    if (!k.captured.has('harbour')) lacks.push('Bandargah se Viking nikal jayein to vyapar phir chale.');
    if (lacks.length) return lacks[a.folk.index % lacks.length];
    return k.happiness >= 60 ? 'Aapke raj mein sab sukhi hain. Aap salamat rahein.' : 'Din kat rahe hain, Maharaj. Bas kripa banaye rakhiye.';
  }

  // the king stops to speak with one of his people
  talk(a) {
    const g = this.game, f = a.folk;
    f.hold = 7;
    const mood = clamp(this.kingdom.happiness + f.mood, 0, 100);
    const sex = isFemale(a) ? 'f' : 'm';
    const trade = a.kind === 'farmer' ? 'c_farm' : a.kind === 'mason' ? 'c_mason' : null;
    const kind = trade && Math.random() < 0.5 ? trade : `c_${mood >= 62 ? 'good' : mood >= 40 ? 'ok' : 'bad'}_${sex}`;
    const line = g.talk.say(kind, a, { urgent: true });
    return {
      name: f.name, job: TRADE[a.kind], family: f.family,
      mood: mood >= 62 ? 'Khush' : mood >= 40 ? 'Theek-thaak' : 'Dukhi',
      line: typeof line === 'string' ? line : '', concern: this.concern(a),
    };
  }
}
