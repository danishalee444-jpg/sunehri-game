// Photographic sky cube (no bottom face in the art: fill it with a ground tone).
import * as THREE from 'three';
import { imageURL } from '../core/assets.js';

// The sky melts into the haze above the land, and far mountains keep a trace of their own shading.
// Haze follows the weather through backgroundIntensity: it is the clear fog colour, darker in a storm.
const { backgroundCube } = THREE.ShaderLib;
backgroundCube.fragmentShader = backgroundCube.fragmentShader.replace('#include <tonemapping_fragment>', `
  vec3 haze = vec3(0.347, 0.434, 0.497) * pow(min(backgroundIntensity, 1.0), 1.38);
  // storm clouds: the blue drains away
  float storm = 1.0 - clamp(backgroundIntensity, 0.0, 1.0);
  float grey = dot(gl_FragColor.rgb, vec3(0.3, 0.55, 0.15));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.86, 0.95, 1.05) * (grey * 0.55 + 0.035), clamp(storm * 1.75, 0.0, 1.0));
  float up = normalize(vWorldDirection).y;
  gl_FragColor.rgb = mix(haze, gl_FragColor.rgb, smoothstep(-0.01, 0.2, up));
  #include <tonemapping_fragment>`);
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth ) * 0.9;');

const load = async (url) => {
  const src = await imageURL(url);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error(url));
    img.src = src;
  });
};

export async function loadSky(base = 'assets/env/') {
  const [px, nx, py, pz, nz] = await Promise.all(
    ['left', 'right', 'top', 'front', 'back'].map((f) => load(`${base}sky_${f}.webp`)));
  const ny = document.createElement('canvas');
  ny.width = ny.height = px.width;
  const g = ny.getContext('2d');
  g.fillStyle = '#5c5443';
  g.fillRect(0, 0, ny.width, ny.height);
  const cube = new THREE.CubeTexture([px, nx, py, ny, pz, nz]);
  cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  return cube;
}
