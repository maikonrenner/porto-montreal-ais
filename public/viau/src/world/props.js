// Catálogo de objetos do terminal. Cada objeto é uma receita curta: onde pode ficar, quanto custa em
// triângulos, o nível de qualidade mínimo e como se monta. O distribuidor espalha cópias pelas regras,
// com semente fixa, e cada tipo vira uma malha instanciada (uma chamada de desenho por tipo).
import * as THREE from 'three/webgpu';
import { Kit, rng, V3 } from '../util.js';
import { kitMat } from '../materials.js';
import * as L from '../layout.js';

export const CATALOG = new Map();
export function defineProp(p) { CATALOG.set(p.nome, p); return p; }

defineProp({ nome: 'cabeco', minTier: 1, montar: (k) => { k.cyl(0.45, 0.9, 0, 0, 0, '#2b2d30', { seg: 10 }); k.cyl(0.6, 0.18, 0, 0.9, 0, '#2b2d30', { seg: 10 }); } });
defineProp({ nome: 'poste-de-luz', minTier: 0, montar: (k) => {
  k.cyl(0.45, 34, 0, 0, 0, '#9aa0a5', { seg: 8 }); k.box(5, 0.5, 5, 0, 34, 0, '#6f767b');
  for (const [x, z] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8], [0, -2], [0, 2]]) k.box(1.1, 0.8, 0.5, x, 33.4, z, '#fff6d6', { glow: 1 });
} });
defineProp({ nome: 'torre-reefer', minTier: 1, montar: (k) => {
  for (const s of [-1, 1]) k.box(0.3, 8, 0.3, s * 1.2, 0, 0, '#8c949a');
  for (let y = 1; y < 8; y += 2.6) { k.box(2.8, 0.25, 1.4, 0, y, 0, '#8c949a'); k.box(2.2, 0.9, 0.5, 0, y + 0.3, 0.45, '#3d6e8f'); k.box(0.2, 0.2, 0.1, 0.8, y + 0.6, 0.72, '#7dff9a', { glow: 1 }); }
} });
defineProp({ nome: 'barreira-new-jersey', minTier: 1, montar: (k) => { k.box(3, 0.4, 0.7, 0, 0, 0, '#c7c6c0'); k.box(3, 0.5, 0.35, 0, 0.4, 0, '#c7c6c0'); k.box(3, 0.12, 0.36, 0, 0.6, 0, '#e24b2a'); } });
defineProp({ nome: 'cone', minTier: 2, montar: (k) => { k.box(0.5, 0.06, 0.5, 0, 0, 0, '#1d1d1d'); k.cone(0.22, 0.75, 0, 0.06, 0, '#ff6a1a', { top: 0.15 }); k.cyl(0.17, 0.12, 0, 0.42, 0, '#f4f4f4'); } });
defineProp({ nome: 'hidrante', minTier: 2, montar: (k) => { k.cyl(0.18, 0.75, 0, 0, 0, '#d63a2a'); k.cyl(0.22, 0.12, 0, 0.75, 0, '#d63a2a'); k.box(0.5, 0.12, 0.12, 0, 0.45, 0, '#d63a2a'); } });
defineProp({ nome: 'gaiola-de-peacao', minTier: 2, montar: (k) => {
  k.box(2.4, 0.15, 1.6, 0, 0, 0, '#3e4246'); for (const [x, z] of [[-1.15, -0.75], [1.15, -0.75], [-1.15, 0.75], [1.15, 0.75]]) k.box(0.08, 1.2, 0.08, x, 0, z, '#f2c230');
  for (let i = 0; i < 9; i++) k.box(2.1, 0.08, 0.08, 0, 0.2 + (i % 3) * 0.12, -0.5 + Math.floor(i / 3) * 0.5, '#7a7f84');
} });
defineProp({ nome: 'conteiner-escritorio', minTier: 0, montar: (k) => {
  k.box(6.06, 2.7, 2.44, 0, 0, 0, '#e9ecee'); k.box(6.1, 0.15, 2.5, 0, 2.7, 0, '#9aa0a5');
  for (const x of [-1.6, 0.4, 2.0]) k.box(1.0, 0.9, 0.06, x, 1.3, -1.25, '#ffd99a', { glow: 1 });
  k.box(0.9, 2.0, 0.06, -2.4, 0, -1.25, '#5c6670'); k.box(1.2, 0.6, 0.8, -2.4, 0, -1.7, '#8c949a');
} });
defineProp({ nome: 'carro-estacionado', minTier: 1, montar: (k, r) => {
  const c = r.pick(['#c0392b', '#2c3e50', '#ecf0f1', '#7f8c8d', '#2980b9', '#1b1b1b', '#bdc3c7']);
  k.box(4.4, 0.9, 1.8, 0, 0.35, 0, c); k.box(2.4, 0.7, 1.7, -0.3, 1.25, 0, c); k.box(0.1, 0.5, 1.5, 0.92, 1.35, 0, '#9fb6c6');
  for (const x of [-1.4, 1.4]) for (const s of [-0.85, 0.85]) k.cyl(0.35, 0.3, x, 0.35, s, '#141516', { rx: Math.PI / 2, center: true, seg: 8 });
}, variantes: 6 });
defineProp({ nome: 'picape', minTier: 1, montar: (k, r) => {
  const c = r.pick(['#ffffff', '#f2c230', '#d35400']);
  k.box(5.4, 1.0, 2.0, 0, 0.4, 0, c); k.box(2.3, 0.9, 1.9, 0.6, 1.4, 0, c); k.box(0.1, 0.6, 1.7, 1.76, 1.5, 0, '#9fb6c6');
  k.box(0.4, 0.15, 1.4, 0.6, 2.3, 0, '#ffa31a', { glow: 1 });
  for (const x of [-1.7, 1.7]) for (const s of [-0.95, 0.95]) k.cyl(0.4, 0.3, x, 0.4, s, '#141516', { rx: Math.PI / 2, center: true, seg: 8 });
}, variantes: 3 });
defineProp({ nome: 'arvore', minTier: 0, montar: (k, r) => {
  const h = r.range(5, 8); k.cyl(0.22, h * 0.5, 0, 0, 0, '#5a4330');
  const g = r.pick(['#4f7a3a', '#5d8a42', '#43692f', '#6a8f3c']);
  k.cone(2.0, h * 0.75, 0, h * 0.35, 0, g, { seg: 7, top: 0.1 }); k.cone(1.4, h * 0.5, 0, h * 0.7, 0, g, { seg: 7, top: 0 });
}, variantes: 5 });
defineProp({ nome: 'cacamba', minTier: 2, montar: (k, r) => { const c = r.pick(['#2e7d32', '#1565c0', '#455a64']); k.box(2.2, 1.4, 1.4, 0, 0, 0, c); k.box(2.3, 0.12, 1.5, 0, 1.4, 0, '#263238'); }, variantes: 3 });
defineProp({ nome: 'bobina-de-cabo', minTier: 2, montar: (k) => { k.cyl(1.0, 0.25, 0, 1.0, -0.5, '#8d6e4f', { rx: Math.PI / 2, center: true, seg: 12 }); k.cyl(1.0, 0.25, 0, 1.0, 0.5, '#8d6e4f', { rx: Math.PI / 2, center: true, seg: 12 }); k.cyl(0.7, 0.8, 0, 1.0, 0, '#1d1d1d', { rx: Math.PI / 2, center: true, seg: 12 }); } });
defineProp({ nome: 'pilha-de-paletes', minTier: 2, montar: (k, r) => { const n = r.int(3, 7); for (let i = 0; i < n; i++) { k.box(1.2, 0.14, 1.0, 0, i * 0.15, 0, '#b08954'); } } , variantes: 3 });
defineProp({ nome: 'placa', minTier: 1, montar: (k) => { k.box(0.1, 2.4, 0.1, 0, 0, 0, '#8c949a'); k.box(1.4, 0.9, 0.06, 0, 2.2, 0, '#1f4e8c'); k.box(1.2, 0.12, 0.07, 0, 2.6, 0, '#ffffff'); } });
defineProp({ nome: 'semaforo', minTier: 1, montar: (k) => { k.box(0.2, 5, 0.2, 0, 0, 0, '#2b2d30'); k.box(0.5, 1.4, 0.5, 0, 4.6, 0, '#1d1f22'); k.box(0.3, 0.3, 0.06, 0, 5.6, -0.27, '#ff3b2a', { glow: 1 }); k.box(0.3, 0.3, 0.06, 0, 4.9, -0.27, '#2bff6a', { glow: 0.6 }); } });
defineProp({ nome: 'banco', minTier: 2, montar: (k) => { k.box(1.8, 0.1, 0.5, 0, 0.45, 0, '#6d4c33'); k.box(1.8, 0.45, 0.08, 0, 0.55, 0.22, '#6d4c33'); for (const x of [-0.8, 0.8]) k.box(0.08, 0.45, 0.45, x, 0, 0, '#2b2d30'); } });
defineProp({ nome: 'pneu-de-rtg', minTier: 2, montar: (k) => { k.cyl(0.85, 0.7, 0, 0.35, 0, '#141516', { seg: 12 }); k.cyl(0.85, 0.7, 0, 1.05, 0, '#141516', { seg: 12 }); } });

