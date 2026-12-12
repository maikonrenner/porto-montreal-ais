// Todos os contêineres parados (no navio, no pátio, no trem) ficam numa só malha instanciada;
// os que estão se movendo (no spreader, no caminhão) ficam numa segunda, atualizada a cada quadro.
// Quando neva, uma terceira malha põe uma camada branca no topo de cada pilha.
import * as THREE from 'three/webgpu';
import { containerMat, U } from './materials.js';
import { rng } from './util.js';

export const L40 = 12.19, L20 = 6.06, CW = 2.44, CH = 2.59;
// cores de contêiner sem marca nenhuma: tons comuns de frota
// cores das companhias que escalam no porto de Montréal, com o peso aproximado de cada uma no pátio:
// Hapag-Lloyd (laranja), MSC (mostarda e branco), CMA CGM (azul), Maersk (azul-claro), OOCL (cinza-azulado), ONE
// (magenta), Evergreen (verde) e as caixas das locadoras (cinza, vermelho-tijolo e bege)
export const CARRIER_BOX = { hapag: '#e2671e', msc: '#c9a23a', mscw: '#e6e2d8', cma: '#24457a', maersk: '#3f8fc2', oocl: '#6f7f8c', one: '#c2306e', evergreen: '#2f7a43' };
const MIX = [[CARRIER_BOX.hapag, 22], [CARRIER_BOX.msc, 12], [CARRIER_BOX.mscw, 8], [CARRIER_BOX.cma, 15], [CARRIER_BOX.maersk, 13], [CARRIER_BOX.oocl, 7],
  [CARRIER_BOX.one, 6], [CARRIER_BOX.evergreen, 5], ['#9aa3a8', 5], ['#b8432f', 4], ['#c9c3b6', 3]];
const MIX_W = MIX.reduce((a, [, w]) => a + w, 0);
export const BOX_COLORS = MIX.map(([c]) => c);
export const pickBoxColor = (r) => { let x = r() * MIX_W; for (const [c, w] of MIX) if ((x -= w) < 0) return c; return MIX[0][0]; };
const R = rng(52);
// seed: variação por caixa (desbotado, ferrugem, de que lado ficam as portas)
export const randomBox = (r = R) => { const reefer = r() < 0.08; return { len: r() < 0.78 ? L40 : L20, color: reefer ? '#e4e7e8' : pickBoxColor(r), reefer, seed: r() }; };

// cada malha instanciada tem a sua geometria, com um atributo por instância: comprimento, semente, reefer
const mkGeo = (cap) => { const g = new THREE.BoxGeometry(1, 1, 1); const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('boxInfo', a); return g; };
const capGeo = new THREE.BoxGeometry(1, 1, 1);
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), Yax = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function setInfo(mesh, i, c) {
  if (c.seed == null) c.seed = Math.random();
  const a = mesh.geometry.attributes.boxInfo; a.setXYZ(i, c.len, c.seed, c.reefer ? 1 : 0); a.needsUpdate = true;
}

