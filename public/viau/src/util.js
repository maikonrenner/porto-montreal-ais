// Utilidades: números aleatórios com semente, matemática e o "Kit", que junta caixas e cilindros
// coloridos numa geometria só (uma chamada de desenho por peça montada).
import * as THREE from 'three/webgpu';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// gerador com semente: a cidade sai igual em toda visita
export function rng(seed = 1) {
  let s = seed >>> 0;
  const f = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.range = (a, b) => a + (b - a) * f();
  f.int = (a, b) => Math.floor(a + (b - a + 1) * f());
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.chance = (p) => f() < p;
  return f;
}

export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

const _c = new THREE.Color();
const BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const CYL = {};
const cylGeo = (seg) => (CYL[seg] ||= new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 1).toNonIndexed());
const CONE = {};
const coneGeo = (seg, rt) => (CONE[seg + ':' + rt] ||= new THREE.CylinderGeometry(rt * 0.5, 0.5, 1, seg, 1).toNonIndexed());

export class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; this.g = []; }
  // junta uma geometria não indexada com uma matriz, uma cor e um brilho noturno (0 a 1)
  add(geo, m, color, glow = 0) {
    const P = geo.attributes.position.array, N = geo.attributes.normal.array;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const e = m.elements, ne = nm.elements;
    _c.set(color);
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      this.p.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      const a = N[i], b = N[i + 1], d = N[i + 2];
      let nx = ne[0] * a + ne[3] * b + ne[6] * d, ny = ne[1] * a + ne[4] * b + ne[7] * d, nz = ne[2] * a + ne[5] * b + ne[8] * d;
      const l = Math.hypot(nx, ny, nz) || 1;
      this.n.push(nx / l, ny / l, nz / l);
      this.c.push(_c.r, _c.g, _c.b);
      this.g.push(glow);
    }
    return this;
  }
  mat(x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    return new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V3(sx, sy, sz));
  }
  // caixa com a base em y (mais fácil de empilhar)
  box(w, h, d, x, y, z, color, o = {}) { return this.add(BOX, this.mat(x, y + h / 2, z, w, h, d, o.rx, o.ry, o.rz), color, o.glow || 0); }
  // caixa centrada
  boxc(w, h, d, x, y, z, color, o = {}) { return this.add(BOX, this.mat(x, y, z, w, h, d, o.rx, o.ry, o.rz), color, o.glow || 0); }
  cyl(r, h, x, y, z, color, o = {}) { return this.add(cylGeo(o.seg || 10), this.mat(x, y + (o.center ? 0 : h / 2), z, r * 2, h, r * 2, o.rx, o.ry, o.rz), color, o.glow || 0); }
  cone(r, h, x, y, z, color, o = {}) { return this.add(coneGeo(o.seg || 8, o.top ?? 0), this.mat(x, y + h / 2, z, r * 2, h, r * 2, o.rx, o.ry, o.rz), color, o.glow || 0); }
  // viga entre dois pontos, seção quadrada t
  beam(a, b, t, color, glow = 0) {
    const d = V3().subVectors(b, a), L = d.length();
    if (L < 1e-4) return this;
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize());
    const m = new THREE.Matrix4().compose(V3().addVectors(a, b).multiplyScalar(0.5), q, V3(t, L, t));
    return this.add(BOX, m, color, glow);
  }
  geo(geo, m, color, glow = 0) { const g = geo.index ? geo.toNonIndexed() : geo; return this.add(g, m, color, glow); }
  get empty() { return this.p.length === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.g, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
  get triangles() { return this.p.length / 9; }
}

export function canvasTex(w, h, draw, opts = {}) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const x = cv.getContext('2d'); draw(x, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso ?? 8;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.needsUpdate = true;
  return t;
}

// caminho em linhas retas com distância acumulada, para veículos
export class Path {
  constructor(pts) { this.set(pts); }
  set(pts) {
    this.pts = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 0.01);
    this.acc = [0];
    for (let i = 1; i < this.pts.length; i++) this.acc.push(this.acc[i - 1] + this.pts[i].distanceTo(this.pts[i - 1]));
    this.length = this.acc[this.acc.length - 1] || 0;
    return this;
  }
  at(s, out = V3()) {
    s = clamp(s, 0, this.length);
    let i = 1; while (i < this.acc.length - 1 && this.acc[i] < s) i++;
    const a = this.pts[i - 1], b = this.pts[i] || a, seg = (this.acc[i] - this.acc[i - 1]) || 1;
    return out.lerpVectors(a, b, (s - this.acc[i - 1]) / seg);
  }
  dir(s) { const a = this.at(Math.max(0, s - 0.5)), b = this.at(Math.min(this.length, s + 0.5)); return b.sub(a); }
}
