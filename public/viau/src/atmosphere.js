// Atmosfera: a hora é a de Montréal agora e o sol fica na posição real para essa hora; o clima vem
// ao vivo (servidor do projeto ou Open-Meteo) quando há acesso. Cores de céu, luz e água saem de
// predefinições misturadas pela altura do sol, e o clima puxa para nublado, chuva, neve ou neblina.
import * as THREE from 'three/webgpu';
import { U, WU } from './materials.js';
import { clamp, lerp, damp, rng, Kit, canvasTex, V3 } from './util.js';
import { kitMat } from './materials.js';
import * as L from './layout.js';

const RAD = Math.PI / 180;
export function sunPos(date, lat = L.VIAU.lat, lon = L.VIAU.lon) {
  const d = date.getTime() / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const ls = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(ls), Math.cos(ls)), dec = Math.asin(Math.sin(e) * Math.sin(ls));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  const H = (gmst * 15 + lon) * RAD - ra, phi = lat * RAD;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { alt: alt / RAD, az: (az / RAD + 360) % 360 };
}
// direção na maquete para um rumo (graus a partir do norte) e uma altura
export function dirFrom(bearing, alt) {
  const rel = (bearing - L.QUAY_BEARING) * RAD, h = alt * RAD;
  return V3(Math.cos(h) * Math.cos(rel), Math.sin(h), -Math.cos(h) * Math.sin(rel));
}
export function bearingOf(dx, dz) { const rel = Math.atan2(-dz, dx) / RAD; return ((rel + L.QUAY_BEARING) % 360 + 360) % 360; }

export const MTL_TZ = 'America/Toronto';
export function montrealParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: MTL_TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}

// condição do tempo a partir do código WMO da Open-Meteo
export function condition(code, temp) {
  const c = code ?? 0;
  const freezing = [56, 57, 66, 67].includes(c) || (temp != null && temp <= 0 && ((c >= 51 && c <= 65) || (c >= 80 && c <= 82)));
  if (freezing) return 'verglas';
  if (c >= 95) return 'tempestade';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'neve';
  if ((c >= 61 && c <= 65) || (c >= 80 && c <= 82)) return 'chuva';
  if (c >= 51 && c <= 55) return 'garoa';
  if (c === 45 || c === 48) return 'neblina';
  if (c === 3) return 'nublado';
  if (c === 2) return 'parcial';
  return 'limpo';
}
const COND = {
  limpo: { clouds: 0.05, rain: 0, snow: 0, fog: 0 }, parcial: { clouds: 0.4, rain: 0, snow: 0, fog: 0 },
  nublado: { clouds: 0.85, rain: 0, snow: 0, fog: 0.1 }, neblina: { clouds: 0.8, rain: 0, snow: 0, fog: 1 },
  garoa: { clouds: 0.85, rain: 0.35, snow: 0, fog: 0.25 }, chuva: { clouds: 0.95, rain: 1, snow: 0, fog: 0.2 },
  tempestade: { clouds: 1, rain: 1, snow: 0, fog: 0.25 }, neve: { clouds: 0.9, rain: 0, snow: 1, fog: 0.3 },
  verglas: { clouds: 0.95, rain: 0.6, snow: 0, fog: 0.25, ice: 1 },
};

// predefinições por altura do sol (graus)
const KEYS = [
  { alt: -18, top: '#070d1f', bot: '#16223d', sun: '#8fa6ff', si: 0.28, hs: '#24345e', hg: '#0b0d12', hi: 0.62, ex: 1.1, night: 1, wa: '#18323f', wd: '#0b1820' },
  { alt: -6, top: '#1b2a55', bot: '#c9765a', sun: '#ff9a6a', si: 0.45, hs: '#4a4f7a', hg: '#1a1714', hi: 0.8, ex: 1.12, night: 0.85, wa: '#2a3f52', wd: '#121d28' },
  { alt: 0, top: '#34508a', bot: '#ff9a5a', sun: '#ff8440', si: 1.7, hs: '#8a91b8', hg: '#3a2f26', hi: 1.05, ex: 1.12, night: 0.35, wa: '#3d5a6b', wd: '#1a2c36' },
  { alt: 8, top: '#5a86c4', bot: '#ffc792', sun: '#ffbd80', si: 2.3, hs: '#b4c6e6', hg: '#5b4a3a', hi: 1.15, ex: 1.08, night: 0, wa: '#3f6a7c', wd: '#1d3b4a' },
  { alt: 28, top: '#4d8fe0', bot: '#cde4f6', sun: '#fff3e2', si: 2.8, hs: '#c4dcff', hg: '#6b6253', hi: 1.2, ex: 1.0, night: 0, wa: '#3d7186', wd: '#1b3f50' },
];
const C = (h) => new THREE.Color(h);
const mixC = (a, b, t) => C(a).lerp(C(b), t);
function preset(alt) {
  let i = 0; while (i < KEYS.length - 2 && alt > KEYS[i + 1].alt) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = clamp((alt - a.alt) / (b.alt - a.alt), 0, 1);
  const o = {};
  for (const k of Object.keys(a)) o[k] = typeof a[k] === 'number' ? lerp(a[k], b[k], t) : mixC(a[k], b[k], t);
  return o;
}

