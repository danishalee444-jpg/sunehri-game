// Soft dark patches where men and horses touch the ground: one draw call, works with real shadows switched off.
import * as THREE from 'three';

const MAX = 160, REACH = 62;
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), N = new THREE.Vector3(), P = new THREE.Vector3(), S = new THREE.Vector3();

export class Contact {
  constructor(scene, terrain) {
    this.terrain = terrain;
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      uniforms: { strength: { value: 0.5 } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xz * 2.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float strength; varying vec2 vAt; void main() { float a = max(0.0, 1.0 - dot(vAt, vAt)); gl_FragColor = vec4(0.02, 0.018, 0.012, a * a * strength); }',
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.material, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);
  }

  begin(shadows) {
    this.count = 0;
    this.material.uniforms.strength.value = shadows ? 0.34 : 0.62;
  }

  add(x, z, yaw, width, length, distance) {
    if (this.count >= MAX || distance > REACH) return;
    const t = this.terrain, e = 0.4, y = t.ground(x, z);
    N.set(t.ground(x - e, z) - t.ground(x + e, z), 2 * e, t.ground(x, z - e) - t.ground(x, z + e)).normalize();
    Q.setFromUnitVectors(UP, N).multiply(Y.setFromAxisAngle(UP, yaw));
    this.mesh.setMatrixAt(this.count++, M.compose(P.set(x, y + 0.02, z), Q, S.set(width, 1, length)));
  }

  end() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
