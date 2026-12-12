// Céu vivo: nuvens que seguem a meteorologia (quantidade e cor vêm do clima e da hora) e gaivotas
// planando sobre o cais e o navio, como em qualquer porto do São Lourenço.
import * as THREE from 'three/webgpu';
import { Kit, rng, canvasTex, clamp, lerp } from '../util.js';
import { kitMat, U } from '../materials.js';

// textura de nuvem: vários lóbulos macios, base um pouco mais escura
function cloudTex(seed) {
  const r = rng(seed);
  return canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) {
      const x = w * (0.18 + r() * 0.64), y = h * (0.35 + r() * 0.3), rad = h * (0.18 + r() * 0.22);
      const gr = g.createRadialGradient(x, y - rad * 0.2, rad * 0.1, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.6, 'rgba(244,246,248,0.55)'); gr.addColorStop(1, 'rgba(230,234,238,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
    const sh = g.createLinearGradient(0, h * 0.45, 0, h);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(70,80,92,0.35)');
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = sh; g.fillRect(0, 0, w, h);
  });
}

export class Clouds {
  constructor(scene) {
    this.group = new THREE.Group(); scene.add(this.group);
    const r = rng(404), texs = [cloudTex(1), cloudTex(2), cloudTex(3)];
    this.list = [];
    // a câmera olha a maquete de cima: o céu que aparece na tela é o espaço logo acima e em volta dela,
    // então as nuvens flutuam nessa camada (as que passam por cima do terminal ficam mais transparentes)
    for (let i = 0; i < 46; i++) {
      const mat = new THREE.SpriteMaterial({ map: texs[i % 3], transparent: true, depthWrite: false, opacity: 0 });
      const s = new THREE.Sprite(mat); const sz = r.range(150, 300);
      s.scale.set(sz, sz * 0.5, 1); s.renderOrder = -2; this.group.add(s);
      const x = r.range(-560, 560), z = r.range(-330, 560);
      const over = Math.abs(x) < 250 && z > -90 && z < 310;      // por cima da maquete: mais transparente
      this.list.push({ s, x, z, y: r.range(115, 235), rank: r(), over });
    }
    this.t = 0;
  }
  update(dt, atm, cam, look) {
    const cl = atm.k.clouds, fog = atm.k.fog, wind = atm.weather && atm.weather.wind != null ? atm.weather.wind : 12;
    this.t += dt * (0.004 + wind * 0.0004);
    const from = atm.weather && atm.weather.windDir != null && atm.wxMode === 'live' ? atm.weather.windDir : 250;   // padrão: oeste-sudoeste, o vento dominante de Montréal
    const rel = ((from + 180) - 30) * Math.PI / 180, sp = 0.8 + wind * 0.09;       // cais a 30°: x ao longo do cais, z para a cidade
    this.vx = Math.cos(rel) * sp; this.vz = -Math.sin(rel) * sp;
    const light = 1 - U.night.value;
    // cor: branca de dia, rosada/laranja no pôr do sol, cinza com céu fechado, azul-escura à noite
    const sunC = atm.sun.color, grey = new THREE.Color('#8c959e'), night = new THREE.Color('#2a3140');
    const c = new THREE.Color(1, 1, 1).lerp(sunC, 0.35).lerp(grey, cl * 0.55).lerp(night, 1 - light);
    for (const o of this.list) {
      const show = o.rank < cl * 1.1 + fog * 0.3 ? 1 : 0;
      o.op = lerp(o.op ?? 0, show * (0.55 + cl * 0.35) * (o.over ? 0.16 : 1), 1 - Math.exp(-dt * 0.6));
      // andam para onde o vento ao vivo sopra (a direção do Open-Meteo diz de onde ele vem)
      o.x += this.vx * dt; o.z += this.vz * dt;
      if (o.x > 600) o.x -= 1200; if (o.x < -600) o.x += 1200; if (o.z > 580) o.z -= 940; if (o.z < -360) o.z += 940;
      o.s.position.set(o.x, o.y, o.z);
      // perto da câmera a nuvem some (não vira uma mancha branca na tela)
      let near = 1;
      if (cam) {
        near = clamp((cam.position.distanceTo(o.s.position) - 140) / 220, 0, 1);
        // nuvem entre a câmera e a maquete: quase transparente (não vira névoa por cima do terminal)
        if (look) {
          const v = look.clone().sub(cam.position), w = o.s.position.clone().sub(cam.position), t = w.dot(v) / v.lengthSq();
          if (t > 0 && t < 1.05) { const dd = w.sub(v.multiplyScalar(t)).length(); near *= 0.08 + 0.92 * clamp((dd - 150) / 150, 0, 1); }
        }
      }
      o.s.material.opacity = o.op * near; o.s.material.color.copy(c); o.s.visible = o.op * near > 0.01;
    }
    // sombras das nuvens no chão: só de dia e com céu parcialmente coberto (fechado vira luz difusa)
    U.cloudShade.value = clamp(cl * 1.6, 0, 1) * (1 - clamp((cl - 0.75) * 4, 0, 1)) * light;
    U.cloudOff.value.x += this.vx * dt * 0.0045; U.cloudOff.value.y += this.vz * dt * 0.0045;
  }
}

