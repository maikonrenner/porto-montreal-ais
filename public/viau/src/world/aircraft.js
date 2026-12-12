// Aviões de verdade sobre o terminal (ADS-B pelo servidor do projeto): quem estiver a até ~7 km da Viau
// aparece no céu da maquete, na posição e no rumo informados, andando entre uma leitura e outra pela
// velocidade (dead reckoning). Perto da maquete a posição é a real; mais longe a distância é comprimida
// e a altitude também (3.000 pés viram ~210 m), senão nada caberia na tela.
import * as THREE from 'three/webgpu';
import { Kit, canvasTex } from '../util.js';
import { kitMat } from '../materials.js';
import * as L from '../layout.js';

const KT = 0.514444, FT = 0.3048, CX = 0, CZ = 110;
function planeGeo(livery) {
  const k = new Kit();
  k.box(34, 3.8, 3.8, 0, 0, 0, '#f2f4f5');                       // fuselagem
  k.box(5, 3, 3.4, 18.5, 0.3, 0, '#e9ecee'); k.box(1.2, 1.1, 3.2, 20.6, 1.6, 0, '#2a3a4a');   // nariz e cabine
  k.box(6, 2.4, 3, -19.5, 0.8, 0, '#e9ecee');                    // cone de cauda
  k.box(9, 0.5, 34, 1, 0.6, 0, '#c9ced2');                       // asas
  k.box(4.5, 0.4, 12, -19, 2.4, 0, '#c9ced2');                   // estabilizador
  k.box(6, 8, 0.5, -19.5, 2.6, 0, livery);                       // deriva com a cor da companhia (genérica)
  for (const s of [-1, 1]) k.box(5.5, 2.2, 2.2, 3.5, -1.6, s * 6.5, '#9aa3aa');   // motores
  k.box(30, 0.5, 3.86, 0, 1.4, 0, livery);                        // faixa
  return k.build();
}
const LIVERIES = ['#c8102e', '#1f4e8c', '#0a7a5a', '#e5a50a', '#4b2e83', '#d35400'];

export class Aircraft {
  constructor(scene) {
    this.scene = scene; this.list = new Map(); this.geos = LIVERIES.map(planeGeo); this.mat = kitMat({ rough: 0.35, metal: 0.3, snow: false });
    const lk = (c) => { const k = new Kit(); k.box(0.9, 0.9, 0.9, 0, 0, 0, c, { glow: 1 }); return k.build(); };
    this.lightGeo = { red: lk('#ff2a1a'), green: lk('#22ff6a'), white: lk('#ffffff') }; this.lightMat = kitMat({ glowGain: 6, snow: false });
    this.t = 0;
  }
  // posição real (metros na maquete) → posição mostrada (comprime o que está longe)
  show(x, z, altFt) {
    const dx = x - CX, dz = z - CZ, r = Math.hypot(dx, dz), R = r < 650 ? r : 650 + (r - 650) * 0.11, k = r > 0 ? R / r : 1;
    return new THREE.Vector3(CX + dx * k, Math.max(110, Math.min(520, 120 + (altFt || 0) * 0.03)), CZ + dz * k);
  }
  make(a) {
    const g = new THREE.Group(), i = parseInt(a.hex.slice(-2), 16) % LIVERIES.length;
    const body = new THREE.Mesh(this.geos[i], this.mat); body.castShadow = true; g.add(body);
    const L2 = (geo, x, y, z) => { const m = new THREE.Mesh(geo, this.lightMat); m.position.set(x, y, z); g.add(m); return m; };
    L2(this.lightGeo.red, 1, 0.8, -17.2); L2(this.lightGeo.green, 1, 0.8, 17.2);      // vermelha à esquerda, verde à direita
    const strobe = L2(this.lightGeo.white, -22, 1, 0), beacon = L2(this.lightGeo.red, 0, -2.2, 0);
    const lab = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false })); lab.position.set(0, 12, 0); lab.scale.set(44, 11, 1); g.add(lab);
    g.scale.setScalar(1.15); this.scene.add(g);
    return { g, strobe, beacon, lab, labText: null, ph: Math.random() * 3 };
  }
  label(o, a) {
    const txt = (a.callsign || a.reg || a.hex).toUpperCase() + (a.alt != null ? '  ' + Math.round(a.alt / 100) * 100 + ' ft' : '');
    if (txt === o.labText) return; o.labText = txt;
    if (o.lab.material.map) o.lab.material.map.dispose();
    o.lab.material.map = canvasTex(256, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(10,17,24,0.72)'; g.beginPath(); g.roundRect(4, 10, w - 8, h - 20, 12); g.fill();
      g.fillStyle = '#ffffff'; g.font = '600 24px "IBM Plex Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2 + 1);
    });
    o.lab.material.needsUpdate = true;
  }
  update(dt, list) {
    this.t += dt;
    const now = Date.now(), seen = new Set();
    for (const a of list || []) {
      if (a.ground || a.lat == null) continue;
      const p0 = L.toLocal(a.lat, a.lon);
      // anda pelo rumo e pela velocidade desde a última posição (no máximo 40 s)
      const age = Math.min(40, Math.max(0, (now - (a.posAt || now)) / 1000)), rel = ((a.track ?? 0) - L.QUAY_BEARING) * Math.PI / 180, v = (a.gs || 0) * KT;
      const x = p0.x + Math.cos(rel) * v * age, z = p0.z - Math.sin(rel) * v * age;
      if (Math.hypot(x - CX, z - CZ) > 7000) continue;
      const altFt = (a.alt || 0) + (a.vrate || 0) / 60 * age;
      let o = this.list.get(a.hex); if (!o) { o = this.make(a); this.list.set(a.hex, o); }
      const want = this.show(x, z, altFt);
      if (!o.init) { o.g.position.copy(want); o.init = true; } else o.g.position.lerp(want, Math.min(1, dt * 1.5));
      o.g.rotation.set(0, Math.atan2(Math.sin(rel), Math.cos(rel)), Math.max(-0.12, Math.min(0.12, (a.vrate || 0) / 9000)), 'YXZ');
      this.label(o, a); seen.add(a.hex);
      o.strobe.visible = ((this.t + o.ph) % 1.2) < 0.08; o.beacon.visible = ((this.t + o.ph) % 1.0) < 0.12;
    }
    for (const [hex, o] of this.list) if (!seen.has(hex)) { this.scene.remove(o.g); if (o.lab.material.map) o.lab.material.map.dispose(); o.lab.material.dispose(); this.list.delete(hex); }
  }
  get count() { return this.list.size; }
}
