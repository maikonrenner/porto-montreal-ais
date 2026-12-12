// Prédios do terminal: administração, torre de controle, oficina de manutenção, portaria de caminhões
// e o pátio de contêineres vazios com a empilhadeira de alcance.
import * as THREE from 'three/webgpu';
import { Kit, canvasTex, rng } from '../util.js';
import { kitMat } from '../materials.js';
import { randomBox, L40, CH } from '../containers.js';
import * as L from '../layout.js';

function windowsRow(k, x0, x1, y, z, face, r, h = 1.5, step = 3) {
  for (let x = x0 + step / 2; x < x1; x += step) {
    const lit = r() < 0.6 ? 1 : 0;
    k.box(step * 0.62, h, 0.1, x, y, z + face * 0.06, lit ? '#ffdca0' : '#2e3b48', { glow: lit });
  }
}

export function buildBuildings(scene, pool) {
  const k = new Kit(), r = rng(41);
  // prédio administrativo, 3 andares, com janelas em fita
  const A = L.ADMIN, aw = A.x1 - A.x0, ad = A.z1 - A.z0, ah = 12.6;
  k.box(aw, ah, ad, (A.x0 + A.x1) / 2, 0, (A.z0 + A.z1) / 2, '#d9d4c9');
  for (let f = 0; f < 3; f++) {
    const y = 1.4 + f * 4.1;
    windowsRow(k, A.x0, A.x1, y, A.z0, -1, r); windowsRow(k, A.x0, A.x1, y, A.z1, 1, r);
    k.box(aw + 0.2, 0.35, ad + 0.2, (A.x0 + A.x1) / 2, y + 2.4, (A.z0 + A.z1) / 2, '#b7b1a5');
  }
  k.box(aw + 0.6, 0.6, ad + 0.6, (A.x0 + A.x1) / 2, ah, (A.z0 + A.z1) / 2, '#5f6469');
  for (let i = 0; i < 4; i++) k.box(3.2, 1.6, 2.2, A.x0 + 6 + i * 8.6, ah + 0.6, A.z0 + 6, '#a9aeb2');   // ar-condicionado
  k.box(6, 3.2, 0.6, (A.x0 + A.x1) / 2, 0, A.z0 - 0.4, '#3d4b59'); k.box(7, 0.4, 3, (A.x0 + A.x1) / 2, 3.2, A.z0 - 1.6, '#5f6469');
  // mastros com bandeiras do Canadá e do Québec
  for (const [x, c] of [[A.x0 - 4, '#d52b1e'], [A.x0 - 7, '#1d4fa0']]) { k.box(0.16, 11, 0.16, x, 0, A.z0 - 6, '#d0d4d6'); k.box(0.05, 1.6, 2.6, x, 9.2, A.z0 - 7.3, c); }

  // torre de controle do pátio
  const T = L.TOWER;
  k.box(4.2, 18, 4.2, T.x, 0, T.z, '#d9d4c9');
  for (let y = 2; y < 17; y += 3.4) k.box(4.3, 0.3, 4.3, T.x, y, T.z, '#b7b1a5');
  k.box(8.4, 0.6, 8.4, T.x, 18, T.z, '#5f6469');
  k.box(7.8, 3.6, 7.8, T.x, 18.6, T.z, '#2a3846', { glow: 0.55 });
  k.box(8.6, 0.5, 8.6, T.x, 22.2, T.z, '#5f6469'); k.box(0.2, 4, 0.2, T.x + 2, 22.7, T.z, '#d0d4d6'); k.box(0.5, 0.5, 0.5, T.x + 2, 26.6, T.z, '#ff3b2a', { glow: 1 });

  // oficina de manutenção: galpão com portões de enrolar
  const S = L.SHED, sw = S.x1 - S.x0, sd = S.z1 - S.z0;   // o galpão branco da foto
  k.box(sw, 13, sd, (S.x0 + S.x1) / 2, 0, (S.z0 + S.z1) / 2, '#e6e8e9');
  for (let x = S.x0; x <= S.x1; x += 2) k.box(0.25, 13, sd + 0.15, x, 0, (S.z0 + S.z1) / 2, '#cfd3d6');
  k.box(sw + 1, 0.8, sd + 1, (S.x0 + S.x1) / 2, 13, (S.z0 + S.z1) / 2, '#5c6670');
  for (let i = 0; i < 4; i++) {
    const x = S.x0 + 7 + i * 13.5;
    k.box(9, 9, 0.2, x, 0, S.z0 - 0.08, '#c9cdd0');
    for (let y = 0.6; y < 9; y += 0.6) k.box(9, 0.08, 0.25, x, y, S.z0 - 0.12, '#a8aeb2');
    k.box(1.2, 0.5, 0.2, x, 9.3, S.z0 - 0.2, '#fff1c4', { glow: 1 });
  }
  k.box(sw * 0.9, 1.6, 0.3, (S.x0 + S.x1) / 2, 10.6, S.z0 - 0.2, '#1f4e8c');

  // portaria: cobertura sobre as faixas, cabines e cancelas
  const G = L.GATE, gx0 = G.lanes[0] - 5, gx1 = G.exitX + 5, gz = (G.z0 + G.z1) / 2;
  for (const x of [gx0, ...G.lanes.map((x) => x + 4), gx1]) for (const z of [G.z0 + 2, G.z1 - 4]) k.box(0.7, 7.5, 0.7, x, 0, z, '#9aa0a5');
  k.box(gx1 - gx0 + 2, 1.1, G.z1 - G.z0 - 2, (gx0 + gx1) / 2, 7.5, gz - 1, '#e9ecee');
  k.box(gx1 - gx0 + 2.2, 0.5, G.z1 - G.z0 - 1.8, (gx0 + gx1) / 2, 8.6, gz - 1, '#1f4e8c');
  for (const x of [...G.lanes, G.exitX]) {
    k.box(2.2, 2.8, 2.6, x + 4, 0, gz - 4, '#e3e6e8'); k.box(2.25, 1.0, 2.65, x + 4, 1.3, gz - 4, '#ffdca0', { glow: 0.9 });
    k.box(0.45, 1.1, 0.45, x + 2.6, 0, x === G.exitX ? G.z1 - 1 : G.z0 - 0.5, '#2b2d30');   // pedestal da cancela (a de saída fica do lado da rua)
    k.box(0.25, 3.4, 0.25, x + 2.4, 0, gz + 1, '#2b2d30'); k.box(0.5, 1.2, 0.4, x + 2.4, 3.4, gz + 1, '#1b1d20');   // semáforo da cabine
  }
  // passagem de nível: cruz de Santo André (placa “X”) e sinal luminoso dos dois lados do feixe de trilhos
  for (const [x, z] of [[G.lanes[0] - 8, L.RAIL_TRACKS[0] - 4.5], [G.exitX + 8, L.MAINLINE_Z + 4.5]]) {
    k.box(0.25, 4.6, 0.25, x, 0, z, '#d9dde0');
    k.beam(new THREE.Vector3(x - 1.1, 3.4, z), new THREE.Vector3(x + 1.1, 4.4, z), 0.28, '#f4f4f2');
    k.beam(new THREE.Vector3(x - 1.1, 4.4, z), new THREE.Vector3(x + 1.1, 3.4, z), 0.28, '#f4f4f2');
    k.box(1.6, 0.18, 0.18, x, 2.6, z, '#1b1d20'); for (const dx of [-0.65, 0.65]) k.box(0.36, 0.36, 0.2, x + dx, 2.4, z, '#7a1a12');
  }
  // pórtico de OCR na entrada: câmeras leem a placa e o número do contêiner antes da cabine
  { const oz = G.z1 + 3;
    for (const x of [gx0 - 1, gx1 + 1]) k.box(0.6, 7, 0.6, x, 0, oz, '#9aa0a5');
    k.box(gx1 - gx0 + 3, 0.8, 0.8, (gx0 + gx1) / 2, 6.6, oz, '#9aa0a5');
    for (const x of G.lanes) { k.box(0.5, 0.5, 0.9, x - 1.2, 5.9, oz, '#2b2d30'); k.box(0.5, 0.5, 0.9, x + 1.2, 5.9, oz, '#2b2d30'); k.box(0.2, 0.2, 0.1, x - 1.2, 5.9, oz - 0.5, '#9fd0ff', { glow: 0.8 }); } }
  // guarita na saída
  k.box(4, 3, 4, G.exitX + 10, 0, G.z1 - 6, '#d9d4c9'); k.box(4.1, 1, 4.1, G.exitX + 10, 1.6, G.z1 - 6, '#ffdca0', { glow: 0.8 });

  // empilhadeira de alcance (reach stacker) parada no pátio de vazios
  // a Viau tem seis; três ficam aqui, de frente para as pilhas (lança apontando para -x)
  const E = L.EMPTIES;
  for (const [rx, rz] of [[E.x1 + 9, E.z0 + 8], [E.x1 + 9, E.z0 + 22], [E.x1 + 14, E.z0 + 34]]) {
    k.box(9, 2.2, 3.6, rx, 0.9, rz, '#e8b923'); k.box(2.6, 2.4, 2.6, rx + 1, 3.1, rz, '#e8b923'); k.box(2.62, 1.2, 2.62, rx + 1, 3.8, rz, '#a9c4d6', { glow: 0.3 });
    k.beam(new THREE.Vector3(rx + 3, 3, rz), new THREE.Vector3(rx - 6, 13, rz), 1.1, '#e8b923');
    k.box(1.4, 1, 6.2, rx - 6.5, 12.3, rz, '#2b2d30');
    for (const x of [rx - 3, rx + 3]) for (const s of [-1, 1]) k.cyl(1.0, 0.8, x, 1.0, rz + s * 1.6, '#141516', { rx: Math.PI / 2, center: true, seg: 12 });
  }

  const mesh = new THREE.Mesh(k.build(), kitMat({ rough: 0.75, metal: 0.1, glowGain: 2.6 }));
  mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);

  // placas com texto: portaria e oficina
  const sign = (text, sub, w, h, x, y, z, rotY = 0) => {
    const t = canvasTex(1024, 200, (g, cw, ch) => {
      g.fillStyle = '#1f4e8c'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#ffffff'; g.textAlign = 'center';
      g.font = '800 96px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.fillText(text, cw / 2, 108);
      g.font = '600 40px "IBM Plex Mono", monospace'; g.fillText(sub, cw / 2, 168);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.0 }));
    m.position.set(x, y, z); m.rotation.y = rotY; scene.add(m); return m;
  };
  const signs = [
    sign('ENTRÉE CAMIONS', 'TRUCKS IN · SECTION 52', (gx1 - gx0) * 0.8, 3.2, (gx0 + gx1) / 2, 8.9, G.z1 - 0.4 + 0.02, 0),
    sign('ATELIER', 'ENTRETIEN · MAINTENANCE', sw * 0.88, 1.7, (S.x0 + S.x1) / 2, 11.4, S.z0 - 0.6, Math.PI),   // 25 cm à frente da faixa azul (antes encostava e piscava)
  ];

  // pátio de contêineres vazios: pilhas altas, até 6
  const er = rng(97);
  for (let x = E.x0 + 1; x + L40 < E.x1; x += L40 + 1.2) for (let z = E.z0 + 2; z < E.z1 - 2; z += 2.75) {
    const n = er.int(2, 6), col = 'empties:' + x.toFixed(0) + ':' + z.toFixed(1);
    for (let t = 0; t < n; t++) pool.place({ ...randomBox(er), len: L40 }, x + L40 / 2, t * CH, z, 0, col, t);
  }
  // cancelas (giram para cima quando a cabine libera) e luzes vermelho/verde de cada faixa
  const barriers = new Map();
  const bMat = kitMat({ rough: 0.5 }), lMat = kitMat({ rough: 0.4, glowGain: 3 });
  for (const x of [...G.lanes, G.exitX]) {
    const pivot = new THREE.Object3D(); pivot.position.set(x + 2.6, 1.15, x === G.exitX ? G.z1 - 1 : G.z0 - 0.5); scene.add(pivot);
    const bk = new Kit(); for (let i = 0; i < 6; i++) bk.box(0.82, 0.16, 0.14, -0.45 - i * 0.82, -0.08, 0, i % 2 ? '#f4f4f2' : '#e24b2a');
    const boom = new THREE.Mesh(bk.build(), bMat); boom.castShadow = true; pivot.add(boom);
    const lk = new Kit(); lk.box(0.2, 0.32, 0.1, 0, 0, 0, '#ff2a1a', { glow: 1 });
    const red = new THREE.Mesh(lk.build(), lMat); red.position.set(x + 2.4, 4.3, gz + 0.78); scene.add(red);
    const gk = new Kit(); gk.box(0.2, 0.32, 0.1, 0, 0, 0, '#22ff6a', { glow: 1 });
    const green = new THREE.Mesh(gk.build(), lMat); green.position.set(x + 2.4, 3.85, gz + 0.78); green.visible = false; scene.add(green);
    barriers.set(x, { pivot, red, green, a: 0, want: 0 });
  }
  return { mesh, signs, barriers };
}
