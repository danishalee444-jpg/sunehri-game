// The king's court on screen: the state of the realm, taxes, wishes, building, and a word with a villager.
import { TAXES, BUILDINGS, FAIR_COST } from '../game/kingdom.js';
import { PETITION } from '../game/petitions.js';
import { SITES } from '../world/layout.js';

const MENUS = new Set(['court', 'petition', 'talk', 'build']);
const WHO = { man: 'Ek gaonwala', woman: 'Ek gaonwali', guard: 'Aapka sipahi' };
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;

export function clockWord(hour) {
  return hour < 5 ? 'Raat' : hour < 11 ? 'Subah' : hour < 16 ? 'Dopahar' : hour < 20 ? 'Shaam' : 'Raat';
}

export class Court {
  constructor(hud, game) {
    this.hud = hud;
    this.game = game;
    this.tab = 'rajya';
    this.wish = null;
    this.card = null;
    this.context = null;
  }

  handles(menu) { return MENUS.has(menu); }

  get kingdom() { return this.game.kingdom; }

  open(tab = this.kingdom.pending.length ? 'farmaish' : 'rajya') {
    this.tab = tab;
    this.hud.open('court');
  }

  // what the button in the middle of the screen would do right now
  find() {
    const g = this.game, k = g.king;
    if (k.dead || k.mount || g.danger) return null;
    const a = g.folk.near();
    if (a?.petition) return { kind: 'petition', a, label: `${a.folk.name} ki farmaish sunein` };
    const plot = g.plotAt(k.x, k.z);
    if (plot >= 0) return { kind: 'build', plot, label: 'Yahan banayein' };
    if (a) return { kind: 'talk', a, label: `${a.folk.name} se baat karein` };
    return null;
  }

  use() {
    const c = this.find();
    if (!c) return;
    if (c.kind === 'petition') return this.hear(c.a.petition, c.a);
    if (c.kind === 'build') {
      this.plot = c.plot;
      return this.hud.open('build');
    }
    this.card = { ...this.game.folk.talk(c.a), a: c.a };
    this.hud.open('talk');
  }

  hear(id, a = this.game.folk.list.find((o) => o.petition === id)) {
    this.wish = { id, a };
    this.game.speakWish(id, a);
    this.hud.open('petition');
  }

  render(panel, head) {
    const menu = this.hud.menu;
    const body = menu === 'court' ? this.court() : menu === 'petition' ? this.petition() : menu === 'talk' ? this.talk() : this.build();
    const title = { court: 'Darbar', petition: 'Fariyaad', talk: this.card?.name, build: 'Naya nirmaan' }[menu];
    panel.innerHTML = `<div class="card ${menu}">${head(title)}${body}</div>`;
  }

  court() {
    const n = this.kingdom.pending.length;
    const tabs = [['rajya', 'Rajya'], ['farmaish', `Farmaish${n ? ` (${n})` : ''}`], ['nirmaan', 'Nirmaan']];
    const nav = `<div class="tabs">${tabs.map(([v, t]) => `<button data-do="k-tab" data-v="${v}" class="${this.tab === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    return nav + (this.tab === 'farmaish' ? this.wishes() : this.tab === 'nirmaan' ? this.buildings() : this.realm());
  }

  realm() {
    const k = this.kingdom, g = this.game;
    const army = g.army().length, f = k.forecast(army), h = Math.round(k.happiness);
    const fair = k.fairRefusal(g.gold);
    return `
      <p class="sub">Din <b>${k.day}</b> · ${clockWord(k.hour)} · Fauj ${army}</p>
      <div class="stats">
        <div><span>Praja</span><b>${k.pop}<small> / ${k.capacity}</small></b></div>
        <div><span>Khazana</span><b>${g.gold}</b><i>${signed(f.gold)} har din</i></div>
        <div><span>Anaj</span><b>${Math.round(k.food)}</b><i class="${f.food < 0 ? 'red' : ''}">${signed(f.food)} har din</i></div>
      </div>
      <div class="mood"><span>Khushi ${h} · <b>${k.moodWord()}</b></span><div class="bar"><i style="width:${h}%;background:${h >= 55 ? '#5f9e3f' : h >= 30 ? '#c99a2e' : '#b02a20'}"></i></div></div>
      <div class="row"><span>Lagaan</span><div class="seg">${TAXES.map((t, i) => `<button data-do="k-tax" data-v="${i}" class="${k.tax === i ? 'on' : ''}">${t.label}</button>`).join('')}</div></div>
      <p class="ledger">Lagaan +${f.tax}${f.tribute ? ` · Jeete ilaake +${f.tribute}` : ''} · Fauj ka kharch −${f.upkeep}</p>
      <p class="ledger">${k.moodReasons().filter(([, v]) => v).map(([t, v]) => `<span class="${v < 0 ? 'red' : 'good'}">${t} ${signed(v)}</span>`).join(' · ')}</p>
      <div class="foot"><span></span><button data-do="k-fair" ${fair ? 'disabled' : ''}>Mela lagayein (${FAIR_COST.gold} sona, ${FAIR_COST.food} anaj)</button></div>
      ${fair ? `<p class="ledger">${fair}</p>` : ''}`;
  }

