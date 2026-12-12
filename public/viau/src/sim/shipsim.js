// Simulação (modo que abre por padrão): um dia acelerado no cais. Cada hora simulada dura HOUR_S segundos, o sol segue
// a posição real de Montréal para aquela hora (amanhece, anoitece, as luzes acendem) e o tempo fica limpo. Duas escalas
// por dia, às 05 h e às 17 h, seguindo a linha do tempo: chegada e manobra, descarga, embarque, saída e cais vazio até
// o próximo navio. O navio de demonstração não tem nome e o painel marca tudo como simulado. "En direct" desliga a
// simulação: hora, clima e navio voltam a ser os de agora (só o navio real do AIS, com o nome dele).
// Tamanhos dos navios que sobem o Saint-Laurent até Montréal (calado do canal ~11,3 m).
import * as L from '../layout.js';
import { rng } from '../util.js';
import { montrealParts, sunPos } from '../atmosphere.js';

export const HOUR_S = 25;                // segundos reais por hora simulada (o dia inteiro em 10 min)
export const VISITS = [5, 17];           // hora em que cada navio começa a chegar
// fases de cada escala, em horas a partir da chegada (a manobra de verdade termina quando o casco encosta)
export const PHASES = [
  { id: 'arrive', from: 0, to: 2.5 },
  { id: 'discharge', from: 2.5, to: 5.5 },
  { id: 'load', from: 5.5, to: 9.5 },
  { id: 'depart', from: 9.5, to: 11.5 },
];
const CYCLE = 12, DEPART_AT = 9.5;
const START_H = 8;                       // hora simulada ao abrir: o navio da manhã já atracado, descarregando
const MOTION_X = 4;                      // manobras mais rápidas na simulação (cabem na fase da linha do tempo)
const CLASSES = [
  { length: 222, width: 32.2, draught: 10.6 },
  { length: 260, width: 32.3, draught: 11.0 },
  { length: 294, width: 32.3, draught: 11.2 },
];

