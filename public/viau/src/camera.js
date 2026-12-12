// Câmeras do cais: vídeos das câmeras da Garde côtière canadienne que veem o lado leste do porto. Longueuil, do outro
// lado do rio, vê o cais de frente (grues ao centro, Stade olympique à direita); Île Charron, rio abaixo, olha rio acima
// ao longo do cais e mostra o canal por onde os navios chegam e saem. Tocam em loop num quadro por cima da maquete.
//
// O servidor do projeto entrega o vídeo (os últimos ~2 min que a fonte publica a cada 30 min) pela mesma origem, e cada
// quadro novo é tratado aqui:
// 1. filtro temporal: onde o pixel quase não mudou, média corrida com os quadros anteriores (tira ruído e os blocos da
//    compressão do cais parado); onde mudou (navio manobrando, rebocador, fumaça), entra o quadro novo como está;
// 2. no recorte que está na tela: ampliação suave, níveis pela luminância (tira o véu da distância sem mudar a cor),
//    sombras abertas, contraste local, nitidez fina com limiar (não realça o ruído) e um pouco de cor.
import { tr } from './content.js';

const API = (window.VIAU_API || '').replace(/\/$/, '');
const W0 = 1920, H0 = 1080;
// por câmera: faixa do porto e do rio (y na imagem original) onde o filtro temporal trabalha, e o recorte inicial
// (centro em px da imagem original e zoom)
const CAMS = {
  Longueuil: { band: [360, 760], home: { cx: 985, cy: 560, z: 4.5 } },     // guindastes de contêiner e o cais em frente
  IleCharron: { band: [360, 700], home: { cx: 900, cy: 500, z: 2.5 } },    // o cais do Viau ao fundo, o canal e os terminais do leste
};
const ZMIN = 1, ZMAX = 8;
const KEY = 'viau-dockcam';
const $ = (s) => document.querySelector(s);
const pad2 = (n) => String(n).padStart(2, '0');

