// Veículos: tratores de pátio, carretas da rua, o trem intermodal e os carros da rue Notre-Dame.
import * as THREE from 'three/webgpu';
import { Kit, rng, Path, V3, clamp } from '../util.js';
import { kitMat } from '../materials.js';
import { randomBox, L40, CH } from '../containers.js';
import * as L from '../layout.js';

const wheels = (k, xs, w, r = 0.55, z = 0) => { for (const x of xs) for (const s of [-1, 1]) k.cyl(r, 0.5, x, r, z + s * w, '#141516', { rx: Math.PI / 2, center: true, seg: 10 }); };

// trator de pátio (cabine curta + chassi de 40 pés); a frente aponta para +x
export function yardTractorGeo(color) {
  const k = new Kit();
  k.box(3.2, 1.5, 2.5, 7.1, 0.6, 0, color); k.box(2.2, 1.8, 2.4, 7.6, 2.1, 0, color);
  k.box(1.4, 1.0, 2.42, 8.2, 2.5, 0, '#a9c4d6', { glow: 0.3 });
  k.box(0.3, 0.3, 0.3, 8.75, 1.4, 0.9, '#fff3c8', { glow: 1 }); k.box(0.3, 0.3, 0.3, 8.75, 1.4, -0.9, '#fff3c8', { glow: 1 });
  k.box(0.25, 0.25, 0.25, 8.4, 4.0, 0, '#ffa31a', { glow: 1 });     // giroflex
  k.box(12.6, 0.35, 2.3, 0, 1.1, 0, '#2d3034');                     // chassi
  for (const x of [-6, 6]) k.box(0.25, 0.25, 2.4, x, 1.45, 0, '#2d3034');
  wheels(k, [-5, -3.8, 6.2, 8.2], 1.05, 0.5);
  return k.build();
}
// carreta de estrada (cavalo com capô e dormitório)
export function roadTruckGeo(color) {
  const k = new Kit();
  k.box(6.2, 1.2, 2.5, 9.6, 0.8, 0, '#2d3034');
  k.box(2.6, 1.6, 2.5, 11.4, 1.0, 0, color); k.box(2.8, 2.6, 2.5, 9.0, 1.4, 0, color);
  k.box(0.08, 1.1, 2.2, 10.42, 2.6, 0, '#a9c4d6', { glow: 0.3 });
  k.box(0.3, 0.4, 0.3, 12.72, 1.4, 0.95, '#fff3c8', { glow: 1 }); k.box(0.3, 0.4, 0.3, 12.72, 1.4, -0.95, '#fff3c8', { glow: 1 });
  k.box(0.15, 3.2, 0.15, 8.0, 1.8, 1.1, '#9aa0a5');
  k.box(12.4, 0.3, 2.3, 0, 1.15, 0, '#3a3d41');
  wheels(k, [-5.2, -4.0, 8.6, 11.6], 1.05, 0.52);
  return k.build();
}
const TRACTOR_COLORS = ['#f2a52e', '#e85d26', '#f0f0ea', '#f2c230'];
const ROAD_COLORS = ['#c0392b', '#2c6ea6', '#e9ecee', '#2e8b57', '#1f2328', '#8e44ad', '#d35400'];

