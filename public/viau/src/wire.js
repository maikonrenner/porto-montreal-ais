// Wireframe da abertura: o contorno de cada peça da maquete (cais, guindastes, pátio, contêineres, prédios, trilhos),
// tirado das próprias malhas já montadas, num único conjunto de linhas. As linhas aparecem com uma varredura que corre
// ao longo do cais e entra no terminal (frente clara, rastro azul de planta técnica) e somem quando o mundo "acende".
import * as THREE from 'three/webgpu';
import { uniform, positionWorld, vec3, float, smoothstep, mix } from 'three/tsl';
import * as L from './layout.js';
import { nextFrame } from './util.js';

const MAX_SEGMENTS = 900000;          // teto de segmentos (cada um = 2 vértices)
const PER_MESH_MAX = 260000;          // malhas maiores que isto ficam de fora (custo de montar)
const ANGLE = 28;                     // ângulo mínimo entre faces para virar aresta (graus)

export class Wire {
  constructor(scene) {
    this.scene = scene;
    this.sweep = uniform(-400);       // posição da frente da varredura (x + 0,35·z, em metros)
    this.fade = uniform(1);
    this.solid = uniform(-2000);      // frente da materialização: atrás dela o wireframe vira a maquete e se apaga
    this.mesh = null; this.hidden = [];
  }
  // percorre a cena e monta as linhas; devolve a lista do que é "sólido" (para esconder durante o wireframe)
  async build() {
    const out = [];
    let total = 0;
    this.scene.updateMatrixWorld(true);
    const m4 = new THREE.Matrix4(), mi = new THREE.Matrix4(), v = new THREE.Vector3();
    const inside = (o) => {
      // só o que está na maquete: fora dela ficam céu, nuvens, aviões e o sol
      const b = new THREE.Box3().setFromObject(o);
      if (b.isEmpty()) return false;
      const c = b.getCenter(v);
      return c.x > L.BASE.x0 - 60 && c.x < L.BASE.x1 + 60 && c.z > L.BASE.z0 - 60 && c.z < L.BASE.z1 + 60 && c.y < 160;
    };
    const list = [];
    this.scene.traverse((o) => {
      if (!o.isMesh || o.isSprite || o.isPoints || o.isLine || !o.geometry || !o.visible) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (mat && mat.transparent && mat.depthWrite === false) return;      // halos, brilhos, partículas
      list.push(o);
    });
    for (const o of list) {
      if (!inside(o)) continue;
      if (total >= MAX_SEGMENTS) continue;
      let eg;
      try { eg = new THREE.EdgesGeometry(o.geometry, ANGLE); } catch (e) { continue; }
      const base = eg.attributes.position.array, segs = base.length / 6;
      eg.dispose();
      if (!segs || segs > PER_MESH_MAX) continue;
      if (o.isInstancedMesh) {
        const n = Math.min(o.count, Math.floor((MAX_SEGMENTS - total) / segs));
        for (let i = 0; i < n; i++) {
          o.getMatrixAt(i, mi);
          if (Math.abs(mi.determinant()) < 1e-6) continue;   // instância vazia (contêiner fora de uso)
          m4.multiplyMatrices(o.matrixWorld, mi);
          out.push(transform(base, m4)); total += segs;
        }
      } else {
        out.push(transform(base, o.matrixWorld)); total += segs;
      }
      if (out.length % 40 === 0) await nextFrame();
    }
    const n = out.reduce((s, a) => s + a.length, 0), pos = new Float32Array(n);
    let k = 0; for (const a of out) { pos.set(a, k); k += a.length; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.positions = pos;               // o texto da abertura escolhe aqui os destinos dos seus traços
    const mat = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true, fog: false, blending: THREE.AdditiveBlending });
    // frente da varredura: aparece ao passar; perto da frente a linha brilha quase branca, depois fica azul de planta
    // a frente anda ao longo do cais e a peça cresce do chão para cima (os guindastes sobem da base ao topo)
    const front = positionWorld.x.add(positionWorld.z.mul(0.35)), d = this.sweep.sub(front).sub(positionWorld.y.max(0).mul(0.6));
    const glow = float(1).sub(smoothstep(0, 55, d));
    // na frente da materialização a linha esquenta (laranja dos guindastes) e, logo atrás, some dentro da peça sólida
    const ds = this.solid.sub(front), edgeS = float(1).sub(smoothstep(0, 28, ds.abs()));
    mat.colorNode = mix(mix(vec3(0.33, 0.66, 1.0), vec3(1.0, 0.93, 0.8), glow), vec3(1.0, 0.55, 0.2), edgeS);
    mat.opacityNode = smoothstep(0, 4, d).mul(this.fade).mul(float(0.42).add(glow.mul(0.58)).add(edgeS.mul(0.6)))
      .mul(float(1).sub(smoothstep(6, 40, ds).mul(0.92)));
    // camada 1: durante o wireframe a câmera enxerga só esta camada (o mundo some sem mexer na visibilidade de nada)
    this.mesh = new THREE.LineSegments(geo, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 10; this.mesh.layers.set(1);
    this.scene.add(this.mesh);
    this.segments = total;
    return this;
  }
  // só o wireframe (o mundo some) ou o mundo com o wireframe por cima
  only(camera, on) { if (on) camera.layers.set(1); else { camera.layers.set(0); camera.layers.enable(1); } }
  dispose() { if (!this.mesh) return; this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh = null; }
}

function transform(src, m) {
  const out = new Float32Array(src.length), e = m.elements;
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}
