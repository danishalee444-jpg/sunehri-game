// On-screen information, buttons and menus.
import { Minimap } from './minimap.js';
import { COSTS, LABELS, FORGE } from '../game/world.js';
import { SITES } from '../world/layout.js';
import { Court } from './court.js';

const $ = (id) => document.getElementById(id);
const GUIDE = ['jungle', 'harbour', 'pass', 'jarl'];

// a few painted blood blots for the screen
function makeBlots() {
  return [0, 1, 2, 3].map(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 192;
    const g = c.getContext('2d');
    const dot = (x, y, r) => { g.beginPath(); g.ellipse(x, y, r, r * (0.7 + Math.random() * 0.5), Math.random() * 3, 0, 6.3); g.fill(); };
    g.fillStyle = 'rgba(96,4,4,.9)';
    for (let i = 0; i < 12; i++) dot(96 + (Math.random() - 0.5) * 50, 96 + (Math.random() - 0.5) * 50, 8 + Math.random() * 20);
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * 6.3, d = 30 + Math.random() * 62;
      g.fillStyle = `rgba(${90 + Math.random() * 40},4,4,.85)`;
      dot(96 + Math.cos(a) * d, 96 + Math.sin(a) * d, 1 + Math.random() * 6 * (1.2 - d / 100));
    }
    return c.toDataURL();
  });
}

export class Hud {
  constructor(input, audio, settings) {
    this.input = input;
    this.audio = audio;
    this.settings = settings;
    this.menu = null;
    this.timer = 0;
    this.toastTimer = 0;
    this.bannerTimer = 0;
    this.hurtLevel = 0;
    for (const el of document.querySelectorAll('[data-action]')) {
      input.bind(el, el.dataset.action, el.hasAttribute('data-hold'));
    }
    $('panel').addEventListener('click', (e) => this.click(e));
    $('menuBtn').addEventListener('click', () => this.open('pause'));
    $('mapbox').addEventListener('click', () => this.open('map'));
  }

  attach(game, vegetation) {
    this.game = game;
    this.map = new Minimap(game, vegetation);
    this.court = new Court(this, game);
    this.weapon(game.king.weapon, true);
    $('hud').hidden = false;
  }

  get paused() { return this.menu !== null; }

  message(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    this.toastTimer = 3.4;
  }

  // tidings of the realm, shown one after another
  news(text) { (this.tidings ||= []).push(text); }

  // lessons for the first battle, one after another
  hints(list) { this.lessons = list.map(([after, text]) => ({ after, text })); }

  banner(title, sub) {
    $('banner').querySelector('h2').textContent = title;
    $('banner').querySelector('p').textContent = sub;
    $('banner').classList.add('show');
    this.bannerTimer = 4.5;
  }

  // subtitle of a spoken line
  say(name, text, team) {
    const e = $('say');
    e.className = team === 1 ? 'foe show' : 'show';
    e.firstElementChild.textContent = name;
    e.lastElementChild.textContent = text;
    this.sayTimer = 1.6 + text.length * 0.055;
  }

  // short praise in the middle of the screen
  flash(text) {
    const e = $('flash');
    e.textContent = text;
    e.classList.remove('show');
    void e.offsetWidth;
    e.classList.add('show');
  }

  // blood on the glass
  splatter(n) {
    const box = $('splatter');
    this.blots ||= makeBlots();
    for (let i = 0; i < n; i++) {
      if (box.childElementCount > 9) box.firstElementChild.remove();
      const e = document.createElement('i');
      const edge = Math.random() < 0.7, size = 12 + Math.random() * 26;
      e.style.cssText = `width:${size}vmin;height:${size}vmin;left:${edge && Math.random() < 0.5 ? (Math.random() < 0.5 ? -4 : 84) + Math.random() * 14 : Math.random() * 90}%;` +
        `top:${Math.random() * 90 - 5}%;transform:rotate(${(Math.random() * 360) | 0}deg);background-image:url(${this.blots[(Math.random() * this.blots.length) | 0]})`;
      e.addEventListener('animationend', () => e.remove());
      box.append(e);
    }
  }

