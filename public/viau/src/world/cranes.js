// Guindastes de cais pós-Panamax (STS) e pórticos de pátio sobre pneus (RTG). A estrutura é uma malha
// montada; carro, cabine, cabos e spreader são peças à parte que a operação move.
import * as THREE from 'three/webgpu';
import { Kit, V3 } from '../util.js';
import { kitMat } from '../materials.js';
import * as L from '../layout.js';

const BLUE = '#2c6ea6', WHITE = '#e8ecee', DARK = '#2a2d31', YEL = '#e8b923', ORANGE = '#ff6a1a';
const steel = () => kitMat({ rough: 0.55, metal: 0.35 });

function ropes(n) {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: '#202326', roughness: 0.5, metalness: 0.6 });
  const geo = new THREE.BoxGeometry(0.12, 1, 0.12); geo.translate(0, -0.5, 0);
  const list = [];
  for (let i = 0; i < n; i++) { const r = new THREE.Mesh(geo, m); g.add(r); list.push(r); }
  return { g, list };
}

export class STS {
  constructor(scene, x, idx) {
    this.idx = idx;
    this.group = new THREE.Group(); this.group.position.set(x, 0, 0); scene.add(this.group);
    const k = new Kit();
    const zW = L.RAIL_Z[0], zL = L.RAIL_Z[1], top = 36, gx = 8;   // vão de 18,3 m; altura de elevação ~33,5 m
    // pernas, travessas e truques com rodas
    for (const sx of [-gx, gx]) for (const z of [zW, zL]) {
      k.box(1.8, top, 1.8, sx, 0, z, BLUE);
      k.box(4, 2.2, 7.5, sx, 0, z, DARK);
      for (const dz of [-2.6, -0.9, 0.9, 2.6]) k.cyl(0.55, 0.6, sx, 0.55, z + dz, '#151617', { rz: Math.PI / 2, center: true, seg: 10 });
    }
    for (const sx of [-gx, gx]) { k.box(1.4, 2, zL - zW, sx, 12, (zW + zL) / 2, BLUE); k.box(1.6, 2.4, zL - zW + 2, sx, top - 1.2, (zW + zL) / 2, BLUE); }
    for (const z of [zW, zL]) { k.box(2 * gx + 1.8, 2.4, 1.6, 0, top - 1.2, z, BLUE); k.box(2 * gx, 1.4, 1.2, 0, 12, z, BLUE); }
    // contraventamento em X nas duas faces
    for (const z of [zW, zL]) { k.beam(V3(-gx, 13, z), V3(gx, top - 2, z), 0.7, BLUE); k.beam(V3(gx, 13, z), V3(-gx, top - 2, z), 0.7, BLUE); }
    // escada no lado de terra
    for (let i = 0; i < 9; i++) k.beam(V3(gx + 1.2, 2 + i * 4.4, zL + 1.5), V3(gx + 1.2, 6.4 + i * 4.4, zL - 1.5 + (i % 2) * 3), 0.25, YEL);
    // lança: duas vigas da ponta sobre o rio até o fim sobre a terra
    const z0 = zW - 48, z1 = zL + 15.5, by = 37.5;   // alcance de 48 m sobre o rio e 15,24 m para trás
    for (const sx of [-4.6, 4.6]) {
      k.box(1.2, 3.2, z1 - z0, sx, by, (z0 + z1) / 2, WHITE);
      k.box(1.6, 0.4, z1 - z0, sx, by - 0.3, (z0 + z1) / 2, DARK);   // trilho do carro
    }
    for (let z = z0 + 2; z < z1; z += 8) { k.box(9.2, 0.6, 0.6, 0, by + 2.8, z, WHITE); k.beam(V3(-4.6, by, z), V3(4.6, by + 3, z + 8), 0.35, WHITE); }
    // cavalete em A e estais
    const zc = (zW + zL) / 2, apex = (sx) => V3(sx * 5.5, 64, zc);
    for (const sx of [-1, 1]) {
      k.beam(V3(sx * gx, top, zW), apex(sx), 1.3, WHITE);
      k.beam(V3(sx * gx, top, zL), apex(sx), 1.3, WHITE);
      k.beam(apex(sx), V3(sx * 4.6, by + 3, z0 + 2), 0.45, WHITE);
      k.beam(apex(sx), V3(sx * 4.6, by + 3, z0 / 2), 0.45, WHITE);
      k.beam(apex(sx), V3(sx * 4.6, by + 3, z1 - 3), 0.5, WHITE);
    }
    k.beam(apex(-1), apex(1), 1.1, WHITE);
    k.box(3, 1.6, 3, 0, 63.5, zc, '#c23a2b'); k.box(0.6, 0.6, 0.6, 0, 65.2, zc, '#ff3b2a', { glow: 1 });
    // casa de máquinas atrás
    k.box(13, 7, 11, 0, by + 3.2, z1 - 6, WHITE); k.box(13.2, 1.1, 11.2, 0, by + 8, z1 - 6, BLUE);
    for (let z = z1 - 10; z < z1 - 1; z += 2.4) k.box(13.25, 0.9, 1.2, 0, by + 5.3, z, '#3b4b5b');
    // luzes embaixo da lança
    for (let z = z0 + 6; z < z1; z += 15) for (const sx of [-4.6, 4.6]) k.box(0.7, 0.4, 0.9, sx, by - 0.9, z, '#fff6d8', { glow: 1 });
    this.frame = new THREE.Mesh(k.build(), steel()); this.frame.castShadow = this.frame.receiveShadow = true;
    this.group.add(this.frame);
    // carro com cabine do operador
    const t = new Kit();
    t.box(8.6, 2.2, 7, 0, -1.2, 0, '#d9dde0'); t.box(3.2, 3, 3.4, 0, -4.6, -2.2, '#cfd4d7');
    t.box(3.25, 1.6, 0.1, 0, -3.8, -3.95, '#ffd99a', { glow: 1 });
    t.box(0.1, 1.6, 2.6, 1.63, -3.8, -2.2, '#ffd99a', { glow: 1 });
    this.trolley = new THREE.Mesh(t.build(), steel()); this.trolley.castShadow = true;
    this.trolley.position.set(0, by - 0.4, L.SERVICE_Z); this.group.add(this.trolley);
    // spreader e cabos
    const s = new Kit();
    s.box(12.4, 0.7, 2.6, 0, 0, 0, ORANGE); s.box(3, 1.2, 2.2, 0, 0.7, 0, '#3a3d41');
    for (const sx of [-6, 6]) for (const sz of [-1.2, 1.2]) s.box(0.3, 0.5, 0.3, sx, -0.4, sz, '#202326');
    this.spreader = new THREE.Mesh(s.build(), steel()); this.spreader.castShadow = true;
    this.spreader.position.set(0, 28, L.SERVICE_Z); this.group.add(this.spreader);
    this.cable = ropes(4); this.group.add(this.cable.g);
    this.carry = new THREE.Object3D(); this.carry.position.set(0, -2.6, 0); this.spreader.add(this.carry); // contêiner pendurado
    this.boomY = by - 0.4;
    this.state = 'parado'; this.moves = 0; this.hourMoves = [];
    this.updateCables();
  }
  get x() { return this.group.position.x; }
  updateCables() {
    const tp = this.trolley.position, sp = this.spreader.position, len = Math.max(0.3, tp.y - 2.6 - (sp.y + 1.4));
    const off = [[-1.2, -1], [1.2, -1], [-1.2, 1], [1.2, 1]];
    this.cable.list.forEach((r, i) => { r.position.set(off[i][0], tp.y - 2.6, sp.z + off[i][1]); r.scale.y = len; });
  }
}

