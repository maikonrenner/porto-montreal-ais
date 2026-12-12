// Operação do terminal. Cada guindaste, pórtico, caminhão e o trem roda uma rotina escrita como
// gerador (pausa a cada quadro com yield), o que deixa a lógica legível passo a passo:
// navio → guindaste de cais → trator de pátio → RTG → pilha, e o caminho inverso na carga.
import * as THREE from 'three/webgpu';
import { V3, rng, Kit } from '../util.js';
import { kitMat } from '../materials.js';
import { CH, randomBox, L40 } from '../containers.js';
import { Truck, route } from '../world/vehicles.js';
import * as L from '../layout.js';
import { montrealParts } from '../atmosphere.js';

/**
 * Horário da portaria para as carretas de fora (avisos da Termont de 2023 e 2024: abre às 5h e o turno da noite vai até
 * as 22h, de segunda a sexta; sem portaria no fim de semana). Os guindastes e os tratores de pátio seguem o navio:
 * com navio atracado a operação de cais roda nos turnos da noite também.
 */
export const GATE_HOURS = { open: 5, close: 22, days: [1, 2, 3, 4, 5] };
export function gateStatus(date = new Date()) {
  const p = montrealParts(date), dow = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay(), h = p.h + p.mi / 60;
  const open = GATE_HOURS.days.includes(dow) && h >= GATE_HOURS.open && h < GATE_HOURS.close;
  // próxima abertura: hoje às 5h, se ainda não abriu e for dia útil; senão, o próximo dia útil
  let add = 0;
  if (!(GATE_HOURS.days.includes(dow) && h < GATE_HOURS.open)) { add = 1; while (!GATE_HOURS.days.includes((dow + add) % 7)) add++; }
  return { open, closesAt: GATE_HOURS.close, opensIn: open ? 0 : add, opensAt: GATE_HOURS.open };
}

const UP = V3(0, CH / 2, 0);

export class Ops {
  constructor({ scene, pool, ship, cranes, rtgs, yard, train, barriers }) {
    Object.assign(this, { scene, pool, ship, cranes, rtgs, yard, train, barriers });
    this.dt = 0; this.t = 0; this.co = new Set();
    this.onEvent = () => {}; this.followNext = false; this.followBox = null;
    this.trafficF = 1;   // 1 = rua livre; menor = rua lenta (vem do trânsito ao vivo)
    this.mode = 'discharge';
    this.log = { moves: [], gateIn: [], rtg: [] };
    this.trucks = []; this.roadTrucks = [];
    this.r = rng(1234);
    for (let i = 0; i < 7; i++) {
      const t = new Truck(scene, 'yard', i);
      t.place(V3(-200 + i * 22, 0, 36), 0);   // começam estacionados no avental, fora da pista
      this.trucks.push(t); this.spawn(this.truckLoop(t, i));
    }
    for (let i = 0; i < 4; i++) { const t = new Truck(scene, 'road', i); t.obj.visible = false; t.idle = true; this.roadTrucks.push(t); }
    cranes.forEach((c, i) => { c.home = L.STS_X[i]; c.slot = null; c.trucks = 0; this.spawn(this.craneLoop(c)); });
    this.resetCranes();
    rtgs.forEach((g) => this.spawn(this.rtgLoop(g)));
    this.spawn(this.gateLoop());
    this.workers = new Workers(scene, 22); Truck.peds = this.workers.w.map((w) => w.p);
  }
  spawn(g) { this.co.add(g); }
  // o próximo contêiner pego vira o acompanhado pela câmera
  mark(box) { if (this.followNext) { this.followNext = false; this.followBox = box; } }
  update(dt) {
    this.dt = Math.min(dt, 0.1); this.t += this.dt;
    for (const g of this.co) { const r = g.next(); if (r.done) this.co.delete(g); }
    // muda o modo do navio quando ele esvazia ou enche
    // resumo para o painel: todos descarregando, todos embarcando ou os dois ao mesmo tempo
    const ms = new Set(this.cranes.map((c) => c.mode)); this.mode = ms.size > 1 ? 'mixed' : [...ms][0];
    this.cranes.forEach((c) => c.updateCables());
    this.rtgs.forEach((g) => g.updateCables());
    this.train.update(this.dt);
    this.workers.update(this.dt);
    // cancelas: sobem e descem em ~1,5 s; luz verde só com a cancela aberta
    if (this.barriers) for (const b of this.barriers.values()) {
      b.a += Math.sign(b.want - b.a) * Math.min(Math.abs(b.want - b.a), this.dt / 1.5);
      b.pivot.rotation.z = -b.a * 1.45; b.green.visible = b.a > 0.95; b.red.visible = !b.green.visible;
    }
    const cut = this.t - 3600;
    for (const k of Object.keys(this.log)) while (this.log[k].length && this.log[k][0] < cut) this.log[k].shift();
  }
  // --- passos básicos ---
  *wait(s) { let t = 0; while (t < s) { t += this.dt; yield; } }
  *until(fn) { while (!fn()) yield; }
  *to(obj, key, target, speed) {
    while (Math.abs(obj[key] - target) > 0.01) {
      const d = target - obj[key], ease = Math.max(0.22, Math.min(1, Math.abs(d) / 3));
      const step = speed * ease * this.dt;
      obj[key] = Math.abs(d) <= step ? target : obj[key] + Math.sign(d) * step;
      yield;
    }
  }
  *drive(t, pts) { t.go(pts); while (!t.drive(this.dt)) yield; }
  // ritmo: movimentos por hora, calculado pelo que já aconteceu nesta sessão
  rate(list, minWindow = 300) {
    const win = Math.max(minWindow, Math.min(3600, this.t));
    const n = list.filter((x) => x > this.t - win).length;
    return Math.round(n * 3600 / win);
  }

