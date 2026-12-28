// node --experimental-default-type=module --test tests/kingdom.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Kingdom, BUILDINGS, TAXES, PLOT_COUNT } from '../www/js/game/kingdom.js';
import { PETITIONS, PETITION } from '../www/js/game/petitions.js';
import { mulberry } from '../www/js/core/math.js';

const ARMY = 28;
const days = (k, n) => { let r; for (let i = 0; i < n; i++) { k.day++; r = k.newDay(ARMY); } return r; };

test('the clock breaks one dawn a day, and a day lasts about three and a half minutes', () => {
  const k = new Kingdom();
  let dawns = 0, t = 0;
  while (dawns < 3 && t < 2000) { if (k.advance(0.05)) dawns++; t += 0.05; }
  assert.equal(k.day, 4);
  const full = (t - (24 - 8.5 + 6) * 0) / 3;
  assert.ok(full > 150 && full < 250, `seconds per day ${full}`);
});

test('a quiet realm at fair tax stays content and fed', () => {
  const k = new Kingdom(null, mulberry(1));
  days(k, 6);
  assert.ok(k.happiness > 45 && k.happiness < 75, `happiness ${k.happiness}`);
  assert.ok(k.food > 0, `food ${k.food}`);
  assert.ok(k.pop >= 32);
});

test('heavy tax earns more and costs goodwill; no tax does the opposite', () => {
  const heavy = new Kingdom(null, mulberry(1)), free = new Kingdom(null, mulberry(1));
  heavy.setTax(3);
  free.setTax(0);
  assert.ok(heavy.forecast(ARMY).tax > free.forecast(ARMY).tax);
  days(heavy, 8);
  days(free, 8);
  assert.ok(heavy.happiness < 40, `heavy ${heavy.happiness}`);
  assert.ok(free.happiness > 70, `free ${free.happiness}`);
  assert.equal(free.forecast(ARMY).tax, 0);
});

test('switching the tax back and forth changes nothing', () => {
  const k = new Kingdom();
  const h = k.happiness;
  for (let i = 0; i < 6; i++) { k.setTax(3); k.setTax(2); }
  assert.ok(Math.abs(k.happiness - h) < 0.01);
});

test('hunger drives people away; fields feed them', () => {
  const k = new Kingdom(null, mulberry(2));
  k.pop = 90;
  k.food = 0;
  days(k, 3);
  assert.ok(k.pop < 90, `pop ${k.pop}`);
  const fed = new Kingdom(null, mulberry(2));
  for (let i = 0; i < 3; i++) fed.start('khet', i);
  fed.work(999);
  assert.ok(fed.forecast(ARMY).food > k.forecast(ARMY).food);
});

test('building: price, limits, plots and what each gives once finished', () => {
  const k = new Kingdom();
  assert.equal(k.refusal('ghar', 0), 'Sona kam hai');
  assert.equal(k.refusal('ghar', 999), '');
  const beds = k.capacity;
  k.start('ghar', 0);
  assert.equal(k.capacity, beds, 'nothing until it stands');
  assert.equal(k.work(BUILDINGS.ghar.seconds / 2).length, 0);
  assert.equal(k.work(BUILDINGS.ghar.seconds).length, 1);
  assert.equal(k.capacity, beds + BUILDINGS.ghar.beds);
  k.start('bazaar', 1);
  assert.match(k.refusal('bazaar', 999), /aur nahi/);
  for (let i = 2; i < PLOT_COUNT; i++) k.start('khet', i);
  assert.equal(k.refusal('kuan', 999), 'Koi zameen khaali nahi');
  assert.deepEqual(k.freePlots(), []);
});

test('every wish is heard only once, and every choice can be written out', () => {
  const k = new Kingdom(null, mulberry(3));
  const heard = [];
  for (let d = 0; d < 200; d++) {
    k.day++;
    k.captured = new Set(d > 50 ? ['jungle'] : []);
    if (d % 3 === 0) k.food = 30; else k.food = 200;
    k.tax = d % 5 === 0 ? 3 : 2;
    k.hear(2);
    while (k.pending.length) {
      const { id } = k.pending[0];
      heard.push(id);
      const i = PETITION[id].choices.findIndex((c) => !k.blocked(c, 9999));
      if (i < 0) k.pending.shift(); else assert.ok(k.decide(id, i, 9999), id);
      k.buildings.length = 0;
    }
  }
  assert.equal(new Set(heard).size, heard.length, 'no repeats');
  assert.ok(heard.length >= PETITIONS.length - 3, `heard ${heard.length} of ${PETITIONS.length}`);
  for (const p of PETITIONS) {
    assert.ok(p.choices.length >= 2 && p.say && p.text, p.id);
    for (const c of p.choices) if (c.build) assert.ok(BUILDINGS[c.build], p.id);
  }
});

