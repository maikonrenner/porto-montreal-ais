// Navio porta-contêineres atracado: casco extrudado com proa afinada, superestrutura com a ponte de
// comando perto da popa, tampas de porão e as pilhas de contêineres no convés por baia e fileira.
import * as THREE from 'three/webgpu';
import { Kit, canvasTex, rng } from '../util.js';
import { kitMat, hullMat } from '../materials.js';
import { CH, L40, BOX_COLORS, CARRIER_BOX, pickBoxColor } from '../containers.js';

// pintura pela companhia (o nome do AIS diz qual): costado, faixa abaixo da linha d'água, chaminé e a cor das caixas
// que dominam o convés
const LIVERIES = {
  msc: { hull: '#1b1e22', boot: '#8e2b22', funnel: '#e8b81e', top: '#1b1e22', box: [CARRIER_BOX.msc, CARRIER_BOX.mscw] },
  maersk: { hull: '#3d8fc0', boot: '#8e2b22', funnel: '#3d8fc0', top: '#f2f4f5', box: [CARRIER_BOX.maersk] },
  cma: { hull: '#1c2f58', boot: '#9e2a2b', funnel: '#1c2f58', top: '#c8102e', box: [CARRIER_BOX.cma] },
  hapag: { hull: '#e0661f', boot: '#7b2a21', funnel: '#e0661f', top: '#13304f', box: [CARRIER_BOX.hapag] },
  one: { hull: '#b8195e', boot: '#3b1d2a', funnel: '#b8195e', top: '#1b1e22', box: [CARRIER_BOX.one] },
  evergreen: { hull: '#1d6a3c', boot: '#8e2b22', funnel: '#1d6a3c', top: '#f2f4f5', box: [CARRIER_BOX.evergreen] },
  oocl: { hull: '#2d3f63', boot: '#8e2b22', funnel: '#e9ecee', top: '#c8102e', box: [CARRIER_BOX.oocl] },
  generic: { hull: '#1f3a5a', boot: '#8e2b22', funnel: '#c23a2b', top: '#1b1e22', box: [] },
};
export function liveryKey(name = '') {
  const n = String(name || '').toUpperCase();
  return /^MSC\b/.test(n) ? 'msc' : /MAERSK/.test(n) ? 'maersk' : /^(CMA CGM|APL)\b/.test(n) ? 'cma' : /EXPRESS\b/.test(n) ? 'hapag'
    : /^ONE\b/.test(n) ? 'one' : /^EVER\b/.test(n) ? 'evergreen' : /^OOCL\b/.test(n) ? 'oocl' : 'generic';
}
import * as L from '../layout.js';

// a maquete é um recorte: o que passa da borda (navio chegando ou saindo) é cortado no plano da borda
// os quatro lados da maquete: o que sai dela (navio, trem, carretas, carros) some na borda, como num diorama
export const BASE_CLIP = [new THREE.Plane(new THREE.Vector3(1, 0, 0), -L.BASE.x0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), L.BASE.x1), new THREE.Plane(new THREE.Vector3(0, 0, 1), -L.BASE.z0), new THREE.Plane(new THREE.Vector3(0, 0, -1), L.BASE.z1)];
export function clipToBase() { /* o corte é feito pelo ClippingGroup (WebGPU/WebGL do Three r187) */ }
export function clipGroup(scene) { const g = new THREE.ClippingGroup(); g.clippingPlanes = BASE_CLIP; g.enabled = true; scene.add(g); return g; }

const halfBeamAt = (x, len, beam) => {
  const bowStart = -len / 2 + 46, sternStart = len / 2 - 8;
  if (x < bowStart) { const t = (x + len / 2) / 46; return beam / 2 * Math.sqrt(Math.max(0, t)) * (0.35 + 0.65 * t); }
  if (x > sternStart) return beam / 2 * (1 - 0.25 * ((x - sternStart) / 8) ** 2);
  return beam / 2;
};

