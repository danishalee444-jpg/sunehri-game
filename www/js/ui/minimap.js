// Parchment-style map painted once from the terrain, with live markers on top.
import { SIZE, HALF, SITES, ROADS, BRIDGE } from '../world/layout.js';

const RES = 512;
const PER = RES / SIZE;

export class Minimap {
  constructor(game, vegetation) {
    this.game = game;
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = RES;
    const g = this.base.getContext('2d');
    const img = g.createImageData(RES, RES);
    const t = game.terrain;
    for (let j = 0; j < RES; j++) {
      for (let i = 0; i < RES; i++) {
        const x = i / PER - HALF, z = j / PER - HALF;
        const h = t.height(x, z);
        const shade = 1 + Math.max(-0.35, Math.min(0.35, (t.height(x - 4, z - 4) - h) * -0.07));
        let c;
        if (h < -0.1) c = [62, 92, 108];
        else if (h < 1.2) c = [176, 158, 112];
        else if (h > 44) c = [214, 214, 208];
        else if (h > 28) c = [128, 118, 100];
        else c = [112 + h * 1.2, 122 + h * 0.6, 68 + h * 0.5];
        img.data.set([c[0] * shade, c[1] * shade, c[2] * shade, 255], (j * RES + i) * 4);
      }
    }
    g.putImageData(img, 0, 0);
    const px = (v) => (v + HALF) * PER;
    g.fillStyle = 'rgba(42,62,30,.75)';
    for (const cell of vegetation.cells.values()) {
      for (const it of cell.items) if (it.type < 5) g.fillRect(px(it.x) - 1.5, px(it.z) - 1.5, 3, 3);
    }
    g.strokeStyle = '#c9ae7c';
    g.lineWidth = 2;
    g.lineJoin = 'round';
    for (const road of ROADS) {
      g.beginPath();
      road.forEach(([x, z], i) => (i ? g.lineTo(px(x), px(z)) : g.moveTo(px(x), px(z))));
      g.stroke();
    }
    g.fillStyle = '#5a3d22';
    g.fillRect(px(BRIDGE.x) - 2.5, px(BRIDGE.z - BRIDGE.length / 2), 5, BRIDGE.length * PER);
  }

  marker(g, x, z, r, color) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, z, r, 0, 7);
    g.fill();
  }

  // span: metres shown across the canvas; 0 = whole map
  draw(canvas, span) {
    const g = canvas.getContext('2d');
    const w = canvas.width;
    const king = this.game.king;
    const s = span || SIZE;
    const cx = span ? king.x : 0, cz = span ? king.z : 0;
    const k = w / s;
    const sx = (x) => (x - cx) * k + w / 2, sz = (z) => (z - cz) * k + w / 2;
    g.fillStyle = '#3c4a3a';
    g.fillRect(0, 0, w, w);
    g.drawImage(this.base, sx(-HALF), sz(-HALF), SIZE * k, SIZE * k);
    for (const [key, site] of Object.entries(SITES)) {
      const ours = site.team === 0 || this.game.captured.has(key);
      g.strokeStyle = ours ? '#f0c75a' : '#d9463c';
      g.lineWidth = Math.max(2, w / 180);
      g.beginPath();
      g.arc(sx(site.x), sz(site.z), Math.max(6, site.r * k * 0.8), 0, 7);
      g.stroke();
      if (!span) {
        g.font = `600 ${w / 40}px Georgia, serif`;
        g.textAlign = 'center';
        g.lineWidth = 4;
        g.strokeStyle = 'rgba(0,0,0,.7)';
        g.strokeText(site.name, sx(site.x), sz(site.z) - site.r * k - 5);
        g.fillStyle = ours ? '#ffe2a0' : '#ffb4ac';
        g.fillText(site.name, sx(site.x), sz(site.z) - site.r * k - 5);
      }
    }
    const dot = Math.max(1.8, w / 110);
    for (const a of this.game.actors) {
      if (a.dead || a === king || a.stats.civil) continue;
      this.marker(g, sx(a.x), sz(a.z), span ? dot : dot * 0.55, a.team === 0 ? '#ffe08a' : '#ff5247');
    }
    const horse = this.game.kingHorse;
    if (!horse.rider) this.marker(g, sx(horse.x), sz(horse.z), dot, '#ffffff');
    g.save();
    g.translate(sx(king.x), sz(king.z));
    g.rotate(Math.PI - king.body.yaw);
    g.fillStyle = '#fff';
    g.strokeStyle = '#000';
    g.lineWidth = 1.5;
    const a = Math.max(7, w / 26);
    g.beginPath();
    g.moveTo(0, -a);
    g.lineTo(a * 0.65, a * 0.7);
    g.lineTo(0, a * 0.3);
    g.lineTo(-a * 0.65, a * 0.7);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }
}