export class Truck {
  static all = [];
  static peds = [];       // posições dos pedestres (conferentes, amarradores) para frear antes
  constructor(scene, kind, i) {
    const r = rng(100 + i);
    this.kind = kind;
    const geo = kind === 'yard' ? yardTractorGeo(TRACTOR_COLORS[i % TRACTOR_COLORS.length]) : roadTruckGeo(r.pick(ROAD_COLORS));
    this.obj = new THREE.Mesh(geo, kitMat({ rough: 0.5, metal: 0.25 }));
    this.obj.castShadow = true; scene.add(this.obj);
    this.carry = new THREE.Object3D(); this.carry.position.set(0, 1.3, 0); this.obj.add(this.carry);
    this.path = null; this.s = 0; this.speed = 0; this.vmax = kind === 'yard' ? 7.5 : 9; this.yaw = 0;
    // distância do centro da carreta até o eixo do cavalo: é o cavalo que segue a pista; a carreta vem atrás
    this.wb = kind === 'yard' ? 7 : 10.5;
    this.box = null; this.job = null; this.state = 'livre';
    this.obj.visible = kind === 'yard';
    Truck.all.push(this);
  }
  get pos() { return this.obj.position; }
  // anda até o fim do caminho; devolve true quando chegou
  drive(dt) {
    if (!this.path) return true;
    const left = this.path.length - this.s;
    let target = Math.min(this.vmax, Math.sqrt(Math.max(0, left) * 2 * 2.2));
    // não encosta no caminhão da frente (fila na portaria, no RTG, embaixo do guindaste)
    const fx = Math.cos(this.yaw), fz = -Math.sin(this.yaw);
    for (const o of Truck.all) {
      if (o === this || !o.obj.visible) continue;
      const dx = o.pos.x - this.pos.x, dz = o.pos.z - this.pos.z, ahead = dx * fx + dz * fz, lat = Math.abs(-dx * fz + dz * fx);
      if (ahead <= 0 || ahead > 26 || lat > 1.4) continue;   // só a mesma faixa (a contramão fica 3,6 m ao lado)
      const same = Math.cos(o.yaw - this.yaw) > 0.3, still = o.speed < 0.2;
      if (same || still) target = Math.min(target, Math.max(0, (ahead - 20) * 0.9));
    }
    for (const p of Truck.peds) {
      const dx = p.x - this.pos.x, dz = p.z - this.pos.z, ahead = dx * fx + dz * fz, lat = Math.abs(-dx * fz + dz * fx);
      if (ahead > 0 && ahead < 22 && lat < 2.6) target = Math.min(target, Math.max(0, (ahead - 15) * 0.8));
    }
    this.speed = this.speed < target ? Math.min(target, this.speed + 2.4 * dt) : target;
    this.s = Math.min(this.path.length, this.s + this.speed * dt);
    // cavalo na pista (s) e centro da carreta wb metros atrás, também na pista: nas curvas a carreta corta por
    // dentro (como num caminhão de verdade) e a frente nunca passa da pista para dentro das pilhas
    const front = this.path.at(this.s, V3()), rear = this.path.at(this.s - this.wb, this.obj.position);
    const dx = front.x - rear.x, dz = front.z - rear.z;
    if (dx * dx + dz * dz > 0.01) this.yaw = Math.atan2(-dz, dx);
    this.obj.rotation.y = this.yaw;
    if (this.s >= this.path.length - 0.05 && left < 0.1) { this.speed = 0; return true; }
    return false;
  }
  go(points) {
    const p0 = this.obj.position.clone(), fw = V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), pf = p0.clone().addScaledVector(fw, this.wb);
    const rest = points.filter((p, i) => !(i === 0 && p.distanceTo(p0) < 0.6));
    if (!rest.length) { if (points.length) this.obj.position.copy(points.at(-1)); this.path = null; return; }   // já está lá: encaixa (evita laço sem fim)
    // a carreta termina exatamente no destino: a pista continua wb metros na direção final
    const last = rest.at(-1), prev = rest.length > 1 ? rest.at(-2) : p0, dEnd = V3().subVectors(last, prev); if (dEnd.lengthSq() < 1e-4) dEnd.copy(fw); dEnd.normalize();
    this.path = new Path([p0, pf, ...rest, last.clone().addScaledVector(dEnd, this.wb)]); this.s = this.wb;
  }
  place(p, yaw = 0) { this.obj.position.copy(p); this.yaw = yaw; this.obj.rotation.y = yaw; this.path = null; }
}

// ---------- rotas pelas ruas internas ----------
// Como num terminal de verdade: pistas de serviço correm ao longo do cais (LANES_Z) e ligações cruzam o pátio
// só nas pontas dos blocos e no corredor do meio (LINKS_X). Dentro de um bloco o caminhão anda só pela faixa
// embaixo do RTG, sempre no mesmo sentido (entra pela ponta oeste, sai pela leste), nunca atravessa as pilhas
// nem as pernas dos pórticos. Mão de direção à direita: cada sentido usa o seu lado da pista.
const SIDE = 1.8;
const laneZ = (z, dir) => z + (dir > 0 ? SIDE : -SIDE);        // andando para +x fica do lado +z
const linkX = (x, dir) => x + (dir > 0 ? -SIDE : SIDE);         // andando para +z fica do lado -x
const nearest = (arr, v) => arr.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
export function blockAt(p) { return L.BLOCKS.find((b) => Math.abs(p.z - b.lane) < 1.5 && p.x > b.x0 - 3 && p.x < b.x1 + 3) || null; }
const westLink = (b) => L.LINKS_X.filter((x) => x < b.x0).reduce((a, x) => Math.max(a, x), -1e9);
const eastLink = (b) => L.LINKS_X.filter((x) => x > b.x1).reduce((a, x) => Math.min(a, x), 1e9);

