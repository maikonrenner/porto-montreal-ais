// Abertura em duas partes.
// 1. Tela do rio (enquanto a maquete monta): o São Lourenço como uma linha que se enche com o carregamento, os navios
//    que estão de fato no rio agora sobre ela (do centro-ville a Montréal-Est, Viau em laranja) e frases com os dados
//    reais. Pronta a maquete, a sequência começa sozinha, com som. Se o navegador segurar o som (ele só libera áudio
//    depois de um gesto na página), o som entra no primeiro clique ou tecla, no ponto em que a sequência está.
// 2. Sequência de cinema (~15 s), só a transformação: no escuro, "MONTRÉAL LIVE" se escreve em traços de luz; as
//    letras voam e montam o cais em wireframe enquanto a câmera avança e fecha o zoom nos guindastes; depois uma frente
//    de luz percorre o cais e, por onde passa, o wireframe vira a maquete (cor, luz, sombra); a câmera abre até a vista
//    geral e a voz diz "Voici le quai Viau". Falas também em legenda.
// Narração: voz feminina gravada com o Kokoro (public/viau/voice), inclusive os números ao vivo (um áudio por número).
// Toca uma vez por visita (?intro na URL repete), pula com o botão ou Esc; para quem pede menos
// movimento no sistema, ou com link direto para um lugar, a maquete abre sem a sequência.
import * as THREE from 'three/webgpu';
import * as L from './layout.js';
import { tr, condName, state } from './content.js';
import { condition } from './atmosphere.js';
import { V3, easeInOut } from './util.js';
import { Wire } from './wire.js';
import { Sfx } from './sfx.js';
import { TextMorph } from './textmorph.js';


const API = (window.VIAU_API || '').replace(/\/$/, '');
const SEEN = 'viau-intro-seen';
// roteiro (segundos)
const TEXT_IN = 0.3, MORPH0 = 1.8, MORPH1 = 4.4;
const BUILD0 = 2.4, BUILD1 = 10.0;    // o wireframe se forma ao longo do cais (sudoeste → nordeste)
const HIT = 10.4;                     // começa a materialização (o wireframe vira a maquete)
const SOLID_S = 4.2;                  // duração da varredura de materialização
const END = 28.0;                     // a câmera para na vista geral
// estações depois da materialização: verão → outono (folhas e chuva) → inverno (neve, gelo e o rio congela)
const AUT0 = 14.6, WIN0 = 18.6;
// câmera sempre em movimento: do texto desce para o lado do rio e acompanha a construção de ponta a ponta;
// na materialização sobe e contorna até a vista geral. Cada ponto tem a sua hora.
const CAM = [
  [0.0, V3(-38, 73, -346), V3(0, 18, 40)],
  [2.0, V3(-22, 71, -333), V3(0, 18, 40)],          // aproximação lenta: o título se escreve inteiro no quadro
  [3.6, V3(-150, 62, -300), V3(-120, 14, 40)],
  [5.0, V3(-120, 52, -255), V3(-80, 16, 50)],
  [7.6, V3(10, 56, -255), V3(30, 16, 55)],
  [10.2, V3(170, 66, -250), V3(110, 14, 60)],
  [13.4, V3(250, 135, -250), V3(40, 8, 60)],
  [17.6, V3(150, 175, -430), V3(10, 6, 55)],
  [22.6, V3(-130, 200, -480), V3(0, 4, 50)],
];
const FOV = 30;
// onde o título se escreve: no ar, na linha de visão do primeiro quadro
const W0 = V3(-30, 72, -340), L0 = V3(0, 18, 40);
const MIN_LOADER_S = 2.4;             // tempo mínimo da tela do rio
const WAIT_DATA_S = 2.5;              // depois de montada a maquete, espera os navios até isto
// trecho do rio na linha: x ao longo do cais (m), do centro-ville (sudoeste, x ≈ −6.400) a Montréal-Est (nordeste, x ≈ +8.500)
const X0 = -7000, X1 = 9000;
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const getJSON = (u) => fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));