export class Ship {
  constructor(scene, containers, opts = {}) {
    this.scene = scene; this.pool = containers;
    this.len = opts.length || L.SHIP.length; this.beam = L.SHIP.beam;
    this.group = new THREE.Group();
    this.group.position.set(L.SHIP.x, 0, L.SHIP.zIn - this.beam / 2);
    this.clip = clipGroup(scene); this.clip.add(this.group);
    this.name = opts.name || null;              // só leva nome o navio real do AIS
    this.flip = 1; this.draft = 9; this.riverDy = 0; this.mmsi = null;
    this.build();
    this.cols = [];
    this.makeSlots();
  }
  build() {
    const len = this.len, beam = this.beam, keel = -13, deck = L.SHIP.deck;
    // casco: contorno visto de cima, extrudado para cima
    const sh = new THREE.Shape(); const N = 40;
    const pts = [];
    for (let i = 0; i <= N; i++) { const x = -len / 2 + (len * i) / N; pts.push([x, halfBeamAt(x, len, beam)]); }
    sh.moveTo(pts[0][0], 0);
    pts.forEach(([x, z]) => sh.lineTo(x, z));
    for (let i = pts.length - 1; i >= 0; i--) sh.lineTo(pts[i][0], -pts[i][1]);
    let eg = new THREE.ExtrudeGeometry(sh, { depth: deck - keel, bevelEnabled: false, curveSegments: 4 }); if (eg.index) eg = eg.toNonIndexed();
    eg.rotateX(-Math.PI / 2); eg.translate(0, keel, 0);
    const P = eg.attributes.position.array, col = [], glow = [];
    const C = (h) => new THREE.Color(h);
    const Lv = LIVERIES[this.livery] || LIVERIES.generic;
    const red = C(Lv.boot), black = C('#1b1e22'), hull = C(Lv.hull), white = C('#e9ecee'), deckC = C('#5d6368');
    for (let i = 0; i < P.length; i += 3) {
      const y = P[i + 1];
      const c = y > deck - 0.05 ? deckC : y > deck - 0.7 ? white : y > -2.2 ? hull : y > -4.6 ? black : red;
      col.push(c.r, c.g, c.b); glow.push(0);
    }
    eg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    eg.setAttribute('glow', new THREE.Float32BufferAttribute(glow, 1));
    eg.computeVertexNormals();
    this.hull = new THREE.Mesh(eg, hullMat());
    this.hull.castShadow = this.hull.receiveShadow = true;
    this.group.add(this.hull);

    // superestrutura, chaminé, mastro, botes, tampas de porão
    const k = new Kit(), r = rng(3);
    const ax = len / 2 - 30;                          // acomodações
    k.box(16, 3, beam - 4, ax, deck, 0, '#dfe3e5');
    for (let f = 0; f < 7; f++) {
      const y = deck + 3 + f * 3, w = f === 6 ? beam + 2 : beam - 8;
      k.box(13, 3, w, ax, y, 0, f === 6 ? '#e9ecee' : '#e3e6e8');
      for (let z = -w / 2 + 1.5; z < w / 2 - 1; z += 2.4) for (const sx of [-6.55, 6.55]) {
        const lit = f === 6 || r() < 0.4;
        k.box(0.08, 1.1, 1.4, ax + sx, y + 1.2, z, lit ? '#ffd99a' : '#33414f', { glow: lit ? 1 : 0 });
      }
    }
    k.box(14, 0.4, beam + 3, ax, deck + 24, 0, '#c9ced1');      // teto da ponte
    k.box(1, 4, 1, ax, deck + 24.4, 0, '#d0d4d6'); k.box(0.3, 6, 0.3, ax, deck + 28, 0, '#d0d4d6');
    // chaminé com faixa
    k.box(7, 14, 8, ax + 12, deck + 3, 0, '#e3e6e8'); k.box(7.2, 2.2, 8.2, ax + 12, deck + 12, 0, Lv.funnel); k.box(7.3, 1.2, 8.3, ax + 12, deck + 16.4, 0, Lv.top);
    { const FK = { msc: ['MSC', '#1b1e22'], maersk: ['MAERSK', '#f2f4f5'], cma: ['CMA CGM', '#f2f4f5'], hapag: ['HAPAG', '#13304f'], one: ['ONE', '#f2f4f5'], evergreen: ['EVERGREEN', '#f2f4f5'], oocl: ['OOCL', '#2d3f63'] }[this.livery];
      if (FK) { const ftex = canvasTex(512, 128, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = FK[1]; g.font = '800 72px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(FK[0], w / 2, h / 2 + 3, w - 16); }); const fmat = new THREE.MeshBasicMaterial({ map: ftex, transparent: true, depthWrite: false }); for (const s of [1, -1]) { const fp = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), fmat); fp.position.set(ax + 12, deck + 12, s * 4.12); if (s < 0) fp.rotation.y = Math.PI; this.group.add(fp); } } }
    // botes salva-vidas laranja
    for (const s of [-1, 1]) k.box(7, 2.2, 2.6, ax + 2, deck + 9, s * (beam / 2 - 1), '#ff6a1a');
    // castelo de proa e mastro
    k.box(18, 2.2, halfBeamAt(-len / 2 + 14, len, beam) * 1.6, -len / 2 + 14, deck, 0, '#5d6368');
    k.box(0.5, 14, 0.5, -len / 2 + 20, deck + 2, 0, '#e3e6e8'); k.box(0.2, 0.2, 6, -len / 2 + 20, deck + 12, 0, '#e3e6e8');
    k.box(0.4, 0.4, 0.4, -len / 2 + 20, deck + 16.2, 0, '#ffefc4', { glow: 1 });
    // escotilhas (tampas de porão) por baia
    for (const b of this.bayXs()) { const hw = Math.min(halfBeamAt(b, len, beam), beam / 2) - 1.2; k.box(12.6, 0.6, hw * 2, b, deck, 0, '#7b8085'); }
    // guarda-corpo e luzes de convés
    for (let x = -len / 2 + 10; x < len / 2 - 6; x += 14) for (const s of [-1, 1]) {
      const hb = halfBeamAt(x, len, beam) - 0.3;
      k.box(0.25, 0.25, 0.25, x, deck + 1.4, s * hb, '#fff2cc', { glow: 1 });
    }
    // quebra-mar (breakwater) no castelo de proa: chapa em V que protege a primeira baia das ondas
    { const bx0 = this.bayXs()[0] - 8.2, hw = halfBeamAt(bx0, len, beam) - 0.6;
      for (const s of [-1, 1]) k.beam(new THREE.Vector3(bx0 - 3, deck + 2.2, 0), new THREE.Vector3(bx0, deck + 2.2, s * hw), 0.35, '#c9ced1');
      for (const s of [-1, 1]) for (let i = 0; i <= 6; i++) { const t = i / 6; k.box(0.3, 4.2, 0.3, bx0 - 3 * (1 - t), deck + 0.1, s * hw * t, '#b8bec2'); }
      k.box(0.25, 4.2, 2 * hw, bx0, deck + 0.1, 0, '#d4d8db'); }
    // guinchos e cabeços de amarração na proa e na popa
    for (const x of [-len / 2 + 8, -len / 2 + 13, len / 2 - 9, len / 2 - 4]) for (const s of [-1, 1]) {
      const hb = halfBeamAt(x, len, beam); k.cyl(0.9, 1.2, x, deck + (x < 0 ? 2.2 : 0), s * hb * 0.45, '#3a6f4a', { rx: Math.PI / 2, center: true, seg: 12 });
      k.cyl(0.35, 0.8, x + 1.8, deck + (x < 0 ? 2.2 : 0), s * (hb - 1.2), '#2a2d31', { seg: 8 });
    }
    // bulbo de proa (abaixo da linha d'água, aparece pela água transparente)
    k.box(9, 4.5, 4.2, -len / 2 - 2.5, -12.5, 0, '#8e2b22');
    // passadiço: janelas corridas na frente e nas asas, e o bote de queda livre na popa
    k.box(0.1, 1.5, beam - 9, ax - 6.6, deck + 22, 0, '#2c3a48', { glow: 0.12 });
    k.box(12, 0.6, beam + 2.6, ax, deck + 20.7, 0, '#e9ecee');   // convés das asas (abaixo do piso, sem faces coincidentes)
    for (const s of [-1, 1]) k.box(0.6, 1.2, 0.6, ax - 5.5, deck + 21.6, s * (beam / 2 + 1), '#e9ecee');
    k.beam(new THREE.Vector3(len / 2 - 2, deck + 6.5, 0), new THREE.Vector3(len / 2 + 3, deck + 2.5, 0), 3.2, '#ff6a1a');
    k.box(1.2, 0.4, 3.6, len / 2 - 3, deck + 5.5, 0, '#5d6368');
    // pontes de amarração entre as baias (dois andares de passarela, onde a tripulação trava as pilhas)
    const bx = this.bayXs();
    for (let i = 0; i < bx.length - 1; i++) {
      const x = bx[i] + 6.7, hw = Math.min(halfBeamAt(x, len, beam), beam / 2) - 1.4;
      for (const y of [deck + 0.6, deck + 3.2]) k.box(0.7, 0.18, hw * 2, x, y, 0, '#8d9399');
      for (let z = -hw; z <= hw + 0.01; z += hw / 3) k.box(0.18, 5.4, 0.18, x, deck + 0.6, z, '#8d9399');
      k.box(0.1, 0.1, hw * 2, x, deck + 5.9, 0, '#c9a227');
    }
    // âncoras nos escovéns da proa e marcas de calado
    for (const s of [-1, 1]) { const ax0 = -len / 2 + 11, hb = halfBeamAt(ax0, len, beam); k.box(2.2, 2.6, 0.5, ax0, deck - 4.2, s * (hb + 0.2), '#1d2024'); k.box(1.6, 2.2, 0.4, ax0, deck - 5.8, s * (hb + 0.35), '#3b3f44'); }
    // luzes de navegação: vermelha a bombordo (+z, lado do cais), verde a boreste, branca na popa
    k.box(0.5, 0.5, 0.5, ax, deck + 22.6, beam / 2 + 1.2, '#ff2a1a', { glow: 1 });
    k.box(0.5, 0.5, 0.5, ax, deck + 22.6, -beam / 2 - 1.2, '#22ff6a', { glow: 1 });
    k.box(0.4, 0.4, 0.4, len / 2 - 1, deck + 2, 0, '#fff6dc', { glow: 1 });
    // cabos de amarração (polipropileno) com catenária até os cabeços do cais
    const qz = -this.groupZ() + 1.6, ropeC = '#e2d6b4', rk2 = new Kit();   // cabos e escada numa malha à parte: somem quando o navio solta
    const lines = [[-len / 2 + 9, -len / 2 - 26], [-len / 2 + 12, -len / 2 - 20], [-len / 2 + 26, -len / 2 + 24], [-len / 2 + 34, -len / 2 + 66],
      [len / 2 - 40, len / 2 - 72], [len / 2 - 14, len / 2 - 12], [len / 2 - 6, len / 2 + 18], [len / 2 - 3, len / 2 + 24]];
    const bk = new Kit(), G = this.group.position;   // cabeços ficam no cais (fora do grupo do navio, não sobem com a maré)
    for (const [sx, qx] of lines) {
      const a = new THREE.Vector3(sx, deck + 0.8, halfBeamAt(sx, len, beam) - 0.2), b = new THREE.Vector3(qx, 0.9, qz);
      const N2 = 10; let prev = a;
      for (let i = 1; i <= N2; i++) { const t = i / N2, p = a.clone().lerp(b, t); p.y -= Math.sin(Math.PI * t) * 1.6; rk2.beam(prev, p, 0.16, ropeC); prev = p; }
      bk.cyl(0.38, 0.9, this.flip * qx + G.x, 0, qz + G.z, '#2a2d31', { seg: 10 }); bk.cyl(0.55, 0.12, this.flip * qx + G.x, 0.9, qz + G.z, '#2a2d31', { seg: 10 });
    }
    // (com o navio espelhado, x local vira -x no mundo)
    const bm = new THREE.Mesh(bk.build(), kitMat({ rough: 0.7, metal: 0.4 })); bm.castShadow = true; this.scene.add(bm); this.bollards = bm;
    // escada de portaló descendo pelo costado até o cais
    { const tp = new THREE.Vector3(len / 2 - 22, deck + 0.4, beam / 2 + 0.6), bt = new THREE.Vector3(len / 2 - 36, 0.35, qz + 0.6);
      rk2.beam(tp, bt, 0.9, '#b9bfc4');
      for (const dz of [-0.5, 0.5]) rk2.beam(tp.clone().add(new THREE.Vector3(0, 1, dz)), bt.clone().add(new THREE.Vector3(0, 1, dz)), 0.06, '#d8dcdf');
      k.box(1.4, 0.2, 1.6, tp.x + 0.6, deck + 0.3, beam / 2 + 0.9, '#b9bfc4'); }
    this.top = new THREE.Mesh(k.build(), kitMat({ rough: 0.6, metal: 0.15 }));
    this.top.castShadow = this.top.receiveShadow = true;
    this.group.add(this.top);
    this.ropes = new THREE.Mesh(rk2.build(), kitMat({ rough: 0.8 })); this.ropes.castShadow = true; this.ropes.visible = this.docked !== false; this.group.add(this.ropes);
    clipToBase(this.group);
    // radar girando no mastro da ponte
    const rk = new Kit(); rk.box(5, 0.35, 0.5, 0, 0, 0, '#e9ecee'); rk.box(0.6, 0.6, 0.6, 0, -0.6, 0, '#9aa0a5');
    this.radar = new THREE.Mesh(rk.build(), kitMat({ rough: 0.5 })); this.radar.position.set(ax, deck + 26.2, 0); this.group.add(this.radar);
    this.paintName(); this.paintDraft();
  }
  groupZ() { return L.SHIP.zIn - this.beam / 2; }
  // o navio flutua: acompanha o nível do rio ao vivo e o calado informado no AIS (9 m é o desenho base)
  setRiver(dy) { this.riverDy = dy; this.applyLift(); }
  get docked() { return this._docked !== false; }
  set docked(v) { this._docked = v; }
  applyLift() {
    const y = this.riverDy + (9 - this.draft);
    this.group.position.y = y;
    // as pilhas do convés estão na malha instanciada (fora do grupo): sobem junto, em passos de 5 cm
    if (Math.abs(y - (this.boxDy || 0)) < 0.05) return;
    this.boxDy = y; this.replaceBoxes();
  }
  replaceBoxes() { for (const col of this.cols) col.list.forEach((c, t) => { if (c.idx != null) { const p = this.worldOf(col, t); this.pool.place(c, p.x, p.y, p.z, 0, col.key, t); } }); }
  worldX(col) { return this.group.position.x + this.flip * col.x; }
  // o navio que está mesmo no cais (AIS): comprimento, boca, calado, para que lado está a proa e onde está atracado.
  // Devolve true quando o casco foi refeito (aí as pilhas do convés precisam ser recarregadas).
  configure(v) {
    const len = Math.max(120, Math.min(420, v.length || L.SHIP.length)), beam = Math.max(18, Math.min(56, v.width || L.SHIP.beam));
    this.draft = Math.max(4, Math.min(15.5, v.draught || 9));
    const hd = v.heading != null ? v.heading : v.cog;
    let flip = this.flip;
    if (hd != null) flip = Math.cos((hd - L.QUAY_BEARING) * Math.PI / 180) > 0 ? -1 : 1;   // proa para nordeste = +x
    let cx = this.group.position.x;
    if (v.lat != null) {
      const p = L.toLocal(v.lat, v.lon), bowDir = -flip;                 // antena → centro do casco pelas medidas A/B
      cx = p.x + (v.dimA != null && v.dimB != null ? (v.dimA - v.dimB) / 2 * bowDir : 0);
    }
    cx = Math.max(L.BASE.x0 + len / 2 + 3, Math.min(L.BASE.x1 - len / 2 - 3, cx));
    this.offBase = v.lat != null && Math.abs(cx - L.toLocal(v.lat, v.lon).x) > len / 2 + 20;
    const livery = v.livery || liveryKey(v.name);
    const changed = livery !== this.livery || Math.abs(len - this.len) > 2 || Math.abs(beam - this.beam) > 0.8 || flip !== this.flip || Math.abs(cx - this.group.position.x) > 1.5;
    if (changed) {
      this.clear();
      this.len = len; this.beam = beam; this.flip = flip; this.livery = livery;
      for (const c of [...this.group.children]) { this.group.remove(c); c.geometry && c.geometry.dispose(); }
      if (this.bollards) { this.scene.remove(this.bollards); this.bollards.geometry.dispose(); }
      this.nameMeshes = null;
      this.group.position.set(cx, this.group.position.y, L.SHIP.zIn - beam / 2); this.group.scale.x = flip;
      this.build(); this.cols = []; this.makeSlots();
    }
    this.applyLift();
    return changed;
  }
  update(dt) {
    if (this.radar && this.visible) this.radar.rotation.y += dt * 2.1;
    const m = this.motion; if (!m) return;
    // manobra: anda ao longo do cais com a proa à frente e encosta/desencosta de lado (rebocadores)
    const G = this.group.position, zB = L.SHIP.zIn - this.beam / 2, off = zB - 72, bowDir = -this.flip;   // afasta 72 m do cais: o casco fica dentro do rio da maquete
    const step = (cur, to, v) => { const d = to - cur; return Math.abs(d) <= v * dt ? to : cur + Math.sign(d) * v * dt; };
    if (m.type === 'arrive') {
      if (m.phase === 'transit') { const left = Math.abs(m.x - G.x); G.x = step(G.x, m.x, Math.max(0.8, Math.min(6, left * 0.05))); if (G.x === m.x) m.phase = 'berth'; }
      else { G.z = step(G.z, zB, Math.max(0.25, Math.min(1.2, Math.abs(zB - G.z) * 0.05))); if (G.z === zB) { this.motion = null; this.docked = true; this.ropes.visible = true; } }
    } else {
      if (m.phase === 'unberth') { G.z = step(G.z, off, Math.max(0.25, Math.min(1.2, Math.abs(off - G.z) * 0.05 + 0.2))); if (G.z === off) m.phase = 'transit'; }
      else { m.v = Math.min(6, (m.v || 0) + dt * 0.25); G.x += bowDir * m.v * dt; if (Math.abs(G.x) > L.BASE.x1 + this.len / 2 + 10) { this.motion = null; this.group.position.z = zB; m.done && m.done(); } }
    }
    this.replaceBoxes();
  }
  // chegada (vista quando o AIS passa a mostrar o navio atracado): entra pela borda da maquete com a proa à frente
  arrive() {
    const G = this.group.position, bowDir = -this.flip, target = G.x;
    this.motion = { type: 'arrive', phase: 'transit', x: target };
    G.x = bowDir > 0 ? L.BASE.x0 - this.len / 2 - 20 : L.BASE.x1 + this.len / 2 + 20; G.z = L.SHIP.zIn - this.beam / 2 - 72;
    this.docked = false; this.ropes.visible = false; this.replaceBoxes();
  }
  // saída (o AIS deixou de mostrar o navio no cais): solta os cabos, afasta de lado e sai pela borda
  depart(done) { if (this.motion) return; this.docked = false; this.ropes.visible = false; this.motion = { type: 'depart', phase: 'unberth', done }; }
  // escala de calado em metros, na proa e na popa, nos dois costados
  paintDraft() {
    const tex = canvasTex(64, 512, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = '#f2f4f5'; g.font = '700 30px "IBM Plex Mono", monospace'; g.textAlign = 'center';
      for (let d = 8; d <= 16; d++) { const y = h - ((d - 7.5) / 9.5) * h; if (d % 2 === 0) g.fillText(d + 'M', w / 2, y); else g.fillRect(w / 2 - 6, y - 12, 12, 4); }
    });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const geo = new THREE.PlaneGeometry(1.3, 9.5);
    for (const x of [-this.len / 2 + 22, this.len / 2 - 5]) for (const s of [-1, 1]) {
      // na proa o costado é inclinado: a placa fica à frente do ponto mais largo dela (senão atravessa o casco e pisca)
      const m = new THREE.Mesh(geo, mat); const hb = Math.max(halfBeamAt(x - 0.7, this.len, this.beam), halfBeamAt(x + 0.7, this.len, this.beam));
      m.position.set(x, -13 + 7.5 + 4.75, s * (hb + 0.12)); if (s < 0) m.rotation.y = Math.PI; m.scale.x = this.flip; this.group.add(m);
    }
    clipToBase(this.group);
  }
  bayXs() {
    const xs = [], len = this.len;
    for (let x = -len / 2 + 30; x < len / 2 - 46; x += 13.4) xs.push(x);
    return xs;
  }
  paintName() {
    if (this.nameMeshes) this.nameMeshes.forEach((m) => { m.parent.remove(m); m.material.map.dispose(); m.material.dispose(); });
    this.nameMeshes = null;
    if (!this.name) return;                       // navio simulado: casco sem nome
    const tex = canvasTex(1024, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = '#f4f6f7'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '800 92px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.fillText(this.name.toUpperCase(), w / 2, h / 2 + 4, w - 20);
    });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const geo = new THREE.PlaneGeometry(38, 4.75);
    const a = new THREE.Mesh(geo, mat); a.position.set(-this.len / 2 + 46, 4.6, -this.beam / 2 - 0.08); a.rotation.y = Math.PI;
    const b = new THREE.Mesh(geo, mat); b.position.set(-this.len / 2 + 46, 4.6, this.beam / 2 + 0.08);
    const c = new THREE.Mesh(new THREE.PlaneGeometry(30, 3.75), mat); c.position.set(this.len / 2 + 0.06, 5.2, 0); c.rotation.y = Math.PI / 2;
    [a, b, c].forEach((m) => { m.scale.x = this.flip; this.group.add(m); });   // desfaz o espelho do casco: o nome sempre legível
    clipToBase(this.group);
    this.nameMeshes = [a, b, c];
  }
  setName(name) { if (name && name !== this.name) { this.name = name; this.paintName(); } }
  // casco sem nome (navio simulado): tira as placas pintadas
  clearName() {
    if (this.nameMeshes) this.nameMeshes.forEach((m) => { m.parent && m.parent.remove(m); m.material.map.dispose(); m.material.dispose(); });
    this.nameMeshes = null; this.name = null;
  }
  // colunas de contêineres no convés (baia × fileira)
  // plano de estiva do convés: baias de 40 pés, fileiras a cada 2,55 m (guias de célula) e altura máxima por baia.
  // Perto da proa as pilhas são mais baixas (visão do passadiço e a proa que se estreita); as fileiras da borda,
  // uma camada a menos. Assim o perfil sobe da proa até a frente da ponte, como num porta-contêineres de verdade.
  makeSlots() {
    const bays = this.bayXs(), nb = bays.length, pitch = 2.55;
    bays.forEach((bx, bi) => {
      const hb = Math.min(halfBeamAt(bx - 6.1, this.len, this.beam), halfBeamAt(bx + 6.1, this.len, this.beam)) - 1.2;
      const rows = Math.max(1, Math.floor((2 * hb) / pitch));
      const fromBow = bi / Math.max(1, nb - 1), base = Math.round(4 + Math.min(1, fromBow * 2.4) * 3);
      for (let r2 = 0; r2 < rows; r2++) {
        const zl = (r2 - (rows - 1) / 2) * pitch, edge = r2 === 0 || r2 === rows - 1;
        this.cols.push({ x: bx, z: zl, list: [], max: base - (edge ? 1 : 0), bay: bi, row: r2, key: 'ship:' + bx.toFixed(1) + ':' + r2 });
      }
    });
    this.nBays = nb;
  }
  // cores da carga: a maior parte é da própria linha do navio, depois dos parceiros do consórcio, e alguns avulsos.
  // Reefers (brancos) ficam nas baias de ré, perto das tomadas e da casa de máquinas.
  boxFor(r, col) {
    const L3 = this.lines || (this.lines = [BOX_COLORS[1], BOX_COLORS[3], BOX_COLORS[5]]);
    const reefBay = col.bay >= this.nBays - 2 && r() < 0.45;
    if (reefBay) return { len: L40, color: '#e4e7e8', reefer: true, seed: r() };
    const u = r(), color = u < 0.45 ? L3[0] : u < 0.7 ? L3[1] : u < 0.85 ? L3[2] : BOX_COLORS[Math.floor(r() * BOX_COLORS.length)];
    return { len: L40, color, reefer: false, seed: r() };
  }
  fill(r, frac = 0.85) {
    // a companhia do navio domina o convés (pela pintura), com dois parceiros de consórcio na proporção do porto;
    // escolhidos pela semente: o mesmo navio sempre com as mesmas cores
    const own = (LIVERIES[this.livery] || LIVERIES.generic).box;
    this.lines = [own[0] || pickBoxColor(r), own[1] || pickBoxColor(r), pickBoxColor(r)];
    const bayLevel = Array.from({ length: this.nBays }, () => Math.max(0.15, Math.min(1, frac + (r() - 0.5) * 0.4)));
    for (const col of this.cols) {
      // na mesma baia as pilhas têm quase a mesma altura (distribuição de peso); uma ou outra fica uma camada abaixo
      const n = Math.max(0, Math.min(col.max, Math.round(col.max * bayLevel[col.bay]) - (r() < 0.15 ? 1 : 0)));
      for (let t = 0; t < n; t++) this.put(col, this.boxFor(r, col));
    }
  }
  // posição no mundo do topo de uma coluna
  worldOf(col, tier) { return new THREE.Vector3(this.worldX(col), (this.boxDy || 0) + L.SHIP.deck + 0.6 + tier * CH, this.group.position.z + col.z); }
  clear() { for (const col of this.cols) { for (const c of col.list) this.pool.remove(c); col.list.length = 0; } }
  put(col, c) {
    const t = col.list.length; const p = this.worldOf(col, t);
    this.pool.place(c, p.x, p.y, p.z, 0, col.key, t); col.list.push(c);
  }
  get boxes() { return this.cols.reduce((s, c) => s + c.list.length, 0); }
  get capacity() { return this.cols.reduce((s, c) => s + c.max, 0); }
  // coluna mais cheia (descarga) ou mais vazia (carga) perto de x
  // sequência de guindaste de verdade: cada guindaste trabalha uma baia por vez. Na descarga tira a camada de
  // cima fileira por fileira (do lado do rio para o do cais); no embarque enche de baixo para cima, do rio para o cais.
  pickCol(x, mode, span = 22, crane = null) {
    const ok = (c) => (mode === 'discharge' ? c.list.length > 0 : c.list.length < c.max);
    const near = this.cols.filter((c) => Math.abs(this.worldX(c) - x) <= span && ok(c));
    if (!near.length) { if (crane) crane.bay = null; return null; }
    let bay = crane && crane.bay != null && near.some((c) => c.bay === crane.bay) ? crane.bay : null;
    if (bay == null) {
      const score = new Map();
      for (const c of near) score.set(c.bay, (score.get(c.bay) || 0) + (mode === 'discharge' ? c.list.length : c.max - c.list.length) - Math.abs(this.worldX(c) - x) * 0.02);
      bay = [...score.entries()].sort((a, b) => b[1] - a[1])[0][0];
      if (crane) crane.bay = bay;
    }
    const inBay = near.filter((c) => c.bay === bay);
    inBay.sort((a, b) => (mode === 'discharge' ? b.list.length - a.list.length : a.list.length - b.list.length) || a.z - b.z);
    return inBay[0];
  }
  set visible(v) { this.group.visible = v; }
  get visible() { return this.group.visible; }
}
