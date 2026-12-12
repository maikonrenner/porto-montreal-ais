// Monta a maquete em etapas (com a planta técnica se desenhando conforme o progresso), liga a operação,
// a atmosfera, os dados ao vivo e a interface, e roda o laço de desenho.
import * as THREE from 'three/webgpu';
import { V3, rng, nextFrame } from './util.js';
import * as L from './layout.js';
import { Containers, CH } from './containers.js';
import { buildBase } from './world/base.js';
import { buildBuildings } from './world/buildings.js';
import { buildProps } from './world/props.js';
import { Ship } from './world/ship.js';
import { STS, RTG } from './world/cranes.js';
import { Train, Traffic, Truck, parkedCars } from './world/vehicles.js';
import { clipGroup } from './world/ship.js';
import { Yard } from './sim/yard.js';
import { Ops } from './sim/ops.js';
import { ShipSim } from './sim/shipsim.js';
import { Boats } from './world/boats.js';
import { Atmosphere } from './atmosphere.js';
import { WU } from './materials.js';
import { Clouds, Gulls } from './world/sky.js';
import { Aircraft } from './world/aircraft.js';
import { pass, uniform, uv, length, smoothstep, float, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { Quality } from './quality.js';
import { Live } from './live.js';
import { Ambience } from './audio.js';
import { Rig } from './rig.js';
import { Interface, setProgress, loadError } from './ui.js';
import { Intro } from './intro.js';
import { countVisit } from './visits.js';
import { Chat } from './chat.js';
import { Alerts } from './world/alerts.js';
import { PLACES, tr, UI } from './content.js';

const canvas = document.getElementById('scene');
const app = { quality: new Quality(), live: new Live(), audio: new Ambience(), ctaOn: null, tour: false };
// o navegador só libera som depois de um toque, clique ou tecla: o primeiro, em qualquer momento (até no carregamento),
// já destrava o som ambiente em silêncio; quando a abertura termina, o volume sobe sem precisar de outro toque
{
  const evs = ['pointerdown', 'mousedown', 'touchend', 'keydown', 'click'];
  const warm = () => {
    let off = false; try { off = localStorage.getItem('viau-sound') === 'off'; } catch (e) { /* sem armazenamento */ }
    const a = app.audio;
    if (!off && !a.on) { a.start(true); a.ctx && a.ctx.resume(); }
    if (off || (a.ctx && a.ctx.state === 'running') || a.on) evs.forEach((e) => removeEventListener(e, warm, true));
  };
  evs.forEach((e) => addEventListener(e, warm, true));
}

// pós-processamento cinematográfico (níveis alto e máximo): brilho suave nas luzes e nos reflexos do sol
// na água, e uma vinheta leve. Antialiasing: MSAA 4× no desenho da cena. (Um SMAA no fim deixava o fundo preto: o céu é
// o fundo da página atrás do canvas transparente, e a etapa do SMAA grava a transparência como opaca.)
// O tom (ACES) e o sRGB vêm depois.
function makePost(renderer, scene, camera) {
  const pipe = new THREE.RenderPipeline(renderer);
  const sp = pass(scene, camera, { samples: 4 });
  const col = sp.getTextureNode('output');
  const glow = bloom(col, 0.26, 0.4, 1.05);
  const vig = float(1).sub(smoothstep(0.55, 1.05, length(uv().sub(0.5).mul(1.6))).mul(0.22));
  pipe.outputNode = vec4(col.rgb.add(glow.rgb).mul(vig), col.a);
  return pipe;
}

async function boot() {
  countVisit();
  app.intro = new Intro(); setProgress(0.02, UI.loading());
  const q = app.quality.s;
  let forceWebGL = new URLSearchParams(location.search).has('webgl');
  try { if (sessionStorage.getItem('viau-webgl') === '1') forceWebGL = true; } catch (e) { /* sem armazenamento */ }
  // MSAA ligado em todos os níveis (antes, o mínimo ficava sem antialiasing)
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr)); app.quality.renderer = renderer;
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.localClippingEnabled = true;   // sombra com borda suave (sem degraus nas linhas dos guindastes e das pilhas)
  try { await renderer.init(); } catch (e) { loadError(tr('Este navegador não conseguiu abrir o 3D (WebGPU ou WebGL 2). Tente o Chrome ou o Edge atualizados.', 'Ce navigateur n’a pas pu ouvrir la 3D (WebGPU ou WebGL 2). Essayez Chrome ou Edge à jour.', 'This browser could not start 3D (WebGPU or WebGL 2). Try an up-to-date Chrome or Edge.')); throw e; }
  app.renderer = renderer;
  app.backend = renderer.backend && renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  // se a placa aceitar o WebGPU mas falhar nos primeiros segundos, recarrega em WebGL 2
  if (app.backend === 'WebGPU') {
    const bail = (e) => { const m = String((e && (e.message || e.reason)) || e); if (/GPU|createBuffer|WGSL|device/i.test(m)) { try { sessionStorage.setItem('viau-webgl', '1'); location.reload(); } catch (x) { /* fica como está */ } } };
    window.addEventListener('error', bail); window.addEventListener('unhandledrejection', bail);
    setTimeout(() => { window.removeEventListener('error', bail); window.removeEventListener('unhandledrejection', bail); }, 15000);
  }
  const scene = new THREE.Scene(); app.scene = scene;
  const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 6, 5000); app.camera = camera;
  app.rig = new Rig(camera, canvas); app.rig.fit(innerWidth / innerHeight); camera.position.copy(app.rig.home.pos);
  app.rig.autoRotate = true;
  const step = async (p) => { setProgress(p); await nextFrame(); };

  const base = buildBase(scene); app.base = base; base.setWaterQuality(q.reflect); await step(0.14);
  const pool = new Containers(scene); app.pool = pool;
  { const cg = clipGroup(scene); for (const m of [pool.mesh, pool.dyn, pool.caps]) cg.add(m); }   // contêineres do navio saindo também são cortados na borda
  const bld = buildBuildings(scene, pool); app.buildings = bld; await step(0.26);
  const props = buildProps(scene, q.props); app.propsCount = props.count; await step(0.36);
  const R = rng(2016);
  // nada de navio inventado: o cais abre vazio e só recebe o navio que o AIS mostra atracado, com o nome dele
  const ship = new Ship(scene, pool); ship.visible = false; app.ship = ship; await step(0.5);
  const boats = new Boats(scene, pool); app.boats = boats;
  const cranes = L.STS_X.map((x, i) => new STS(scene, x, i)); app.cranes = cranes;
  const yard = new Yard(pool); yard.fill(R, 0.6);
  const rtgs = yard.blocks.map((b) => new RTG(scene, b)); await step(0.66);
  const train = new Train(scene, pool); const traffic = new Traffic(scene, 60); app.train = train; parkedCars(scene, pool);
  const ops = new Ops({ scene, pool, ship, cranes, rtgs, yard, train, barriers: bld.barriers }); app.ops = ops;
  ops.onEvent = (e) => { if (e === 'thud') app.audio.thud(); };
  // trem, carretas da portaria e carros da rua também são cortados na borda da maquete (antes o trem saía flutuando)
  const alerts = new Alerts(scene, traffic.mesh.geometry); app.alerts = alerts; app.traffic = traffic;
  { const vg = clipGroup(scene); vg.add(train.group, traffic.mesh); for (const t of Truck.all) vg.add(t.obj); }
  await step(0.78);
  const atm = new Atmosphere(scene, renderer, { rainN: 1800, snowN: 1600 }); app.atm = atm; atm.setQuality(q); atm.focus = app.rig.controls.target;
  // abre em simulação (dia acelerado, navio de demonstração sem nome) ou ao vivo (hora, clima e só o navio real do AIS). ?ao-vivo / ?simulacao
  // na URL escolhem; senão vale a última escolha deste navegador
  const shipSim = new ShipSim({ ship, ops, atm }); app.shipSim = shipSim;
  {
    const q = new URLSearchParams(location.search);
    let m = null; try { m = localStorage.getItem('viau-ship-mode'); } catch (e) { /* sem armazenamento */ }
    app.shipMode = q.has('ao-vivo') || q.has('live') ? 'live' : q.has('simulacao') || q.has('sim') ? 'sim' : m === 'live' ? 'live' : 'sim';
    if (app.shipMode === 'sim') shipSim.start();
  }
  const pools = props.masts.map((m) => ({ x: m.x, z: m.z, r: 34, halo: 34.6 }));
  for (const x of L.STS_X) pools.push({ x, z: L.SERVICE_Z, r: 22 }, { x, z: -6, r: 18 });
  pools.push({ x: L.GATE.x + 6, z: (L.GATE.z0 + L.GATE.z1) / 2, r: 34 });
  atm.addLightPools(pools);
  const clouds = new Clouds(scene), gulls = new Gulls(scene, 14, { masts: props.masts }), planes = new Aircraft(scene); app.clouds = clouds; app.gulls = gulls; app.planes = planes;
  app.quality.on((s, tier) => { app.quality.reset(); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, s.dpr)); atm.setQuality(s); base.setWaterQuality(s.reflect); app.post = s.post ? makePost(renderer, scene, camera) : null; onResize(); ui.buildMenu(); });
  app.post = q.post ? makePost(renderer, scene, camera) : null;
  await step(0.88);

  const ui = new Interface(app); app.ui = ui; app.chat = new Chat();
  // lugares: âncora do alfinete e vista da câmera
  const crane = cranes[1];
  app.places = {
    navio: { anchor: () => ship.visible ? V3(ship.group.position.x - ship.len / 2 + 40, 30, ship.group.position.z) : V3(-100, 14, -14), view: () => ({ t: V3(-30, 10, -16), p: V3(-190, 110, -230) }) },
    guindastes: { anchor: () => V3(crane.group.position.x, 86, 16), view: () => ({ t: V3(crane.group.position.x, 36, 0), p: V3(crane.group.position.x + 150, 92, -150) }) },
    patio: { anchor: () => V3(-118, 22, 104), view: () => ({ t: V3(-100, 6, 102), p: V3(-320, 175, -50) }) },
    portaria: { anchor: () => V3(L.GATE.x, 16, 188), view: () => ({ t: V3(L.GATE.x - 6, 4, 184), p: V3(L.GATE.x - 150, 100, 70) }) },
    ferrovia: { anchor: () => train.group.visible ? V3(Math.max(-200, Math.min(60, train.x - 150)), 12, L.TRAIN_TRACK) : V3(-60, 8, L.TRAIN_TRACK), view: () => ({ t: V3(-60, 4, 224), p: V3(40, 90, 120) }) },
    sobre: { anchor: () => V3((L.ADMIN.x0 + L.ADMIN.x1) / 2, 20, L.ADMIN.z0), view: () => ({ t: V3(-30, 8, 186), p: V3(-120, 80, 90) }) },
  };
  // dados ao vivo
  app.live.on((lv) => {
    if (lv.weather) atm.setLiveWeather(lv.weather);
    ops.trafficF = lv.traffic && lv.traffic.state === 'ok' ? Math.min(1, lv.traffic.ratio) : 1;
    // rue Notre-Dame ao vivo: velocidade do trecho atrás do cais (ou a média em volta) e alertas que caem na rua
    const T = lv.traffic && lv.traffic.state === 'ok' ? (lv.traffic.road || lv.traffic) : null;
    traffic.setLive(T);
    const inc = lv.incidents && lv.incidents.list ? lv.incidents.list : [];
    alerts.set(inc);
    traffic.setZones(inc.filter((e) => e.onRoad && ['accident', 'closed', 'lane', 'work', 'breakdown'].includes(e.kind)).slice(0, 4).map((e) => ({ x0: e.x0, x1: e.x1, kind: e.kind, lane: e.kind === 'closed' ? null : -1 })));
    // saída de verdade: o AIS parou de mostrar o navio no cais → ele solta os cabos, afasta e sai pela borda
    // embarcações passando (AIS): o navio que acabou de soltar do cais passa a ser desenhado pela posição real
    const moving = lv.passing || [];
    if (ship.visible && ship.mmsi != null && moving.some((v) => v.mmsi === ship.mmsi)) { ship.motion = null; ship.clear(); ship.visible = false; ship.mmsi = null; }
    boats.set(moving);
    if (app.shipMode === 'live') liveShip(lv);
    // sem dados do AIS: o cais fica como está (vazio, se nunca veio navio); nada de navio de exemplo
    if (lv.vesselState !== 'sem-dados') app.firstLive = false;
    ui.renderPanel(); ui.renderBar();
  });
  function liveShip(lv) {
    if (lv.vesselState === 'vazio') {
      if (ship.visible && !ship.motion) {
        if (app.firstLive === false) ship.depart(() => { ship.clear(); ship.visible = false; ship.mmsi = null; });
        else { ship.clear(); ship.visible = false; ship.mmsi = null; }
      }
    }
    else if (lv.vesselState === 'atracado' && lv.vessel.name) {
      // o navio do AIS: se é outro navio (MMSI) ou mudou de medida/posição, refaz o casco e as pilhas.
      // Sem o nome ainda (chega numa mensagem à parte, a cada 6 min), espera: o casco só aparece com o nome pintado de verdade
      const v = lv.vessel, isNew = v.mmsi !== ship.mmsi, wasAway = !ship.visible;
      if (isNew || !ship.visible) ship.clear();
      const rebuilt = ship.configure(v);
      if (isNew || rebuilt || !ship.visible) { ship.visible = true; ship.fill(rng((+v.mmsi || Date.now()) % 1e6), v.category === 'cargo' || v.category == null ? 0.86 : 0); ops.resetCranes(); }
      ship.mmsi = v.mmsi; ship.setName(v.name); ops.fitCranes();
      // chegada de verdade: se o cais estava vazio enquanto a página já estava aberta, o navio entra manobrando
      if (wasAway && app.firstLive === false) ship.arrive();
    }
  }
  // troca simulação ↔ ao vivo: o navio de um modo sai na hora e o outro aparece já no lugar
  app.setShipMode = (m) => {
    if (m !== 'sim' && m !== 'live') return;
    try { localStorage.setItem('viau-ship-mode', m); } catch (e) { /* sem armazenamento */ }
    if (m === app.shipMode) return;
    app.shipMode = m;
    if (app.ctaOn) app.cta(app.ctaOn);
    if (m === 'sim') { ship.motion = null; ship.clear(); ship.visible = false; ship.mmsi = null; shipSim.start(); }
    else { shipSim.stop(); const was = app.firstLive; app.firstLive = undefined; liveShip(app.live); app.firstLive = was; }
    ui.setShipMode(m); ui.buildMenu(); ui.renderPanel(true); ui.renderBar();
  };
  app.live.start();

  await step(0.95);
  atm.update(0.016, camera);
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* compila no primeiro quadro */ }
  await step(1);
  window.addEventListener('resize', onResize); onResize();
  setupInput();
  const hash = location.hash.slice(1); if (app.places[hash]) setTimeout(() => app.open(hash), 600);
  let last = performance.now();
  // ?capture: filmagem quadro a quadro da abertura (vídeo do LinkedIn). Cada quadro avança 1/30 s só quando o gravador
  // pede (diorama.capture.pending = true) e conta em diorama.capture.done; antes da abertura, roda normal
  if (new URLSearchParams(location.search).has('capture')) { app.capture = { pending: false, done: 0, fps: 30 }; document.getElementById('app').classList.add('capture'); }
  renderer.setAnimationLoop((now) => {
    let dt = Math.min(0.1, (now - last) / 1000); last = now;
    const cap = app.capture && app.intro.active ? app.capture : null;
    if (cap) { if (!cap.pending) return; dt = 1 / cap.fps; }
    if (document.hidden && !cap) return;
    // enquanto o cais se forma em linhas (abertura), a operação e o trânsito ficam parados para as linhas baterem com as peças
    if (!app.introFreeze) { ops.update(dt); traffic.update(dt, Math.max(0.15, ops.trafficF - atm.k.snow * 0.3 - atm.k.ice * 0.3), atm.wxMode === 'live' ? 1 : 1 - atm.k.snow * 0.2 - atm.k.ice * 0.3); }
    alerts.update(dt);
    shipSim.update(dt, app.intro.active); pool.update(dt); ship.update(dt * shipSim.motionScale); boats.update(dt);
    atm.update(dt, camera); clouds.update(dt, atm, camera, app.rig.controls.target); gulls.update(dt, atm); planes.update(dt, app.live.aircraft);
    // na abertura a câmera segue o voo; depois, os controles de sempre
    if (app.intro.active) app.intro.update(dt); else app.rig.update(dt, innerWidth, innerHeight);
    ui.updatePins(camera, Object.fromEntries(Object.entries(app.places).map(([k, v]) => [k, v.anchor])), innerWidth, innerHeight);
    ui.tick(dt); app.audio.update(dt, ops, atm.k, { air: gulls.birds.filter((b) => b.mode !== 'perch').length, night: atm.sunAlt < -4 }); if (!cap) app.quality.sample(dt);
    tourTick(dt);
    // nível do rio: chega aos poucos ao valor medido (±2,5 m em torno da média de 30 dias)
    const rt = app.live.river ? Math.max(-2.5, Math.min(2.5, app.live.river.delta)) : 0;
    app.riverDy = (app.riverDy || 0) + (rt - (app.riverDy || 0)) * Math.min(1, dt * 0.3); base.setRiver(app.riverDy); ship.setRiver(app.riverDy); boats.setRiver(app.riverDy);
    WU.shipOn.value = ship.visible ? 1 : 0; WU.ship.value.set(ship.group.position.x, ship.group.position.z, ship.len / 2, ship.beam / 2); WU.shipFlip.value = ship.flip;
    // plano de corte da câmera acompanha a distância: de longe fica em 6 m (precisão de profundidade, sem tremer o
    // chão ao longe); de perto (cabine do guindaste, seguindo um caminhão) desce até 0,3 m, sem cortar o que está à frente
    const near = Math.min(6, Math.max(0.3, camera.position.distanceTo(app.rig.controls.target) * 0.03));
    if (Math.abs(near - camera.near) / camera.near > 0.08) { camera.near = near; camera.updateProjectionMatrix(); }
    if (app.post) app.post.render(); else renderer.render(scene, camera);
    if (cap) { cap.pending = false; cap.done++; }
  });
  app.intro.play(app);
  app.WU = WU; window.diorama = app;     // para testes e para quem quiser mexer pelo console
}