export function initCamera() {
  const view = $('#camView'), frame = $('#camFrame'), cv = $('#camCanvas'), btn = $('#camBtn'), ctx = cv.getContext('2d', { willReadFrequently: true });
  const pv = document.createElement('video'); pv.muted = true; pv.playsInline = true; pv.loop = true; pv.preload = 'auto';
  // raw: quadro como veio do vídeo; live: o mesmo quadro depois do filtro temporal
  const raw = document.createElement('canvas'), live = document.createElement('canvas');
  raw.width = live.width = W0; raw.height = live.height = H0;
  const rctx = raw.getContext('2d', { willReadFrequently: true }), lctx = live.getContext('2d');
  let cam = 'Longueuil', clipUrl = null, slot = null, at = null, busy = false, hasFrame = false, enhance = true, quay = true, speed = 1;
  let raf = 0, vfc = 0, vacc = null, vlast = -1;
  try { const c = localStorage.getItem(KEY + '-cam'); if (CAMS[c]) cam = c; } catch (e) { /* sem armazenamento */ }
  // vídeo já baixado de cada câmera (blob), para trocar de câmera sem baixar de novo dentro dos 5 min
  const clips = {};
  const HOME = () => CAMS[cam].home, BAND = () => CAMS[cam].band;
  const loadPos = () => { const p = { ...HOME() }; try { Object.assign(p, JSON.parse(localStorage.getItem(KEY + '-' + cam) || '{}')); } catch (e) { /* sem armazenamento */ } return p; };
  let pos = loadPos();

  const hhmm = (t) => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  const mmss = (t) => Math.floor(t / 60) + ':' + pad2(Math.floor(t % 60));
  const texts = () => {
    btn.querySelector('.txt').textContent = tr('', 'Caméra du quai', 'Dock camera');
    btn.setAttribute('aria-label', tr('', 'Voir la caméra du quai', 'Open the dock camera'));
    const ch = cam === 'IleCharron';
    $('#camKicker').textContent = ch ? tr('', 'Garde côtière · île Charron · vidéo réelle', 'Coast Guard · Charron Island · real video') : tr('', 'Garde côtière · Longueuil · vidéo réelle', 'Coast Guard · Longueuil · real video');
    $('#camTitle').textContent = ch ? tr('', 'Le port vu de l’île Charron', 'The port from Charron Island') : tr('', 'Le quai vu de Longueuil', 'The dock from Longueuil');
    $('#camA').textContent = 'Longueuil'; $('#camB').textContent = tr('', 'Île Charron', 'Charron Island');
    $('#camFull').textContent = tr('', 'Vue complète', 'Full view');
    $('#camZoom').textContent = tr('', 'Le quai', 'The dock');
    $('#camEnh').textContent = tr('', 'Image traitée', 'Processed image');
    $('#camReload').textContent = tr('', 'Actualiser', 'Refresh');
    $('#camReset').textContent = tr('', 'Recentrer', 'Recenter');
    $('#camPlay').textContent = pv.paused ? tr('', '▶ Lecture', '▶ Play') : tr('', '❚❚ Pause', '❚❚ Pause');
    $('#camSpeed').textContent = speed === 1 ? tr('', 'Vitesse ×1', 'Speed ×1') : tr('', 'Vitesse ×4', 'Speed ×4');
    $('#camIn').setAttribute('aria-label', tr('', 'Rapprocher', 'Zoom in')); $('#camOut').setAttribute('aria-label', tr('', 'Éloigner', 'Zoom out'));
    $('#camClose').setAttribute('aria-label', tr('', 'Fermer', 'Close'));
    $('#camNote').textContent = ch
      ? tr('', 'Vidéo de la Garde côtière canadienne, prise de l’île Charron, à environ 5 km en aval : elle regarde le fleuve vers l’amont, le long du quai. Le quai Viau est au fond, avant le centre-ville ; au premier plan, le chenal et les terminaux de l’est, par où les navires arrivent et repartent. Ce sont les ~2 dernières minutes, publiées toutes les 30 minutes.',
        'Canadian Coast Guard video from Charron Island, about 5 km downstream, looking upriver along the quay. Viau is in the distance, before downtown; in front, the channel and the eastern terminals ships use to arrive and leave. The last ~2 minutes, published every 30 minutes.')
      : tr('', 'Vidéo de la Garde côtière canadienne, prise à environ 4 km, de l’autre côté du fleuve : ce sont les ~2 dernières minutes, publiées toutes les 30 minutes. Glissez pour déplacer le cadrage, molette ou + et − pour rapprocher. La caméra est loin : les grands navires, les grues et les piles se voient bien ; les noms peints ne se lisent que de près.',
        'Canadian Coast Guard video, taken about 4 km away across the river: the last ~2 minutes, published every 30 minutes. Drag to move the framing; wheel or + and − to zoom. The camera is far: big ships, cranes and stacks show well; painted names are only readable up close.');
    $('#camA').setAttribute('aria-pressed', String(!ch)); $('#camB').setAttribute('aria-pressed', String(ch));
    $('#camSource').textContent = tr('', 'Source : Garde côtière canadienne · traitement : images de la vidéo combinées, contraste, couleur et netteté', 'Source: Canadian Coast Guard · processing: video frames combined, contrast, color and sharpness');
    $('#camErr').textContent = tr('', 'La vidéo de la Garde côtière ne répond pas en ce moment. Réessayez dans quelques minutes.', 'The Coast Guard video is not responding right now. Try again in a few minutes.');
    status();
  };
  const status = () => {
    $('#camLive').textContent = (pv.duration ? tr('', `Vidéo ${mmss(pv.currentTime)} / ${mmss(pv.duration)}`, `Video ${mmss(pv.currentTime)} / ${mmss(pv.duration)}`) : tr('', 'Vidéo réelle', 'Real video'))
      + (at ? tr('', ` · publiée à ${hhmm(at)}`, ` · published ${hhmm(at)}`) : '');
  };
  const loading = (on) => { frame.classList.toggle('loading', on); $('#camProg').hidden = !on; $('#camProg').textContent = tr('', 'Chargement de la vidéo…', 'Loading the video…'); };

  // ---------- carregamento: o vídeo inteiro vira um blob, para tocar e voltar sem baixar de novo ----------
  const load = async (force) => {
    const s = Math.floor(Date.now() / 300000), want = cam, keep = clips[want];
    if (busy) return;
    if (!force && keep && keep.slot === s) { if (clipUrl !== keep.url) { clipUrl = keep.url; at = keep.at; vacc = null; vlast = -1; pv.src = keep.url; await new Promise((ok) => { pv.onloadeddata = ok; pv.onerror = ok; }); if (!view.hidden) play(); } return; }
    busy = true; slot = s; loading(!hasFrame); frame.classList.remove('failed');
    try {
      const r = await fetch(`${API}/api/dock-camera-video?cam=${want}&t=${force ? Date.now() : s}`, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = Number(r.headers.get('X-Captured-At')) || null;
      const url = URL.createObjectURL(await r.blob());
      if (keep) URL.revokeObjectURL(keep.url);
      clips[want] = { url, slot: s, at: t };
      if (want !== cam) { busy = false; loading(false); load(false); return; }     // trocou de câmera durante o download: este fica guardado e a escolhida carrega agora
      at = t; clipUrl = url; vacc = null; vlast = -1; pv.src = url;
      await new Promise((ok, fail) => { pv.onloadeddata = ok; pv.onerror = () => fail(new Error('vídeo')); setTimeout(() => fail(new Error('tempo')), 20000); });
      if (!view.hidden) play();
    } catch (e) { if (!hasFrame) frame.classList.add('failed'); }
    busy = false; loading(false); status();
  };

  // ---------- cada quadro novo ----------
  const onFrame = () => {
    vfc = 0; if (view.hidden) return;
    rctx.drawImage(pv, 0, 0, W0, H0);
    const [y0, y1] = BAND(), bh = y1 - y0;
    // a câmera grava menos cenas distintas do que o vídeo tem de quadros: quadro repetido só anda o relógio
    const probe = rctx.getImageData(0, (y0 + bh / 2) | 0, W0, 1).data; let sum = 0; for (let i = 0; i < probe.length; i += 16) sum += probe[i] + probe[i + 1] * 3;
    if (sum !== vlast) {
      vlast = sum; hasFrame = true; loading(false);
      lctx.drawImage(raw, 0, 0);
      const img = rctx.getImageData(0, y0, W0, bh), d = img.data, n = W0 * bh;
      if (!vacc) { vacc = new Float32Array(n * 3); for (let p = 0, i = 0; p < n; p++, i += 4) { vacc[p * 3] = d[i]; vacc[p * 3 + 1] = d[i + 1]; vacc[p * 3 + 2] = d[i + 2]; } }
      const L = blurLum(d, W0, bh);
      for (let p = 0, i = 0; p < n; p++, i += 4) {
        const a = vacc[p * 3], b = vacc[p * 3 + 1], c = vacc[p * 3 + 2], la = 0.299 * a + 0.587 * b + 0.114 * c;
        const k = Math.abs(L[p] - la) < 10 ? 0.25 : 1;   // parado: média corrida; mudou: quadro novo
        d[i] = vacc[p * 3] = a + (d[i] - a) * k; d[i + 1] = vacc[p * 3 + 1] = b + (d[i + 1] - b) * k; d[i + 2] = vacc[p * 3 + 2] = c + (d[i + 2] - c) * k;
      }
      lctx.putImageData(img, 0, y0);
      draw();
    }
    status(); next();
  };
  const next = () => { if (view.hidden || vfc) return; vfc = pv.requestVideoFrameCallback ? pv.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame); };
  const play = () => { if (!clipUrl) return; pv.playbackRate = speed; pv.play().catch(() => undefined); next(); texts(); };
  const pause = () => { pv.pause(); if (vfc) { if (pv.requestVideoFrameCallback) pv.cancelVideoFrameCallback(vfc); else cancelAnimationFrame(vfc); vfc = 0; } texts(); };

  // ---------- recorte e tratamento ----------
  const clampPos = () => {
    pos.z = Math.min(ZMAX, Math.max(ZMIN, pos.z));
    const hw = W0 / pos.z / 2, hh = H0 / pos.z / 2;
    pos.cx = Math.min(W0 - hw, Math.max(hw, pos.cx)); pos.cy = Math.min(H0 - hh, Math.max(hh, pos.cy));
  };
  const save = () => { try { localStorage.setItem(KEY + '-' + cam, JSON.stringify(pos)); } catch (e) { /* sem armazenamento */ } };
  const draw = () => {
    if (!hasFrame) return;
    const r = frame.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(320, Math.min(1600, Math.round(r.width * dpr))), h = Math.round(w * 9 / 16);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const z = quay ? pos.z : 1; if (quay) clampPos();
    const sw = W0 / z, sh = H0 / z, sx = quay ? pos.cx - sw / 2 : 0, sy = quay ? pos.cy - sh / 2 : 0;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(enhance ? live : raw, sx, sy, sw, sh, 0, 0, w, h);
    $('#camZoomLbl').textContent = quay ? `×${z.toFixed(1)}` : '×1';
    if (enhance) { try { const d = ctx.getImageData(0, 0, w, h); improve(d, w / sw); ctx.putImageData(d, 0, 0); } catch (e) { /* sem permissão de leitura: fica o quadro filtrado */ } }
  };
  const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };

  // ---------- controles ----------
  const setQuay = (on) => { quay = on; frame.classList.toggle('pan', on); $('#camFull').setAttribute('aria-pressed', String(!on)); $('#camZoom').setAttribute('aria-pressed', String(on));
    for (const id of ['#camIn', '#camOut', '#camReset']) $(id).disabled = !on; redraw(); };
  const setEnh = (on) => { enhance = on; $('#camEnh').setAttribute('aria-pressed', String(on)); $('#camEnh').classList.toggle('on', on); redraw(); };
  const zoomBy = (f, ax = 0.5, ay = 0.5) => {
    // mantém o ponto sob o cursor (ax, ay em fração do quadro) no mesmo lugar
    const z0 = pos.z, z1 = Math.min(ZMAX, Math.max(ZMIN, z0 * f));
    pos.cx += (ax - 0.5) * W0 * (1 / z0 - 1 / z1); pos.cy += (ay - 0.5) * H0 * (1 / z0 - 1 / z1); pos.z = z1; clampPos(); save(); redraw();
  };
  let drag = null;
  cv.addEventListener('pointerdown', (e) => { if (!quay) return; drag = { x: e.clientX, y: e.clientY, cx: pos.cx, cy: pos.cy }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return; const r = cv.getBoundingClientRect();
    pos.cx = drag.cx - (e.clientX - drag.x) / r.width * W0 / pos.z; pos.cy = drag.cy - (e.clientY - drag.y) / r.height * H0 / pos.z; clampPos(); redraw();
  });
  const end = () => { if (drag) { drag = null; save(); } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', (e) => { if (!quay) return; e.preventDefault(); const r = cv.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }, { passive: false });

  const open = () => { texts(); view.hidden = false; redraw(); load(false); if (clipUrl) play(); $('#camClose').focus(); };
  const close = () => { view.hidden = true; pause(); btn.focus(); };
  btn.onclick = open;
  $('#camClose').onclick = close;
  $('#camReload').onclick = () => load(true);
  $('#camFull').onclick = () => setQuay(false);
  $('#camZoom').onclick = () => setQuay(true);
  $('#camEnh').onclick = () => setEnh(!enhance);
  $('#camIn').onclick = () => zoomBy(1.25); $('#camOut').onclick = () => zoomBy(1 / 1.25);
  $('#camReset').onclick = () => { pos = { ...HOME() }; save(); redraw(); };
  const setCam = (c) => {
    if (!CAMS[c] || c === cam) return;
    cam = c; try { localStorage.setItem(KEY + '-cam', c); } catch (e) { /* sem armazenamento */ }
    pause(); pos = loadPos(); hasFrame = false; clipUrl = null; at = null; vacc = null; vlast = -1;
    ctx.clearRect(0, 0, cv.width, cv.height); texts(); load(false);
  };
  $('#camA').onclick = () => setCam('Longueuil');
  $('#camB').onclick = () => setCam('IleCharron');
  $('#camPlay').onclick = () => { if (pv.paused) play(); else pause(); };
  $('#camSpeed').onclick = () => { speed = speed === 1 ? 4 : 1; pv.playbackRate = speed; texts(); };
  view.addEventListener('click', (e) => { if (e.target === view) close(); });
  addEventListener('resize', () => { if (!view.hidden) redraw(); });
  // Esc fecha o quadro antes de qualquer outra tecla da maquete
  addEventListener('keydown', (e) => { if (!view.hidden && e.key === 'Escape') { e.stopImmediatePropagation(); close(); } }, true);
  texts(); setQuay(true); setEnh(true);
  return { texts, isOpen: () => !view.hidden };
}

