// Ocupação do pátio: cada bloco tem baias × fileiras × até 4 níveis (o piso foi preparado para pilhas de 3 ou 4).
import { randomBox, L40, L20, CH } from '../containers.js';
import * as L from '../layout.js';

export class Yard {
  constructor(pool) {
    this.pool = pool;
    this.blocks = L.BLOCKS.map((b) => ({ ...b, cols: [] }));
    for (const b of this.blocks) for (let bay = 0; bay < L.BAYS; bay++) for (let r = 0; r < L.ROWS; r++)
      b.cols.push({ b, bay, r, x: L.blockX(b, bay), z: L.rowZ(b, r), list: [], key: `yard:${b.id}:${bay}:${r}`, reserved: 0 });
  }
  fill(rand, frac = 0.62) {
    for (const b of this.blocks) for (const c of b.cols) {
      const n = rand() < frac ? Math.min(L.TIERS, Math.max(1, Math.round(rand() * L.TIERS + 0.4))) : 0;
      for (let t = 0; t < n; t++) this.put(c, randomBox(rand));
    }
  }
  put(col, box) {
    const t = col.list.length;
    // contêiner de 20 pés fica centrado na vaga de 40 pés
    this.pool.place(box, col.x, t * CH, col.z, 0, col.key, t);
    col.list.push(box);
  }
  take(col) { const c = col.list.pop(); if (c) this.pool.remove(c); return c; }
  get count() { return this.blocks.reduce((s, b) => s + b.cols.reduce((a, c) => a + c.list.length, 0), 0); }
  get capacity() { return this.blocks.length * L.BAYS * L.ROWS * L.TIERS; }
  // vaga livre perto de x, preferindo pilhas mais baixas
  freeCol(b, nearX) {
    let best = null, bs = 1e9;
    for (const c of b.cols) {
      const h = c.list.length + c.reserved; if (h >= L.TIERS) continue;
      const s = h * 30 + Math.abs(c.x - nearX) * 0.6 + c.r * 2;
      if (s < bs) { bs = s; best = c; }
    }
    return best;
  }
  fullCol(b, nearX) {
    let best = null, bs = 1e9;
    for (const c of b.cols) {
      if (c.list.length - c.reserved <= 0) continue;
      const s = -c.list.length * 25 + Math.abs(c.x - nearX) * 0.6 + c.r * 2;
      if (s < bs) { bs = s; best = c; }
    }
    return best;
  }
  // bloco escolhido para um destino: o com mais espaço (entrada) ou mais carga (saída)
  pickBlock(mode, avoid) {
    const score = (b) => { const n = b.cols.reduce((a, c) => a + c.list.length + c.reserved, 0); return mode === 'in' ? -n : n; };
    return [...this.blocks].filter((b) => b !== avoid).sort((a, b2) => score(b2) - score(a))[0];
  }
}
