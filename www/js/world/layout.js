// The map: 1 km square. +x east, +z south. The king's lands lie south of the river.
export const SIZE = 1024;
export const HALF = 512;
export const UNIT_SCALE = 0.42;     // game-art units -> metres (people, horses)
export const BUILD_SCALE = 0.6;     // buildings are authored compact; enlarge them

export const ROYAL = 0xa31d25;
export const NORSE = 0x27405e;

export const SITES = {
  fort: { x: 0, z: 230, r: 62, h: 9, name: 'Raja ka Qila', team: 0 },
  village: { x: -155, z: 115, r: 52, h: 7, name: 'Devgarh Gaon', team: 0 },
  jungle: { x: -230, z: -125, r: 34, h: 8, name: 'Jungle Chhavni', team: 1 },
  harbour: { x: 292, z: -150, r: 42, h: 3, name: 'Viking Bandargah', team: 1 },
  pass: { x: 45, z: -235, r: 36, h: 19, name: 'Pahadi Chowki', team: 1 },
  jarl: { x: -45, z: -375, r: 62, h: 15, name: 'Jarl ka Gadh', team: 1 },
};

export const RIVER = [[-520, -5], [-390, -45], [-285, -20], [-215, -32], [-120, -62], [0, -44], [110, -12], [230, -28], [300, -58], [430, -40]];
export const BRIDGE = { x: 0, z: -44, length: 44, width: 7, deck: 2.6 };
export const FORD = { x: -215, z: -32, r: 17 };

export const ROADS = [
  [[0, 186], [0, 150], [8, 90], [-4, 30], [0, -18], [0, -70], [12, -130], [45, -198]],
  [[45, -272], [20, -300], [-30, -318], [-45, -330]],
  [[0, 162], [-60, 150], [-108, 118], [-155, 115]],
  [[12, -130], [90, -140], [170, -128], [252, -150]],
  [[-155, 85], [-190, 40], [-215, -10], [-215, -60], [-230, -95]],
];

export const coastX = (z) => 368 + 26 * Math.sin(z / 85) + 12 * Math.sin(z / 31);

const P = (m, x, z, r = 0, extra = {}) => ({ m, x, z, r, ...extra });
const PI = Math.PI;

// walled square: gate on one side, towers on the corners. `kit` names the pieces and their widths in metres.
const STONE = { gate: 'b_wall_gate', gateW: 21, wall: 'b_wall_long', wallW: 21, tower: 'b_wall_tower_sq', joint: 'b_wall_tower', gap: 2.6, turn: 0 };
const TIMBER = { gate: 'n_wall_gate', gateW: 22.4, wall: 'n_wall_long', wallW: 21, tower: 'n_wall_tower', gap: 3.2, turn: 0 };