export class RTG {
  constructor(scene, block) {
    this.block = block;
    this.group = new THREE.Group(); this.group.position.set(block.x0 + L.BAY * 2, 0, block.lane); scene.add(this.group);
    const k = new Kit(), za = -4, zb = 21.6, gx = 6.6, h = 21;
    for (const sx of [-gx, gx]) for (const z of [za, zb]) {
      k.box(1.1, h, 1.1, sx, 1.2, z, YEL);
      for (const dz of [-0.9, 0.9]) k.cyl(0.85, 0.7, sx, 0.85, z + dz, '#141516', { rz: Math.PI / 2, center: true, seg: 12 });
    }
    for (const z of [za, zb]) { k.box(2 * gx + 1.4, 1.4, 1.6, 0, 1.6, z, YEL); k.box(2 * gx + 1.2, 1.8, 1.4, 0, h, z, YEL); k.beam(V3(-gx, 3, z), V3(gx, h - 0.5, z), 0.45, YEL); }
    for (const sx of [-gx, gx]) k.box(1.4, 2, zb - za + 2.4, sx, h + 0.2, (za + zb) / 2, YEL);
    // cabine da casa de máquinas: a faixa azul passa um pouco acima do teto branco (faces coincidentes piscavam)
    k.box(5, 3.6, 3.2, gx + 1.4, 2.8, zb - 1, '#e9ecee'); k.box(5.1, 0.86, 3.3, gx + 1.4, 5.6, zb - 1, '#2c6ea6');
    k.box(0.5, 0.5, 0.5, gx, h + 2.4, za, '#ffb02e', { glow: 1 }); k.box(0.5, 0.5, 0.5, -gx, h + 2.4, zb, '#ffb02e', { glow: 1 });
    this.frame = new THREE.Mesh(k.build(), steel()); this.frame.castShadow = this.frame.receiveShadow = true; this.group.add(this.frame);
    const t = new Kit(); t.box(14.8, 1.6, 4.4, 0, -0.6, 0, '#d4d8db'); t.box(2.8, 2.4, 2.6, gx - 1.6, -3.2, 1.2, '#cfd4d7'); t.box(2.85, 1.2, 0.1, gx - 1.6, -2.6, -0.12, '#ffd99a', { glow: 1 });
    this.trolley = new THREE.Mesh(t.build(), steel()); this.trolley.position.set(0, h + 1.6, 6); this.trolley.castShadow = true; this.group.add(this.trolley);
    const s = new Kit(); s.box(12.4, 0.6, 2.6, 0, 0, 0, ORANGE); s.box(2.6, 0.9, 2, 0, 0.6, 0, '#3a3d41');
    this.spreader = new THREE.Mesh(s.build(), steel()); this.spreader.position.set(0, 13, 6); this.spreader.castShadow = true; this.group.add(this.spreader);
    this.cable = ropes(4); this.group.add(this.cable.g);
    this.carry = new THREE.Object3D(); this.carry.position.set(0, -2.6, 0); this.spreader.add(this.carry);
    this.topY = h + 1.6;
    this.jobs = []; this.busy = false; this.state = 'parado';
    this.updateCables();
  }
  updateCables() {
    const tp = this.trolley.position, sp = this.spreader.position, len = Math.max(0.3, tp.y - 1.4 - (sp.y + 1.2));
    const off = [[-1, -0.8], [1, -0.8], [-1, 0.8], [1, 0.8]];
    this.cable.list.forEach((r, i) => { r.position.set(off[i][0], tp.y - 1.4, sp.z + off[i][1]); r.scale.y = len; });
  }
}