export class Intro {
  constructor() {
    this.t0 = performance.now(); this.active = false; this.done = false; this.data = {}; this.shipsAt = 0; this.timers = [];
    const q = new URLSearchParams(location.search);
    let seen = false; try { seen = sessionStorage.getItem(SEEN) === '1'; } catch (e) { /* sem armazenamento */ }
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // toca em toda abertura da página, inclusive no F5 (Esc ou o botão pulam); um link direto para um lugar (#navio) vai
    // direto para ele, e "reduzir movimento" no sistema também pula
    this.cinema = !this.reduced && (q.has('intro') || !location.hash.slice(1));
    // celular (toque e tela pequena): no lugar da abertura 3D, o vídeo vertical já pronto; a maquete carrega por trás
    this.mobile = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
    if (this.mobile && this.cinema && !q.has('intro')) { this.cinema = false; this.videoIntro(); }
    this.texts();
    $('#ldSkip').onclick = (e) => { e.stopPropagation(); this.skip(); };
    // áudios da narração: as frases fixas já; os números quando os dados chegam
    this.clips = {}; this.lang = state.lang === 'en' ? 'en' : 'fr';
    if (this.cinema) ['l1', 'l2', 'l3', 'l4', 'l5'].forEach((k) => this.prefetch(k));
    this.fetchLive();
    if (this.cinema) {
      this.sfx = new Sfx();
      const unlock = () => { if (this.sfx && this.sfx.ok) this.sfx.resume().then(() => { if (this.active && this.sfx.running) this.soundFrom(this.t); }); };
      // qualquer toque, clique ou tecla destrava (o Safari só aceita alguns tipos de evento)
      for (const ev of ['pointerdown', 'touchend', 'click']) addEventListener(ev, unlock, true);
      this.onEarly = unlock; addEventListener('keydown', this.onEarlyK = unlock, true);
    }
  }
  videoIntro() {
    const box = $('#mIntro'), v = $('#mVideo'), btn = $('#mSound');
    box.hidden = false; this.videoOn = true;
    const icon = () => btn.setAttribute('aria-pressed', String(!v.muted));
    const play = () => { const p = v.play(); if (p) p.catch(() => { /* sem autoplay (economia de bateria): o toque começa */ }); };
    play();
    // um toque em qualquer lugar liga o som (e começa o vídeo, se o celular não deixou começar sozinho)
    box.addEventListener('click', () => { v.muted = false; play(); icon(); });
    btn.onclick = (e) => { e.stopPropagation(); v.muted = !v.muted; play(); icon(); };
    $('#mSkip').onclick = (e) => { e.stopPropagation(); this.endVideo(); };
    v.addEventListener('ended', () => this.endVideo());
    v.addEventListener('error', () => this.endVideo());
    $('#mSkip').textContent = tr('', 'Passer', 'Skip'); btn.setAttribute('aria-label', tr('', 'Son', 'Sound'));
    // se o vídeo não carregar em 8 s (rede ruim), segue para a maquete
    this.timers.push(setTimeout(() => { if (v.readyState < 2 && v.paused) this.endVideo(); }, 8000));
  }
  endVideo() {
    if (!this.videoOn) return; this.videoOn = false;
    const box = $('#mIntro'), v = $('#mVideo');
    box.classList.add('out');
    setTimeout(() => { box.hidden = true; v.pause(); v.removeAttribute('src'); v.querySelectorAll('source').forEach((s) => s.remove()); v.load(); }, 900);
    this.app?.autoSound?.();
  }
  texts() {
    $('#ldSub').textContent = tr('', 'Montréal, en direct', 'Montréal, live');
    $('#ldSW').textContent = tr('', 'Centre-ville', 'Downtown');
    $('#ldNE').textContent = tr('', 'Montréal-Est', 'Montréal-Est');
    $('#ldSkip').textContent = tr('', 'Passer l’intro', 'Skip intro');
    $('#ldViau').style.left = ((0 - X0) / (X1 - X0) * 100) + '%';
  }