function walls(half, gateSide, kit) {
  const out = [];
  const sides = { north: [0, -1, PI], south: [0, 1, 0], west: [-1, 0, -PI / 2], east: [1, 0, PI / 2] };
  for (const [name, [sx, sz, r0]] of Object.entries(sides)) {
    const r = r0 + kit.turn;
    const along = (t) => [sx ? sx * half : t, sz ? sz * half : t];
    if (name === gateSide) {
      const seg = half - kit.gateW / 2, n = Math.max(1, Math.round(seg / kit.wallW));
      for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
        const [x, z] = along(s * (kit.gateW / 2 + (seg / n) * (i + 0.5)));
        out.push(P(kit.wall, x, z, r, { sx: seg / n / kit.wallW }));
      }
      if (kit.joint) for (const s of [-1, 1]) {
        const [x, z] = along(s * (kit.gateW / 2 + 0.6));
        out.push(P(kit.joint, x, z, r));
      }
      const [x, z] = along(0);
      out.push(P(kit.gate, x, z, r, { gap: kit.gap }));
    } else {
      const n = Math.round((2 * half) / kit.wallW);
      for (let i = 0; i < n; i++) {
        const [x, z] = along(-half + ((2 * half) / n) * (i + 0.5));
        out.push(P(kit.wall, x, z, r, { sx: (2 * half) / n / kit.wallW }));
        if (kit.joint && i) {
          const [jx, jz] = along(-half + ((2 * half) / n) * i);
          out.push(P(kit.joint, jx, jz, r));
        }
      }
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(P(kit.tower, sx * half, sz * half, sz > 0 ? 0 : PI));
  return out;
}

export const WALLED = [
  { site: 'fort', half: 44, gate: [0, -44], out: [0, -1] },
  { site: 'jarl', half: 46, gate: [0, 46], out: [0, 1] },
];

// ground the king can build on, and the field that has always been there (offsets from the village square)
export const PLOTS = [[-20, 5], [20, 13], [-20, -27], [-24, 25], [-36, -3], [36, -11], [16, -35], [-8, 45], [-44, 13], [44, 17], [36, -31]];
export const FIELD = [8, 37];

export const PLACEMENTS = {
  fort: [
    ...walls(44, 'north', STONE),
    P('b_fortress', 0, 24, PI), P('c_church', -28, 12, PI, { s: 0.92 }), P('c_blacksmith', 29, 20, -PI / 2), P('c_longhouse', 30, -4, 0, { s: 1.15 }),
    P('c_house', -29, -22, PI / 2, { s: 1.05 }), P('c_house', 28, -26, -PI / 2, { s: 1.05 }),
    P('well', 9, -13), P('crates', 19, 24, 0.4), P('woodpile', 22, 11, 1.3), P('sacks', 24, 5, 0.2), P('crates', 14, -30, 2.1), P('hay', 24, -14, 0.5),
    P('fire', -8, -16),
  ],
  village: [
    P('c_house', -26, -14, 0.7, { s: 1.1 }), P('c_house', -4, -27, 0.1, { s: 1.15 }), P('c_longhouse', 24, -18, -0.6, { s: 1.1 }), P('c_house', 33, 8, -1.5, { s: 1.1 }),
    P('c_house', -31, 14, 1.7, { s: 1.05 }), P('c_longhouse', -10, 32, 1.3, { s: 1.1 }), P('c_farmstead', 23, 32, -2.6), P('c_market', 1, 2, 0.2),
    P('c_church', -42, -38, 0.8), P('well', 14, -4), P('haycart', 11, 18, 0.9), P('hay', 38, 36), P('hay', 41, 27, 1.1),
    P('woodpile', -18, -4, 1.2), P('sacks', 12, 6), P('crates', -13, 10, 1),
  ],
  jungle: [
    P('tent', -14, -8, 0.9), P('n_house', 3, -20, 0, { s: 1.05 }), P('tent', 17, -2, -1.2), P('n_outpost', -19, 13, 0.4), P('n_longhouse', 18, -16, -0.7, { s: 1.2 }),
    P('tent', -17, 1, 1.4), P('fire', 0, 0), P('crates', 9, 10, 0.3), P('woodpile', -8, 11, 0.8), P('banner', 6, 6), P('banner', -6, 6),
  ],
  harbour: [
    P('n_house', -20, -22, 0.5, { s: 1.1 }), P('n_barracks', 9, -28, PI / 2 + 0.1, { s: 1.05 }), P('n_storehouse', -26, 13, 1.9, { s: 1.1 }), P('n_house', 4, 28, 2.9, { s: 1.1 }),
    P('n_defense_tower', 26, -19, 0.3), P('tent', 18, 8, -1.6), P('n_longhouse', -9, 20, 2.4, { s: 1.2 }), P('fire', 0, 0), P('crates', 26, 2, 0.4), P('crates', 29, -6, 1.4), P('sacks', 24, 10),
    P('woodpile', -10, 8, 0.4), P('banner', 10, -8), P('banner', 31, 18),
    P('n_drakkar', 84, -16, 0.35, { water: true }), P('n_snekkja', 98, 30, -0.25, { water: true }), P('n_snekkja', 92, 58, 0.5, { water: true }),
  ],
  pass: [
    P('n_defense_tower', -20, -12, 0.2), P('n_defense_tower', 20, -12, -0.2), P('n_house', 0, -26, 0, { s: 1.1 }), P('tent', -17, 8, 1.2), P('n_longhouse', 18, 6, -1.4, { s: 1.2 }),
    P('n_wall_long', -16, 24, 0, { sx: 0.9 }), P('n_wall_long', 16, 24, 0, { sx: 0.9 }),
    P('fire', 0, 0), P('crates', 8, -10), P('woodpile', -9, -9, 1.6), P('banner', -6, 14), P('banner', 6, 14),
  ],
  jarl: [
    ...walls(46, 'south', TIMBER),
    P('n_jarls_hold', 0, -24, 0, { s: 1.25 }), P('n_temple', -29, -26, 0.5, { s: 1.15 }), P('n_barracks', -30, 6, 0, { s: 1.05 }), P('n_barracks', 30, 4, PI, { s: 1.05 }),
    P('n_blacksmith', 29, -26, -0.6, { s: 1.1 }), P('n_storehouse', 30, 29, -PI / 2), P('n_house', -29, 30, PI / 2),
    P('fire', -9, 12), P('fire', 9, 12), P('banner', -6, 2), P('banner', 6, 2),
    P('crates', 15, 24, 0.7), P('woodpile', -13, 34, 0.2), P('tent', 15, 35, -0.8),
  ],
};
