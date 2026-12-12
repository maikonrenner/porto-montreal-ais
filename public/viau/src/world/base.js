// A maquete: o chão pintado do terminal, o cais, o rio em corte, as camadas de solo nas laterais,
// a base de madeira com a plaqueta, a cerca, a rue Notre-Dame e os triplex do outro lado.
import * as THREE from 'three/webgpu';
import { Kit, canvasTex, rng, V3 } from '../util.js';
import { kitMat, groundMat, waterMat, waterColumnMat, U } from '../materials.js';
import * as L from '../layout.js';

const W = L.BASE.x1 - L.BASE.x0, D = L.BASE.z1;   // terreno: z de 0 até z1
const PX = 4.4;                                    // pixels por metro na textura do chão

function paintGround() {
  const cw = Math.round(W * PX), ch = Math.round(D * PX);
  return canvasTex(cw, ch, (g) => {
    const X = (x) => (x - L.BASE.x0) * PX, Z = (z) => z * PX;
    const r = rng(7);
    // asfalto com textura de grãos
    g.fillStyle = '#5d6062'; g.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 26000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)'; g.fillRect(r() * cw, r() * ch, 2, 2); }
    // remendos de asfalto
    for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(30,32,34,0.25)'; g.fillRect(r() * cw, r() * ch, 30 + r() * 120, 20 + r() * 60); }
    // avental do cais em concreto, com juntas
    g.fillStyle = '#a3a59f'; g.fillRect(0, 0, cw, Z(L.APRON.z1));
    g.strokeStyle = 'rgba(40,40,40,0.25)'; g.lineWidth = 1;
    for (let x = L.BASE.x0; x < L.BASE.x1; x += 6) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), Z(L.APRON.z1)); g.stroke(); }
    for (let z = 0; z < L.APRON.z1; z += 6) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(cw, Z(z)); g.stroke(); }
    for (let i = 0; i < 9000; i++) { g.fillStyle = 'rgba(0,0,0,0.04)'; g.fillRect(r() * cw, r() * Z(L.APRON.z1), 2, 2); }
    // faixa amarela na beira do cais e números das posições de atracação
    g.fillStyle = '#f2c230'; g.fillRect(0, Z(0.6), cw, 5);
    g.font = '700 22px "IBM Plex Mono", monospace'; g.fillStyle = 'rgba(255,255,255,0.8)'; g.textAlign = 'center';
    for (let x = -220, n = 0; x < 230; x += 40, n++) g.fillText(String(520 + n * 2), X(x), Z(2.8));
    // trilhos dos guindastes
    for (const z of L.RAIL_Z) { g.fillStyle = '#2c2d2f'; g.fillRect(0, Z(z) - 5, cw, 10); g.fillStyle = '#b9bcbf'; g.fillRect(0, Z(z) - 1.5, cw, 3); }
    // faixas de serviço embaixo dos guindastes
    g.setLineDash([26, 18]); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3;
    for (const z of [9.5, 18.8]) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(cw, Z(z)); g.stroke(); }
    g.setLineDash([]);
    // áreas zebradas perto das pernas dos guindastes
    g.save(); g.beginPath(); g.rect(0, Z(36.5), cw, Z(5)); g.clip();
    g.fillStyle = '#e2b52e'; g.fillRect(0, Z(36.5), cw, Z(5)); g.fillStyle = '#1d1d1d';
    for (let x = 0; x < cw; x += 28) { g.beginPath(); g.moveTo(x, Z(36.5)); g.lineTo(x + 14, Z(36.5)); g.lineTo(x - 8, Z(41.5)); g.lineTo(x - 22, Z(41.5)); g.fill(); }
    g.restore();
    // blocos do pátio: vagas, faixa de caminhão e o nome pintado
    for (const b of L.BLOCKS) {
      const x0 = X(b.x0), x1 = X(b.x1);
      g.fillStyle = 'rgba(242,194,48,0.18)'; g.fillRect(x0, Z(b.lane - 2.6), x1 - x0, Z(5.2));
      g.strokeStyle = '#f2c230'; g.lineWidth = 3; g.strokeRect(x0, Z(b.lane - 2.6), x1 - x0, Z(5.2));
      g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2;
      for (let r2 = 0; r2 <= L.ROWS; r2++) { const z = b.lane + 4.5 + r2 * L.ROW; g.beginPath(); g.moveTo(x0, Z(z)); g.lineTo(x1, Z(z)); g.stroke(); }
      for (let k = 0; k <= L.BAYS; k++) { const x = X(b.x0 + k * L.BAY); g.beginPath(); g.moveTo(x, Z(b.lane + 4.5)); g.lineTo(x, Z(b.lane + 4.5 + L.ROWS * L.ROW)); g.stroke(); }
      g.font = '800 46px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.fillStyle = 'rgba(255,255,255,0.85)'; g.textAlign = 'left';
      g.fillText(b.id, x0 + 8, Z(b.lane) + 16);
      // trilhos das rodas dos RTG
      g.fillStyle = 'rgba(20,20,20,0.35)';
      g.fillRect(x0, Z(b.lane - 3.6), x1 - x0, 6); g.fillRect(x0, Z(b.lane + 21.6), x1 - x0, 6);
    }
    // pistas internas: linha central tracejada e setas
    g.setLineDash([30, 22]); g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 3;
    for (const z of L.LANES_Z) { g.beginPath(); g.moveTo(X(L.LINKS_X[0]), Z(z)); g.lineTo(X(L.LINKS_X.at(-1)), Z(z)); g.stroke(); }
    for (const x of L.LINKS_X) { g.beginPath(); g.moveTo(X(x), Z(L.APRON.z1)); g.lineTo(X(x), Z(L.LANES_Z[3])); g.stroke(); }
    g.setLineDash([]);
    // feixe ferroviário de ponta a ponta: lastro e dormentes (4 linhas do terminal + a linha do porto)
    const tz0 = L.RAIL_TRACKS[0] - 4, tz1 = L.MAINLINE_Z + 4;
    g.fillStyle = '#6d655b'; g.fillRect(0, Z(tz0), cw, Z(tz1) - Z(tz0));
    for (let i = 0; i < 16000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'; g.fillRect(r() * cw, Z(tz0) + r() * (Z(tz1) - Z(tz0)), 2, 2); }
    g.fillStyle = '#3e3328';
    for (const z of [...L.RAIL_TRACKS, L.MAINLINE_Z]) for (let x = L.BASE.x0; x < L.BASE.x1; x += 0.65) g.fillRect(X(x), Z(z - 1.4), 2.6, Z(2.8));
    // pátio de vazios, oficina, estacionamento, prédio
    g.fillStyle = '#7f817d'; for (const a of [L.EMPTIES, L.SHED, L.ADMIN, L.PARKING]) g.fillRect(X(a.x0 - 2), Z(a.z0 - 2), X(a.x1 + 2) - X(a.x0 - 2), Z(a.z1 + 2) - Z(a.z0 - 2));
    g.fillStyle = '#4b4e50'; g.fillRect(X(L.PARKING.x0), Z(L.PARKING.z0), X(L.PARKING.x1) - X(L.PARKING.x0), Z(L.PARKING.z1) - Z(L.PARKING.z0));
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 2;
    for (let x = L.PARKING.x0 + 2; x < L.PARKING.x1; x += 2.8) { for (const [a, b2] of [[L.PARKING.z0 + 1, L.PARKING.z0 + 6.5], [L.PARKING.z1 - 6.5, L.PARKING.z1 - 1]]) { g.beginPath(); g.moveTo(X(x), Z(a)); g.lineTo(X(x), Z(b2)); g.stroke(); } }
    // portaria: faixas, linhas de parada e faixa de pedestres
    g.fillStyle = '#44474a'; g.fillRect(X(L.GATE.lanes[0] - 6), Z(L.LANES_Z[3] + 2), X(L.GATE.exitX + 6) - X(L.GATE.lanes[0] - 6), Z(L.ROAD_Z[0] - 4) - Z(L.LANES_Z[3] + 2));
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2;
    for (let i = 0; i <= L.GATE.lanes.length; i++) { const x = L.GATE.lanes[0] - 4 + i * 8; g.beginPath(); g.moveTo(X(x), Z(L.GATE.z0 - 6)); g.lineTo(X(x), Z(L.GATE.z1 + 2)); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(X(L.GATE.lanes[0] - 4), Z(L.GATE.z0 - 1), X(L.GATE.lanes.at(-1) + 4) - X(L.GATE.lanes[0] - 4), 4);
    for (let x = L.GATE.lanes[0] - 4; x < L.GATE.exitX + 4; x += 1.6) g.fillRect(X(x), Z(L.FENCE_Z + 2), 0.8 * PX, Z(3));
    // rue Notre-Dame
    g.fillStyle = '#3c3e40'; g.fillRect(0, Z(L.ROAD_Z[0] - 5), cw, Z(18));
    const rc = (L.ROAD_Z[0] + L.ROAD_Z[1]) / 2;
    g.fillStyle = '#f2c230'; g.fillRect(0, Z(rc) - 3, cw, 2); g.fillRect(0, Z(rc) + 1, cw, 2);
    g.setLineDash([20, 26]); g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 2;
    for (const z of [L.ROAD_Z[0] - 4.5, L.ROAD_Z[1] + 4.5]) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(cw, Z(z)); g.stroke(); }
    g.setLineDash([]);
    const sw = L.ROAD_Z[1] + 5;
    g.fillStyle = '#9b9a94'; g.fillRect(0, Z(sw), cw, Z(4));
    g.fillStyle = '#5f7a49'; g.fillRect(0, Z(sw + 4), cw, ch - Z(sw + 4));
    for (let i = 0; i < 5000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)'; g.fillRect(r() * cw, Z(sw + 4) + r() * (ch - Z(sw + 4)), 3, 3); }
    // faixa verde entre a cerca e a rua (na foto, gramados e os campos de futebol do parque)
    g.fillStyle = '#5f7a49'; g.fillRect(0, Z(L.FENCE_Z + 1), cw, Z(L.ROAD_Z[0] - 5) - Z(L.FENCE_Z + 1));
    g.fillStyle = '#44474a'; g.fillRect(X(L.GATE.lanes[0] - 6), Z(L.FENCE_Z), X(L.GATE.exitX + 6) - X(L.GATE.lanes[0] - 6), Z(L.ROAD_Z[0] - 4) - Z(L.FENCE_Z));
  }, { aniso: 8 });
}