// gaivota: corpo branco, asas cinza com pontas pretas (envergadura exagerada para aparecer na maquete)
function gullGeo() {
  const b = new Kit();
  b.box(1.5, 0.45, 0.45, 0, -0.22, 0, '#f4f5f4'); b.box(0.45, 0.4, 0.38, 0.85, -0.15, 0, '#f4f5f4');
  b.box(0.3, 0.1, 0.1, 1.18, -0.05, 0, '#e8b923'); b.box(0.5, 0.12, 0.5, -0.95, -0.1, 0, '#e6e8e8');
  const w = new Kit();
  w.box(0.75, 0.08, 1.7, 0.05, -0.04, 0.85, '#aeb6bc'); w.box(0.5, 0.07, 0.75, -0.05, -0.04, 2.05, '#9aa3aa'); w.box(0.35, 0.07, 0.45, -0.12, -0.04, 2.6, '#1d1f21');
  return { body: b.build(), wing: w.build() };
}

// Gaivotas com rotina: voam um tempo em volta de um ponto (navio, guindastes, rio, pátio), planam até pousar no alto
// de um poste de luz, na borda do cais ou num telhado, ficam ali com as asas recolhidas virando a cabeça, e depois
// levantam voo. De dia só parte do bando está no ar; à noite e com chuva, neve ou neblina, todas pousam e esperam.
// A altura de cada poleiro sai da própria maquete (um raio de cima para baixo acha o topo do poste ou do telhado).
export class Gulls {
  constructor(scene, n = 14, { masts = [] } = {}) {
    const g = gullGeo(), mat = kitMat({ rough: 0.8, snow: false });
    this.scene = scene;
    this.body = new THREE.InstancedMesh(g.body, mat, n); this.wl = new THREE.InstancedMesh(g.wing, mat, n); this.wr = new THREE.InstancedMesh(g.wing, mat, n);
    for (const m of [this.body, this.wl, this.wr]) { m.castShadow = true; m.frustumCulled = false; scene.add(m); }
    const r = this.r = rng(808);
    this.hubs = [[-40, -24, 40], [10, 0, 52], [-120, -30, 34], [130, -40, 30], [-100, 100, 46], [60, 60, 58]];
    // poleiros candidatos (x, z): topo dos postes, borda do cais e telhados; a altura é medida depois
    const cand = masts.map((m) => [m.x, m.z]);
    for (let x = -210; x <= 210; x += 26) cand.push([x + r.range(-6, 6), 1.2, 'cais']);
    for (const [x, z] of [[-30, 182], [-16, 190], [-120, 180], [-100, 192], [176, 186]]) cand.push([x, z]);
    this.cand = cand; this.spots = null;
    this.birds = Array.from({ length: n }, (_, i) => {
      const h = this.hubs[i % this.hubs.length];
      return { cx: h[0] + r.range(-20, 20), cz: h[1] + r.range(-15, 15), y: h[2] + r.range(-6, 10), rad: r.range(18, 46), w: r.range(0.12, 0.24) * (r() < 0.5 ? -1 : 1),
        th: r() * 6.28, ph: r() * 10, sc: r.range(0.9, 1.15), mode: i % 2 ? 'fly' : 'perch-start', timer: r.range(10, 60), pos: new THREE.Vector3(), head: 0, look: 0 };
    });
    this.M = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.p = new THREE.Vector3(); this.s = new THREE.Vector3(); this.t = 0;
  }
  // mede a altura de cada poleiro (uma vez, com a maquete já montada)
  measure() {
    const rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
    rc.camera = new THREE.PerspectiveCamera();
    const skip = new Set([this.body, this.wl, this.wr]);
    const targets = [];
    this.scene.traverse((m) => { if (m.isMesh && !m.isSprite && !skip.has(m) && m.visible && !(m.material && m.material.transparent && m.material.depthWrite === false)) targets.push(m); });
    this.spots = [];
    for (const [x, z, kind] of this.cand) {
      o.set(x, 140, z); rc.set(o, down); rc.far = 150;
      let hits = []; try { hits = rc.intersectObjects(targets, false); } catch (e) { /* sem poleiro aqui */ }
      // na borda do cais passam os guindastes por cima: vale só o chão do cais, nunca a viga que se move
      const hit = kind === 'cais' ? hits.find((h) => h.point.y < 8) : hits[0];
      if (hit && hit.point.y > 0.5 && hit.point.y < 60) this.spots.push({ p: hit.point.clone(), busy: false, kind });
      else if (kind === 'cais') this.spots.push({ p: new THREE.Vector3(x, null, z), busy: false, kind, deck: true });
    }
    // piso do cais pintado (translúcido) não responde ao raio: usa a altura do cais medida onde deu certo
    const deckY = this.spots.find((sp) => sp.kind === 'cais' && !sp.deck)?.p.y ?? 1.02;
    this.spots.forEach((sp) => { if (sp.deck) sp.p.y = deckY; });
    if (!this.spots.length) this.spots.push({ p: new THREE.Vector3(0, 3, 1.2), busy: false });
  }
  spotNear(x, z) {
    let best = null, bd = Infinity;
    for (const sp of this.spots) { if (sp.busy) continue; const d = Math.hypot(sp.p.x - x, sp.p.z - z) + this.r() * 60; if (d < bd) { bd = d; best = sp; } }
    return best;
  }
  orbit(b, out) { return out.set(b.cx + Math.cos(b.th) * b.rad, b.y + Math.sin(this.t * 0.35 + b.ph) * 4, b.cz + Math.sin(b.th) * b.rad); }
  update(dt, atm) {
    if (!this.spots) this.measure();
    this.t += dt;
    const bad = Math.max(atm.k.rain, atm.k.snow * 0.8, atm.k.fog * 0.6), night = U.night.value;
    // quantas podem estar no ar agora: de dia uns 45% do bando; à noite e com tempo ruim, nenhuma
    const maxAir = Math.round(this.birds.length * 0.45 * clamp(1 - night * 1.6 - bad * 1.4, 0, 1));
    let air = this.birds.filter((b) => b.mode !== 'perch').length;
    const { M, q, e, p, s } = this, tmp = new THREE.Vector3();
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      if (b.mode === 'perch-start') { const sp = this.spotNear(b.cx, b.cz); if (sp) { sp.busy = true; b.spot = sp; b.pos.copy(sp.p); b.mode = 'perch'; b.timer = this.r.range(15, 90); b.head = this.r() * 6.28; } else b.mode = 'fly'; }
      b.timer -= dt;
      let flap = 0, bank = 0, folded = false, pitch = 0;
      if (b.mode === 'fly') {
        b.th += b.w * dt; this.orbit(b, b.pos);
        b.head = Math.atan2(-Math.cos(b.th) * Math.sign(b.w), -Math.sin(b.th) * Math.sign(b.w));
        const burst = Math.max(0, Math.sin(this.t * 0.45 + b.ph * 1.7) - 0.55) / 0.45;
        flap = Math.sin(this.t * 9 + b.ph) * 0.65 * burst + 0.14 + Math.sin(this.t * 1.3 + b.ph) * 0.05; bank = 0.32 * Math.sign(b.w);
        // hora de pousar: acabou o tempo de voo, ou anoiteceu, ou o tempo fechou, ou tem gaivota demais no ar
        if (b.timer <= 0 || air > maxAir) {
          const sp = this.spotNear(b.pos.x, b.pos.z);
          if (sp) { sp.busy = true; b.spot = sp; b.mode = 'land'; b.k = 0; b.from = b.pos.clone(); b.dur = clamp(b.from.distanceTo(sp.p) / 9, 3, 9); air--; }
          else b.timer = 10;
        }
      } else if (b.mode === 'land' || b.mode === 'takeoff') {
        // planeio em arco entre o voo e o poleiro (ou o contrário); bate as asas perto do chão
        b.k = Math.min(1, b.k + dt / b.dur);
        const to = b.mode === 'land' ? b.spot.p : this.orbit(b, tmp), from = b.from;
        const k = b.mode === 'land' ? 1 - (1 - b.k) * (1 - b.k) : b.k * b.k * (3 - 2 * b.k);
        const lift = Math.sin(b.k * Math.PI) * Math.min(14, from.distanceTo(to) * 0.18);
        const nx = from.x + (to.x - from.x) * k, nz = from.z + (to.z - from.z) * k, ny = from.y + (to.y - from.y) * k + lift;
        const dx = nx - b.pos.x, dz = nz - b.pos.z; if (dx * dx + dz * dz > 1e-6) b.head = Math.atan2(-dz, dx);
        b.pos.set(nx, ny, nz);
        const near = b.mode === 'land' ? b.k > 0.75 : b.k < 0.35;
        flap = near ? Math.sin(this.t * 14 + b.ph) * 0.8 : 0.18; pitch = b.mode === 'land' && b.k > 0.8 ? -0.35 : 0;
        if (b.k >= 1) {
          if (b.mode === 'land') { b.mode = 'perch'; b.timer = this.r.range(25, 120); }
          else { b.mode = 'fly'; b.timer = this.r.range(25, 75); }
        }
      } else {
        // pousada: asas recolhidas, vira a cabeça de vez em quando; levanta voo se der e se ainda couber no ar
        folded = true;
        if (Math.sin(this.t * 0.7 + b.ph * 3) > 0.97) b.look = (this.r() - 0.5) * 1.6;
        if (b.timer <= 0 && air < maxAir) {
          b.spot.busy = false; b.mode = 'takeoff'; b.k = 0; b.from = b.pos.clone();
          b.th = Math.atan2(b.pos.z - b.cz, b.pos.x - b.cx); b.dur = clamp(b.from.distanceTo(this.orbit(b, tmp)) / 8, 3, 8); air++;
        } else if (b.timer <= 0) b.timer = this.r.range(10, 40);
      }
      const sc = 1.8 * b.sc;
      p.copy(b.pos);
      if (folded) p.y += 0.45 * sc;          // em pé sobre o poleiro
      s.set(sc, sc, sc);
      e.set(bank, b.head + (folded ? b.look : 0), pitch, 'YXZ'); q.setFromEuler(e); this.body.setMatrixAt(i, M.compose(p, q, s));
      // asas recolhidas: curtas e rentes ao corpo; no ar, abertas e batendo
      const ws = folded ? 0.28 : 1, wb = folded ? 0.08 : flap;
      s.set(sc, sc, sc * ws); e.set(bank - wb, b.head + (folded ? b.look : 0), pitch, 'YXZ'); q.setFromEuler(e); this.wl.setMatrixAt(i, M.compose(p, q, s));
      e.set(bank + wb + Math.PI, b.head + (folded ? b.look : 0), -pitch, 'YXZ'); q.setFromEuler(e); s.set(sc, -sc, sc * ws); this.wr.setMatrixAt(i, M.compose(p, q, s));
    }
    for (const m of [this.body, this.wl, this.wr]) m.instanceMatrix.needsUpdate = true;
  }
}