  // um áudio da narração (bytes; decodificado quando o som existe)
  prefetch(key) {
    if (this.clips[key]) return this.clips[key];
    return (this.clips[key] = fetch(`voice/${this.lang}/${key}.m4a`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
  }
  shipsKey() { return 's' + Math.max(0, Math.min(80, this.ships().length)); }
  tempKey() { const w = this.data.wx; return w ? 't' + Math.max(-40, Math.min(40, Math.round(w.temperature_2m))) : null; }

  // ---------- dados ao vivo para a tela do rio e a narração (o Worker guarda em cache) ----------
  fetchLive() {
    getJSON(API + '/api/river').then((d) => { if (typeof d.delta === 'number') { this.data.river = d; this.feed(); } }).catch(() => {});
    getJSON(API + '/api/weather').then((d) => { if (d.current) { this.data.wx = d.current; this.feed(); if (this.cinema) this.prefetch(this.tempKey()); } }).catch(() => {});
    getJSON(API + '/api/vessels').then((d) => { this.data.vessels = d.vessels || []; this.shipsAt = performance.now(); this.drawShips(); this.feed(); if (this.cinema) this.prefetch(this.shipsKey()); })
      .catch(() => { this.shipsAt = performance.now(); });
  }
  riverLine() {
    const r = this.data.river; if (!r) return null;
    const cm = Math.round(Math.abs(r.delta) * 100);
    return cm < 3 ? tr('', 'Le fleuve est à son niveau moyen du mois.', 'The river is at its monthly average level.')
      : r.delta > 0 ? tr('', `Le fleuve est ${cm} cm au-dessus de sa moyenne du mois.`, `The river is ${cm} cm above its monthly average.`)
        : tr('', `Le fleuve est ${cm} cm sous sa moyenne du mois.`, `The river is ${cm} cm below its monthly average.`);
  }
  feed() {
    const lines = [], { wx, vessels } = this.data, rl = this.riverLine();
    if (rl) lines.push(rl);
    if (wx) { const t = Math.round(wx.temperature_2m), c = condName(condition(wx.weather_code, wx.temperature_2m)).toLowerCase(); lines.push(tr('', `${t} °C à Montréal, ${c}.`, `${t} °C in Montréal, ${c}.`)); }
    if (vessels) {
      const s = this.ships(), docked = s.find((v) => v.docked && v.name);
      lines.push(!s.length ? tr('', 'Aucun navire signalé sur ce tronçon du fleuve pour l’instant.', 'No vessel reported on this stretch of the river right now.')
        : tr('', `${s.length} ${s.length > 1 ? 'navires et bateaux' : 'navire'} sur le fleuve en ce moment`, `${s.length} ${s.length > 1 ? 'vessels' : 'vessel'} on the river right now`)
          + (docked ? tr('', `, dont le ${docked.name} à quai à Viau.`, `, including ${docked.name} at the Viau quay.`) : tr('', ', aucun à quai à Viau.', ', none at the Viau quay.')));
    }
    const box = $('#ldFeed');
    for (let i = box.children.length; i < lines.length; i++) box.appendChild(document.createElement('p'));
    [...box.children].forEach((p, i) => { if (lines[i] && p.textContent !== lines[i]) p.textContent = lines[i]; });
  }
  // navios com posição recente no trecho da linha; "à quai" = parado junto ao cais do Viau
  ships() {
    const now = Date.now();
    return (this.data.vessels || []).filter((v) => v.lat != null && now - (v.posAt || 0) < 15 * 60e3).map((v) => {
      const p = L.toLocal(v.lat, v.lon);
      return { ...v, x: p.x, z: p.z, docked: Math.abs(p.x) < 420 && p.z > -160 && p.z < 40 && (v.sog == null || v.sog < 1.5) };
    }).filter((v) => v.x > X0 && v.x < X1 && v.z > -2500 && v.z < 400);
  }
  drawShips() {
    const box = $('#ldShips'); box.textContent = '';
    this.ships().forEach((v, i) => {
      const d = document.createElement('span');
      d.className = 'ld-ship' + ((v.sog || 0) >= 0.5 ? ' moving' : '') + (v.docked ? ' docked' : '');
      d.style.left = ((v.x - X0) / (X1 - X0) * 100).toFixed(2) + '%';
      d.style.setProperty('--dy', Math.max(-6, Math.min(16, -v.z / 140)).toFixed(1) + 'px');
      d.style.setProperty('--i', i);
      if ((v.sog || 0) >= 0.5 && v.cog != null) d.style.setProperty('--dir', Math.cos((v.cog - L.QUAY_BEARING) * Math.PI / 180) >= 0 ? '1' : '-1');
      d.title = v.name || 'MMSI ' + v.mmsi;
      box.appendChild(d);
    });
  }

  // ---------- maquete pronta: prepara linhas e texto, e começa ----------
  async play(app) {
    this.app = app;
    const since = () => (performance.now() - this.t0) / 1000;
    const minS = this.cinema ? MIN_LOADER_S : 0.6, waitS = this.cinema ? WAIT_DATA_S : 0;
    while (!this.skipped && (since() < minS || (!this.shipsAt && since() < minS + waitS))) await sleep(100);
    try { sessionStorage.setItem(SEEN, '1'); } catch (e) { /* sem armazenamento */ }
    if (!this.cinema || this.skipped) { this.finish(true); return; }
    $('#loadText').textContent = tr('', 'Préparation de l’intro…', 'Preparing the intro…');
    try {
      this.wire = await new Wire(app.scene).build();
      const dir = L0.clone().sub(W0).normalize(), right = dir.clone().cross(V3(0, 1, 0)).normalize(), up = right.clone().cross(dir).normalize();
      this.text = await new TextMorph(app.scene).build('MONTRÉAL LIVE', { center: W0.clone().addScaledVector(dir, 290), right, up, width: 230 * Math.min(1, app.camera.aspect / 1.7) }, this.wire);
    } catch (e) { console.warn('intro:', e); this.finish(true); return; }
    if (this.skipped) { this.finish(true); return; }
    this.setup();
    await this.precompile();
    if (this.skipped) { this.finish(true); return; }
    this.start();
  }

  // ---------- a sequência ----------
  // prepara caminho da câmera e o grupo da materialização (antes de compilar, porque o recorte muda os shaders)
  setup() {
    const app = this.app, home = app.rig.home;
    // tela estreita (celular, vídeo 4:5): a câmera recua para o quadro mostrar a mesma largura (a vista geral já se ajusta)
    const back = 1 + Math.max(0, 1.7 / app.camera.aspect - 1) * 0.5;
    const keys = [...CAM.map(([t, p, q]) => [t, q.clone().add(p.clone().sub(q).multiplyScalar(t < 2.1 ? 1 : back)), q]), [END, home.pos.clone(), home.target.clone()]];
    this.camTimes = keys.map((k) => k[0]);
    this.pathP = new THREE.CatmullRomCurve3(keys.map((k) => k[1].clone()), false, 'centripetal', 0.5);
    this.pathT = new THREE.CatmullRomCurve3(keys.map((k) => k[2].clone()), false, 'centripetal', 0.5);
    // materialização: a maquete inteira entra num grupo com um plano de corte que anda ao longo do cais
    this.plane = new THREE.Plane(V3(-1, 0, -0.35).normalize(), -2000);
    this.reveal = new THREE.ClippingGroup(); this.reveal.clippingPlanes = [this.plane]; this.reveal.enabled = true;
    const keep = new Set([this.wire.mesh, this.text.mesh]);
    this.moved = app.scene.children.filter((o) => !o.isLight && !keep.has(o));
    app.scene.add(this.reveal); for (const o of this.moved) this.reveal.add(o);
  }
  // compila de uma vez todos os materiais que a abertura vai mostrar: sem isso, o primeiro quadro do mundo, da chuva e
  // da neve compila na hora e a imagem engasga
  async precompile() {
    const app = this.app, atm = app.atm, mask = app.camera.layers.mask;
    const hid = [atm.rain, atm.snow].filter((o) => o && !o.visible); hid.forEach((o) => (o.visible = true));
    app.camera.layers.enableAll();
    // no máximo 4 s: se o navegador demorar mais para preparar tudo, a abertura começa assim mesmo
    try { await Promise.race([app.renderer.compileAsync(app.scene, app.camera), sleep(4000)]); } catch (e) { /* compila no primeiro quadro */ }
    app.camera.layers.mask = mask; hid.forEach((o) => (o.visible = false));
  }
  start() {
    if (this.active || this.done || !this.wire) return;
    const app = this.app, root = $('#app');
    this.t = 0; this.active = true; this.hitDone = false; this.flags = {};
    // a abertura é de dia e passa pelas estações; nos últimos segundos volta à hora e ao clima de agora
    this.seasons(0);
    app.introFreeze = true;
    app.camera.layers.set(1);
    this.frame(0);
    root.classList.add('intro', 'intro-dark'); $('#night').style.transition = 'none'; $('#night').style.opacity = '1';
    $('#loader').classList.add('opening');
    this.timers.push(setTimeout(() => $('#loader').classList.add('done'), 1600));
    addEventListener('keydown', this.onKey = (e) => { if (e.key === 'Escape') this.skip(); else if (e.key !== 'Tab') this.enableSound(); }, true);
    addEventListener('pointerdown', this.onPtr = () => this.enableSound(), true);
    this.sfx ||= new Sfx();
    if (this.sfx.ok) this.sfx.resume().then(() => { if (this.sfx.running && this.active) this.soundFrom(this.t); });
    const n = this.ships().length, wx = this.data.wx;
    const live = n || wx
      ? tr('', `${n ? `${n} navires sur le fleuve en ce moment.` : ''}${wx ? ` Il fait ${Math.round(wx.temperature_2m)} degrés à Montréal.` : ''}`.trim(),
        `${n ? `${n} vessels on the river right now.` : ''}${wx ? ` It's ${Math.round(wx.temperature_2m)} degrees in Montréal.` : ''}`.trim())
      : tr('', 'Les données arrivent en direct.', 'The data arrives live.');
    this.cues = [
      [0.9, ['l1'], tr('', 'Port de Montréal. Quai Viau.', 'Port of Montréal. Viau quay.')],
      [4.6, ['l2'], tr('', 'Ce que vous allez voir se passe en ce moment.', 'What you are about to see is happening right now.')],
      [HIT + 1.0, ['l3'], tr('', 'Les navires, le fleuve, le ciel : tout est en temps réel.', 'Ships, river, sky: everything is live.')],
      [HIT + 4.6, [this.shipsKey(), this.tempKey()].filter(Boolean), live],
      [WIN0 + 1.4, ['l5'], tr('', 'Et quand l’hiver arrive, le fleuve gèle.', 'And when winter comes, the river freezes.')],
      [END - 0.4, ['l4'], tr('', 'Voici le quai Viau.', 'This is the Viau quay.')],
    ];
    this.capIdx = 0;
  }
  caption(text) { const c = $('#introCap'); c.classList.remove('on'); void c.offsetWidth; c.textContent = text; c.classList.add('on'); }
  enableSound() {
    if (!this.active || this.soundOn || !this.sfx || !this.sfx.ok) return;
    this.sfx.resume().then(() => { if (this.sfx.running && this.active && !this.soundOn) this.soundFrom(this.t); });
  }
  // agenda trilha e narração a partir do ponto T da sequência (som liberado no começo ou no meio)
  async soundFrom(T) {
    if (this.soundOn) return; this.soundOn = true;
    const s = this.sfx, now = s.now + 0.05, at = (x) => now + (x - T), later = (x) => x > T;
    if (T < HIT) { s.drone(now, HIT - T); const r0 = Math.max(T, HIT - 3.2); s.riser(at(r0), HIT - r0); s.hit(at(HIT)); }
    for (let k = 0; k < 22; k++) { const tk = TEXT_IN + 0.2 + k * 0.42 + (k % 3) * 0.06; if (later(tk) && tk < HIT - 0.2) s.tick(at(tk), 1300 + (k % 4) * 260); }
    if (later(HIT + 0.4)) s.whoosh(at(HIT + 0.4), 5.5);
    let tEnd = 0;
    for (const [cue, keys] of this.cues || []) {
      if (cue < T - 0.4) continue;
      let t = Math.max(tEnd, at(cue));
      for (const key of keys) {
        const ab = await this.prefetch(key); if (!ab) continue;
        try { const buf = await s.decode(ab); t = s.voice(buf, Math.max(t, s.now + 0.02)) + 0.2; } catch (e) { /* fica a legenda */ }
      }
      tEnd = t;
    }
  }

  // ---------- quadro a quadro ----------
  frame(dt) {
    const t = this.t, c = this.app.camera, tg = this.app.rig.controls.target, T = this.camTimes;
    // hora → posição no caminho: cada trecho entre dois pontos dura o tempo marcado; suave no começo e no fim
    let k = T.length - 2; while (k > 0 && t < T[k]) k--;
    const f = Math.max(0, Math.min(1, (t - T[k]) / (T[k + 1] - T[k])));
    const edge = k === 0 ? easeInOut(f * 0.5) * 2 : k === T.length - 2 ? 1 - easeInOut((1 - f) * 0.5) * 2 : f;
    const u = (k + (k === 0 || k === T.length - 2 ? edge : f)) / (T.length - 1);
    c.position.copy(this.pathP.getPoint(u)); tg.copy(this.pathT.getPoint(u));
    c.lookAt(tg);
  }
  update(dt) {
    if (!this.active) return;
    this.t += Math.min(dt, 1 / 24); const t = this.t, root = $('#app'), app = this.app;
    while (this.cues && this.capIdx < this.cues.length && t >= this.cues[this.capIdx][0]) this.caption(this.cues[this.capIdx++][2]);
    this.text.appear.value = Math.min(1.2, Math.max(0, (t - TEXT_IN) / 1.4) * 1.2);
    const m = Math.max(0, Math.min(1, (t - MORPH0) / (MORPH1 - MORPH0)));
    this.text.morph.value = m;
    const f0 = this.text.frontMin - 30, f1 = this.text.frontMax + 60 + 60 * 0.6;   // + altura dos guindastes (crescem de baixo para cima)
    this.wire.sweep.value = f0 + (f1 - f0) * smooth(BUILD0, BUILD1, t);
    // materialização: a frente sólida corre o cais atrás do wireframe
    const sp = smooth(HIT, HIT + SOLID_S, t), solid = (f0 - 40) + (f1 - f0 + 80) * sp;
    this.wire.solid.value = t >= HIT ? solid : -2000;
    this.plane.constant = t >= HIT ? solid / Math.hypot(1, 0.35) : -2000;
    // o céu volta junto com a maquete (pelo relógio da cena, igual na filmagem quadro a quadro)
    $('#night').style.opacity = String(1 - smooth(HIT, HIT + SOLID_S, t));
    this.seasons(t);
    this.frame(dt);
    if (!this.hitDone && t >= HIT) {
      this.hitDone = true;
      app.camera.layers.set(0); app.camera.layers.enable(1);
      app.introFreeze = false;
      root.classList.remove('intro-dark'); root.classList.add('intro-hit');
    }
    if (t > HIT + SOLID_S) { const f = Math.max(0, 1 - (t - HIT - SOLID_S) / 1.2); this.wire.fade.value = f; this.text.fade.value = f; }
    else if (t > MORPH1) this.text.fade.value = Math.max(0, 1 - (t - MORPH1) / 0.8);
    if (!this.flags.late && t > HIT + 4.2) { this.flags.late = true; root.classList.add('intro-late'); }
    if (!this.flags.end && t > END - 1.6) { this.flags.end = true; root.classList.add('intro-end'); }
    if (t >= END) this.finish(false);
  }
  // verão até AUT0; outono com folhas e chuva; inverno com neve caindo, acumulando, placas de gelo e o rio congelado
  seasons(t) {
    const a = smooth(AUT0, AUT0 + 1.6, t), w = smooth(WIN0, WIN0 + 1.2, t);
    const rain = smooth(AUT0 + 1.2, AUT0 + 2.2, t) * (1 - smooth(WIN0 - 0.8, WIN0 + 0.2, t));
    this.app.atm.season = {
      // peso do roteiro: nos últimos 4 s, enquanto a câmera chega na vista geral, a maquete volta ao estado de agora
      w: 1 - smooth(END - 3.6, END - 0.2, t),
      clouds: 0.12 + 0.6 * a - 0.15 * smooth(END - 3, END, t), rain: rain * 0.55, fog: 0.15 * w,
      snow: smooth(WIN0, WIN0 + 0.8, t) * (1 - 0.5 * smooth(END - 3, END, t)),
      cover: smooth(WIN0 + 0.4, WIN0 + 3.8, t), autumn: a * (1 - w),
      floes: 0.85 * smooth(WIN0 + 1.2, WIN0 + 3.2, t), frozen: smooth(WIN0 + 3, WIN0 + 5.6, t),
      wind: 0.55 + 0.35 * rain - 0.35 * w,
    };
  }
  setFov(f) { const c = this.app.camera; if (Math.abs(c.fov - f) > 0.01) { c.fov = f; c.updateProjectionMatrix(); } }
  skip() {
    this.skipped = true;
    if (this.active) this.finish(false, true);
  }
  // fim: devolve a maquete à cena, câmera na vista geral, interface entra
  finish(instant, cut) {
    if (this.done) return;
    this.done = true; this.active = false;
    const app = this.app, root = $('#app');
    for (const id of this.timers) clearTimeout(id);
    if (this.onEarly) { for (const ev of ['pointerdown', 'touchend', 'click']) removeEventListener(ev, this.onEarly, true); removeEventListener('keydown', this.onEarlyK, true); }
    if (this.onKey) { removeEventListener('keydown', this.onKey, true); removeEventListener('pointerdown', this.onPtr, true); }
    app.atm.season = null;
    if (this.reveal) { for (const o of this.moved) if (o.parent === this.reveal) app.scene.add(o); app.scene.remove(this.reveal); this.reveal = null; }
    if (cut) { app.camera.position.copy(app.rig.home.pos); app.rig.controls.target.copy(app.rig.home.target); }
    app.introFreeze = false;
    if (app.camera) { app.camera.layers.set(0); this.setFov(FOV); }
    if (this.wire) { this.wire.dispose(); this.wire = null; }
    if (this.text) { this.text.dispose(); this.text = null; }
    if (this.sfx) { this.sfx.fadeOut(cut ? 0.4 : 1.6); if (cut) this.sfx.close(); else setTimeout(() => this.sfx.close(), 3500); }
    app.rig.idle = 0;
    $('#night').style.opacity = ''; $('#night').style.transition = '';
    root.classList.add('intro-out');
    root.classList.remove('intro', 'intro-dark', 'intro-hit', 'intro-late', 'intro-end', 'intro-veil');
    if (cut || instant) $('#introCap').classList.remove('on'); else setTimeout(() => $('#introCap').classList.remove('on'), 2600);
    $('#loader').classList.add(instant ? 'fade' : 'opening', 'done');
    $('#ldSkip').hidden = true;
    setTimeout(() => root.classList.remove('intro-out'), 3200);
    // depois da abertura entra o som ambiente do porto (sozinho, se o navegador deixar)
    setTimeout(() => app.autoSound?.(), cut || instant ? 0 : 1200);
  }
}
