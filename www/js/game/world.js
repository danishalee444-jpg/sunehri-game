// Campaign data: army, enemy camps, costs.
export const START_ARMY = { guard: 10, spearman: 8, archer: 6, rider: 4 };
export const MAX_ARMY = 48;
export const COSTS = { guard: 40, spearman: 40, archer: 50, rider: 90 };
export const FORGE = {
  costs: [150, 300, 500],
  blade: { label: 'Tez talwarein', note: 'fauj ka waar +14%' },
  mail: { label: 'Mazboot kavach', note: 'fauj ki jaan +16%' },
};
export const LABELS = { guard: 'Talwarbaaz', spearman: 'Bhaala-dhaari', archer: 'Teerandaaz', rider: 'Ghudsawar' };

export const CAMPS = {
  jungle: { units: { raider: 13, huscarl: 3, hunter: 4, berserker: 3 }, reward: 250 },
  harbour: { units: { raider: 16, huscarl: 7, hunter: 6, berserker: 5 }, reward: 350 },
  pass: { units: { huscarl: 12, hunter: 7, berserker: 6, norse_rider: 5 }, reward: 450 },
  jarl: { units: { huscarl: 16, berserker: 9, hunter: 7, norse_rider: 6, jarl: 1 }, reward: 1500 },
};

export const WEAPONS = {
  sword: { type: 'king_sword', label: 'Talwar', icon: '⚔️', dmg: 42, range: 1.9, swing: 0.75, cleave: 3 },
  axe: { type: 'king_axe', label: 'Kulhaadi', icon: '🪓', dmg: 66, range: 1.9, swing: 1.15, cleave: 4, breaks: true },
  spear: { type: 'king_spear', label: 'Bhaala', icon: '🔱', dmg: 38, range: 2.9, swing: 0.95, cleave: 2, antiHorse: 2 },
  bow: { type: 'king_bow', label: 'Dhanush', icon: '🏹', dmg: 46, range: 45, swing: 1.05, ranged: true },
};