export class ShipSim {
  constructor({ ship, ops, atm }) { this.ship = ship; this.ops = ops; this.atm = atm; this.on = false; this.n = 0; this.h = START_H; this.visit = null; this.speed = 1; }
  // velocidade (1× ou 2×): o relógio e as manobras andam juntos
  get motionScale() { return this.on ? MOTION_X * this.speed : 1; }
  setSpeed(k) { this.speed = k === 2 ? 2 : 1; }
  start() {
    this.on = true; this.h = START_H; this.visit = null; this.leaving = false;
    this.wxWas = this.atm.wxMode; this.atm.wxMode = 'limpo';
    this.update(0, true);
  }
  stop() {
    this.on = false; this.leaving = false; this.visit = null; this.ops.force = null;
    this.atm.simDate = null; this.atm.timeMode = 'live'; this.atm.wxMode = 'live';
    const s = this.ship; s.motion = null; s.clear(); s.visible = false; s.mmsi = null; s.sim = false; s.clearName();
  }
  // meia-noite de hoje em Montréal (ms): a hora simulada vira uma data de verdade para o sol
  midnight() {
    const real = new Date(), p = montrealParts(real);
    if (!this.mid || Math.abs(this.midAt - real.getTime()) > 3600e3) { this.mid = real.getTime() - ((p.h * 60 + p.mi) * 60 + p.s) * 1000; this.midAt = real.getTime(); }
    return this.mid;
  }
  dateAt(h) { return new Date(this.midnight() + h * 3600e3); }
  // escala atual: qual navio (id do dia + índice) e quantas horas desde a chegada dele
  where(h = this.h) {
    const rel0 = (h - VISITS[0] + 24) % 24, k = Math.floor(rel0 / CYCLE);
    return { id: Math.floor((h - VISITS[0]) / 24) * 2 + k, rel: rel0 - k * CYCLE };
  }
  phase() {
    const { rel } = this.where(), s = this.ship;
    if (this.leaving || (rel >= DEPART_AT && s.visible)) return 'depart';
    if (!s.visible) return 'empty';
    if (!s.docked) return 'arrive';
    return rel < PHASES[1].to ? 'discharge' : 'load';
  }
  bring(docked) {
    const s = this.ship, r = rng(4242 + this.n * 7919), c = CLASSES[this.n % CLASSES.length];
    this.n++;
    s.motion = null; s.clear(); s.clearName();
    s.group.position.x = L.SHIP.x;
    // proa ora para nordeste, ora para sudoeste, como os navios atracam de verdade
    // pintura de uma das companhias que escalam em Montréal (o navio continua sem nome: é de demonstração)
    const livery = ['hapag', 'cma', 'msc', 'maersk'][(this.n - 1) % 4];
    s.configure({ length: c.length, width: c.width, draught: c.draught, heading: this.n % 2 ? L.QUAY_BEARING : L.QUAY_BEARING + 180, livery });
    s.visible = true; s.sim = true; s.mmsi = 'sim';
    s.fill(r, 0.86); this.ops.resetCranes(); this.ops.fitCranes();
    if (docked) { s.docked = true; s.ropes.visible = true; } else s.arrive();
    this.leaving = false;
  }
  // hold: a abertura está rodando (o relógio espera)
  update(dt, hold) {
    if (!this.on) return;
    if (!hold) this.h = (this.h + dt * this.speed / HOUR_S) % 24;
    this.atm.simDate = this.dateAt(this.h).getTime();
    const s = this.ship, { id, rel } = this.where();
    // um navio por escala: no começo dela chega manobrando; se a página abriu no meio, já está atracado
    if (rel < DEPART_AT && this.visit !== id && !this.leaving) {
      if (s.visible) { s.motion = null; s.clear(); }
      // só ao abrir a página (ou ao trocar para a simulação) o navio já aparece atracado; depois, sempre chega manobrando
      const first = this.visit === null; this.visit = id; this.bring(first && rel > 0.25);
    }
    this.ops.force = rel < PHASES[1].to ? 'discharge' : 'load';
    s.simPhase = this.phase();
    if (rel >= DEPART_AT && s.visible && !this.leaving && !s.motion) {
      this.leaving = true;
      s.depart(() => { s.clear(); s.visible = false; s.mmsi = null; this.leaving = false; });
    }
  }
  // próxima etapa da linha do tempo a partir da hora h: { id, at (hora, 0–24) }
  nextStep(h = this.h) {
    const marks = [];
    for (const v of VISITS) for (const p of PHASES) marks.push({ id: p.id, at: (v + p.from) % 24 });
    for (const v of VISITS) marks.push({ id: 'empty', at: (v + PHASES[PHASES.length - 1].to) % 24 });
    marks.sort((a, b) => ((a.at - h + 24) % 24 || 24) - ((b.at - h + 24) % 24 || 24));
    return marks[0];
  }
  // nascer e pôr do sol do dia simulado (horas), pela altura do sol
  sunTimes() {
    const st = this.skyStops(), out = {};
    for (let i = 1; i < st.length; i++) {
      const [h0, a0] = st[i - 1], [h1, a1] = st[i];
      if (a0 < 0 && a1 >= 0) out.rise = h0 + (h1 - h0) * (-a0 / (a1 - a0));
      if (a0 >= 0 && a1 < 0) out.set = h0 + (h1 - h0) * (a0 / (a0 - a1));
    }
    return out;
  }
  // céu de cada hora do dia simulado (altura do sol), para o fundo da linha do tempo
  skyStops() {
    const key = Math.floor(this.midnight() / 864e5);
    if (this.sky && this.sky.key === key) return this.sky.stops;
    const stops = [];
    for (let i = 0; i <= 48; i++) { const h = i / 2; stops.push([h, sunPos(this.dateAt(h)).alt]); }
    this.sky = { key, stops };
    return stops;
  }
}
