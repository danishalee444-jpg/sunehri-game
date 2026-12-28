// The colour of the sky through a day and a night. Values between the listed hours are blended.
import * as THREE from 'three';

//   hour, sun, sun colour, ambient, sky brightness, fog colour, darkness (for torches)
const KEYS = [
  [0, 0.7, 0x9db6ff, 0.95, 0.27, 0x2e3a58, 1],
  [4.6, 0.7, 0x9db6ff, 0.95, 0.27, 0x2e3a58, 1],
  [6, 1.1, 0xffa466, 0.85, 0.62, 0x8d7f86, 0.35],
  [8, 2.3, 0xffe0b4, 1.18, 0.95, 0x9fb0bb, 0],
  [15.5, 2.55, 0xffe7c2, 1.25, 1, 0x9fb0bb, 0],
  [18.2, 1.8, 0xffa255, 1.0, 0.82, 0xa48a80, 0.1],
  [19.6, 0.95, 0xd8847c, 0.98, 0.5, 0x625a78, 0.6],
  [21, 0.7, 0x9db6ff, 0.95, 0.27, 0x2e3a58, 1],
  [24, 0.7, 0x9db6ff, 0.95, 0.27, 0x2e3a58, 1],
].map(([h, sun, sunColor, hemi, sky, fog, dark]) => ({ h, sun, sunColor: new THREE.Color(sunColor), hemi, sky, fog: new THREE.Color(fog), dark }));

export const daylight = { sun: 2.55, sunColor: new THREE.Color(0xffe7c2), hemi: 1.25, sky: 1, fog: new THREE.Color(0x9fb0bb), dark: 0 };

export function setHour(hour) {
  let i = 1;
  while (i < KEYS.length - 1 && KEYS[i].h < hour) i++;
  const a = KEYS[i - 1], b = KEYS[i];
  const t = Math.max(0, Math.min(1, (hour - a.h) / (b.h - a.h || 1)));
  const mix = (k) => a[k] + (b[k] - a[k]) * t;
  daylight.sun = mix('sun');
  daylight.hemi = mix('hemi');
  daylight.sky = mix('sky');
  daylight.dark = mix('dark');
  daylight.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
  daylight.fog.copy(a.fog).lerp(b.fog, t);
  return daylight;
}
