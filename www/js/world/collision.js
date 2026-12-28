// Static obstacles on a fine grid, plus A* path finding on a coarse grid.
import { clamp } from '../core/math.js';
import { HALF, SIZE, BRIDGE } from './layout.js';

const FINE = 0.5;
const FN = SIZE / FINE;
const COARSE = 2;
const CN = SIZE / COARSE;
const DIRS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

export class Collision {
  constructor(terrain) {
    this.terrain = terrain;
    this.fine = new Uint8Array(FN * FN);
    this.coarse = new Uint8Array(CN * CN);
    this.edges = new Uint8Array(CN * CN);     // bit d set: a body can walk to neighbour DIRS[d]
    this.cost = new Float32Array(CN * CN);
    this.g = new Float32Array(CN * CN);
    this.came = new Int32Array(CN * CN);
    this.stamp = new Uint32Array(CN * CN);
    this.closed = new Uint32Array(CN * CN);
    this.run = 0;
    this.heap = [];
  }

  index(x, z) {
    const i = Math.floor((x + HALF) / FINE), j = Math.floor((z + HALF) / FINE);
    return i < 0 || j < 0 || i >= FN || j >= FN ? -1 : j * FN + i;
  }

  circle(x, z, r) {
    for (let dz = -r; dz <= r; dz += FINE) {
      for (let dx = -r; dx <= r; dx += FINE) {
        if (dx * dx + dz * dz > r * r) continue;
        const k = this.index(x + dx, z + dz);
        if (k >= 0) this.fine[k] ||= 1;
      }
    }
  }