const CONTEXTS = {
  // ao longo da beira do cais
  cais: (r, out) => { for (let x = L.BASE.x0 + 6; x < L.BASE.x1 - 4; x += 16) out.push({ nome: 'cabeco', x, z: 1.6, rot: 0 }); },
  // postes de luz em grade no pátio e no avental
  postes: (r, out) => {
    // postes altos em grade (como na foto: nos corredores entre os blocos)
    // fora das pistas e das ligações: entre a pista e as pernas dos RTG, na borda do corredor e nas pontas
    for (const x of [-230.5, -116, 0.5, 106, 226]) for (const z of [40.5, 80.6, 120.6, 165.6]) out.push({ nome: 'poste-de-luz', x, z, rot: 0 });
    for (const [x, z] of [[124, 186], [228, 172], [-160, 186]]) out.push({ nome: 'poste-de-luz', x, z, rot: 0 });
  },
  reefer: (r, out) => { for (const b of L.BLOCKS.filter((b) => b.id.endsWith('2'))) for (let i = 0; i < 3; i++) out.push({ nome: 'torre-reefer', x: b.x1 + 2.2, z: b.lane + 7 + i * 6, rot: Math.PI / 2 }); },
  barreiras: (r, out) => {
    for (let x = L.EMPTIES.x0; x < L.EMPTIES.x1 + 20; x += 3.1) out.push({ nome: 'barreira-new-jersey', x, z: L.EMPTIES.z0 - 2.5, rot: 0 });
    for (let x = L.PARKING.x0; x < L.PARKING.x1; x += 3.1) out.push({ nome: 'barreira-new-jersey', x, z: L.PARKING.z0 - 3, rot: 0 });
    for (let x = L.BASE.x0 + 2; x < L.BASE.x1 - 2; x += 3.1) if (x < L.GATE.lanes[0] - 8 || x > L.GATE.exitX + 8) out.push({ nome: 'barreira-new-jersey', x, z: L.RAIL_TRACKS[0] - 6, rot: 0 });
  },
  cones: (r, out) => { for (let i = 0; i < 26; i++) out.push({ nome: 'cone', x: r.range(-220, 220), z: r.pick([7.5, 30.5, 42]) + r.range(-0.6, 0.6), rot: r() * 6 }); for (let i = 0; i < 6; i++) out.push({ nome: 'cone', x: L.GATE.lanes[0] - 8 + i * 1.4, z: L.GATE.z0 - 3, rot: 0 }); },
  hidrantes: (r, out) => { for (const b of L.BLOCKS) out.push({ nome: 'hidrante', x: b.x0 - 3, z: b.lane - 4, rot: 0 }); for (let x = L.BASE.x0 + 20; x < L.BASE.x1; x += 70) out.push({ nome: 'hidrante', x, z: L.ROAD_Z[1] + 7, rot: 0 }); },
  peacao: (r, out) => { for (let i = 0; i < 8; i++) out.push({ nome: 'gaiola-de-peacao', x: r.range(-200, 140), z: r.range(38, 42.5), rot: r() < 0.5 ? 0 : 0.2 }); },
  escritorios: (r, out) => {
    out.push({ nome: 'conteiner-escritorio', x: 108, z: 38, rot: 0 }); out.push({ nome: 'conteiner-escritorio', x: 116, z: 38, rot: 0 });
    out.push({ nome: 'conteiner-escritorio', x: L.GATE.exitX + 18, z: L.GATE.z0 + 6, rot: Math.PI / 2 });
    out.push({ nome: 'conteiner-escritorio', x: L.SHED.x1 + 6, z: L.SHED.z0 + 4, rot: Math.PI / 2 });
  },
  estacionamento: (r, out) => {
    for (let x = L.PARKING.x0 + 3.4; x < L.PARKING.x1 - 1; x += 2.8) for (const z of [L.PARKING.z0 + 3.7, L.PARKING.z1 - 3.7]) if (r() < 0.78) out.push({ nome: r() < 0.25 ? 'picape' : 'carro-estacionado', x, z, rot: Math.PI / 2 + (r() < 0.5 ? 0 : Math.PI), v: r.int(0, 5) });
    for (let i = 0; i < 5; i++) out.push({ nome: 'picape', x: r.range(-200, 90), z: r.range(39, 42), rot: 0, v: r.int(0, 2) });
  },
  arvores: (r, out) => {
    for (let x = L.BASE.x0 + 6; x < L.BASE.x1 - 4; x += r.range(9, 15)) out.push({ nome: 'arvore', x, z: L.ROAD_Z[1] + r.range(7.5, 9.5), rot: r() * 6, v: r.int(0, 4) });
    for (let x = L.BASE.x0 + 4; x < L.BASE.x1 - 4; x += r.range(7, 12)) if (x < L.GATE.lanes[0] - 9 || x > L.GATE.exitX + 9) out.push({ nome: 'arvore', x, z: r.range(L.FENCE_Z + 3, L.ROAD_Z[0] - 6), rot: r() * 6, v: r.int(0, 4) });
    for (let x = L.ADMIN.x0 - 2; x < L.ADMIN.x1 + 2; x += 7) out.push({ nome: 'arvore', x, z: L.ADMIN.z1 + 5, rot: r() * 6, v: r.int(0, 4) });
    for (const [x, z] of [[228, 200], [130, 196], [138, 199]]) out.push({ nome: 'arvore', x, z, rot: r() * 6, v: r.int(0, 4) });
  },
  oficina: (r, out) => {
    for (let i = 0; i < 6; i++) out.push({ nome: 'bobina-de-cabo', x: L.SHED.x0 + 4 + i * 3.2, z: L.SHED.z1 + 4, rot: 0 });
    for (let i = 0; i < 8; i++) out.push({ nome: 'pilha-de-paletes', x: L.SHED.x0 + 26 + (i % 4) * 1.8, z: L.SHED.z1 + 3 + Math.floor(i / 4) * 1.6, rot: 0, v: r.int(0, 2) });
    for (let i = 0; i < 6; i++) out.push({ nome: 'pneu-de-rtg', x: L.SHED.x1 - 4 - (i % 3) * 2, z: L.SHED.z1 + 3 + Math.floor(i / 3) * 2, rot: 0 });
    for (let i = 0; i < 3; i++) out.push({ nome: 'cacamba', x: L.SHED.x0 - 4, z: L.SHED.z0 + 4 + i * 3, rot: Math.PI / 2, v: i });
  },
  sinalizacao: (r, out) => {
    for (const x of L.LINKS_X) out.push({ nome: 'placa', x: x + 5.5, z: L.LANES_Z[0] - 4.2, rot: 0 });   // fora da pista, no canto da ligação
    out.push({ nome: 'semaforo', x: L.GATE.lanes[0] - 7, z: L.FENCE_Z + 2, rot: 0 }); out.push({ nome: 'semaforo', x: L.GATE.exitX + 7, z: L.FENCE_Z + 2, rot: 0 });
    for (let x = L.BASE.x0 + 30; x < L.BASE.x1; x += 60) out.push({ nome: 'banco', x, z: L.ROAD_Z[1] + 7, rot: Math.PI });
  },
};

