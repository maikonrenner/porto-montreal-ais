// Alertas de trânsito em 3D na rue Notre-Dame da maquete (só os que caem no trecho que a maquete mostra):
// acidente: dois carros parados tortos, viatura com giroflex azul e vermelho, cones;
// via ou faixa fechada e obra: cones, barreira listrada e painel de seta piscando em âmbar;
// engarrafamento e outros: um marcador piscando. Em cima de cada um, uma placa de aviso que balança devagar.
import * as THREE from 'three/webgpu';
import { Kit, V3, canvasTex } from '../util.js';
import { kitMat } from '../materials.js';
import * as L from '../layout.js';

const COLOR = { accident: '#ff3b30', closed: '#ff3b30', breakdown: '#ff9f0a', jam: '#ff9f0a', lane: '#ffcc00', work: '#ffcc00', hazard: '#ffcc00', flood: '#0a84ff', ice: '#64d2ff' };

function signTex(color) {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.beginPath(); g.moveTo(w / 2, 8); g.lineTo(w - 8, h - 14); g.lineTo(8, h - 14); g.closePath();
    g.fillStyle = color; g.fill(); g.lineWidth = 8; g.strokeStyle = '#111'; g.lineJoin = 'round'; g.stroke();
    g.fillStyle = '#111'; g.fillRect(w / 2 - 6, 42, 12, 42); g.beginPath(); g.arc(w / 2, 98, 7, 0, Math.PI * 2); g.fill();
  });
}

function cones(k, x0, x1, z) { for (let x = x0; x <= x1; x += 4) { k.cone(0.32, 0.9, x, 0.08, z, '#ff6a00', { seg: 8, top: 0.15 }); k.box(0.7, 0.08, 0.7, x, 0, z, '#1a1a1a'); } }

export class Alerts {
  constructor(scene, carGeo) { this.carGeo = carGeo; this.scene = scene; this.group = new THREE.Group(); scene.add(this.group); this.items = []; this.key = ''; this.t = 0; this.mat = kitMat({ rough: 0.5, metal: 0.2, snow: false }); }
  set(list) {
    const show = (list || []).filter((e) => e.onRoad).slice(0, 4);
    const key = show.map((e) => e.id + e.kind).join('|'); if (key === this.key) return; this.key = key;
    for (const it of this.items) { this.group.remove(it.g); it.g.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
    this.items = [];
    for (const e of show) this.items.push(this.build(e));
  }
  build(e) {
    const g = new THREE.Group(), k = new Kit(), x = THREE.MathUtils.clamp((e.x0 + e.x1) / 2, L.BASE.x0 + 20, L.BASE.x1 - 20);
    const zA = L.ROAD_Z[0], zB = L.ROAD_Z[1], mid = (zA + zB) / 2, lights = [];
    if (e.kind === 'accident' || e.kind === 'breakdown') {
      // dois carros parados tortos no meio da faixa, triângulo e cones em volta
      // dois carros batidos, parados tortos na faixa; viatura atrás com giroflex; cones antes
      const car = (cx, cz, ry, col) => { if (!this.carGeo) return; const m = new THREE.Mesh(this.carGeo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.4, metalness: 0.3 })); m.position.set(cx, 0.05, cz); m.rotation.y = ry; m.castShadow = true; g.add(m); };
      car(x - 2.6, zA + 0.2, Math.PI + 0.45, '#8a8f96'); car(x + 2.4, zA - 0.5, Math.PI - 0.3, '#b23a2a');
      k.box(0.6, 0.05, 0.6, x - 0.2, 0.06, zA - 0.2, '#c9d3d8');    // cacos no asfalto
      cones(k, x + 8, x + 16, zA + 1.7);
      if (e.kind === 'accident') {
        car(x - 11, zA + 0.3, Math.PI, '#f4f4f4');
        k.box(4.42, 0.25, 1.82, x - 11, 0.5, zA + 0.3, '#1f4fbf'); k.box(0.4, 0.18, 1.3, x - 11.3, 1.95, zA + 0.3, '#222');
        lights.push({ p: V3(x - 11.3, 2.2, zA - 0.1), c: '#ff2020' }, { p: V3(x - 11.3, 2.2, zA + 0.7), c: '#2050ff' });
      } else lights.push({ p: V3(x - 2.6, 1.9, zA + 0.2), c: '#ff9f0a' });
    } else if (e.kind === 'closed' || e.kind === 'lane' || e.kind === 'work') {
      const zc = e.kind === 'closed' ? null : zA, x0 = Math.max(L.BASE.x0 + 8, e.x0 - 6), x1 = Math.min(L.BASE.x1 - 8, Math.max(e.x1, e.x0 + 30));
      cones(k, x0, x1, (zc ?? mid) + 1.6);
      // barreira listrada atravessando a faixa (ou a rua toda)
      for (const z of zc != null ? [zA] : [zA, zB]) { k.box(0.25, 0.5, 3.6, x0 - 2, 0.75, z, '#f2f2f2'); k.box(0.26, 0.18, 3.62, x0 - 2, 0.91, z, '#e0301e'); k.box(0.2, 1.1, 0.2, x0 - 2, 0, z - 1.7, '#333'); k.box(0.2, 1.1, 0.2, x0 - 2, 0, z + 1.7, '#333'); }
      // painel de seta
      k.box(0.2, 1.6, 2.4, x0 - 6, 1.2, zc ?? mid, '#151515'); k.box(0.2, 1.2, 0.2, x0 - 6, 0, zc ?? mid, '#333'); k.box(1.6, 0.5, 0.6, x0 - 6, 0, zc ?? mid, '#ff8a00');
      lights.push({ p: V3(x0 - 5.85, 2.0, zc ?? mid), c: '#ffb000', arrow: true });
    } else {
      cones(k, x - 4, x + 4, mid);
      lights.push({ p: V3(x, 1.4, mid), c: COLOR[e.kind] || '#ffcc00' });
    }
    const body = new THREE.Mesh(k.build(), this.mat); body.castShadow = true; g.add(body);
    // luzes piscando (esferas que acendem e apagam; à noite brilham com o bloom)
    const L2 = lights.map((l) => { const m = new THREE.Mesh(new THREE.SphereGeometry(l.arrow ? 0.7 : 0.28, 10, 8), new THREE.MeshBasicMaterial({ color: l.c, toneMapped: false })); m.position.copy(l.p); g.add(m); return m; });
    // placa de aviso flutuando em cima
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTex(COLOR[e.kind] || '#ffcc00'), depthWrite: false, transparent: true }));
    sp.scale.set(7, 7, 1); sp.position.set(x, 11, mid); g.add(sp);
    this.group.add(g);
    return { g, lights: L2, sp, kind: e.kind };
  }
  update(dt) {
    this.t += dt;
    for (const it of this.items) {
      it.lights.forEach((m, i) => { const ph = it.kind === 'accident' ? (Math.floor(this.t * 5) + i) % 2 : Math.floor(this.t * 2.2) % 2; m.visible = ph === 0; });
      it.sp.position.y = 11 + Math.sin(this.t * 1.6) * 0.6;
    }
  }
}