  // --- guindaste de cais ---
  *craneLoop(c) {
    const S = this.ship;
    yield* this.wait(this.r() * 4);
    while (true) {
      if (!S.visible || !S.docked) { c.state = S.visible ? 'navio manobrando' : 'sem navio'; yield* this.to(c.spreader.position, 'y', 32, 3); yield* this.wait(1); continue; }
      if (c.mode === 'discharge') {
        // a linha do tempo da simulação pode mandar embarcar (this.force); senão, decide pela carga do navio
        if (this.force === 'load') { this.flipCrane(c, 'load'); if (c.mode === 'load') continue; }
        const col = S.pickCol(c.home, 'discharge', 26, c);
        // baias do trecho dele vazias (ou navio já leve): passa a embarcar
        if (!col || (!this.force && S.boxes / Math.max(1, S.capacity) < 0.3)) { if (!this.force) this.flipCrane(c, 'load'); if (!col) { c.state = 'aguardando'; yield* this.wait(1); continue; } }
        const wx = S.worldX(col), wz = S.group.position.z + col.z;
        c.state = 'posicionando';
        yield* this.to(c.group.position, 'x', wx, 1.6);
        yield* this.to(c.trolley.position, 'z', wz, 4.5); c.spreader.position.z = wz;
        if (!col.list.length) continue;
        const box = col.list[col.list.length - 1];
        c.state = 'descendo';
        yield* this.lower(c, box.y + 2.6, () => { c.spreader.position.z = c.trolley.position.z; });
        col.list.pop(); this.pool.carry(box, c.carry, UP); this.mark(box);
        c.state = 'içando'; yield* this.to(c.spreader.position, 'y', 31, 2.6);
        c.state = 'esperando caminhão';
        yield* this.until(() => c.slot && c.slot.ready);
        c.state = 'levando ao caminhão';
        yield* this.moveTrolley(c, L.SERVICE_Z);
        yield* this.lower(c, 1.3 + 2.6);
        this.pool.drop(box); this.pool.carry(box, c.slot.carry, UP); c.slot.box = box; c.slot.ready = false; this.onEvent('thud');
        c.moves++; this.log.moves.push(this.t);
        c.state = 'voltando'; yield* this.to(c.spreader.position, 'y', 28, 3.2);
      } else {
        // trecho do navio sem espaço (ou navio quase cheio): volta a descarregar
        if (this.force === 'discharge') this.flipCrane(c, 'discharge');
        else if (!this.force && (!S.pickCol(c.home, 'load', 26) || S.boxes / Math.max(1, S.capacity) > 0.92)) this.flipCrane(c, 'discharge');
        if (c.mode !== 'load') continue;
        c.state = 'esperando caminhão';
        yield* this.moveTrolley(c, L.SERVICE_Z);
        yield* this.until(() => (c.slot && c.slot.ready && c.slot.box) || !S.docked);
        if (!S.docked) continue;
        const t = c.slot, box = t.box;
        yield* this.to(c.group.position, 'x', t.pos.x, 2);
        c.state = 'descendo'; yield* this.lower(c, 1.3 + 2.6);
        this.pool.drop(box); this.pool.carry(box, c.carry, UP); t.box = null; t.ready = false;
        c.state = 'içando'; yield* this.to(c.spreader.position, 'y', 31, 2.6);
        const col = S.pickCol(c.home, 'load', 26, c) || S.pickCol(c.home, 'load', 80, c);
        if (!col) { this.pool.drop(box); this.pool.remove(box); continue; }
        const wx = S.worldX(col), wz = S.group.position.z + col.z;
        c.state = 'levando ao navio';
        yield* this.to(c.group.position, 'x', wx, 1.6);
        yield* this.moveTrolley(c, wz);
        const p = S.worldOf(col, col.list.length);
        yield* this.lower(c, p.y + 2.6);
        this.pool.drop(box); S.put(col, box); this.onEvent('thud');
        c.moves++; this.log.moves.push(this.t);
        c.state = 'voltando'; yield* this.to(c.spreader.position, 'y', 28, 3.2);
      }
    }
  }
  *moveTrolley(c, z) {
    const g = this.to(c.trolley.position, 'z', z, 4.5);
    for (const _ of g) { c.spreader.position.z = c.trolley.position.z; yield; }
    c.spreader.position.z = c.trolley.position.z;
  }
  *lower(c, y, each) { const g = this.to(c.spreader.position, 'y', y, 3); for (const _ of g) { each && each(); yield; } }