export function route(from, to) {
  const pts = [], P = (x, z) => pts.push(V3(x, 0, z));
  let cur = { x: from.x, z: from.z };
  const along = (x2) => { if (Math.abs(x2 - cur.x) < 0.01) return; const d = Math.sign(x2 - cur.x), z = cur.lane != null ? laneZ(cur.lane, d) : cur.z; P(cur.x, z); P(x2, z); cur = { ...cur, x: x2, z }; };
  const vert = (lx, z2, fixed = false) => { const d = Math.sign(z2 - cur.z); const x = fixed ? lx : linkX(lx, d); P(x, cur.z); P(x, z2); cur = { x, z: z2 }; };
  // 1) saída da origem
  const bFrom = blockAt(from), bTo = blockAt(to);
  if (bFrom) {
    const ex = eastLink(bFrom);                                   // faixa do bloco é mão única: sai pela leste
    P(bFrom.x1 + 1.5, bFrom.lane); cur = { x: ex, z: bFrom.lane, onLink: ex };
  } else if (from.z < L.APRON.z1) {
    vert(from.x, L.LANES_Z[0], true); cur.lane = L.LANES_Z[0];
  } else if (from.z > L.LANES_Z.at(-1) + 3) {
    vert(from.x, L.LANES_Z.at(-1), true); cur.lane = L.LANES_Z.at(-1);
  } else {
    const lz = nearest(L.LANES_Z, from.z); cur = { x: from.x, z: lz, lane: lz };
  }
  // 2) ponto de chegada na malha
  let goal;
  if (bTo) goal = { link: westLink(bTo), z: bTo.lane };          // entra pela ponta oeste
  else if (to.z < L.APRON.z1) goal = { lane: L.LANES_Z[0], x: to.x };
  else if (to.z > L.LANES_Z.at(-1) + 3) goal = { lane: L.LANES_Z.at(-1), x: to.x };
  else goal = { lane: nearest(L.LANES_Z, to.z), x: to.x };
  // 3) ligação entre os dois
  if (cur.onLink != null) {
    // está numa ligação, na altura de uma faixa de bloco: desce/sobe até a pista certa
    const lz = goal.lane != null ? goal.lane : nearest(L.LANES_Z, (cur.z + goal.z) / 2);
    if (goal.link === cur.onLink) { vert(cur.onLink, goal.z); }
    else { vert(cur.onLink, lz); cur.lane = lz; along(goal.link != null ? goal.link : goal.x); if (goal.link != null) vert(goal.link, goal.z); }
  } else {
    if (goal.lane != null && goal.lane === cur.lane) along(goal.x);
    else if (goal.lane != null) {
      const lx = nearest(L.LINKS_X, (cur.x + goal.x) / 2);
      along(lx); vert(lx, goal.lane); cur.lane = goal.lane; along(goal.x);
    } else { along(goal.link); vert(goal.link, goal.z); }
  }
  // 4) chegada
  if (bTo) { P(bTo.x0 - 1.5, bTo.lane); P(to.x, to.z); }
  else P(to.x, to.z);
  // remove pontos repetidos
  return pts.filter((p, k) => k === 0 || p.distanceToSquared(pts[k - 1]) > 0.04);
}

// vagões parados nas outras linhas do terminal, já com contêineres (o feixe real cabe 70 vagões)
export function parkedCars(scene, pool, seed = 91) {
  const r = rng(seed), w = new Kit();
  for (const [z, x0, n] of [[L.RAIL_TRACKS[0], L.BASE.x0 + 14, 15], [L.RAIL_TRACKS[2], L.BASE.x0 + 70, 11], [L.RAIL_TRACKS[3], -40, 8]]) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * 20.5 + 10.25; if (x > L.BASE.x1 - 12) break;
      if (x + 10.25 > CROSS[0] && x - 10.25 < CROSS[1]) continue;   // deixa a passagem de nível livre
      w.box(19.4, 0.9, 2.9, x, 0.5, z, '#5b4636'); w.box(19.4, 1.4, 0.2, x, 0.9, z + 1.4, '#5b4636'); w.box(19.4, 1.4, 0.2, x, 0.9, z - 1.4, '#5b4636'); wheels(w, [x - 7.5, x + 7.5], 1.4, 0.45, z);
      for (let t = 0; t < 2; t++) if (r() > 0.25) pool.place({ ...randomBox(r), len: L40 }, x, 0.95 + t * CH, z, 0, 'rail:' + z + ':' + i, t);
    }
  }
  const m = new THREE.Mesh(w.build(), kitMat({ rough: 0.8 })); m.position.y = 0.2; m.castShadow = m.receiveShadow = true; scene.add(m); return m;
}