// luminância com um leve desfoque 3×3 (compara quadros sem que o ruído conte como movimento)
function blurLum(d, w, h) {
  const n = w * h, L = new Float32Array(n), T = new Float32Array(n), B = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  for (let y = 0; y < h; y++) { const o = y * w; for (let x = 0; x < w; x++) T[o + x] = (L[o + Math.max(0, x - 1)] + L[o + x] + L[o + Math.min(w - 1, x + 1)]) / 3; }
  for (let y = 0; y < h; y++) { const a = Math.max(0, y - 1) * w, c = Math.min(h - 1, y + 1) * w, o = y * w; for (let x = 0; x < w; x++) B[o + x] = (T[a + x] + T[o + x] + T[c + x]) / 3; }
  return B;
}

// desfoque de caixa separável com soma corrida (raio r), aplicado `passes` vezes: aproxima um gaussiano
function boxBlur(src, w, h, r, passes = 2) {
  let a = src.slice(), b = new Float32Array(src.length); const k = 1 / (2 * r + 1);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) {
      const o = y * w; let s = 0;
      for (let x = -r; x <= r; x++) s += a[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { b[o + x] = s * k; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = s * k; s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}

/**
 * Tratamento do recorte já ampliado (`scale` = pixels da tela por pixel da imagem original):
 * (1) níveis pela luminância, cortando 0,5% nas pontas, com o mesmo ganho nos três canais (tira o véu, mantém a cor),
 *     e uma curva que abre as sombras (o cais fica escuro contra o céu claro);
 * (2) contraste local: realça a diferença para um desfoque largo (o detalhe sai da névoa);
 * (3) nitidez fina com limiar, no tamanho do pixel original (não realça o ruído nem os blocos do vídeo);
 * (4) um pouco mais de cor.
 */
export function improve(img, scale = 1) {
  const { data: d, width: w, height: h } = img, n = w * h;
  const L = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  // (1) níveis
  const hist = new Uint32Array(256); for (let p = 0; p < n; p++) hist[L[p] | 0]++;
  let lo = 0, hi = 255, s = 0; const cut = n * 0.005;
  while (lo < 254 && (s += hist[lo]) < cut) lo++;
  s = 0; while (hi > lo + 1 && (s += hist[hi]) < cut) hi--;
  if (hi - lo < 40) { const m = (hi + lo) / 2; lo = Math.max(0, m - 20); hi = Math.min(255, m + 20); }
  const g = 255 / (hi - lo);
  const C = new Float32Array(256); for (let v = 0; v < 256; v++) C[v] = 255 * Math.pow(Math.min(1, Math.max(0, (v - lo) * g / 255)), 0.82);
  const F = new Float32Array(n * 3);
  for (let p = 0, i = 0; p < n; p++, i += 4) { F[p * 3] = C[d[i]]; F[p * 3 + 1] = C[d[i + 1]]; F[p * 3 + 2] = C[d[i + 2]]; L[p] = 0.299 * F[p * 3] + 0.587 * F[p * 3 + 1] + 0.114 * F[p * 3 + 2]; }
  // (2) contraste local
  const big = boxBlur(L, w, h, Math.max(4, Math.round(6 * scale)), 2);
  // (3) nitidez fina no tamanho do pixel original
  const fine = boxBlur(L, w, h, Math.max(1, Math.round(0.7 * scale)), 2);
  const sat = 1.08, thr = 3;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const dd = L[p] - fine[p], add = (L[p] - big[p]) * 0.35 + (dd > thr || dd < -thr ? dd * 1.1 : 0);
    let r = F[p * 3] + add, gg = F[p * 3 + 1] + add, b = F[p * 3 + 2] + add;
    const y = 0.299 * r + 0.587 * gg + 0.114 * b;
    d[i] = y + (r - y) * sat; d[i + 1] = y + (gg - y) * sat; d[i + 2] = y + (b - y) * sat;
  }
  return img;
}