  // --- pórtico de pátio (RTG) ---
  *rtgLoop(g) {
    const lane = g.block.lane;
    while (true) {
      const job = g.jobs[0];
      if (!job) { g.state = 'parado'; yield* this.wait(0.4); continue; }
      g.state = 'indo à vaga';
      yield* this.to(g.spreader.position, 'y', 17, 3);
      yield* this.to(g.group.position, 'x', job.col.x, 3.6);
      const rowLocal = job.col.z - lane;
      if (job.type === 'drop') {
        yield* this.until(() => job.truck.ready);
        g.state = 'pegando do caminhão';
        yield* this.rtgTrolley(g, 0);
        yield* this.to(g.spreader.position, 'y', 3.9, 3.2);
        const box = job.truck.box; this.pool.drop(box); this.pool.carry(box, g.carry, UP); job.truck.box = null;
        yield* this.to(g.spreader.position, 'y', 17, 2.6);
        g.state = 'empilhando';
        yield* this.rtgTrolley(g, rowLocal);
        yield* this.to(g.spreader.position, 'y', job.col.list.length * CH + 2.6, 3.2);
        this.pool.drop(box); this.yard.put(job.col, box); this.onEvent('thud');
      } else {
        g.state = 'pegando da pilha';
        yield* this.rtgTrolley(g, rowLocal);
        const n = job.col.list.length;
        if (!n) { job.done = true; g.jobs.shift(); continue; }
        yield* this.to(g.spreader.position, 'y', (n - 1) * CH + 2.6, 3.2);
        const box = this.yard.take(job.col); this.pool.carry(box, g.carry, UP); this.mark(box);
        yield* this.to(g.spreader.position, 'y', 17, 2.6);
        yield* this.until(() => job.truck.ready);
        g.state = 'pondo no caminhão';
        yield* this.rtgTrolley(g, 0);
        yield* this.to(g.spreader.position, 'y', 3.9, 3.2);
        this.pool.drop(box); this.pool.carry(box, job.truck.carry, UP); job.truck.box = box;
      }
      this.log.rtg.push(this.t);
      yield* this.to(g.spreader.position, 'y', 17, 3);
      job.done = true; g.jobs.shift();
    }
  }
  *rtgTrolley(g, z) { const gen = this.to(g.trolley.position, 'z', z, 3.2); for (const _ of gen) { g.spreader.position.z = g.trolley.position.z; yield; } g.spreader.position.z = g.trolley.position.z; }
  rtgOf(block) { return this.rtgs.find((g) => g.block.id === block.id); }
  // bloco para um serviço: fila curta no RTG primeiro, depois espaço (entrada) ou carga (saída) e distância
  chooseBlock(mode, nearX = 0) {
    let best = null, bs = 1e9;
    for (const b of this.yard.blocks) {
      const g = this.rtgOf(b), n = b.cols.reduce((a, c) => a + c.list.length + c.reserved, 0), cap = L.BAYS * L.ROWS * L.TIERS;
      if (mode === 'in' && n >= cap - 2) continue; if (mode === 'out' && n < 4) continue;
      const s = g.jobs.length * 400 + (mode === 'in' ? n / cap : 1 - n / cap) * 160 + Math.abs((b.x0 + b.x1) / 2 - nearX) * 0.3 + this.r() * 40;
      if (s < bs) { bs = s; best = b; }
    }
    return best || this.yard.blocks[0];
  }

