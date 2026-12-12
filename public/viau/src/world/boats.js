// Embarcações de verdade passando pelo rio da maquete (AIS): o navio grande que sai do cais ou passa usa o mesmo casco
// do navio atracado; rebocadores e barcos menores são desenhados aqui, com a medida que o AIS informa.
// A posição segue o AIS (rumo e velocidade entre uma leitura e outra). O rio da maquete tem 170 m: quem está mais longe
// do cais é trazido para dentro dele, na mesma ordem (o mais perto do cais continua mais perto).
import * as THREE from 'three/webgpu';
import { Kit, rng, canvasTex } from '../util.js';
import { kitMat } from '../materials.js';
import * as L from '../layout.js';
import { Ship, clipGroup } from './ship.js';

const BIG = 100;            // a partir daqui (m), desenha com o casco de navio
const EXTRAP_S = 60;        // segue o rumo por no máximo 1 min sem leitura nova

// distância real do cais (m, z negativo) → z dentro do rio da maquete, sem passar da margem nem encostar no cais
function riverZ(z, beam) {
  const near = -(beam / 2 + 4), far = L.BASE.z0 + beam / 2 + 6, d = Math.max(0, -z);
  return near + (far - near) * (1 - Math.exp(-d / 350));
}

function boatMesh(v) {
  const len = Math.max(10, Math.min(90, v.length || 24)), beam = Math.max(4, Math.min(20, v.width || len * 0.36));
  const tug = /reboc|tug|towing/i.test(v.typeText || '') || (len < 40 && /^OCEAN /.test(v.name || ''));
  const k = new Kit(), hull = tug ? '#1d1f22' : '#e9ecee', band = tug ? '#b3261e' : '#1f3a5a', house = tug ? '#f2f2ee' : '#dfe4e8';
  // casco em três partes: corpo, proa afinada e faixa da linha d'água
  k.box(len * 0.78, 2.6, beam, -len * 0.08, -1.2, 0, hull);
  k.box(len * 0.2, 2.6, beam * 0.62, len * 0.39, -1.2, 0, hull);
  k.box(len * 0.98, 0.5, beam * 1.02, 0, -1.4, 0, band);
  // convés, casaria e passadiço (rebocador: casaria à frente, convés de trabalho atrás)
  const hx = tug ? len * 0.12 : -len * 0.05;
  k.box(len * 0.34, 2.6, beam * 0.7, hx, 1.4, 0, house);
  k.box(len * 0.22, 2.0, beam * 0.62, hx + len * 0.02, 4.0, 0, house);
  k.box(len * 0.22 + 0.1, 0.7, beam * 0.64, hx + len * 0.02, 5.0, 0, '#2a3440', { glow: 0.6 });
  k.box(0.5, 4.5, 0.5, hx, 6.0, 0, '#d9d9d4');
  if (tug) { k.box(1.4, 3.2, 1.4, hx - len * 0.1, 4.0, beam * 0.22, '#b3261e'); k.box(1.4, 3.2, 1.4, hx - len * 0.1, 4.0, -beam * 0.22, '#b3261e'); }
  const m = new THREE.Mesh(k.build(), kitMat({ rough: 0.6, metal: 0.1 }));
  m.castShadow = true; m.receiveShadow = true;
  // o nome do AIS pintado nos dois costados, perto da proa (como nos rebocadores do porto)
  const tex = canvasTex(512, 96, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = tug ? '#f4f6f7' : '#1f3a5a'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 70px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.fillText(v.name.toUpperCase(), w / 2, h / 2 + 3, w - 12);
  });
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const nw = Math.min(len * 0.42, 16), geo = new THREE.PlaneGeometry(nw, nw * 96 / 512);
  const a = new THREE.Mesh(geo, mat); a.position.set(len * 0.18, -0.1, beam / 2 + 0.06);
  const b = new THREE.Mesh(geo, mat); b.position.set(len * 0.18, -0.1, -beam / 2 - 0.06); b.rotation.y = Math.PI;
  m.add(a, b);
  return { mesh: m, len, beam };
}

export class Boats {
  constructor(scene, pool) {
    this.scene = scene; this.pool = pool; this.clip = clipGroup(scene);
    this.small = new Map();   // mmsi → { mesh, len, beam, v }
    this.big = null;          // { ship, v }
    this.riverDy = 0;
  }
  // lista nova do AIS (live.passing)
  set(list) {
    const keep = new Set();
    let bigDone = false;
    for (const v of list) {
      if (!v.name) continue;   // só embarcação real, com o nome que o AIS informa (chega a cada 6 min)
      const isBig = (v.length || 0) >= BIG;
      if (isBig && !bigDone) { bigDone = true; this.setBig(v); keep.add('big'); continue; }
      if (isBig) continue;   // um navio grande por vez (os contêineres do convés vêm do mesmo estoque do pátio)
      keep.add(v.mmsi);
      let b = this.small.get(v.mmsi);
      if (!b) { b = boatMesh(v); this.clip.add(b.mesh); this.small.set(v.mmsi, b); }
      b.v = v;
    }
    for (const [id, b] of this.small) if (!keep.has(id)) { this.clip.remove(b.mesh); b.mesh.geometry.dispose(); this.small.delete(id); }
    if (!keep.has('big') && this.big) this.dropBig();
  }
  setBig(v) {
    if (this.big && this.big.v.mmsi !== v.mmsi) this.dropBig();
    if (!this.big) {
      const ship = new Ship(this.scene, this.pool, { length: v.length, name: v.name });
      ship.configure({ length: v.length, width: v.width, draught: v.draught, heading: v.cog ?? v.heading });
      ship.docked = false; if (ship.ropes) ship.ropes.visible = false;
      const container = /cont/i.test(v.typeText || '') || /^MSC |MAERSK|CMA CGM|HAPAG|OOCL|COSCO|EVERGREEN|ZIM /i.test(v.name || '');
      if (container && this.pool.free.length > 2000) ship.fill(rng((+v.mmsi || 1) % 1e6), 0.7);
      ship.paintName();
      this.big = { ship, v };
    }
    this.big.v = v;
  }
  dropBig() { const s = this.big.ship; s.nameMeshes?.forEach((m) => { m.parent?.remove(m); m.material.map.dispose(); m.material.dispose(); }); s.clear(); s.visible = false; this.scene.remove(s.clip); this.big = null; }
  has(mmsi) { return (this.big && this.big.v.mmsi === mmsi) || this.small.has(mmsi); }
  names() { return [...(this.big ? [this.big.v] : []), ...[...this.small.values()].map((b) => b.v)]; }
  setRiver(dy) { this.riverDy = dy; if (this.big) this.big.ship.setRiver(dy); }
  update(dt) {
    const now = Date.now();
    const at = (v) => { const s = Math.min(EXTRAP_S, (now - v.at) / 1000); return { x: v.x + v.vx * s, z: v.z + v.vz * s }; };
    for (const b of this.small.values()) {
      const p = at(b.v), m = b.mesh;
      m.position.set(p.x, L.WATER_Y + this.riverDy + 1.2, riverZ(p.z, b.beam));
      m.rotation.y = -Math.atan2(b.v.vz, b.v.vx);
      m.visible = Math.abs(p.x) < L.BASE.x1 + b.len;
    }
    if (this.big) {
      const { ship, v } = this.big, p = at(v), G = ship.group.position;
      G.x = p.x; G.z = riverZ(p.z, ship.beam);
      ship.visible = Math.abs(p.x) < L.BASE.x1 + ship.len / 2 + 10;
      ship.update(dt); ship.replaceBoxes();
    }
  }
}