export class Atmosphere {
  constructor(scene, renderer, opts = {}) {
    this.scene = scene; this.renderer = renderer;
    this.timeMode = 'live'; this.wxMode = 'live';
    this.weather = { source: 'none', code: null, temp: null, wind: null, label: null };
    this.cond = 'limpo'; this.k = { clouds: 0.05, rain: 0, snow: 0, fog: 0, ice: 0 };
    this.snowCover = 0; this.wetness = 0;
    this.sun = new THREE.DirectionalLight('#ffffff', 2.5);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera; sc.left = -280; sc.right = 280; sc.top = 280; sc.bottom = -280; sc.near = 10; sc.far = 1600;
    this.sun.shadow.radius = 2;                                   // borda levemente suave (PCF)
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.6;
    this.sun.target.position.set(0, 0, 40);
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#c4dcff', '#6b6253', 1.0); scene.add(this.hemi);
    this.fog = new THREE.Fog('#cde4f6', 1600, 4200); scene.fog = this.fog;
    this.root = document.documentElement;
    this.rain = this.makeRain(opts.rainN || 1600);
    this.snow = this.makeSnow(opts.snowN || 1400);
    this.pools = null;
    this.date = new Date();
    // ambiente para reflexos: um céu em gradiente pintado num canvas pequeno, refeito a cada 2 s
    this.envCanvas = document.createElement('canvas'); this.envCanvas.width = 128; this.envCanvas.height = 64;
    this.envTex = new THREE.CanvasTexture(this.envCanvas); this.envTex.mapping = THREE.EquirectangularReflectionMapping; this.envTex.colorSpace = THREE.SRGBColorSpace;
    scene.environment = this.envTex; scene.environmentIntensity = 0.7; this.envT = 0;
  }
  paintEnv(top, bot, light) {
    const g = this.envCanvas.getContext('2d'), h = 64;
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#' + top.getHexString()); gr.addColorStop(0.5, '#' + bot.getHexString());
    gr.addColorStop(0.52, '#' + new THREE.Color('#5a5650').multiplyScalar(0.35 + 0.65 * light).getHexString()); gr.addColorStop(1, '#' + new THREE.Color('#2e2c29').multiplyScalar(0.4 + 0.6 * light).getHexString());
    g.fillStyle = gr; g.fillRect(0, 0, 128, h); this.envTex.needsUpdate = true;
  }
  setQuality(q) { this.rainLimit = q.particles; this.sun.shadow.mapSize.set(q.shadow || 1024, q.shadow || 1024); this.sun.castShadow = !!q.shadow; if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; } }
  // poças de luz no chão embaixo dos postes, guindastes e da portaria
  addLightPools(points) {
    const tex = canvasTex(128, 128, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,225,170,1)'); gr.addColorStop(0.45, 'rgba(255,200,130,0.45)'); gr.addColorStop(1, 'rgba(255,190,120,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    const m = new THREE.InstancedMesh(geo, mat, points.length);
    const M = new THREE.Matrix4();
    // a luz não passa da borda da maquete
    points.forEach((p) => { p.r = Math.max(6, Math.min(p.r, p.x - L.BASE.x0, L.BASE.x1 - p.x, p.z - L.BASE.z0 + 4, L.BASE.z1 - p.z)); });
    points.forEach((p, i) => m.setMatrixAt(i, M.compose(V3(p.x, 0.08 + i * 0.001, p.z), new THREE.Quaternion(), V3(p.r * 2, 1, p.r * 2))));
    m.frustumCulled = false; m.renderOrder = 2; this.scene.add(m); this.pools = m;
    // halos nas cabeças dos postes
    const halo = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,240,210,1)'); gr.addColorStop(0.3, 'rgba(255,220,170,0.5)'); gr.addColorStop(1, 'rgba(255,200,150,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    // cone de luz embaixo de cada poste: um cone aberto, aditivo, forte no alto e sumindo antes do chão (só à noite)
    const coneTex = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,226,175,0.9)'); gr.addColorStop(0.55, 'rgba(255,214,160,0.25)'); gr.addColorStop(1, 'rgba(255,205,150,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const coneGeo = new THREE.ConeGeometry(1, 1, 28, 1, true); coneGeo.translate(0, -0.5, 0);      // ponta no alto (y = 0), base em y = -1
    const lit = points.filter((p) => p.halo);
    this.cones = new THREE.InstancedMesh(coneGeo, new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0, fog: false }), Math.max(1, lit.length));
    lit.forEach((p, i) => this.cones.setMatrixAt(i, M.compose(V3(p.x, p.halo - 0.6, p.z), new THREE.Quaternion(), V3(p.r * 0.8, p.halo - 0.8, p.r * 0.8))));
    this.cones.count = lit.length; this.cones.frustumCulled = false; this.cones.renderOrder = 3; this.scene.add(this.cones);
    this.halos = points.filter((p) => p.halo).map((p) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 })); s.position.set(p.x, p.halo, p.z); s.scale.setScalar(16); this.scene.add(s); return s; });
  }
  makeRain(n) {
    const pos = new Float32Array(n * 6), r = rng(4);
    this.rainDrops = []; for (let i = 0; i < n; i++) this.rainDrops.push({ x: r.range(L.BASE.x0, L.BASE.x1), y: r.range(0, 170), z: r.range(L.BASE.z0, L.BASE.z1), v: r.range(55, 75) });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#b9c9d6', transparent: true, opacity: 0 }));
    m.frustumCulled = false; this.scene.add(m); return m;
  }
  makeSnow(n) {
    // floco redondo: esfera lisa de poucos lados (de longe é um ponto macio, nunca um cubo)
    const g = new THREE.IcosahedronGeometry(0.5, 2);
    const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: '#f7fafc', transparent: true, opacity: 0, depthWrite: false }), n);
    m.frustumCulled = false; this.scene.add(m);
    const r = rng(5); this.flakes = []; for (let i = 0; i < n; i++) this.flakes.push({ x: r.range(L.BASE.x0, L.BASE.x1), y: r.range(0, 170), z: r.range(L.BASE.z0, L.BASE.z1), v: r.range(4, 7), ph: r() * 6, sz: r.range(0.7, 1.4) });
    return m;
  }
  setLiveWeather(w) { this.weather = { ...w, source: w.source || 'live' }; }
  // data usada para o sol: agora, ou uma hora escolhida no menu
  now() {
    const real = new Date();
    if (this.timeMode === 'live') return real;
    if (!this.fixed || this.fixed.mode !== this.timeMode || Math.abs(this.fixed.made - real.getTime()) > 3600e3) this.fixed = { mode: this.timeMode, made: real.getTime(), date: this.pickTime(this.timeMode, real) };
    return new Date(this.fixed.date.getTime() + (real.getTime() - this.fixed.made));
  }
  pickTime(mode, real) {
    const p = montrealParts(real), mid = real.getTime() - ((p.h * 60 + p.mi) * 60 + p.s) * 1000;
    let best = null, prev = sunPos(new Date(mid)).alt, noon = { t: mid, alt: -99 };
    for (let m = 5; m <= 1440; m += 5) {
      const t = mid + m * 60000, a = sunPos(new Date(t)).alt;
      if (a > noon.alt) noon = { t, alt: a };
      if (mode === 'amanhecer' && prev < 0 && a >= 0 && !best) best = t + 15 * 60000;
      if (mode === 'por' && prev > 0 && a <= 0) best = t - 20 * 60000;
      prev = a;
    }
    if (mode === 'dia') best = noon.t;
    if (mode === 'noite') best = mid + 22.5 * 3600e3;
    return new Date(best ?? real.getTime());
  }
  update(dt, cam) {
    // estações da abertura: o roteiro manda com peso S.w (1 = só o roteiro, 0 = só o estado de agora). O estado ao vivo
    // continua sendo calculado por baixo, então no fim da abertura a maquete já está como o porto está neste momento.
    const S = this.season, w = S ? (S.w ?? 1) : 0, mixw = (live, sc) => live + (sc - live) * w;
    // simulação: a hora vem do dia acelerado (sim/shipsim.js); senão, agora ou a hora escolhida no menu
    let date = this.simDate != null ? new Date(this.simDate) : this.now();
    if (w > 0) {
      const real = date.getTime();
      if (!this.introDay || Math.abs(this.introDay.made - real) > 3600e3) this.introDay = { made: real, t: this.pickTime('dia', date).getTime() };
      date = new Date(mixw(real, this.introDay.t + (real - this.introDay.made)));
    }
    this.date = date;
    const sp = sunPos(this.date); this.sunAlt = sp.alt; this.sunAz = sp.az;
    // clima: ao vivo ou escolhido
    const live = this.weather.code != null;
    this.cond = this.wxMode === 'live' ? (live ? condition(this.weather.code, this.weather.temp) : 'limpo') : this.wxMode;
    const target = { ice: 0, ...COND[this.cond] };
    // nuvens ao vivo: a cobertura medida (%) manda, não só o tipo de tempo
    if (this.wxMode === 'live' && live && this.weather.clouds != null) target.clouds = clamp(this.weather.clouds / 100, 0, 1);
    this.kl ||= { ...this.k };
    for (const key of ['clouds', 'rain', 'snow', 'fog', 'ice']) {
      this.kl[key] = damp(this.kl[key], target[key] || 0, 1.2, dt);
      this.k[key] = S ? mixw(this.kl[key], S[key] || 0) : this.kl[key];
    }
    // neve acumula devagar enquanto neva (ao vivo); o chão seca devagar depois da chuva
    this.snowCover = clamp(this.snowCover + (this.kl.snow > 0.3 ? dt / 25 : -dt / 90), 0, 1);
    const cover = S ? mixw(this.snowCover, S.cover || 0) : this.snowCover;
    this.wetness = damp(this.wetness, Math.max(this.k.rain, this.k.ice), this.k.rain > this.wetness ? 1.5 : 0.08, dt);
    U.snow.value = cover; U.wet.value = this.wetness; U.ice.value = this.k.ice;
    // ondas seguem o vento medido (km/h); com frio forte o rio leva placas de gelo, como no inverno de Montréal
    const wlive = this.wxMode === 'live' && this.weather.temp != null;
    const wkm = wlive && this.weather.wind != null ? this.weather.wind : 10 + this.kl.rain * 18 + this.kl.snow * 10;
    this.windL = damp(this.windL ?? WU.wind.value, clamp(0.3 + wkm / 32, 0.3, 1.5), 0.2, dt);
    const tc = wlive ? this.weather.temp : (this.kl.snow > 0.3 || this.kl.ice > 0.3 ? -9 : 6);
    this.floesL = damp(this.floesL ?? WU.floes.value, clamp((-tc - 3) / 12, 0, 0.85), 0.4, dt);
    WU.wind.value = S ? mixw(this.windL, S.wind ?? this.windL) : this.windL;
    WU.floes.value = S ? mixw(this.floesL, S.floes || 0) : this.floesL;
    WU.frozen.value = S ? (S.frozen || 0) * w : 0;
    U.autumn.value = S ? (S.autumn || 0) * w : 0;
    const p = preset(sp.alt), cl = this.k.clouds, fogk = this.k.fog;
    const grey = p.night > 0.5 ? C('#2c3138') : C('#9aa4ad');
    const top = p.top.clone().lerp(grey, cl * 0.75), bot = p.bot.clone().lerp(grey.clone().offsetHSL(0, 0, 0.08), cl * 0.8 + fogk * 0.2);
    this.root.style.setProperty('--sky-top', '#' + top.getHexString());
    this.root.style.setProperty('--sky-bot', '#' + bot.getHexString());
    // sol de dia, lua à noite (luz fraca e fria de um ângulo fixo)
    const day = sp.alt > -4;
    // a direção da luz só muda em degraus (~0,25°, uns 1 min de sol): mexer nela a cada quadro faz as sombras tremerem.
    // Com o sol muito baixo a luz fica rasante e risca o chão, então a sombra usa no mínimo 9° (a cor continua a real).
    const az = day ? sp.az : (sp.az + 180) % 360, alt = day ? Math.max(9, sp.alt) : 38;
    const qa = Math.round(az * 4) / 4, qh = Math.round(alt * 4) / 4;
    // área da sombra acompanha para onde a câmera olha: de perto ela aperta (sombra nítida, sem serrilhado nas bordas
    // dos contêineres); de longe cobre a maquete toda. Muda em degraus e numa grade, para a sombra não tremer.
    if (this.focus && cam) {
      const d = cam.position.distanceTo(this.focus), ext = [70, 110, 170, 280].find((e) => e >= d * 0.7) || 280;
      const g = ext / 6, cx = ext >= 280 ? 0 : Math.round(this.focus.x / g) * g, cz = ext >= 280 ? 40 : Math.round(this.focus.z / g) * g;
      if (ext !== this.shExt || cx !== this.shX || cz !== this.shZ) {
        this.shExt = ext; this.shX = cx; this.shZ = cz;
        const sc = this.sun.shadow.camera; sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix();
        this.sun.target.position.set(cx, 0, cz); this.lastAz = null;
      }
    }
    if (qa !== this.lastAz || qh !== this.lastAlt) {
      this.lastAz = qa; this.lastAlt = qh;
      this.sun.position.copy(dirFrom(qa, qh).multiplyScalar(900)).add(this.sun.target.position);
      this.sun.shadow.normalBias = qh < 16 ? 0.9 : 0.6;
    }
    this.sun.color.copy(p.sun); this.sun.intensity = p.si * (1 - cl * 0.72) * (1 - fogk * 0.3);
    this.hemi.color.copy(p.hs.clone().lerp(grey, cl * 0.5)); this.hemi.groundColor.copy(p.hg); this.hemi.intensity = p.hi * (1 + cl * 0.35);
    this.renderer.toneMappingExposure = p.ex;
    const light = 1 - p.night;
    this.scene.environmentIntensity = lerp(0.22, 0.75, light) * (1 - cl * 0.25);
    // refaz o reflexo só quando o céu muda de verdade (refazer sempre faz a imagem piscar)
    this.envT -= dt; const key = top.getHexString() + bot.getHexString() + Math.round(light * 20);
    if (this.envT <= 0 && key !== this.envKey) { this.envT = 5; this.envKey = key; this.paintEnv(top, bot, light); }
    U.night.value = clamp(p.night + cl * 0.25 * (p.night > 0 ? 1 : 0) + fogk * 0.15 * (sp.alt < 12 ? 1 : 0), 0, 1);
    U.water.value.copy(p.wa.clone().lerp(grey, cl * 0.35)); U.waterDeep.value.copy(p.wd);
    // neblina
    this.fog.color.copy(bot); this.fog.near = lerp(1700, 260, fogk); this.fog.far = lerp(4200, 1100, fogk);
    if (this.pools) { this.pools.material.opacity = U.night.value * 0.55 * (1 + this.wetness * 0.6); this.halos.forEach((h) => (h.material.opacity = U.night.value * 0.9)); }
    // o cone aparece mais com neblina, chuva ou neve (a luz bate nas gotas), como num pátio de verdade
    if (this.cones) { const o = U.night.value * (0.07 + fogk * 0.12 + this.k.rain * 0.06 + this.k.snow * 0.08); this.cones.material.opacity = o; this.cones.visible = o > 0.004; }
    this.particles(dt);
  }
  particles(dt) {
    const lim = this.rainLimit ?? 1;
    const rk = this.k.rain * lim, sk = this.k.snow * lim;
    this.rain.visible = rk > 0.02;
    if (this.rain.visible) {
      const a = this.rain.geometry.attributes.position.array, n = Math.floor(this.rainDrops.length * Math.min(1, rk + 0.1));
      for (let i = 0; i < this.rainDrops.length; i++) {
        const d = this.rainDrops[i]; d.y -= d.v * dt; if (d.y < 0) d.y += 170;
        const o = i * 6, on = i < n;
        a[o] = d.x; a[o + 1] = on ? d.y : -999; a[o + 2] = d.z; a[o + 3] = d.x - 0.6; a[o + 4] = on ? d.y + 5 : -999; a[o + 5] = d.z + 0.4;
      }
      this.rain.geometry.attributes.position.needsUpdate = true; this.rain.material.opacity = 0.55 * Math.min(1, rk + 0.2);
    }
    this.snow.visible = sk > 0.02;
    if (this.snow.visible) {
      const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(1.3, 1.3, 1.3), P = V3();
      const n = Math.floor(this.flakes.length * Math.min(1, sk + 0.1)); this.snow.count = n;
      const t = performance.now() / 1000;
      for (let i = 0; i < n; i++) {
        const f = this.flakes[i]; f.y -= f.v * dt; if (f.y < 0) f.y += 170;
        this.snow.setMatrixAt(i, M.compose(P.set(f.x + Math.sin(t * 0.7 + f.ph) * 3, f.y, f.z + Math.cos(t * 0.5 + f.ph) * 2), q, s.setScalar(f.sz)));
      }
      this.snow.instanceMatrix.needsUpdate = true; this.snow.material.opacity = 0.9;
    }
  }
}