export class Containers {
  constructor(scene, cap = 4600) {
    this.mat = containerMat();
    this.mesh = new THREE.InstancedMesh(mkGeo(cap), this.mat, cap);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.free = []; for (let i = cap - 1; i >= 0; i--) { this.free.push(i); this.mesh.setMatrixAt(i, ZERO); }
    this.items = new Map();             // índice → contêiner
    const col = new THREE.Color('#ffffff');
    for (let i = 0; i < cap; i++) this.mesh.setColorAt(i, col);
    scene.add(this.mesh);
    this.dyn = new THREE.InstancedMesh(mkGeo(48), this.mat, 48);
    this.dyn.castShadow = true; this.dyn.frustumCulled = false; this.dyn.count = 0;
    for (let i = 0; i < 48; i++) this.dyn.setColorAt(i, col);
    scene.add(this.dyn);
    this.moving = new Set();
    const capMat = new THREE.MeshStandardMaterial({ color: '#f1f4f7', roughness: 0.95 });
    this.caps = new THREE.InstancedMesh(capGeo, capMat, cap);
    this.caps.frustumCulled = false; this.caps.count = 0; this.caps.receiveShadow = true;
    scene.add(this.caps);
    this.capsDirty = true; this.capT = 0;
    this.columns = new Map();           // chave da coluna → nível de cima
  }
  get count() { return this.items.size; }
  // põe um contêiner parado na posição (x, y da base, z), girado em y
  place(c, x, y, z, rotY = 0, col = null, tier = 0) {
    if (c.idx != null) this.remove(c);
    const i = this.free.pop(); if (i == null) return false;
    c.idx = i; c.x = x; c.y = y; c.z = z; c.rot = rotY; c.col = col; c.tier = tier;
    tmpQ.setFromAxisAngle(Yax, rotY); tmpS.set(c.len, CH, CW); tmpP.set(x, y + CH / 2, z);
    this.mesh.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS));
    this.mesh.setColorAt(i, new THREE.Color(c.color)); setInfo(this.mesh, i, c);
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    this.items.set(i, c);
    if (col) this.columns.set(col, Math.max(this.columns.get(col) ?? -1, tier));
    this.capsDirty = true;
    return true;
  }
  remove(c) {
    if (c.idx == null) return;
    this.mesh.setMatrixAt(c.idx, ZERO); this.mesh.instanceMatrix.needsUpdate = true;
    this.items.delete(c.idx); this.free.push(c.idx);
    if (c.col) { const t = this.columns.get(c.col); if (t === c.tier) this.columns.set(c.col, c.tier - 1); }
    c.idx = null; this.capsDirty = true;
  }
  // contêineres em movimento: cada um tem um Object3D (o spreader ou o caminhão) e um deslocamento
  carry(c, holder, offset = new THREE.Vector3(), rot = 0) { this.remove(c); c.holder = holder; c.offset = offset; c.hrot = rot; this.moving.add(c); }
  drop(c) { this.moving.delete(c); c.holder = null; }
  update(dt) {
    let n = 0;
    for (const c of this.moving) {
      if (n >= 48) break;
      c.holder.updateWorldMatrix(true, false);
      tmpP.copy(c.offset).applyMatrix4(c.holder.matrixWorld);
      c.holder.getWorldQuaternion(tmpQ);
      if (c.hrot) tmpQ.multiply(new THREE.Quaternion().setFromAxisAngle(Yax, c.hrot));
      tmpS.set(c.len, CH, CW);
      this.dyn.setMatrixAt(n, tmpM.compose(tmpP, tmpQ, tmpS));
      this.dyn.setColorAt(n, new THREE.Color(c.color)); setInfo(this.dyn, n, c);
      n++;
    }
    this.dyn.count = n; this.dyn.instanceMatrix.needsUpdate = true; if (this.dyn.instanceColor) this.dyn.instanceColor.needsUpdate = true;
    // camada de neve: refeita só quando as pilhas mudam
    this.capT -= dt;
    const snow = U.snow.value;
    if (snow < 0.04) { this.caps.count = 0; return; }
    if (!this.capsDirty && this.capT > 0) return;
    this.capT = 0.6; this.capsDirty = false;
    let k = 0;
    const h = 0.18 + snow * 0.45;
    for (const c of this.items.values()) {
      if (c.col && (this.columns.get(c.col) ?? -1) > c.tier) continue;
      tmpQ.setFromAxisAngle(Yax, c.rot); tmpS.set(c.len * 0.98, h, CW * 0.96); tmpP.set(c.x, c.y + CH + h / 2, c.z);
      this.caps.setMatrixAt(k++, tmpM.compose(tmpP, tmpQ, tmpS));
    }
    this.caps.count = k; this.caps.instanceMatrix.needsUpdate = true;
  }
}