  // --- trator de pátio ---
  *truckLoop(t, i) {
    yield* this.wait(i * 1.6);
    while (true) {
      if (!this.ship.visible || !this.ship.docked) { t.state = 'livre'; yield* this.wait(2); continue; }
      const c = [...this.cranes].sort((a, b) => a.trucks - b.trucks)[0];
      if (c.trucks >= 2) { t.state = 'aguardando'; yield* this.wait(1); continue; }
      c.trucks++;
      if (c.mode === 'load') {
        // busca um contêiner no pátio e leva ao navio
        const b = this.chooseBlock('out', c.x), col = this.yard.fullCol(b, c.x); if (!col) { c.trucks--; yield* this.wait(1); continue; }
        col.reserved++;
        yield* this.serveAtRtg(t, b, col, 'pick');
        col.reserved--;
        yield* this.toCrane(t, c);
        t.ready = true; t.state = 'sob o guindaste';
        yield* this.until(() => !t.box || !this.ship.docked);
        c.slot = null; t.ready = false;
        if (t.box) {   // o navio saiu antes de embarcar: devolve o contêiner ao pátio
          const b2 = this.chooseBlock('in', t.pos.x), col2 = this.yard.freeCol(b2, t.pos.x);
          if (col2) { col2.reserved++; yield* this.serveAtRtg(t, b2, col2, 'drop'); col2.reserved--; } else { this.pool.drop(t.box); this.pool.remove(t.box); t.box = null; }
        }
      } else {
        yield* this.toCrane(t, c);
        t.ready = true; t.state = 'sob o guindaste';
        yield* this.until(() => t.box || !this.ship.docked);
        c.slot = null; t.ready = false;
        if (!t.box) { c.trucks--; continue; }
        const b = this.chooseBlock('in', t.pos.x), col = this.yard.freeCol(b, t.pos.x);
        if (!col) { c.trucks--; continue; }
        col.reserved++;
        yield* this.serveAtRtg(t, b, col, 'drop');
        col.reserved--;
      }
      c.trucks--;
    }
  }
  *toCrane(t, c) {
    t.state = 'indo ao guindaste';
    // espera fora da faixa de serviço (atrás do trilho de terra), para não trancar quem vai para baixo do guindaste
    const wait = V3(c.home - 24, 0, 36);
    // fila por ordem de chegada (quem chegou primeiro está na frente na pista; senão um trancaria o outro)
    c.queue = c.queue || [];
    yield* this.drive(t, route(t.pos, wait));
    c.queue.push(t);
    yield* this.until(() => !c.slot && c.queue[0] === t);
    c.queue.shift(); c.slot = t; t.ready = false;
    yield* this.drive(t, [V3(t.pos.x, 0, L.SERVICE_Z), V3(c.group.position.x, 0, L.SERVICE_Z)]);
    // acompanha o guindaste se ele se mover ao longo do cais
    while (Math.abs(t.pos.x - c.group.position.x) > 0.3) { yield* this.drive(t, [V3(c.group.position.x, 0, L.SERVICE_Z)]); }
  }
  *serveAtRtg(t, b, col, type) {
    t.state = type === 'drop' ? 'levando ao pátio' : 'buscando no pátio';
    yield* this.drive(t, route(t.pos, V3(col.x, 0, b.lane)));
    const g = this.rtgOf(b), job = { type, truck: t, col, done: false };
    t.ready = true; t.state = 'no RTG ' + b.id;
    g.jobs.push(job);
    yield* this.until(() => job.done);
    t.ready = false;
  }