function onResize() {
  const { renderer, camera, rig } = app; if (!renderer) return;
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false); rig.fit(innerWidth / innerHeight);
  rig.offsetWant = app.ui?.place && innerWidth > 760 ? 1 : 0;
}

// ---------- lugares, botões de ação e passeio ----------
const ids = PLACES.map((p) => p.id);
app.open = (id) => {
  const { rig, ui } = app; app.ctaOn = null; rig.stopFollow(); app.setOverlay(false);
  ui.showPlace(id);
  if (id) { const v = app.places[id].view(); rig.fly(v.p, v.t); rig.offsetWant = innerWidth > 760 ? 1 : 0; history.replaceState(null, '', '#' + id); }
  else { rig.goHome(); rig.offsetWant = 0; history.replaceState(null, '', location.pathname + location.search); }
  rig.idle = 0;
};
app.step = (d) => { const i = ids.indexOf(app.ui.place); const n = i < 0 ? (d > 0 ? 0 : ids.length - 1) : (i + d + ids.length) % ids.length; app.open(ids[n]); };
app.toggleTour = () => { app.tour = !app.tour; app.tourT = 0; app.ui.setTour(app.tour); if (app.tour) app.step(1); };
function tourTick(dt) { if (!app.tour || app.rig.follow) return; app.tourT = (app.tourT || 0) + dt; if (app.tourT > 11) { app.tourT = 0; app.step(1); } }
app.toggleSound = () => {
  if (app.audio.on) app.audio.stop(); else app.audio.start();
  try { localStorage.setItem('viau-sound', app.audio.on ? 'on' : 'off'); } catch (e) { /* sem armazenamento */ }
  app.ui.setSound(app.audio.on);
};
// som ambiente ligado por padrão (a não ser que a pessoa tenha desligado): tenta tocar na hora; se o navegador
// bloquear som sem interação, liga no primeiro toque, clique, tecla ou arrasto em qualquer lugar da página
app.autoSound = () => {
  let off = false; try { off = localStorage.getItem('viau-sound') === 'off'; } catch (e) { /* sem armazenamento */ }
  if (off || app.audio.on) return;
  app.audio.start();
  const ctx = app.audio.ctx, running = () => ctx && ctx.state === 'running';
  app.ui.setSound(running());
  if (running()) return;
  const evs = ['pointerdown', 'keydown', 'touchend'];
  const unlock = () => {
    if (!app.audio.on) return evs.forEach((e) => removeEventListener(e, unlock, true));
    ctx.resume().then(() => { if (running()) { evs.forEach((e) => removeEventListener(e, unlock, true)); app.ui.setSound(true); } });
  };
  evs.forEach((e) => addEventListener(e, unlock, true));
  ctx.onstatechange = () => app.ui.setSound(app.audio.on && running());
};
app.setMode = (g, k) => {
  if (g === 't') { app.atm.timeMode = k; app.atm.fixed = null; }
  if (g === 'w') app.atm.wxMode = k;
  if (g === 'q') { app.quality.forced = true; app.quality.set(k); }
};
app.refreshShipName = () => {};
app.cta = (id) => {
  const { rig, ops, cranes, train } = app;
  if (app.ctaOn === id) { app.ctaOn = null; rig.stopFollow(); app.setOverlay(false); const v = app.places[id].view(); rig.fly(v.p, v.t); app.ui.renderPanel(); return; }
  app.ctaOn = id;
  const wp = (o) => { o.updateWorldMatrix(true, false); return V3().setFromMatrixPosition(o.matrixWorld); };
  if (id === 'navio') {
    ops.followNext = true; ops.followBox = null; let still = 0;
    rig.startFollow('box', () => {
      const b = ops.followBox;
      if (!b) { const c = cranes[1]; return { target: wp(c.spreader).add(V3(0, -4, 0)), offset: V3(-70, 40, -80) }; }
      if (b.holder) { still = 0; return { target: wp(b.holder).add(V3(0, 1, 0)), offset: V3(-46, 30, -52) }; }
      still += 1 / 60; if (still > 4) return null;
      return { target: V3(b.x, b.y + 2, b.z), offset: V3(-46, 30, -52) };
    });
  } else if (id === 'guindastes') {
    const c = cranes[1];
    rig.startFollow('cab', () => ({ target: wp(c.spreader).add(V3(0, -2, 0)), pos: wp(c.trolley).add(V3(2.2, -5.2, -4.6)) }));
  } else if (id === 'patio') {
    app.setOverlay(true); rig.fly(V3(-40, 330, -120), V3(-60, 0, 100), 1.6);
  } else if (id === 'portaria') {
    rig.startFollow('truck', () => {
      const t = ops.roadTrucks.filter((x) => !x.idle).sort((a, b) => (a.state === 'chegando' ? -1 : 1))[0];
      if (!t) return { target: V3(L.GATE.x, 4, 190), offset: V3(-70, 50, -60) };
      return { target: t.pos.clone().add(V3(0, 3, 0)), offset: V3(38, 26, -42) };
    });
  } else if (id === 'ferrovia') {
    rig.startFollow('train', () => train.group.visible ? { target: V3(train.x - 30, 4, L.TRAIN_TRACK), offset: V3(40, 34, -70) } : { target: V3(-200, 4, L.TRAIN_TRACK), offset: V3(60, 40, -80) });
  } else if (id === 'sobre') { app.ctaOn = null; app.ui.toggleText(true); }
  app.ui.renderPanel();
};
app.rigEnd = () => { app.ctaOn = null; app.ui?.renderPanel(); };