// o trem para antes da passagem de nível da portaria (nunca fica em cima dela)
const CROSS = [L.GATE.lanes[0] - 10, L.GATE.exitX + 10];
const TRAIN_STOP = CROSS[0] - 25;   // a locomotiva (21 m à frente deste ponto) fica 4 m antes da passagem

export class Train {
  constructor(scene, pool) {
    this.pool = pool; this.group = new THREE.Group(); scene.add(this.group);
    const k = new Kit();
    k.box(21, 3.6, 3.1, 10.5, 1.2, 0, '#f2f2ee'); k.box(21.2, 0.8, 3.2, 10.5, 1.2, 0, '#c23a2b'); k.box(5, 1.2, 3.12, 18.2, 4.8, 0, '#f2f2ee');
    k.box(0.1, 1.0, 2.6, 20.75, 3.8, 0, '#9fc0d4', { glow: 0.4 }); k.box(0.3, 0.3, 0.3, 21.05, 2.5, 0, '#fff3c8', { glow: 1 });
    wheels(k, [3, 5, 16, 18], 1.45, 0.5);
    this.loco = new THREE.Mesh(k.build(), kitMat({ rough: 0.5, metal: 0.3 })); this.loco.castShadow = true; this.group.add(this.loco);
    const w = new Kit(); this.cars = 9;
    for (let i = 0; i < this.cars; i++) { const x = -i * 20.5 - 10.25; w.box(19.4, 0.9, 2.9, x, 0.5, 0, '#5b4636'); w.box(19.4, 1.4, 0.2, x, 0.9, 1.4, '#5b4636'); w.box(19.4, 1.4, 0.2, x, 0.9, -1.4, '#5b4636'); wheels(w, [x - 7.5, x + 7.5], 1.4, 0.45); }
    this.wagons = new THREE.Mesh(w.build(), kitMat({ rough: 0.8 })); this.wagons.castShadow = true; this.group.add(this.wagons);
    this.boxes = []; this.x = TRAIN_STOP; this.z = L.TRAIN_TRACK;
    this.state = 'carregando'; this.timer = 140; this.v = 0; this.r = rng(77);
    this.group.position.set(this.x, 0.2, this.z);
    this.load();
  }
  load() {
    this.unload();
    for (let i = 0; i < this.cars; i++) for (let t = 0; t < 2; t++) {
      if (this.r() < 0.12) continue;
      const c = { ...randomBox(this.r), len: L40 }; this.boxes.push({ c, i, t });
    }
    this.place();
  }
  unload() { for (const b of this.boxes) this.pool.remove(b.c); this.boxes = []; }
  place() { for (const b of this.boxes) this.pool.place(b.c, this.x - b.i * 20.5 - 10.25, 0.95 + b.t * CH, this.z, 0, null, b.t); }
  get count() { return this.boxes.length; }
  update(dt) {
    // fica ~2 min parado carregando, sai para o oeste, volta cheio
    this.timer -= dt;
    if (this.state === 'carregando' && this.timer <= 0) { this.state = 'saindo'; }
    if (this.state === 'saindo') {
      this.v = Math.min(9, this.v + dt * 0.8); this.x -= this.v * dt;
      if (this.x < L.BASE.x0 - 40) { this.state = 'fora'; this.timer = 45; this.group.visible = false; this.unload(); }
      else this.move();
    } else if (this.state === 'fora' && this.timer <= 0) {
      this.state = 'chegando'; this.group.visible = true; this.x = L.BASE.x0 - 230; this.v = 8; this.load();
    } else if (this.state === 'chegando') {
      const left = (TRAIN_STOP) - this.x; this.v = Math.max(0.6, Math.min(8, Math.sqrt(Math.max(0, left) * 0.5)));
      this.x += this.v * dt; if (left < 0.2) { this.x = TRAIN_STOP; this.state = 'carregando'; this.timer = 150; }
      this.move();
    }
  }
  move() {
    this.group.position.x = this.x;
    // só os contêineres dentro da maquete aparecem
    for (const b of this.boxes) {
      const x = this.x - b.i * 20.5 - 10.25, inside = x > L.BASE.x0 + 7 && x < L.BASE.x1 - 7;
      if (inside) this.pool.place(b.c, x, 0.95 + b.t * CH, this.z, 0, null, b.t); else this.pool.remove(b.c);
    }
    this.loco.visible = this.x - 0 > L.BASE.x0 && this.x < L.BASE.x1;
    this.wagons.visible = this.x > L.BASE.x0 - 10;
  }
  get countdown() { return this.state === 'carregando' ? this.timer : this.state === 'fora' ? this.timer + 60 : 0; }
}