export function buildBase(scene) {
  const out = { meshes: [] };
  // chão do terminal
  const tex = paintGround();
  const gGeo = new THREE.PlaneGeometry(W, D, 1, 1); gGeo.rotateX(-Math.PI / 2); gGeo.translate((L.BASE.x0 + L.BASE.x1) / 2, 0, D / 2);
  const ground = new THREE.Mesh(gGeo, groundMat(tex)); ground.receiveShadow = true; ground.castShadow = true; scene.add(ground);   // o chão também bloqueia a luz: sombra não atravessa para baixo da maquete
  out.ground = ground;

  // solo em corte nas laterais, o cais e o fundo do rio
  const k = new Kit();
  const layers = [[-0.35, -1.2, '#5a5b5c'], [-1.2, -5, '#a09784'], [-5, -14, '#7b5f45'], [-14, L.SOIL_Y, '#4f3c2e']];
  for (const [a, b, c] of layers) k.box(W, a - b, D, (L.BASE.x0 + L.BASE.x1) / 2, b, D / 2 - 0.02, c);
  // muro do cais (concreto) e defensas de borracha
  k.box(W, 0 - L.RIVERBED_Y, 2.2, 0, L.RIVERBED_Y, -1.1, '#8e8f8a');
  k.box(W, 0.5, 2.4, 0, -0.2, -1.2, '#c9c8c1');
  for (let x = L.BASE.x0 + 8; x < L.BASE.x1 - 4; x += 16) { k.box(2.2, 3.2, 1.0, x, -3.8, -2.6, '#1c1c1d'); k.box(3.2, 0.5, 1.2, x, -0.6, -2.6, '#2a2a2b'); }
  // fundo do rio em corte
  const wz0 = L.BASE.z0, wd = -wz0;
  k.box(W, L.RIVERBED_Y - L.SOIL_Y - 0.7, wd, 0, L.SOIL_Y, wz0 / 2, '#5d4b39');
  k.box(W, 0.6, wd, 0, L.RIVERBED_Y - 0.6, wz0 / 2, '#7e6d55');
  const r = rng(11);
  for (let i = 0; i < 90; i++) k.box(r.range(0.8, 3), r.range(0.4, 1.4), r.range(0.8, 3), r.range(L.BASE.x0 + 3, L.BASE.x1 - 3), L.RIVERBED_Y - 0.2, r.range(wz0 + 2, -4), r.pick(['#6c6254', '#857a66', '#5a5145']));
  // base de madeira com chanfro
  const pw = W + 14, pd = L.BASE.z1 - L.BASE.z0 + 14, pcx = 0, pcz = (L.BASE.z1 + L.BASE.z0) / 2;
  k.box(pw, 7, pd, pcx, L.SOIL_Y - 8, pcz, '#3a2618');
  k.box(pw - 4, 0.9, pd - 4, pcx, L.SOIL_Y - 1, pcz, '#5a3a22');
  k.box(pw + 2, 1.2, pd + 2, pcx, L.SOIL_Y - 9.2, pcz, '#24170e');
  const soil = new THREE.Mesh(k.build(), kitMat({ snow: false, rough: 0.9 }));
  // as faces do corte (terra, rio, pedestal) não recebem sombra: senão a sombra de quem passa na borda escorre pelo corte
  soil.receiveShadow = false; soil.castShadow = true; scene.add(soil);

  // plaqueta de latão na frente da base
  const plate = canvasTex(1024, 160, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#c9a45a'); gr.addColorStop(0.5, '#f0d58e'); gr.addColorStop(1, '#a8823e');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(70,45,10,0.6)'; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#3a2508'; g.textAlign = 'center';
    g.font = '800 62px "Big Shoulders Display", "Arial Narrow", sans-serif'; g.fillText('TERMINAL VIAU · SECTION 52', w / 2, 82);
    g.font = '600 26px "IBM Plex Mono", monospace'; g.fillText('PORT DE MONTRÉAL · 45.55° N 73.53° O', w / 2, 128);
  });
  const pm = new THREE.Mesh(new THREE.PlaneGeometry(58, 9), new THREE.MeshStandardMaterial({ map: plate, metalness: 0.7, roughness: 0.35 }));
  pm.position.set(0, L.SOIL_Y - 4.6, L.BASE.z0 - 7.05); pm.rotation.y = Math.PI; scene.add(pm);
  out.plate = pm;

  // rio: superfície e a coluna de água vista de lado
  // malha densa (as ondas mexem os vértices); o reflexo real liga conforme o nível de qualidade
  const wGeo = new THREE.PlaneGeometry(W, wd, 240, 40); wGeo.rotateX(-Math.PI / 2); wGeo.translate(0, L.WATER_Y, wz0 / 2 - 1);
  const bounds = [L.BASE.x0, L.BASE.x1, wz0 / 2 - 1 - wd / 2, wz0 / 2 - 1 + wd / 2];
  const water = new THREE.Mesh(wGeo, waterMat({ bounds })); water.receiveShadow = true; water.renderOrder = 1; scene.add(water);
  water.material.userData.scale = 0;
  out.setWaterQuality = (scale) => {
    const old = water.material; if (old.userData.scale === scale) return;
    if (old.userData.reflector) scene.remove(old.userData.reflector.target);
    const m = waterMat({ reflect: scale, bounds }); m.userData.scale = scale;
    if (m.userData.reflector) { const tg = m.userData.reflector.target; tg.rotation.x = -Math.PI / 2; tg.position.y = L.WATER_Y + (out.riverDy || 0); scene.add(tg); }
    water.material = m; old.dispose();
  };
  const colMat = waterColumnMat();
  const colH = L.WATER_Y - L.RIVERBED_Y - 0.7;
  const col = new THREE.Mesh(new THREE.BoxGeometry(W, L.WATER_Y - L.RIVERBED_Y - 0.7, wd - 2.4), colMat);
  col.position.set(0, (L.WATER_Y + L.RIVERBED_Y) / 2 - 0.35, wz0 / 2 - 1.2); scene.add(col);
  out.water = water; out.waterColumn = colMat;
  // nível do rio ao vivo: sobe ou desce a superfície, a coluna de água e o refletor (dy em metros)
  out.setRiver = (dy) => {
    water.position.y = dy; col.scale.y = (colH + dy) / colH; col.position.y = L.RIVERBED_Y + (colH + dy) / 2; out.riverDy = dy;
    const rf = water.material.userData.reflector; if (rf) rf.target.position.y = L.WATER_Y + dy;
  };

  // trilhos do ramal e dos guindastes
  const rails = new Kit();
  for (const z of [...L.RAIL_TRACKS, L.MAINLINE_Z]) for (const dz of [-0.72, 0.72]) rails.box(W, 0.18, 0.12, (L.BASE.x0 + L.BASE.x1) / 2, 0, z + dz, '#8d9094');
  // passagem de nível da portaria: placas de concreto entre os trilhos
  for (const z of [...L.RAIL_TRACKS, L.MAINLINE_Z]) rails.box(L.GATE.exitX - L.GATE.lanes[0] + 12, 0.17, 1.3, (L.GATE.lanes[0] + L.GATE.exitX) / 2, 0, z, '#8a8c88');
  for (const z of L.RAIL_Z) rails.box(W, 0.16, 0.3, 0, 0, z, '#9aa0a5');
  const railMesh = new THREE.Mesh(rails.build(), kitMat({ rough: 0.65, metal: 0.3 })); railMesh.receiveShadow = true; scene.add(railMesh);

  // cerca de tela com a abertura da portaria
  const fk = new Kit();
  const gate0 = L.GATE.lanes[0] - 6, gate1 = L.GATE.exitX + 6;
  for (let x = L.BASE.x0 + 1; x < L.BASE.x1; x += 3) { if (x > gate0 && x < gate1) continue; fk.box(0.12, 2.6, 0.12, x, 0, L.FENCE_Z, '#9aa2a6'); }
  for (const [a, b] of [[L.BASE.x0 + 1, gate0], [gate1, L.BASE.x1 - 1]]) { fk.box(b - a, 0.08, 0.08, (a + b) / 2, 2.55, L.FENCE_Z, '#9aa2a6'); fk.box(b - a, 0.08, 0.08, (a + b) / 2, 0.15, L.FENCE_Z, '#9aa2a6'); }
  // arame farpado inclinado
  for (const [a, b] of [[L.BASE.x0 + 1, gate0], [gate1, L.BASE.x1 - 1]]) fk.boxc(b - a, 0.05, 0.05, (a + b) / 2, 2.85, L.FENCE_Z - 0.25, '#6f777c');
  scene.add(new THREE.Mesh(fk.build(), kitMat({ rough: 0.5, metal: 0.5 })));
  const meshTex = canvasTex(64, 64, (g) => { g.clearRect(0, 0, 64, 64); g.strokeStyle = 'rgba(190,198,202,0.95)'; g.lineWidth = 2; for (let i = -64; i < 128; i += 10) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke(); g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); } }, { repeat: true });
  meshTex.repeat.set(120, 1);
  const netMat = new THREE.MeshStandardMaterial({ map: meshTex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 });
  for (const [a, b] of [[L.BASE.x0 + 1, gate0], [gate1, L.BASE.x1 - 1]]) {
    const t = meshTex.clone(); t.repeat.set((b - a) / 4, 1); t.needsUpdate = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(b - a, 2.4), netMat.clone()); m.material.map = t;
    m.position.set((a + b) / 2, 1.35, L.FENCE_Z); scene.add(m);
  }

  // triplex de Hochelaga do outro lado da rua, com as escadas externas
  const hk = new Kit(), hr = rng(23);
  const bricks = ['#8b4a35', '#9c5a3f', '#7a3f2f', '#a8714e', '#6e4a3c', '#b38a6a'];
  for (let x = L.BASE.x0 + 4; x < L.BASE.x1 - 8;) {
    const w = hr.range(7.5, 10), h = hr.pick([9.5, 10.5, 11.5]), d = 11, c = hr.pick(bricks), z0 = L.HOUSES_Z;
    hk.box(w, h, d, x + w / 2, 0, z0 + d / 2, c);
    hk.box(w + 0.3, 0.5, d + 0.3, x + w / 2, h, z0 + d / 2, '#3d3b39');             // corniche
    for (let f = 0; f < 3; f++) for (const wx of [0.25, 0.72]) {
      const lit = hr() < 0.55 ? 1 : 0;
      hk.box(1.4, 1.7, 0.1, x + w * wx, 1.2 + f * (h / 3.1), z0 - 0.04, lit ? '#f4d79c' : '#2a3340', { glow: lit });
    }
    // escada externa em caracol, a assinatura dos triplex de Montréal
    const sx = x + w * 0.5;
    for (let s = 0; s < 14; s++) hk.box(1.1, 0.12, 0.5, sx + Math.cos(s * 0.7) * 0.8, s * 0.42, z0 - 1.3 + Math.sin(s * 0.7) * 0.8, '#2b2b2c');
    hk.box(0.08, 6, 0.08, sx, 0, z0 - 1.3, '#2b2b2c');
    hk.box(w * 0.8, 0.15, 1.6, x + w / 2, h / 3.1 + 0.9, z0 - 0.8, '#3a3a3b');   // sacada
    x += w + hr.range(0, 1.2);
  }
  const houses = new THREE.Mesh(hk.build(), kitMat({ rough: 0.85 })); houses.castShadow = houses.receiveShadow = true; scene.add(houses);
  return out;
}