  // --- portaria: carretas da rua trazendo e levando contêineres ---
  *gateLoop() {
    yield* this.wait(6);
    while (true) {
      // portaria fechada: nenhuma carreta nova; as que já estão dentro terminam e saem
      this.gate = gateStatus();
      if (!this.gate.open) { yield* this.wait(30); continue; }
      const t = this.roadTrucks.find((x) => x.idle);
      if (t) { t.idle = false; this.spawn(this.roadTruck(t)); }
      // com a rua lenta as carretas chegam mais espaçadas (presas no trânsito)
      yield* this.wait((22 + this.r() * 18) / Math.max(0.3, this.trafficF));
    }
  }
  // como num terminal de verdade, enquanto uns guindastes descarregam a importação, o do meio já embarca a exportação
  resetCranes() { this.cranes.forEach((c, i) => { c.mode = i === 1 ? 'load' : 'discharge'; c.bay = null; }); }
  // o guindaste só troca de serviço sem caminhão a caminho (senão o caminhão chegaria esperando o contrário)
  flipCrane(c, to) { if (c.trucks === 0 && !c.slot) { c.mode = to; c.bay = null; } }
  // os guindastes se espalham pelo comprimento do navio que está no cais (cada um com o seu trecho de baias)
  fitCranes() {
    const S = this.ship; if (!S.visible || !S.cols.length) return;
    const xs = S.cols.map((c) => S.worldX(c)), a = Math.min(...xs), b = Math.max(...xs), n = this.cranes.length;
    this.cranes.forEach((c, i) => { c.home = Math.max(L.BASE.x0 + 14, Math.min(L.BASE.x1 - 14, a + (b - a) * (i + 0.5) / n)); });
  }
  // abre a cancela da faixa, espera ela subir e fecha quando a carreta (13 m de comprimento) já passou
  *openBarrier(x, t, dir) {
    const b = this.barriers && this.barriers.get(x); if (!b) return;
    b.want = 1; yield* this.until(() => b.a > 0.97);
    const z0 = b.pivot.position.z;
    this.spawn((function* (ops) { yield* ops.until(() => (dir < 0 ? t.pos.z < z0 - 14 : t.pos.z > z0 + 14) || !t.obj.visible); b.want = 0; })(this));
  }
  *roadTruck(t) {
    const G = L.GATE, lane = G.lanes[this.r.int(0, G.lanes.length - 1)];
    t.obj.visible = true; t.place(V3(L.BASE.x1 - 4, 0, L.ROAD_Z[0]), Math.PI); t.state = 'chegando'; t.vmax = 9 * Math.max(0.3, this.trafficF);
    const bring = this.r() < 0.5;
    if (bring) { t.box = { ...randomBox(this.r), len: L40 }; this.pool.carry(t.box, t.carry, UP); }
    yield* this.drive(t, [V3(lane + 6, 0, L.ROAD_Z[0]), V3(lane, 0, L.ROAD_Z[0] - 6), V3(lane, 0, G.z1 + 1)]);
    t.state = 'na fila da portaria'; t.vmax = 9;
    yield* this.drive(t, [V3(lane, 0, (G.z0 + G.z1) / 2 + 2)]);
    t.state = 'na portaria'; yield* this.wait(5 + this.r() * 5);
    // documentos conferidos: a cancela sobe, o semáforo fica verde, a carreta passa e a cancela desce
    yield* this.openBarrier(lane, t, -1);
    this.log.gateIn.push(this.t);
    // da cabine segue direto (um caminho só) até o RTG: se parasse na pista, o cavalo avançaria para dentro das pilhas
    const b = this.chooseBlock(bring ? 'in' : 'out', L.GATE.x);
    const col = bring ? this.yard.freeCol(b, t.pos.x) : this.yard.fullCol(b, t.pos.x);
    if (col) { col.reserved++; yield* this.serveAtRtg(t, b, col, bring ? 'drop' : 'pick'); col.reserved--; }
    t.state = 'saindo';
    yield* this.drive(t, [...route(t.pos, V3(G.exitX, 0, L.LANES_Z[3])), V3(G.exitX, 0, G.z1 - 17)]);
    t.state = 'na cancela de saída';
    yield* this.openBarrier(G.exitX, t, 1);
    yield* this.drive(t, [V3(G.exitX, 0, G.z1 + 2), V3(G.exitX, 0, L.ROAD_Z[1] - 4), V3(G.exitX + 8, 0, L.ROAD_Z[1]), V3(L.BASE.x1 - 3, 0, L.ROAD_Z[1])]);
    if (t.box) { this.pool.drop(t.box); t.box = null; }
    t.obj.visible = false; t.idle = true; t.state = 'fora';
  }

