// Câmera: vista geral da maquete, voo até cada lugar, modos de acompanhar (contêiner, cabine do
// guindaste, carreta, trem) e o passeio automático. Com o painel aberto no computador, o enquadramento
// desloca o centro para a esquerda para o painel não cobrir o que se olha.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { V3, easeInOut, damp, clamp } from './util.js';
import * as L from './layout.js';

export class Rig {
  constructor(camera, dom) {
    this.camera = camera; this.dom = dom;
    this.controls = new OrbitControls(camera, dom);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 40, maxDistance: 1500, maxPolarAngle: THREE.MathUtils.degToRad(84), rotateSpeed: 0.6, zoomSpeed: 0.9, panSpeed: 0.8 });
    this.controls.screenSpacePanning = false;
    this.home = { pos: V3(-370, 325, -400), target: V3(0, 0, 50) };
    camera.position.copy(this.home.pos); this.controls.target.copy(this.home.target);
    this.flight = null; this.follow = null; this.offsetK = 0; this.offsetWant = 0;
    this.idle = 0; this.controls.addEventListener('start', () => { this.idle = 0; this.flight = null; if (this.follow && this.follow.breakable) this.stopFollow(); });
    this.listeners = [];
  }
  onFollowEnd(f) { this.listeners.push(f); }
  fit(aspect) {
    // em tela estreita, afasta para a maquete caber
    const k = aspect < 0.7 ? 2.3 : aspect < 1 ? 1.8 : aspect < 1.4 ? 1.25 : 1;
    this.home.pos = V3(-370, 325, -490).multiplyScalar(k).add(this.home.target);
  }
  fly(pos, target, dur = 1.8) {
    this.follow = null;
    this.flight = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos.clone(), t1: target.clone(), t: 0, dur };
  }
  goHome() { this.fly(this.home.pos, this.home.target, 2); }
  // acompanha algo que se move: fn devolve { target, offset } a cada quadro
  startFollow(name, fn, opts = {}) { this.flight = null; this.follow = { name, fn, k: 0, breakable: opts.breakable ?? true, lookFrom: opts.lookFrom }; }
  stopFollow() { const f = this.follow; this.follow = null; if (f) this.listeners.forEach((g) => g(f.name)); }
  update(dt, w, h) {
    const c = this.camera;
    if (this.flight) {
      const f = this.flight; f.t += dt / f.dur; const e = easeInOut(Math.min(1, f.t));
      // arco: sobe um pouco no meio do voo
      const lift = Math.sin(Math.PI * e) * f.p0.distanceTo(f.p1) * 0.12;
      c.position.lerpVectors(f.p0, f.p1, e); c.position.y += lift;
      this.controls.target.lerpVectors(f.t0, f.t1, e);
      if (f.t >= 1) this.flight = null;
    } else if (this.follow) {
      const r = this.follow.fn(); if (!r) { this.stopFollow(); }
      else {
        this.follow.k = Math.min(1, this.follow.k + dt * 0.6);
        const k = 1 - Math.exp(-dt * (2 + this.follow.k * 4));
        this.controls.target.lerp(r.target, k);
        if (r.pos) c.position.lerp(r.pos, k);
        else { const want = r.target.clone().add(r.offset || V3(-60, 45, -70)); c.position.lerp(want, k * 0.6); }
      }
    }
    // giro lento na vista geral quando ninguém mexe
    this.idle += dt;
    this.controls.autoRotate = this.autoRotate && !this.flight && !this.follow && this.idle > 6;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.update(dt);
    // não deixa o alvo sair da maquete
    const t = this.controls.target; t.x = clamp(t.x, L.BASE.x0, L.BASE.x1); t.z = clamp(t.z, L.BASE.z0, L.BASE.z1); t.y = clamp(t.y, -20, 120);
    // deslocamento do enquadramento para o painel
    this.offsetK = damp(this.offsetK, this.offsetWant, 4, dt);
    if (Math.abs(this.offsetK) > 0.001) c.setViewOffset(w, h, w * 0.2 * this.offsetK, 0, w, h); else c.clearViewOffset();
  }
  // rumo para onde a câmera olha (graus a partir do norte)
  get look() { const d = V3().subVectors(this.controls.target, this.camera.position); return d; }
}
