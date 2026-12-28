// The rules of the realm: days, taxes, food, people and their mood, buildings and wishes.
// No graphics and no sound here, so that the numbers can be tested by themselves.
import { PETITIONS, PETITION } from './petitions.js';

export const TAXES = [
  { label: 'Maaf', rate: 0, mood: 18 },
  { label: 'Kam', rate: 1.2, mood: 8 },
  { label: 'Theek', rate: 2, mood: 0 },
  { label: 'Bhaari', rate: 3.2, mood: -24 },
];

export const BUILDINGS = {
  ghar: { label: 'Ghar', cost: 120, seconds: 28, max: 6, beds: 10, note: '10 aur log bas sakte hain' },
  haveli: { label: 'Lamba ghar', cost: 210, seconds: 40, max: 3, beds: 18, note: '18 aur log bas sakte hain' },
  khet: { label: 'Khet', cost: 100, seconds: 20, max: 5, harvest: 28, note: 'har din +28 anaj' },
  kuan: { label: 'Kuan', cost: 80, seconds: 18, max: 2, mood: 6, note: 'khushi +6' },
  bazaar: { label: 'Bazaar', cost: 220, seconds: 36, max: 1, trade: 0.25, mood: 3, note: 'lagaan 25% zyada' },
  prarthna: { label: 'Prarthna ghar', cost: 260, seconds: 45, max: 1, mood: 9, note: 'khushi +9' },
  akhada: { label: 'Akhada', cost: 250, seconds: 40, max: 1, troops: 8, discount: 0.25, note: 'fauj +8, bharti 25% sasti' },
  burj: { label: 'Pehre ka burj', cost: 180, seconds: 30, max: 2, mood: 3, note: 'teerandaaz pehra dete hain' },
};