  hurt(fraction) { this.hurtLevel = Math.min(1, this.hurtLevel + 0.25 + fraction * 3); }

  fallen() { this.banner('Maharaj ghayal hain', 'Qile mein hosh aayega…'); }

  revived() { this.banner('Raja wapas maidaan mein', 'Fauj aapke saath hai'); }

  victory(kills) {
    this.kills = kills;
    this.open('victory');
  }

  weapon(w, quiet = false) {
    $('weaponName').textContent = w.label;
    for (const icon of document.querySelectorAll('.wicon')) icon.hidden = icon.dataset.w !== w.label;
    if (!quiet) this.message(`Hathiyaar: ${w.label}`);
  }

  open(menu) {
    this.menu = menu;
    this.confirmReset = false;
    this.input.held.clear();
    this.render();
  }

  close() {
    this.menu = null;
    $('panel').hidden = true;
  }

  render() {
    const p = $('panel');
    const g = this.game;
    p.hidden = false;
    p.className = `modal ${this.menu}`;
    const head = (title) => `<header><h2>${title}</h2><button data-do="close" aria-label="Band karein">✕</button></header>`;
    if (this.court?.handles(this.menu)) return this.court.render(p, head);
    if (this.menu === 'pause') {
      const q = this.settings.quality;
      p.innerHTML = `<div class="card">${head('Rukiye, Maharaj')}
        <div class="row"><span>Graphics</span><div class="seg">${['auto', 'low', 'medium', 'high'].map((n) =>
          `<button data-do="quality" data-v="${n}" class="${q === n ? 'on' : ''}">${{ auto: 'Auto', low: 'Halka', medium: 'Medium', high: 'High' }[n]}</button>`).join('')}</div></div>
        <div class="row"><span>Khoon-kharaba</span><div class="seg">${[['full', 'Poora'], ['less', 'Kam']].map(([v, t]) => `<button data-do="gore" data-v="${v}" class="${this.settings.gore === v ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="row"><span>Awaaz</span><div class="seg"><button data-do="sound">${this.audio.muted ? 'Band hai' : 'Chalu hai'}</button></div></div>
        <div class="row"><span>Screen</span><div class="seg"><button data-do="fullscreen">Full screen</button></div></div>
        <details><summary>Controls</summary>
          <p><b>Phone:</b> baayein taraf angootha ghumaakar chaliye, daayein taraf swipe karke camera. Buttons se waar, bachav, dhaal, ghoda aur hathiyaar.</p>
          <p><b>Ladai:</b> lagataar teesra waar sabse bhaari hota hai. Dushman ke waar se theek pehle dhaal uthaiye to woh ladkhada jaata hai; tab palat kar maariye.</p>
          <p><b>Fauj:</b> <i>Dhaal-deewar</i> teeron aur hamle ko rokti hai. <i>Teer-varsha</i> sabse ghani bheed par girti hai. <i>Gheraav</i> mein ghudsawar peeche se toot padte hain.</p>
          <p><b>Rajya:</b> <i>Darbar</i> mein lagaan, farmaish, nirmaan aur mela. Gaon mein khaali nishaan par khade hokar imaarat banwaiye; logon ke paas jaakar baat kijiye. Har subah hisaab hota hai.</p>
          <p><b>Keyboard:</b> F baat/kaam · T darbar · WASD chalna · Shift dheere · J/Space/click waar · K/right-click dhaal · C bachav · E ghoda · Q hathiyaar · 1–6 fauj ke hukm · R bharti · M naksha.</p></details>
        <details><summary>Credits</summary>
          <p>Viking imaaratein, ped, insaanon ki animation, hathiyaaron aur yuddh ki awaazein, sangeet: <b>Wildfire Games</b> (0 A.D.), <a href="http://www.wildfiregames.com/" target="_blank" rel="noopener">wildfiregames.com</a>,
          licence <a href="http://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener">CC BY-SA 3.0</a>. Is game ke liye convert aur badle gaye hain; badle hue art par bhi yahi licence hai.
          Kuch textures CGTextures (cgtextures.com) se bane hain.</p>
          <p>Qila aur gaon ki imaaratein: <b>Millennium A.D.</b> (The Council of Modders, Fallen Empire Studio, Scion Development), CC BY-SA 3.0.</p>
          <p>Dialogue computer se banayi awaazein hain: Hindi <b>Kokoro-82M</b> (Apache 2.0), Icelandic <b>Piper / Talrómur</b> (CC BY 4.0); pitch, raftaar aur goonj badli gayi hai.</p>
          <p>Ghoda: "Bay Horse" by <b>vinish.dev</b> (<a href="https://vinish.dev/free-3d-models/" target="_blank" rel="noopener">vinish.dev/free-3d-models</a>),
          licence <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; rang, saaz aur girne ki animation badli/jodi gayi hai.</p>
          <p>Insaani sharir, chehre, kapde aur baal: MakeHuman (CC0). Engine: three.js (MIT).</p></details>
        <div class="foot"><button data-do="reset">Naya game</button><button data-do="close" class="primary">Jaari rakhein</button></div></div>`;
    } else if (this.menu === 'recruit') {
      const army = g.army();
      const near = g.canRecruit();
      p.innerHTML = `<div class="card">${head('Fauj ki Bharti')}
        <p class="sub">${near ? `Sona: <b>${g.gold}</b> · Fauj: <b>${army.length}/${g.maxArmy}</b>` : 'Bharti sirf apne Qile ya Devgarh Gaon mein hoti hai.'}</p>
        <div class="units">${Object.keys(COSTS).map((k) => `<button data-do="recruit" data-v="${k}" ${!near || g.gold < g.price(k) || army.length >= g.maxArmy ? 'disabled' : ''}>
          <b>${LABELS[k]}</b><span>${army.filter((a) => a.kind === k).length} maujood</span><i>${g.price(k)} sona</i></button>`).join('')}</div>
        <h3>Lohaar</h3><div class="units">${['blade', 'mail'].map((k) => {
    const level = g.forge[k], cost = FORGE.costs[level];
    return `<button data-do="forge" data-v="${k}" ${!near || cost === undefined || g.gold < cost ? 'disabled' : ''}><b>${FORGE[k].label} ${'★'.repeat(level)}</b><span>${FORGE[k].note}</span><i>${cost === undefined ? 'Poora ho gaya' : `${cost} sona`}</i></button>`;
  }).join('')}</div></div>`;
    } else if (this.menu === 'map') {
      p.innerHTML = `<div class="card map">${head('Rajya ka Naksha')}<canvas id="bigmap" width="900" height="900"></canvas>
        <p class="sub"><span class="gold">●</span> aapka &nbsp; <span class="red">●</span> dushman</p></div>`;
      this.map.draw($('bigmap'), 0);
    } else if (this.menu === 'victory') {
      p.innerHTML = `<div class="card">${head('VIJAY!')}<p class="sub">Jarl ka gadh gir gaya. Poora Uttar ab aapke parcham tale hai.</p>
        <p class="sub">Dushman maare: <b>${this.kills}</b></p>
        <div class="foot"><button data-do="reset">Naya game</button><button data-do="close" class="primary">Rajya ghoomiye</button></div></div>`;
    }
  }

  click(e) {
    const b = e.target.closest('[data-do]');
    if (!b) {
      if (e.target === $('panel')) this.close();
      return;
    }
    const act = b.dataset.do;
    if (act === 'close') return this.close();
    if (act.startsWith('k-')) return this.court.click(act, b.dataset.v);
    if (act === 'quality') this.settings.setQuality(b.dataset.v);
    else if (act === 'sound') this.audio.setMuted(!this.audio.muted);
    else if (act === 'fullscreen') this.settings.fullscreen();
    else if (act === 'recruit') this.game.recruit(b.dataset.v);
    else if (act === 'gore') this.settings.setGore(b.dataset.v);
    else if (act === 'forge') this.game.upgrade(b.dataset.v);
    else if (act === 'reset') {
      if (!this.confirmReset) {
        this.confirmReset = true;
        b.textContent = 'Pakka? Sab mit jayega';
        return;
      }
      this.settings.reset();
    }
    this.render();
  }

  objective(camYaw) {
    const g = this.game, k = g.king;
    let target = null, label = '';
    if (g.raidCamp) {
      const m = g.raidCamp.members.filter((a) => !a.dead && !a.rout);
      if (m.length) { target = m[0]; label = `${g.raidCamp.label} · ${m.length} dushman`; }
    }
    if (!target) {
      // the camp the king stands in comes first, otherwise the next one on the way north
      const inside = GUIDE.find((n) => !g.captured.has(n) && Math.hypot(k.x - SITES[n].x, k.z - SITES[n].z) < SITES[n].r + 30);
      const key = inside || GUIDE.find((n) => !g.captured.has(n));
      if (key) {
        const camp = g.camps[key];
        const alive = camp.members.filter((a) => !a.dead && !a.rout);
        const site = SITES[key];
        target = inside && alive.length ? alive.reduce((a, b) => (Math.hypot(a.x - k.x, a.z - k.z) < Math.hypot(b.x - k.x, b.z - k.z) ? a : b)) : site;
        label = `${site.name} jeetiye · ${alive.length} dushman`;
      } else label = 'Rajya aapka hai';
    }
    $('objText').textContent = target ? `${label} · ${Math.round(Math.hypot(target.x - k.x, target.z - k.z))}m` : label;
    const arrow = $('objArrow');
    arrow.hidden = !target;
    if (target) {
      const a = Math.atan2(target.x - k.x, target.z - k.z) - camYaw;
      arrow.style.transform = `rotate(${-a}rad)`;
    }
  }

  update(dt, player) {
    this.toastTimer -= dt;
    if (this.lessons?.length && (this.lessons[0].after -= dt) <= 0) this.message(this.lessons.shift().text);
    if (this.tidings?.length && this.toastTimer <= -0.3) this.message(this.tidings.shift());
    this.bannerTimer -= dt;
    if ((this.sayTimer -= dt) <= 0) $('say').classList.remove('show');
    if (this.toastTimer <= 0) $('toast').classList.remove('show');
    if (this.bannerTimer <= 0) $('banner').classList.remove('show');
    this.hurtLevel = Math.max(0, this.hurtLevel - dt * 1.6);
    const k = this.game.king;
    const low = k.hp / k.maxHp < 0.3 && !k.dead ? 0.35 : 0;
    $('vignette').style.opacity = Math.max(low, this.hurtLevel * 0.8).toFixed(2);

    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.12;
    const g = this.game;
    $('hp').style.width = `${(Math.max(0, k.hp) / k.maxHp) * 100}%`;
    $('sta').style.width = `${k.stamina}%`;
    $('gold').textContent = g.gold;
    $('armyCount').textContent = g.army().length;
    this.court.chips($);
    $('recruitBtn').hidden = !g.canRecruit();
    for (const c of ['follow', 'charge', 'hold', 'wall']) $(`cmd-${c}`).classList.toggle('on', g.command === c);
    $('cmd-volley').classList.toggle('on', !!g.volley);
    $('cmd-flank').classList.toggle('on', g.actors.some((a) => a.sweep && !a.dead));
    $('mountBtn').classList.toggle('on', !!k.mount);
    this.map.draw($('minimap'), 230);
    this.objective(player.yaw);

    const boss = g.camps.jarl?.members.find((a) => a.stats.boss);
    const t = boss && !boss.dead && Math.hypot(boss.x - k.x, boss.z - k.z) < 45 ? boss
      : k.target && !k.target.dead && Math.hypot(k.target.x - k.x, k.target.z - k.z) < 30 ? k.target : null;
    $('foe').hidden = !t;
    if (t) {
      $('foeName').textContent = t.stats.name || { raider: 'Viking lutera', berserker: 'Berserker', huscarl: 'Huscarl', hunter: 'Shikari', norse_rider: 'Viking ghudsawar' }[t.kind] || '';
      $('foeHp').style.width = `${(t.hp / t.maxHp) * 100}%`;
    }
  }
}