// carros e caminhões na rue Notre-Dame. Com trânsito ao vivo (TomTom), a velocidade dos carros é a medida no trecho
// atrás do cais e a quantidade de carros cresce com a lentidão (rua livre: poucos e espaçados; engarrafada: fila).
// Um alerta que cai na rua da maquete (acidente, via ou faixa fechada, obra) vira uma zona onde os carros reduzem.
export class Traffic {
  constructor(scene, n = 60) {
    const k = new Kit();
    k.box(4.4, 0.9, 1.8, 0, 0.35, 0, '#ffffff'); k.box(2.4, 0.7, 1.7, -0.3, 1.25, 0, '#ffffff');
    k.box(0.1, 0.5, 1.5, 0.92, 1.35, 0, '#9fb6c6'); k.box(0.2, 0.2, 0.3, 2.21, 0.75, 0.6, '#fff4cc', { glow: 1 }); k.box(0.2, 0.2, 0.3, 2.21, 0.75, -0.6, '#fff4cc', { glow: 1 });
    k.box(0.2, 0.2, 0.3, -2.21, 0.75, 0.6, '#ff3b2a', { glow: 0.8 }); k.box(0.2, 0.2, 0.3, -2.21, 0.75, -0.6, '#ff3b2a', { glow: 0.8 });
    wheels(k, [-1.4, 1.4], 0.85, 0.35);
    this.mesh = new THREE.InstancedMesh(k.build(), kitMat({ rough: 0.35, metal: 0.4, snow: false }), n);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; scene.add(this.mesh);
    const r = rng(9), cols = ['#c0392b', '#2c3e50', '#ecf0f1', '#7f8c8d', '#2980b9', '#16a085', '#1b1b1b', '#bdc3c7', '#d35400', '#8e9aa3', '#f0f0ec', '#34495e'];
    this.cars = []; this.span = L.BASE.x1 - L.BASE.x0 - 6;
    for (let i = 0; i < n; i++) {
      const dir = i % 2 ? 1 : -1;
      // f: cada motorista anda um pouco acima ou abaixo da média
      this.cars.push({ x: L.BASE.x0 + 4 + ((Math.floor(i / 2) + r() * 0.4) / Math.ceil(n / 2)) * (L.BASE.x1 - L.BASE.x0 - 8), z: dir > 0 ? L.ROAD_Z[1] : L.ROAD_Z[0], dir, v: r.range(9, 15), f: r.range(0.85, 1.15), on: i < 24, k: i < 24 ? 1 : 0 });
      this.mesh.setColorAt(i, new THREE.Color(r.pick(cols)));
    }
    this.live = null; this.zones = []; this.want = 24;
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = V3(1, 1, 1); this.p = V3();
  }
  // t = { kmh, ratio } do trecho (ou null: volta à rua simulada)
  setLive(t) {
    this.live = t && t.kmh != null ? { v: clamp(t.kmh / 3.6, 0.8, 22), ratio: clamp(t.ratio ?? 1, 0.05, 1.2) } : null;
    // quantos carros: rua livre ~18, lenta ~35, parada ~60
    this.want = this.live ? Math.round(clamp(14 + (1 - Math.min(1, this.live.ratio)) * 60, 14, this.cars.length)) : 24;
  }
  // zonas na rua: { x0, x1, kind, dir } — acidente e via fechada quase param; faixa fechada e obra reduzem
  setZones(z) { this.zones = z || []; }
  // velocidade máxima perto das zonas e o desvio lateral (a faixa bloqueada passa raspando pelo lado do obstáculo)
  zoneV(c) {
    let v = Infinity; c.dz = 0;
    for (const z of this.zones) {
      const blocked = z.lane == null || z.lane === c.dir;
      const a = z.x0 - 14, b = z.x1 + 14, ahead = c.dir > 0 ? a - c.x : c.x - b;
      const inside = c.x >= a && c.x <= b;
      const slow = !blocked ? 6 : z.kind === 'closed' ? 1.2 : z.kind === 'accident' ? 2.2 : 3.5;
      if (inside) { v = Math.min(v, slow); if (blocked && z.lane != null) c.dz = c.dir > 0 ? -2.4 : 2.4; }
      else if (ahead > 0 && ahead < 70) v = Math.min(v, slow + ahead * 0.22);
    }
    return v;
  }
  update(dt, slow = 1, wx = 1) {
    // liga ou desliga carros só na entrada da rua (nunca aparece um carro no meio do quarteirão)
    const on = this.cars.filter((c) => c.on).length;
    if (on < this.want) {
      for (const dir of [1, -1]) {
        const c = this.cars.find((x) => !x.on && x.dir === dir); if (!c) continue;
        // entra por trás da borda da maquete (escondido), atrás do último carro da fila
        const entry = dir > 0 ? L.BASE.x0 - 6 : L.BASE.x1 + 6;
        const free = this.cars.every((o) => !o.on || o.dir !== dir || Math.abs(o.x - entry) > 8.5);
        if (free) { c.on = true; c.leaving = false; c.x = entry; c.k = 0; c.cur = Math.min(this.live ? this.live.v * c.f * wx : c.v * slow, 6); break; }
      }
    } else if (on > this.want) {
      // sai quem está chegando na ponta da rua
      const c = this.cars.find((x) => x.on && !x.leaving && (x.dir > 0 ? L.BASE.x1 - x.x : x.x - L.BASE.x0) < 40);
      if (c) c.leaving = true;
    }
    // cada faixa em fila: ninguém atravessa o carro da frente; todos param para carreta entrando ou saindo
    for (const dir of [1, -1]) {
      const lane = this.cars.filter((c) => c.on && c.dir === dir).sort((a, b) => dir * (a.x - b.x));
      lane.forEach((c, k) => {
        const front = lane[(k + 1) % lane.length];
        let gap = dir * (front.x - c.x); if (gap <= 0) gap += this.span + 12; if (lane.length === 1) gap = 999;
        let v = this.live ? this.live.v * c.f * wx : c.v * slow;
        v = Math.min(v, this.zoneV(c));
        v = Math.min(v, Math.max(0, (gap - 7) * 1.2));
        for (const t of Truck.all) {
          if (!t.obj.visible || Math.abs(t.pos.z - c.z) > 9) continue;
          for (const ox of [-6, 0, 10]) { const ax = t.pos.x + Math.cos(t.yaw) * ox, az = t.pos.z - Math.sin(t.yaw) * ox; if (Math.abs(az - c.z) > 2.4) continue;
            const d = dir * (ax - c.x); if (d > 0 && d < 22) v = Math.min(v, Math.max(0, (d - 7) * 0.8)); }
        }
        c.cur = (c.cur ?? v) + (v - (c.cur ?? v)) * Math.min(1, dt * 2.5);
      });
    }
    let sum = 0, cnt = 0;
    this.cars.forEach((c, i) => {
      if (!c.on) { this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); return; }
      c.x += c.dir * (c.cur ?? c.v) * dt; sum += c.cur ?? 0; cnt++;
      if ((c.dir > 0 && c.x > L.BASE.x1 + 6) || (c.dir < 0 && c.x < L.BASE.x0 - 6)) {
        if (c.leaving) { c.on = false; c.leaving = false; this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); return; }
        c.x = c.dir > 0 ? L.BASE.x0 - 6 : L.BASE.x1 + 6;
      }
      c.k = Math.min(1, (c.k ?? 1) + dt * 2);
      this.q.setFromAxisAngle(V3(0, 1, 0), c.dir > 0 ? 0 : Math.PI);
      // nas pontas da maquete o carro some/aparece (encolhe) em vez de ficar cortado pela borda
      const e = Math.min(c.x - L.BASE.x0, L.BASE.x1 - c.x), k = Math.max(0, Math.min(1, (e - 4) / 6)) * c.k;
      c.oz = (c.oz || 0) + ((c.dz || 0) - (c.oz || 0)) * Math.min(1, dt * 2);
      this.mesh.setMatrixAt(i, this.m.compose(this.p.set(c.x, 0.05, c.z + c.oz), this.q, this.s.set(k, k, k)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.avgKmh = cnt ? sum / cnt * 3.6 : 0; this.count = cnt;
  }
}