export const PLOT_COUNT = 11;
export const DAY_HOURS = { from: 5, to: 20 };      // between these the sun is up
const DAY_SECONDS = 165, NIGHT_SECONDS = 45;
const BASE_BEDS = 40, BASE_HARVEST = 30, START_HOUR = 8.5;
const PATIENCE = 3;            // days a wish waits before the asker gives up
const FAIR = { gold: 150, food: 40, happy: 12, every: 3 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Kingdom {
  constructor(save = null, random = Math.random) {
    this.random = random;
    this.day = 1;
    this.hour = START_HOUR;
    this.tax = 2;
    this.happiness = 62;
    this.food = 120;
    this.pop = 32;
    this.goodwill = 0;          // memory of kindness and cruelty, fading
    this.grief = 0;             // people lost lately
    this.buildings = [];        // { plot, type, done: 0..1 }
    this.pending = [];          // { id, day }
    this.seen = new Set();
    this.later = [];
    this.promises = [];
    this.lastFair = -9;
    this.captured = new Set();
    if (save) this.restore(save);
  }

  restore(s) {
    for (const key of ['day', 'hour', 'tax', 'happiness', 'food', 'pop', 'goodwill', 'grief', 'lastFair']) if (Number.isFinite(s[key])) this[key] = s[key];
    this.tax = clamp(this.tax | 0, 0, TAXES.length - 1);
    this.buildings = (s.buildings || []).filter((b) => BUILDINGS[b.type] && b.plot >= 0 && b.plot < PLOT_COUNT).map((b) => ({ ...b }));
    this.pending = (s.pending || []).filter((p) => PETITION[p.id]);
    this.seen = new Set(s.seen || []);
    this.later = (s.later || []).slice();
    this.promises = (s.promises || []).slice();
  }

  snapshot() {
    const { day, tax, goodwill, grief, lastFair } = this;
    return {
      day, hour: +this.hour.toFixed(2), tax, goodwill, grief, lastFair,
      happiness: +this.happiness.toFixed(1), food: Math.round(this.food), pop: this.pop,
      buildings: this.buildings.map((b) => ({ ...b, done: +b.done.toFixed(3) })),
      pending: this.pending, seen: [...this.seen], later: this.later, promises: this.promises,
    };
  }

  // ---------------------------------------------------------------- buildings

  count(type, all = false) { return this.buildings.filter((b) => b.type === type && (all || b.done >= 1)).length; }

  sum(field) { return this.buildings.reduce((n, b) => n + (b.done >= 1 ? BUILDINGS[b.type][field] || 0 : 0), 0); }

  free() { return PLOT_COUNT - this.buildings.length; }

  freePlots() {
    const used = new Set(this.buildings.map((b) => b.plot));
    return [...Array(PLOT_COUNT).keys()].filter((i) => !used.has(i));
  }

  get capacity() { return BASE_BEDS + this.sum('beds'); }

  get troops() { return this.sum('troops'); }

  get discount() { return Math.min(0.5, this.sum('discount')); }

  // why a building cannot be ordered, or '' if it can
  refusal(type, gold) {
    const d = BUILDINGS[type];
    if (!this.free()) return 'Koi zameen khaali nahi';
    if (this.count(type, true) >= d.max) return `${d.label}: aur nahi ban sakte`;
    if (gold < d.cost) return 'Sona kam hai';
    return '';
  }

  start(type, plot) {
    const b = { plot, type, done: 0 };
    this.buildings.push(b);
    return b;
  }

  // returns the buildings finished in this step
  work(dt) {
    const finished = [];
    for (const b of this.buildings) {
      if (b.done >= 1) continue;
      b.done = Math.min(1, b.done + dt / BUILDINGS[b.type].seconds);
      if (b.done >= 1) finished.push(b);
    }
    return finished;
  }

  // ---------------------------------------------------------------- time

  get night() { return this.hour >= DAY_HOURS.to || this.hour < DAY_HOURS.from; }

  // moves the clock; true when a new day has just broken
  advance(dt) {
    const up = DAY_HOURS.to - DAY_HOURS.from;
    const before = this.hour;
    this.hour += dt * (this.night ? (24 - up) / NIGHT_SECONDS : up / DAY_SECONDS);
    if (this.hour >= 24) this.hour -= 24;
    const dawn = before < 6 && this.hour >= 6;
    if (dawn) this.day++;
    return dawn;
  }

  // ---------------------------------------------------------------- economy

  moodReasons() {
    const t = TAXES[this.tax], reasons = [['Lagaan', t.mood]];
    if (this.food <= 0) reasons.push(['Bhookh', -28]);
    else if (this.food > 100) reasons.push(['Bhare kothaar', 5]);
    const built = this.sum('mood');
    if (built) reasons.push(['Imaaratein', built]);
    if (this.captured.size) reasons.push(['Jeet ka garv', this.captured.size * 4]);
    if (this.pop > this.capacity) reasons.push(['Tang basti', -8]);
    if (Math.abs(this.goodwill) >= 1) reasons.push([this.goodwill > 0 ? 'Aapka insaaf' : 'Na-insaafi', Math.round(this.goodwill)]);
    if (this.grief >= 1) reasons.push(['Maut ka gham', -Math.round(this.grief)]);
    return reasons;
  }

  get moodTarget() { return clamp(56 + this.moodReasons().reduce((n, [, v]) => n + v, 0), 0, 100); }

  forecast(army) {
    const compliance = this.happiness < 20 ? 0.5 : this.happiness < 35 ? 0.75 : this.happiness > 80 ? 1.1 : 1;
    const tax = Math.round(this.pop * TAXES[this.tax].rate * compliance * (1 + this.sum('trade')));
    const tribute = this.captured.size * 30;
    const upkeep = Math.floor(army * 0.5);
    const harvest = BASE_HARVEST + this.sum('harvest');
    const eaten = Math.ceil(this.pop * 0.5 + army * 0.25);
    return { tax, tribute, upkeep, gold: tax + tribute - upkeep, harvest, eaten, food: harvest - eaten };
  }

  // the accounts at daybreak. The caller pays out `report.gold` and acts on `report.events`.
  newDay(army) {
    const report = { day: this.day, ...this.forecast(army), events: [], arrived: 0 };
    this.food = clamp(this.food + report.food, 0, 400);
    this.happiness = clamp(this.happiness + (this.moodTarget - this.happiness) * 0.4, 0, 100);
    this.goodwill *= 0.7;
    this.grief *= 0.55;
    const before = this.pop;
    if (this.happiness < 15) this.pop -= 4;
    else if (this.happiness < 30 || this.food <= 0) this.pop -= 2;
    else if (this.happiness >= 55 && this.pop < this.capacity) this.pop += Math.min(this.capacity - this.pop, this.happiness >= 75 ? 4 : 2);
    this.pop = Math.max(12, this.pop);
    report.arrived = this.pop - before;
    for (let i = this.later.length - 1; i >= 0; i--) {
      if (this.later[i].day > this.day) continue;
      const [l] = this.later.splice(i, 1);
      this.food = clamp(this.food + (l.food || 0), 0, 400);
      report.gold += l.gold || 0;
      report.events.push(l);
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.day - this.pending[i].day < PATIENCE) continue;
      this.pending.splice(i, 1);
      this.goodwill -= 4;
      report.events.push({ news: 'Ek fariyaadi intezaar karke laut gaya. Praja naaraaz hai.' });
    }
    report.wishes = this.hear(this.pending.length ? 1 : 2);
    return report;
  }

  // ---------------------------------------------------------------- wishes

  // brings up to `n` new wishes to court; returns how many came
  hear(n = 1) {
    let came = 0;
    while (came < n && this.pending.length < 3) {
      const open = PETITIONS.filter((p) => !this.seen.has(p.id) && (!p.when || p.when(this)));
      if (!open.length) break;
      // a wish born of the state of the realm comes before an ordinary one
      const urgent = open.filter((p) => p.when);
      const pool = urgent.length && this.random() < 0.6 ? urgent : open;
      const p = pool[Math.floor(this.random() * pool.length)];
      this.seen.add(p.id);
      this.pending.push({ id: p.id, day: this.day });
      came++;
    }
    return came;
  }

  // why a choice cannot be taken, or ''
  blocked(choice, gold) {
    if (choice.gold < 0 && gold < -choice.gold) return 'Sona kam hai';
    // only a gift needs a full granary; a loss that follows from refusing happens whatever is left
    if (choice.food < 0 && choice.happy > 0 && this.food < -choice.food) return 'Anaj kam hai';
    if (choice.build) return this.refusal(choice.build, gold + Math.min(0, choice.gold || 0));
    return '';
  }

  // applies the choice to the realm; gold, buildings and soldiers are handed back to the caller
  decide(id, index, gold) {
    const at = this.pending.findIndex((p) => p.id === id);
    const choice = PETITION[id]?.choices[index];
    if (at < 0 || !choice || this.blocked(choice, gold)) return null;
    this.pending.splice(at, 1);
    const happy = choice.happy || 0;
    // felt at once, and remembered for some days
    this.happiness = clamp(this.happiness + happy * 0.7, 0, 100);
    this.goodwill = clamp(this.goodwill + happy, -30, 30);
    this.food = clamp(this.food + (choice.food || 0), 0, 400);
    this.pop = Math.max(12, this.pop + (choice.pop || 0));
    if (choice.tax !== undefined) this.tax = choice.tax;
    if (choice.later) this.later.push({ ...choice.later, day: this.day + choice.later.days });
    if (choice.promise) this.promises.push(choice.promise);
    return choice;
  }

  setTax(level) {
    const next = clamp(level | 0, 0, TAXES.length - 1);
    this.happiness = clamp(this.happiness + (TAXES[next].mood - TAXES[this.tax].mood) * 0.3, 0, 100);
    this.tax = next;
  }

  // a place has fallen; returns true if the king had promised to take it
  conquered(key) {
    this.captured.add(key);
    const kept = this.promises.includes(key);
    if (kept) {
      this.promises = this.promises.filter((p) => p !== key);
      this.happiness = clamp(this.happiness + 10, 0, 100);
      this.goodwill = clamp(this.goodwill + 10, -30, 30);
    }
    return kept;
  }

  // one of the king's people was killed
  mourn() {
    this.pop = Math.max(12, this.pop - 1);
    this.grief = Math.min(30, this.grief + 4);
    this.happiness = clamp(this.happiness - 2, 0, 100);
  }

  fairRefusal(gold) {
    if (this.day - this.lastFair < FAIR.every) return `Agla mela din ${this.lastFair + FAIR.every} ko`;
    if (gold < FAIR.gold) return 'Sona kam hai';
    if (this.food < FAIR.food) return 'Anaj kam hai';
    return '';
  }

  // the king pays for a fair; returns the gold to take, or 0
  holdFair(gold) {
    if (this.fairRefusal(gold)) return 0;
    this.lastFair = this.day;
    this.food -= FAIR.food;
    this.happiness = clamp(this.happiness + FAIR.happy, 0, 100);
    this.goodwill = clamp(this.goodwill + 6, -30, 30);
    return FAIR.gold;
  }

  moodWord() {
    const h = this.happiness;
    return h >= 80 ? 'Jashn mein' : h >= 60 ? 'Khush' : h >= 42 ? 'Theek-thaak' : h >= 25 ? 'Naaraaz' : 'Baghawat par';
  }
}

export const FAIR_COST = FAIR;