export function buildProps(scene, tier = 3) {
  const r = rng(5252);
  const spots = []; for (const f of Object.values(CONTEXTS)) f(r, spots);
  const groups = new Map();
  for (const s of spots) {
    const p = CATALOG.get(s.nome); if (!p || tier < p.minTier) continue;
    const key = s.nome + ':' + (s.v || 0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const meshes = []; let tris = 0, count = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  for (const [key, list] of groups) {
    const [nome, v] = key.split(':'); const p = CATALOG.get(nome);
    const k = new Kit(); p.montar(k, rng(31 + Number(v) * 7 + nome.length));
    const mesh = new THREE.InstancedMesh(k.build(), kitMat({ rough: 0.7, metal: 0.15 }), list.length);
    list.forEach((s, i) => mesh.setMatrixAt(i, m4.compose(V3(s.x, 0, s.z), q.setFromAxisAngle(V3(0, 1, 0), s.rot || 0), V3(1, 1, 1))));
    mesh.castShadow = nome !== 'cone' && nome !== 'cabeco'; mesh.receiveShadow = true;
    scene.add(mesh); meshes.push(mesh); tris += k.triangles * list.length; count += list.length;
  }
  return { meshes, count, types: groups.size, tris, masts: spots.filter((s) => s.nome === 'poste-de-luz') };
}