// ocupação por bloco: caixas translúcidas coloridas de verde a vermelho sobre cada bloco
app.setOverlay = (on) => {
  if (!app.overlay && on) {
    app.overlay = app.ops.yard.blocks.map((b) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, 0.6, L.ROWS * L.ROW + 1), new THREE.MeshBasicMaterial({ color: '#3ddc84', transparent: true, opacity: 0.55, depthWrite: false }));
      m.position.set((b.x0 + b.x1) / 2, L.TIERS * CH + 1.5, L.rowZ(b, 0) + (L.ROWS - 1) * L.ROW / 2); m.renderOrder = 5; app.scene.add(m); return { b, m };
    });
  }
  if (!app.overlay) return;
  app.overlayOn = on;
  for (const o of app.overlay) {
    o.m.visible = on;
    const n = o.b.cols.reduce((s, c) => s + c.list.length, 0), f = n / (L.BAYS * L.ROWS * L.TIERS);
    o.m.material.color.setHSL((1 - Math.min(1, f / 0.9)) * 0.33, 0.85, 0.5);
  }
};
setInterval(() => { if (app.overlayOn) app.setOverlay(true); }, 1500);

function setupInput() {
  app.rig.onFollowEnd(() => { app.ctaOn = null; app.ui.renderPanel(); });
  window.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (!document.getElementById('textView').hidden) { if (e.key === 'Escape') app.ui.toggleText(false); return; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); app.step(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); app.step(-1); }
    else if (e.key === 'Escape') { if (app.rig.follow) { app.rig.stopFollow(); } else if (app.ui.place) app.open(null); app.ui.toggleMenu(false); }
  });
  // clicar na maquete abre o lugar mais próximo do ponto clicado
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 500) return;
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, app.camera);
    const hits = ray.intersectObjects(app.scene.children, true).filter((h) => h.object.visible && !(h.object.material && h.object.material.blending === THREE.AdditiveBlending));
    if (!hits.length) return;
    const p = hits[0].point;
    let best = null, bd = 1e9;
    for (const [id, pl] of Object.entries(app.places)) { const a = pl.anchor(); const d = Math.hypot(a.x - p.x, a.z - p.z); if (d < bd) { bd = d; best = id; } }
    if (best && bd < 130 && best !== app.ui.place) app.open(best);
  });
}

boot().catch((e) => { console.error(e); loadError((e && e.message) || String(e)); });