  wishes() {
    const list = this.kingdom.pending;
    if (!list.length) return '<p class="sub">Abhi koi fariyaad nahi. Har subah log darbar aate hain.</p>';
    return `<div class="wishes">${list.map(({ id }) => {
      const p = PETITION[id], a = this.game.folk.list.find((o) => o.petition === id);
      return `<button data-do="k-hear" data-v="${id}"><b>${a ? a.folk.name : WHO[p.who]}</b><span>${p.text}</span></button>`;
    }).join('')}</div>`;
  }

  buildings(plot = -1) {
    const k = this.kingdom, g = this.game;
    return `<p class="sub">Sona <b>${g.gold}</b> · Khaali zameen ${k.free()}${plot < 0 ? ' · Devgarh gaon mein banega' : ''}</p>
      <div class="units">${Object.entries(BUILDINGS).map(([type, d]) => {
    const why = k.refusal(type, g.gold), n = k.count(type, true);
    return `<button data-do="k-build" data-v="${type}" ${why ? 'disabled' : ''}><b>${d.label}${n ? ` ×${n}` : ''}</b><span>${d.note}</span><i>${n >= d.max ? 'Poora ho gaya' : `${d.cost} sona`}</i></button>`;
  }).join('')}</div>`;
  }

  build() { return this.buildings(this.plot); }

  petition() {
    const { id, a } = this.wish, p = PETITION[id], k = this.kingdom, g = this.game;
    return `<p class="who">${a ? `${a.folk.name}, ${a.folk.family} logon ka parivaar` : WHO[p.who]}</p>
      <blockquote>${p.text}</blockquote>
      <div class="choices">${p.choices.map((c, i) => {
    const why = k.blocked(c, g.gold);
    const cost = [];
    if (c.build) cost.push(`${BUILDINGS[c.build].cost} sona`);
    if (c.gold) cost.push(`${signed(c.gold)} sona`);
    if (c.food) cost.push(`${signed(c.food)} anaj`);
    return `<button data-do="k-decide" data-v="${i}" ${why ? 'disabled' : ''}><b>${c.label}</b><i>${why || cost.join(' · ')}</i></button>`;
  }).join('')}</div>`;
  }

  talk() {
    const c = this.card;
    const gave = c.a.folk.gift === this.kingdom.day;
    return `<p class="who">${c.job} · ${c.family} logon ka parivaar · ${c.mood}</p>
      ${c.line ? `<blockquote>${c.line}</blockquote>` : ''}
      <p class="concern">${c.concern}</p>
      <div class="foot"><button data-do="k-gift" ${gave || this.game.gold < 10 ? 'disabled' : ''}>Inaam dein (10 sona)</button><button data-do="close" class="primary">Theek hai</button></div>`;
  }

  click(act, v) {
    const g = this.game, hud = this.hud;
    if (act === 'k-tab') this.tab = v;
    else if (act === 'k-tax') g.setTax(+v);
    else if (act === 'k-fair') { if (g.holdFair()) return hud.close(); }
    else if (act === 'k-hear') return this.hear(v);
    else if (act === 'k-decide') { if (g.decide(this.wish.id, +v)) return hud.close(); }
    else if (act === 'k-build') { if (g.order(v, hud.menu === 'build' ? this.plot : undefined)) return hud.close(); }
    else if (act === 'k-gift') g.gift(this.card.a);
    hud.render();
  }

  // the small numbers at the top of the screen
  chips($) {
    const k = this.kingdom, h = Math.round(k.happiness);
    $('pop').textContent = k.pop;
    $('happy').textContent = h;
    $('happy').className = h >= 55 ? 'good' : h >= 30 ? '' : 'red';
    $('food').textContent = Math.round(k.food);
    $('clock').textContent = `Din ${k.day} · ${clockWord(k.hour)}`;
    $('wishCount').textContent = k.pending.length || '';
    const c = this.find(), b = $('useBtn');
    b.hidden = !c;
    if (c && b.textContent !== c.label) b.textContent = c.label;
    this.context = c;
  }

  atHome(x, z) {
    return ['fort', 'village'].some((key) => Math.hypot(x - SITES[key].x, z - SITES[key].z) < SITES[key].r + 30);
  }
}
