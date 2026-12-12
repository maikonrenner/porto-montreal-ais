// Interface por cima da maquete: planta técnica no carregamento, alfinetes dos lugares, painel de cada
// lugar, barra de baixo (lugar, hora de Montréal, rumo da câmera, clima), menus e a versão em texto.
import * as L from './layout.js';
import { VISITS, PHASES } from './sim/shipsim.js';
import { UI, PLACES, TIME_MODES, WX_MODES, condName, panel, SOURCES, state, tr, LANGS, alertLine } from './content.js';
import { bearingOf, montrealParts } from './atmosphere.js';
import { LABEL, TIERS } from './quality.js';
import { initCamera } from './camera.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- carregamento: a linha do rio enche conforme a maquete monta (ver intro.js) ----------
export function setProgress(p, label) {
  $('#ldFill').style.transform = `scaleX(${Math.max(0, Math.min(1, p)).toFixed(3)})`;
  if (label) $('#loadText').textContent = label;
}
export function loadError(msg) { const e = $('#loadErr'); e.hidden = false; e.textContent = msg; }

// ---------- interface principal ----------
export class Interface {
  constructor(app) {
    this.app = app; this.place = null; this.pins = new Map(); this.panelT = 0;
    $('#textBtn').onclick = () => this.toggleText(true);
    this.cam = initCamera();
    $('#prevBtn').onclick = () => app.step(-1); $('#nextBtn').onclick = () => app.step(1); $('#homeBtn').onclick = () => app.open(null);
    $('#tourBtn').onclick = () => app.toggleTour();
    $('#soundBtn').onclick = () => app.toggleSound();
    // a altura da barra de baixo vira uma variável CSS: o painel no celular fica sempre acima dela
    const bar = document.querySelector('.bar'), setBar = () => document.documentElement.style.setProperty('--bar-h', bar.offsetHeight + 'px');
    try { new ResizeObserver(setBar).observe(bar); } catch (e) { addEventListener('resize', setBar); } setBar();
    // a linha do tempo da simulação usa a largura e a posição do cartão de controles
    const ctrl = document.querySelector('.ctrl'), setCtrl = () => {
      const r = ctrl.getBoundingClientRect(), st = document.documentElement.style;
      st.setProperty('--ctrl-w', Math.round(r.width) + 'px'); st.setProperty('--ctrl-r', Math.round(innerWidth - r.right) + 'px'); st.setProperty('--ctrl-b', Math.round(innerHeight - r.top + 8) + 'px');
    };
    try { new ResizeObserver(setCtrl).observe(ctrl); } catch (e) { /* só no resize */ } addEventListener('resize', setCtrl); setCtrl();
    // espaço que o painel deixa embaixo: a linha do tempo, quando aparece, fica entre o painel e a barra
    this.setPanelB = () => {
      const sl = $('#simline'), st = document.documentElement.style;
      const on = !sl.hidden && getComputedStyle(sl).display !== 'none';
      if (on) st.setProperty('--panel-b', Math.round(innerHeight - sl.getBoundingClientRect().top + 12) + 'px'); else st.removeProperty('--panel-b');
    };
    try { new ResizeObserver(() => this.setPanelB()).observe($('#simline')); } catch (e) { /* só no resize */ }
    addEventListener('resize', () => this.setPanelB());
    this.pinW = new Map();
    $('#pCta').onclick = () => app.cta(this.place);
    $('#timeBtn').onclick = (e) => { e.stopPropagation(); this.toggleMenu(); };
    document.addEventListener('click', (e) => { if (!$('#timeMenu').hidden && !e.target.closest('.menuwrap')) this.toggleMenu(false); });
    for (const b of document.querySelectorAll('#langSeg button')) b.onclick = () => this.setLang(b.dataset.lang);
    for (const b of document.querySelectorAll('#shipSeg button')) b.onclick = () => app.setShipMode(b.dataset.m);
    for (const p of PLACES) {
      const b = document.createElement('button'); b.className = 'pin'; b.type = 'button'; b.dataset.id = p.id;
      b.innerHTML = '<span class="tag"><span class="dot"></span><span class="lbl"></span></span><span class="stem"></span>';
      b.onclick = () => app.open(p.id); $('#pins').appendChild(b); this.pins.set(p.id, b);
    }
    this.applyLang();
  }
  // seletor simulação / ao vivo
  setShipMode(m) {
    const seg = $('#shipSeg'); seg.setAttribute('aria-label', UI.shipModeLabel());
    for (const b of seg.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.m === m));
      b.lastChild.textContent = b.dataset.m === 'sim' ? UI.simMode() : UI.liveMode();
    }
  }
  setLang(l) { if (!LANGS.includes(l)) return; state.lang = l; try { localStorage.setItem('viau-lang', l); } catch (e) { /* sem armazenamento */ } document.documentElement.lang = l === 'fr' ? 'fr-CA' : 'en-CA'; this.applyLang(); this.app.refreshShipName?.(); }
  applyLang() {
    this.cam?.texts();
    $('#eyebrow').textContent = UI.eyebrow(); $('#lead').textContent = UI.lead(); $('#textBtn').textContent = UI.text();
    $('#tourBtn .txt').textContent = UI.tour(); $('#credit').textContent = UI.disclaimer();
    this.setShipMode(this.app.shipMode); this.app.chat?.texts();
    document.documentElement.lang = state.lang === 'fr' ? 'fr-CA' : 'en-CA';
    document.title = tr('', 'Terminal Viau en miniature', 'Viau Terminal in miniature');
    $('#scene').setAttribute('aria-label', tr('', 'Maquette 3D du terminal Viau', '3D model of the Viau terminal'));
    $('#soundBtn').title = UI.sound(); $('#soundBtn').setAttribute('aria-label', UI.sound());
    $('#prevBtn').setAttribute('aria-label', tr('', 'Lieu précédent', 'Previous place')); $('#nextBtn').setAttribute('aria-label', tr('', 'Lieu suivant', 'Next place')); $('#homeBtn').setAttribute('aria-label', tr('', 'Retour au terminal', 'Back to the terminal'));
    this.pinW.clear();
    $('#pHint').textContent = UI.hint(); $('#loadText').textContent = UI.loading();
    for (const b of document.querySelectorAll('#langSeg button')) b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang));
    for (const p of PLACES) this.pins.get(p.id).querySelector('.lbl').textContent = p.label();
    this.buildMenu(); this.renderPanel(true); this.renderBar();
    if (!$('#textView').hidden) this.toggleText(true);
  }
  buildMenu() {
    const m = $('#timeMenu'), A = this.app;
    const item = (group, key, label, on) => `<button type="button" role="menuitemradio" data-g="${group}" data-k="${key}" aria-checked="${on}">${esc(label)}</button>`;
    m.innerHTML = `<h3>${esc(UI.time())}</h3>` + TIME_MODES.map(([k, f]) => item('t', k, f(), A.atm.timeMode === k)).join('') +
      `<div class="sep"></div><h3>${esc(UI.weather())}</h3>` + WX_MODES.map(([k, f]) => item('w', k, f(), A.atm.wxMode === k)).join('') +
      `<div class="sep"></div><h3>${esc(UI.quality())}</h3>` + [...TIERS].reverse().map((k) => item('q', k, tr(...LABEL[k]), A.quality.tier === k)).join('');
    for (const b of m.querySelectorAll('button')) b.onclick = () => { A.setMode(b.dataset.g, b.dataset.k); this.buildMenu(); this.renderBar(); };
    const t = TIME_MODES.find(([k]) => k === A.atm.timeMode);
    $('#timeLabel').textContent = A.atm.timeMode === 'live' ? tr('Agora', 'Maintenant', 'Now') : t[1]();
  }
  toggleMenu(force) { const m = $('#timeMenu'); const open = force ?? m.hidden; m.hidden = !open; $('#timeBtn').setAttribute('aria-expanded', String(open)); }
  // alfinetes acompanham os lugares na tela
  // e somem quando cairiam em cima do título, dos botões, do painel ou de outro alfinete (o mais perto da câmera fica)
  updatePins(camera, anchors, w, h) {
    this.blockT = (this.blockT || 0) - 1;
    if (this.blockT <= 0 || !this.blocks) {
      this.blockT = 20;
      this.blocks = ['.brand', '.topbtns', '.where', '.ctrl', '#panel:not([hidden])', '#timeMenu:not([hidden])'].map((s) => document.querySelector(s)).filter(Boolean)
        .map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x0: r.left - 8, x1: r.right + 8, y0: r.top - 8, y1: r.bottom + 8 }));
    }
    const list = [];
    for (const [id, b] of this.pins) {
      const a = anchors[id]?.(); if (!a) { b.dataset.hidden = '1'; continue; }
      const p = a.clone().project(camera);
      if (p.z > 1 || p.x < -1.1 || p.x > 1.1 || p.y < -1.1 || p.y > 1.1) { b.dataset.hidden = '1'; continue; }
      list.push({ b, id, x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h, z: p.z });
    }
    list.sort((a, b) => a.z - b.z);
    const placed = [];
    for (const it of list) {
      let pw = this.pinW.get(it.id); if (!pw) { pw = it.b.offsetWidth || 120; this.pinW.set(it.id, pw); }
      const r = { x0: it.x - pw / 2 - 4, x1: it.x + pw / 2 + 4, y0: it.y - 48, y1: it.y + 2 };
      const hit = (q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0;
      const blocked = this.blocks.some(hit) || placed.some(hit);
      it.b.dataset.hidden = blocked ? '1' : '0';
      if (!blocked) placed.push(r);
      it.b.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
  showPlace(id) {
    this.place = id; const P = $('#panel'); this.blockT = 0;
    document.getElementById('app').classList.toggle('inside', !!id);
    P.hidden = !id; this.renderPanel(true); this.renderBar();
    if (id) { const i = PLACES.findIndex((p) => p.id === id); $('#pKicker').textContent = `${String(i + 1).padStart(2, '0')} / ${String(PLACES.length).padStart(2, '0')}`; }
  }
  renderPanel(force) {
    if (!this.place) return;
    const A = this.app, c = panel(this.place, { ...A.ops.stats(), props: A.propsCount, carsOnRoad: A.traffic ? A.traffic.count : null, carsKmh: A.traffic ? A.traffic.avgKmh : 0 }, A.live, A.ship);
    if (force || this.lastTitle !== c.title) { $('#pTitle').textContent = c.title; $('#pText').textContent = c.text; this.lastTitle = c.title; }
    $('#pCta').textContent = c.cta; $('#pCta').classList.toggle('on', A.ctaOn === this.place);
    const sim = UI.sim(), live = UI.live();
    $('#pRows').innerHTML = c.rows.map(([k, v, b]) => `<dt>${esc(k)}</dt><dd>${esc(v)}<span class="badge ${b === live ? 'live' : b === sim ? 'sim' : 'other'}">${esc(b)}</span></dd>`).join('');
  }
  renderBar() {
    const A = this.app;
    $('#placeName').textContent = this.place ? PLACES.find((p) => p.id === this.place).label() : UI.home();
    const p = montrealParts(A.atm.date || new Date());
    $('#clock').textContent = String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0') + (A.atm.timeMode === 'live' ? '' : ' *');
    const d = A.rig.look, b = Math.round(bearingOf(d.x, d.z));
    const dirs = state.lang === 'en' ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] : state.lang === 'fr' ? ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] : ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
    $('#heading').textContent = String(b).padStart(3, '0') + '° ' + dirs[Math.round(b / 45) % 8];
    const w = A.live.weather, liveWx = A.atm.wxMode === 'live';
    let wx = condName(A.atm.cond);
    if (liveWx && w && w.temp != null) wx = Math.round(w.temp) + '°C · ' + wx;
    else if (liveWx) wx = tr('sem clima ao vivo', 'météo indisponible', 'no live weather');
    $('#wx').textContent = wx;
    // trânsito da rue Notre-Dame (TomTom): velocidade de agora, com a cor da lentidão
    const T = A.live.traffic, tt = $('#trafficTag');
    if (tt) {
      const R = T && T.state === 'ok' ? (T.road || T) : null;
      tt.hidden = !R;
      if (R) { const k = R.ratio; tt.dataset.lvl = k > 0.8 ? 'ok' : k > 0.5 ? 'slow' : 'jam'; tt.textContent = tr('Notre-Dame ', 'Notre-Dame ', 'Notre-Dame ') + R.kmh + ' km/h'; tt.title = tr('Velocidade média agora (normal ', 'Vitesse moyenne maintenant (normal ', 'Average speed now (normal ') + R.free + ' km/h) · TomTom'; }
    }
    // alerta mais grave por perto (acidente, via fechada…): faixa clicável que abre a guérite
    const ab = $('#alertBar'), list = A.live.incidents && A.live.incidents.list || [], top = list.find((e) => e.sev >= 2) || null;
    if (ab) {
      ab.hidden = !top;
      if (top) {
        ab.dataset.sev = top.sev >= 4 ? 'high' : top.sev >= 3 ? 'mid' : 'low';
        ab.querySelector('.t').textContent = alertLine(top) + (list.length > 1 ? '  +' + (list.length - 1) : '');
        if (!ab.onclick) ab.onclick = () => this.app.open('portaria');
      }
    }
  }
  tick(dt) { this.panelT -= dt; if (this.panelT <= 0) { this.panelT = 0.5; this.renderPanel(); this.renderBar(); } this.renderSimline(); }
  // linha do tempo da simulação (faixa acima da barra): hora, fase atual e próxima etapa; trilho de 24 h com dia e
  // noite pela altura do sol, nascer e pôr do sol, as duas escalas com o nome de cada fase, e o marcador da hora
  renderSimline() {
    const sim = this.app.shipSim, box = $('#simline'), hide = !sim || !sim.on;
    if (box.hidden !== hide || this.slInside !== !!this.place) { box.hidden = hide; this.slInside = !!this.place; requestAnimationFrame(() => this.setPanelB()); }
    if (box.hidden) return;
    const hh = (h) => String(Math.floor(h) % 24).padStart(2, '0') + ':' + String(Math.floor((h % 1) * 60)).padStart(2, '0');
    const stops = sim.skyStops(), key = stops[0][1].toFixed(1) + state.lang;
    if (this.slKey !== key) {
      this.slKey = key;
      const col = (alt) => alt > 8 ? '#5d8fbf' : alt > 0 ? '#b98763' : alt > -6 ? '#2c3a57' : '#0d1522';
      $('#slSky').style.background = 'linear-gradient(90deg, ' + stops.map(([h, a]) => `${col(a)} ${(h / 24 * 100).toFixed(2)}%`).join(', ') + ')';
      const segs = [];
      for (const v of VISITS) PHASES.forEach((p, n) => {
        let a = v + p.from, b = v + p.to; if (a >= 24) { a -= 24; b -= 24; }
        const parts = b <= 24 ? [[a, b]] : [[a, 24], [0, b - 24]];
        for (const [x, y] of parts) {
          const cls = [n === 0 && x === a ? 'first' : '', n === PHASES.length - 1 && (y === b || y === b - 24) ? 'last' : ''].join(' ').trim();
          segs.push(`<i class="${cls}" data-a="${x}" data-b="${y}" style="left:${x / 24 * 100}%;width:${(y - x) / 24 * 100}%;--c:var(--ph-${p.id})" title="${esc(UI.phase(p.id))}"></i>`);
        }
      });
      const sun = sim.sunTimes();
      for (const k of ['rise', 'set']) if (sun[k] != null) segs.push(`<b class="sl-sun" style="left:${sun[k] / 24 * 100}%" title="${k === 'rise' ? UI.sunrise() : UI.sunset()} ${hh(sun[k])}"></b>`);
      $('#slCalls').innerHTML = segs.join('');
      $('#slHours').innerHTML = [0, 6, 12, 18, 24].map((h) => `<span class="${h === 24 ? 'end' : ''}" style="left:${h / 24 * 100}%">${String(h).padStart(2, '0')}</span>`).join('');
      $('#slLegend').innerHTML = PHASES.map((p) => `<span><i style="--c:var(--ph-${p.id})"></i>${esc(UI.phaseShort(p.id))}</span>`).join('')
        + (sun.rise != null && sun.set != null ? `<span class="sun"><i style="--c:#ffcf8a"></i>${esc(UI.sunrise())} ${hh(sun.rise)} · ${esc(UI.sunset())} ${hh(sun.set)}</span>` : '');
      box.setAttribute('aria-label', UI.simDay());
      $('#slSpeed').setAttribute('aria-label', UI.speed());
      for (const b of box.querySelectorAll('#slSpeed button')) if (!b.onclick) b.onclick = () => { sim.setSpeed(+b.dataset.s); this.slSpeed = null; };
    }
    if (this.slSpeed !== sim.speed) { this.slSpeed = sim.speed; for (const b of box.querySelectorAll('#slSpeed button')) b.setAttribute('aria-pressed', String(+b.dataset.s === sim.speed)); }
    const h = sim.h, ph = sim.phase();
    $('#slNow').style.left = (h / 24 * 100) + '%';
    $('#slClock').textContent = hh(h);
    const nx = sim.nextStep(h), nk = nx.id + nx.at + state.lang;
    if (this.slPh !== ph + nk) {
      this.slPh = ph + nk;
      $('#slPhase').innerHTML = `<i style="--c:var(--ph-${ph === 'empty' ? 'depart' : ph})"></i>${esc(UI.phase(ph))}`;
      $('#slNext').textContent = UI.nextAt(UI.phase(nx.id).toLowerCase(), hh(nx.at));
    }
    // fases já passadas hoje ficam apagadas
    if (this.slPastT === undefined || Math.abs(this.slPastT - h) > 0.05) {
      this.slPastT = h;
      for (const el of $('#slCalls').querySelectorAll('i')) el.classList.toggle('past', +el.dataset.b <= h);
    }
  }

  setTour(on) { $('#tourBtn').setAttribute('aria-pressed', String(on)); $('#tourBtn').classList.toggle('on', on); }
  setSound(on) { $('#soundBtn').setAttribute('aria-pressed', String(on)); $('#soundWaves').setAttribute('opacity', on ? '1' : '0.25'); $('#soundBtn').classList.toggle('on', on); }
  toggleText(open) {
    const v = $('#textView'); v.hidden = !open; if (!open) { $('#scene').focus(); return; }
    const A = this.app, s = { ...A.ops.stats(), props: A.propsCount, carsOnRoad: A.traffic ? A.traffic.count : null, carsKmh: A.traffic ? A.traffic.avgKmh : 0 };
    const sec = PLACES.map((p) => { const c = panel(p.id, s, A.live, A.ship); return `<h3>${esc(c.title)}</h3><p>${esc(c.text)}</p><dl>${c.rows.map(([k, v2, b]) => `<dt>${esc(k)}</dt><dd>${esc(v2)} · ${esc(b)}</dd>`).join('')}</dl>`; }).join('');
    $('#textWrap').innerHTML = `<button class="chip" type="button" id="textClose">← ${esc(tr('Voltar à maquete', 'Retour à la maquette', 'Back to the model'))}</button>
      <h2>Terminal Viau</h2><p>${esc(UI.eyebrow())}</p><p>${esc(UI.disclaimer())}</p>${sec}
      <h3>${esc(tr('Fontes', 'Sources', 'Sources'))}</h3><ul>${SOURCES.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>`;
    $('#textClose').onclick = () => this.toggleText(false); $('#textClose').focus();
  }
}