  // --- números para os painéis ---
  stats() {
    const S = this.ship, Y = this.yard;
    const queue = this.roadTrucks.filter((t) => !t.idle && /fila|portaria|chegando/.test(t.state)).length;
    return {
      shipBoxes: S.visible ? S.boxes : 0, shipCap: S.capacity, mode: this.mode,
      movesHour: this.rate(this.log.moves), movesTotal: this.cranes.reduce((s, c) => s + c.moves, 0),
      craneStates: this.cranes.map((c) => c.state),
      yardBoxes: Y.count, yardCap: Y.capacity, rtgHour: this.rate(this.log.rtg), rtgBusy: this.rtgs.filter((g) => g.jobs.length).length,
      gateOpen: (this.gate ?? gateStatus()).open, gateOpensIn: (this.gate ?? gateStatus()).opensIn, gateQueue: queue, gateHour: this.rate(this.log.gateIn, 600), roadIn: this.roadTrucks.filter((t) => !t.idle).length,
      trainBoxes: this.train.count, trainState: this.train.state, trainCountdown: this.train.countdown,
      trucksBusy: this.trucks.filter((t) => t.state !== 'livre').length,
    };
  }
}

// estivadores e pessoal de pátio: bonequinhos com colete refletivo andando entre pontos de trabalho
class Workers {
  constructor(scene, n) {
    const k = new Kit();
    k.box(0.34, 0.8, 0.24, 0, 0, 0, '#2c3e50'); k.box(0.46, 0.7, 0.3, 0, 0.8, 0, '#ffffff', { glow: 0.15 }); k.box(0.26, 0.26, 0.26, 0, 1.52, 0, '#e0b089'); k.box(0.32, 0.12, 0.32, 0, 1.76, 0, '#ffffff');
    this.mesh = new THREE.InstancedMesh(k.build(), kitMat({ rough: 0.7 }), n);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; scene.add(this.mesh);
    const r = rng(66), vest = ['#ff7a1a', '#d7ff3a', '#ffd23f'];
    // zonas de pedestre: beira do cais (amarradores), atrás do trilho de terra dos guindastes (conferentes),
    // ilhas entre as faixas da portaria e as calçadas da oficina e da administração. Nenhuma fica numa pista.
    const isl = L.GATE.lanes.slice(0, -1).map((x) => [x + 3.6, x + 4.4, L.GATE.z0 + 8, L.GATE.z1 - 6]);
    const zones = [[-200, 120, 1.2, 3.2], [-200, 120, 26.5, 31], ...isl, [L.SHED.x0, L.SHED.x1, L.SHED.z0 - 3.5, L.SHED.z0 - 0.8], [L.ADMIN.x0, L.ADMIN.x1, L.ADMIN.z0 - 4.5, L.ADMIN.z0 - 0.8]];
    this.w = [];
    for (let i = 0; i < n; i++) {
      const z = zones[i % zones.length];
      const p = V3(r.range(z[0], z[1]), 0, r.range(z[2], z[3]));
      this.w.push({ z, p, t: p.clone(), pause: r() * 4, r });
      this.mesh.setColorAt(i, new THREE.Color(r.pick(vest)));
    }
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = V3(1.6, 1.6, 1.6);
  }
  update(dt) {
    this.w.forEach((w, i) => {
      // caminhão vindo na direção dele: sai da frente (anda rápido para o lado) e espera passar
      let dodge = null;
      for (const t of Truck.all) {
        if (!t.obj.visible || t.speed < 0.3) continue;
        const fx = Math.cos(t.yaw), fz = -Math.sin(t.yaw), dx = w.p.x - t.pos.x, dz = w.p.z - t.pos.z;
        const ahead = dx * fx + dz * fz, lat = -dx * fz + dz * fx;
        if (ahead > -8 && ahead < 26 && Math.abs(lat) < 3.2) { const sgn = lat >= 0 ? 1 : -1; dodge = V3(w.p.x - fz * sgn * 4.5, 0, w.p.z + fx * sgn * 4.5); break; }
      }
      if (dodge) { const d = V3().subVectors(dodge, w.p); const L2 = d.length(); if (L2 > 0.05) { d.multiplyScalar(Math.min(L2, 3 * dt) / L2); w.p.add(d); w.yaw = Math.atan2(d.x, d.z); } w.pause = Math.max(w.pause, 1.5); }
      else if (w.pause > 0) w.pause -= dt;
      else {
        const d = V3().subVectors(w.t, w.p); const L2 = d.length();
        if (L2 < 0.3) { w.pause = 1 + w.r() * 6; w.t.set(w.r.range(w.z[0], w.z[1]), 0, w.r.range(w.z[2], w.z[3])); }
        else { d.multiplyScalar(Math.min(L2, 1.4 * dt) / L2); w.p.add(d); w.yaw = Math.atan2(d.x, d.z); }
      }
      this.q.setFromAxisAngle(V3(0, 1, 0), w.yaw || 0);
      this.mesh.setMatrixAt(i, this.m.compose(w.p, this.q, this.s));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