  // stamp a model's footprint grid at a world transform; pad thickens thin walls
  footprint(model, x, z, yaw, sx, sz, gap = 0, pad = 0) {
    const fp = model.footprint;
    if (!fp) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let j = 0; j < fp.h; j++) {
      for (let i = 0; i < fp.w; i++) {
        if (!model.grid[j * fp.w + i]) continue;
        const lx = (fp.x + (i + 0.5) * fp.cell) * sx, lz = (fp.z + (j + 0.5) * fp.cell) * sz;
        if (gap && Math.abs(lx) < gap) continue;
        const wx = x + c * lx + s * lz, wz = z - s * lx + c * lz;
        for (let dz = -pad; dz <= pad; dz += FINE) {
          for (let dx = -pad; dx <= pad; dx += FINE) {
            const k = this.index(wx + dx, wz + dz);
            if (k >= 0) this.fine[k] = 2;     // tall: also stops the camera and arrows
          }
        }
      }
    }
  }

  onBridge(x, z) {
    return Math.abs(x - BRIDGE.x) < BRIDGE.width / 2 - 0.4 && Math.abs(z - BRIDGE.z) < BRIDGE.length / 2 + 6;
  }

  solid(x, z) {
    const k = this.index(x, z);
    return k < 0 || this.fine[k] !== 0;
  }

  wall(x, z) {
    const k = this.index(x, z);
    return k >= 0 && this.fine[k] === 2;
  }

  blocked(x, z) {
    if (Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8) return true;
    if (this.solid(x, z)) return true;
    return this.terrain.height(x, z) < -1.0 && !this.onBridge(x, z);
  }

  fits(x, z, r) {
    return !(this.blocked(x + r, z) || this.blocked(x - r, z) || this.blocked(x, z + r) || this.blocked(x, z - r));
  }

  // move a body with sliding; returns the distance actually covered
  move(body, dx, dz, r = 0.32) {
    const x = body.x, z = body.z;
    const h = this.terrain.ground(x, z);
    const ok = (nx, nz) => {
      if (this.blocked(nx, nz)) return false;
      const rise = this.terrain.ground(nx, nz) - h;
      return rise < Math.hypot(nx - x, nz - z) * 1.25 + 0.02;
    };
    const stuck = !this.fits(x, z, r);
    const free = (nx, nz) => ok(nx, nz) && (stuck || this.fits(nx, nz, r));
    if (free(x + dx, z + dz)) {
      body.x += dx;
      body.z += dz;
    } else if (Math.abs(dx) > Math.abs(dz) * 0.3 && free(x + dx, z)) body.x += dx;
    else if (Math.abs(dz) > Math.abs(dx) * 0.3 && free(x, z + dz)) body.z += dz;
    else if (!stuck && this.sidestep(body, dx, dz, free)) {
      // walked round a small obstacle
    } else if (stuck) {
      // pushed inside something: always allow leaving
      body.x += dx;
      body.z += dz;
    }
    return Math.hypot(body.x - x, body.z - z);
  }

  // try turning a little, keeping to the side that worked last time so bodies do not dither
  sidestep(body, dx, dz, free) {
    const side = body.side || 1;
    for (const angle of [0.6 * side, 1.15 * side, -0.6 * side, -1.15 * side, 1.55 * side, -1.55 * side]) {
      const c = Math.cos(angle), s = Math.sin(angle);
      const nx = body.x + (dx * c - dz * s) * 0.85, nz = body.z + (dx * s + dz * c) * 0.85;
      if (free(nx, nz)) {
        body.x = nx;
        body.z = nz;
        body.side = Math.sign(angle);
        return true;
      }
    }
    return false;
  }

  clear(ax, az, bx, bz, width = 0.4) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 0.4);
    const px = d ? (-(bz - az) / d) * width : 0, pz = d ? ((bx - ax) / d) * width : 0;
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
      if (this.blocked(x, z) || this.blocked(x + px, z + pz) || this.blocked(x - px, z - pz)) return false;
    }
    return true;
  }

  // call once after every obstacle has been stamped
  buildNav() {
    for (let cj = 0; cj < CN; cj++) for (let ci = 0; ci < CN; ci++) this.markCell(ci, cj);
    for (let k = 0; k < CN * CN; k++) this.linkCell(k);
  }

  markCell(ci, cj) {
    const per = COARSE / FINE;
    let hits = 0;
    for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) hits += this.fine[(cj * per + j) * FN + ci * per + i] ? 1 : 0;
    const x = (ci + 0.5) * COARSE - HALF, z = (cj + 0.5) * COARSE - HALF;
    const h = this.terrain.height(x, z);
    const slope = Math.max(Math.abs(this.terrain.height(x + 2, z) - h), Math.abs(this.terrain.height(x, z + 2) - h));
    const bridge = this.onBridge(x, z);
    const k = cj * CN + ci;
    this.coarse[k] = hits > 4 || !this.fits(x, z, 0.35) || (h < -0.9 && !bridge) || (slope > 2.3 && !bridge) ? 1 : 0;
    this.cost[k] = h < 0.1 && !bridge ? 2.5 : this.terrain.road(x, z) < 3 ? 0.8 : 1;
  }

  linkCell(k) {
    if (this.coarse[k]) return;
    const ci = k % CN, cj = (k / CN) | 0;
    for (let d = 4; d < 8; d++) {       // the other four directions mirror these
      const [di, dj] = DIRS[d];
      const x = ci + di, y = cj + dj;
      if (x < 0 || y >= CN || x >= CN || this.coarse[y * CN + x]) continue;
      if (di && dj && (this.coarse[cj * CN + x] || this.coarse[y * CN + ci])) continue;
      if (!this.edgeFree(ci, cj, di, dj)) continue;
      this.edges[k] |= 1 << d;
      this.edges[y * CN + x] |= 1 << (7 - d);
    }
  }

  // something was built: redo the path finding around it only
  updateNav(x, z, r) {
    const lo = this.cell(x - r, z - r), hi = this.cell(x + r, z + r);
    const i0 = lo % CN, j0 = (lo / CN) | 0, i1 = hi % CN, j1 = (hi / CN) | 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.markCell(i, j);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * CN + i;
        for (let d = 0; d < 8; d++) {
          const x2 = i + DIRS[d][0], y2 = j + DIRS[d][1];
          if (x2 >= 0 && y2 >= 0 && x2 < CN && y2 < CN) this.edges[y2 * CN + x2] &= ~(1 << (7 - d));
        }
        this.edges[k] = 0;
      }
    }
    for (let j = Math.max(0, j0 - 1); j <= Math.min(CN - 1, j1 + 1); j++) {
      for (let i = Math.max(0, i0 - 1); i <= Math.min(CN - 1, i1 + 1); i++) this.linkCell(j * CN + i);
    }
  }

  edgeFree(ci, cj, di, dj) {
    const ax = (ci + 0.5) * COARSE - HALF, az = (cj + 0.5) * COARSE - HALF;
    const len = Math.hypot(di, dj), px = (-dj / len) * 0.4, pz = (di / len) * 0.4;
    for (let t = 0.2; t < 0.9; t += 0.2) {
      const x = ax + di * COARSE * t, z = az + dj * COARSE * t;
      if (this.solid(x, z) || this.solid(x + px, z + pz) || this.solid(x - px, z - pz)) return false;
    }
    return true;
  }

  cell(x, z) {
    return clamp(Math.floor((z + HALF) / COARSE), 0, CN - 1) * CN + clamp(Math.floor((x + HALF) / COARSE), 0, CN - 1);
  }

  nearestOpen(k) {
    if (!this.coarse[k]) return k;
    const ci = k % CN, cj = (k / CN) | 0;
    for (let r = 1; r < 8; r++) {
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
          const x = ci + i, y = cj + j;
          if (x >= 0 && y >= 0 && x < CN && y < CN && !this.coarse[y * CN + x]) return y * CN + x;
        }
      }
    }
    return k;
  }

  push(node, f) {
    const h = this.heap;
    h.push(node, f);
    let i = h.length / 2 - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p * 2 + 1] <= f) break;
      h[i * 2] = h[p * 2];
      h[i * 2 + 1] = h[p * 2 + 1];
      i = p;
    }
    h[i * 2] = node;
    h[i * 2 + 1] = f;
  }

  pop() {
    const h = this.heap;
    const top = h[0];
    const f = h.pop(), node = h.pop();
    const n = h.length / 2;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && h[c * 2 + 3] < h[c * 2 + 1]) c++;
        if (h[c * 2 + 1] >= f) break;
        h[i * 2] = h[c * 2];
        h[i * 2 + 1] = h[c * 2 + 1];
        i = c;
      }
      h[i * 2] = node;
      h[i * 2 + 1] = f;
    }
    return top;
  }

  // returns a list of [x, z] waypoints (smoothed); a partial path when the goal is unreachable
  path(ax, az, bx, bz, limit = 40000) {
    const start = this.nearestOpen(this.cell(ax, az)), goal = this.nearestOpen(this.cell(bx, bz));
    const gx = goal % CN, gz = (goal / CN) | 0;
    const heur = (k) => {
      const dx = Math.abs((k % CN) - gx), dz = Math.abs(((k / CN) | 0) - gz);
      return Math.max(dx, dz) + 0.414 * Math.min(dx, dz);
    };
    const run = ++this.run;
    this.heap.length = 0;
    this.g[start] = 0;
    this.stamp[start] = run;
    this.came[start] = -1;
    this.push(start, heur(start));
    let best = start, bestH = heur(start), seen = 0;
    while (this.heap.length && seen < limit) {
      const k = this.pop();
      if (this.closed[k] === run) continue;
      this.closed[k] = run;
      seen++;
      if (k === goal) { best = k; break; }
      const h = heur(k);
      if (h < bestH) { bestH = h; best = k; }
      const ci = k % CN, cj = (k / CN) | 0;
      const mask = this.edges[k];
      for (let d = 0; d < 8; d++) {
        if (!(mask & (1 << d))) continue;
        const [di, dj] = DIRS[d];
        const n = (cj + dj) * CN + ci + di;
        if (this.closed[n] === run) continue;
        const g = this.g[k] + (di && dj ? 1.414 : 1) * this.cost[n];
        if (this.stamp[n] === run && this.g[n] <= g) continue;
        this.stamp[n] = run;
        this.g[n] = g;
        this.came[n] = k;
        this.push(n, g + heur(n) * 1.05);
      }
    }
    const cells = [];
    for (let k = best; k >= 0; k = this.came[k]) cells.push([((k % CN) + 0.5) * COARSE - HALF, (((k / CN) | 0) + 0.5) * COARSE - HALF]);
    cells.reverse();
    const out = [];
    let from = [ax, az];
    for (let i = 1; i < cells.length; i++) {
      if (!this.clear(from[0], from[1], cells[i][0], cells[i][1])) {
        from = cells[i - 1];
        out.push(from);
      }
    }
    if (best === goal) out.push([bx, bz]);
    else if (cells.length) out.push(cells[cells.length - 1]);
    return out;
  }
}