test('every wish leaves at least one answer open to a penniless king', () => {
  const k = new Kingdom();
  k.food = 0;
  for (const p of PETITIONS) assert.ok(p.choices.some((c) => !k.blocked(c, 0)), p.id);
});

test('a choice that cannot be paid is refused and changes nothing', () => {
  const k = new Kingdom();
  k.pending.push({ id: 'vaid', day: 1 });
  const before = JSON.stringify(k.snapshot());
  assert.equal(k.decide('vaid', 0, 10), null);
  assert.equal(JSON.stringify(k.snapshot()), before);
});

test('what was promised or lent comes back later', () => {
  const k = new Kingdom(null, () => 0.99);
  k.pending.push({ id: 'vyapari', day: 1 }, { id: 'qaidi_beta', day: 1 });
  k.decide('vyapari', 0, 100);
  k.decide('qaidi_beta', 0, 100);
  const events = [];
  let gold = 0;
  for (let i = 0; i < 2; i++) { k.day++; const r = k.newDay(ARMY); gold += r.gold - r.tax - r.tribute + r.upkeep; events.push(...r.events); }
  assert.equal(gold, 160);
  assert.ok(events.some((e) => /Vyapari/.test(e.news)));
  assert.equal(k.conquered('jungle'), false);
  assert.equal(k.conquered('harbour'), true);
});

test('wishes left waiting lapse and are resented', () => {
  const k = new Kingdom(null, mulberry(4));
  k.hear(2);
  const first = k.pending.map((p) => p.id);
  days(k, 4);
  assert.ok(first.every((id) => !k.pending.some((p) => p.id === id)));
});

test('the fair: paid for, felt, and not every day', () => {
  const k = new Kingdom();
  const h = k.happiness;
  assert.equal(k.holdFair(1000), 150);
  assert.ok(k.happiness > h);
  assert.match(k.fairRefusal(1000), /Agla mela/);
});

test('saving keeps the realm; an older save without one starts fresh', () => {
  const k = new Kingdom(null, mulberry(5));
  k.start('ghar', 4);
  k.work(10);
  k.setTax(1);
  k.hear(2);
  days(k, 3);
  const again = new Kingdom(JSON.parse(JSON.stringify(k.snapshot())));
  assert.deepEqual(again.snapshot(), k.snapshot());
  assert.deepEqual(new Kingdom(undefined).snapshot(), new Kingdom().snapshot());
  const odd = new Kingdom({ tax: 9, buildings: [{ plot: 99, type: 'ghar' }, { plot: 1, type: 'nothing' }], pending: [{ id: 'gone' }] });
  assert.equal(odd.tax, TAXES.length - 1);
  assert.equal(odd.buildings.length + odd.pending.length, 0);
});

test('two hundred careless days never break the numbers', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const rnd = mulberry(seed), k = new Kingdom(null, rnd);
    let gold = 150;
    for (let d = 0; d < 200; d++) {
      k.day++;
      if (rnd() < 0.1) k.setTax((rnd() * 4) | 0);
      if (rnd() < 0.2) k.mourn();
      for (const { id } of [...k.pending]) if (rnd() < 0.6) { const c = k.decide(id, (rnd() * 2) | 0, gold); if (c) gold += c.gold || 0; }
      if (rnd() < 0.2 && !k.refusal('khet', gold)) { gold -= 100; k.start('khet', k.freePlots()[0]); k.work(999); }
      gold = Math.max(0, gold + k.newDay(ARMY).gold);
      for (const v of [k.happiness, k.food, k.pop, gold, k.goodwill, k.grief]) assert.ok(Number.isFinite(v));
      assert.ok(k.happiness >= 0 && k.happiness <= 100 && k.food >= 0 && k.food <= 400 && k.pop >= 12);
    }
  }
});
