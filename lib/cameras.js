'use strict';
/*
 * Câmeras de trânsito da região de Montréal, sem chave:
 *   1) Québec 511: Ministère des Transports et de la Mobilité durable (MTMD), dados abertos CC BY 4.0
 *      ("Caméra de circulation" no Données Québec), lidos pelo serviço WFS do MTMD em GeoJSON.
 *   2) Ville de Montréal: caméras de observação de trânsito da cidade (dados abertos), se o endereço responder.
 * O servidor baixa as listas (a cada CAM_LIST_H horas), guarda só as câmeras da região do diorama e repassa as
 * imagens: o navegador não pode buscá-las direto (outro domínio, às vezes só http). Só são buscados endereços
 * que vieram das próprias listas, nunca um endereço mandado pelo navegador.
 *
 *   CAM_DISABLED=1            desliga
 *   CAM_MTMD_URL / CAM_VDM_URL  outros endereços das listas (vazio = não usa aquela fonte)
 *   CAM_BBOX=latMin,lonMin,latMax,lonMax   área (padrão: Montréal, o aeroporto e Saint-Constant)
 *   CAM_LIST_H=12             horas entre atualizações da lista
 *   CAM_IMG_S=30              segundos que uma imagem fica guardada antes de buscar de novo
 */
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());
const MTMD_URL = 'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&typename=ms:infos_cameras&outfile=Camera&srsname=EPSG:4326&outputformat=geojson';
const VDM_URL = 'https://ville.montreal.qc.ca/circulation/sites/ville.montreal.qc.ca.circulation/files/cameras-de-circulation.json';
const SOURCES = { q511: 'Québec 511 (MTMD)', vdm: 'Ville de Montréal' };
const UA = 'Mozilla/5.0 (compatible; porto-montreal-ais/1.0; diorama)';

const isUrl = (v) => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim());
const looksImg = (u) => /\.(jpe?g|png|gif|webp)(\?|#|$)/i.test(u) || /(snapshot|image|img|photo|jpeg|camera\.ashx|cam\.ashx)/i.test(u);
const looksVideo = (u) => /\.(m3u8|mp4|webm)(\?|#|$)/i.test(u) || /(video|stream|flux|hls)/i.test(u);
const str = (v) => (v == null ? '' : String(v).trim());

// nome dos campos varia entre as fontes: procura por partes do nome
function findKey(p, re, test) { for (const k of Object.keys(p)) if (re.test(k) && (!test || test(p[k]))) return k; return null; }
const DIR_WORDS = [[/^(n|nord|north)$/i, 0], [/^(ne|nord-est)$/i, 45], [/^(e|est|east)$/i, 90], [/^(se|sud-est)$/i, 135], [/^(s|sud|south)$/i, 180], [/^(so|sw|sud-ouest)$/i, 225], [/^(o|w|ouest|west)$/i, 270], [/^(no|nw|nord-ouest)$/i, 315]];
function dirDeg(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && isFinite(v)) return ((v % 360) + 360) % 360;
  const s = str(v), n = Number(s.replace(',', '.'));
  if (s && isFinite(n)) return ((n % 360) + 360) % 360;
  for (const [re, d] of DIR_WORDS) if (re.test(s)) return d;
  const m = /(nord|sud|est|ouest|north|south|east|west)/i.exec(s); if (m) return dirDeg(m[1]);
  return null;
}
function coordsOf(f) {
  const g = f.geometry || {}, p = f.properties || {};
  let c = g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' && g.coordinates ? g.coordinates[0] : null;
  if (!c) {
    const la = findKey(p, /^(lat|latitude|y)$/i), lo = findKey(p, /^(lon|lng|long|longitude|x)$/i);
    if (la && lo) c = [Number(p[lo]), Number(p[la])];
  }
  if (!c || c.length < 2) return null;
  let [a, b] = c.map(Number);
  if (!isFinite(a) || !isFinite(b)) return null;
  // WFS 2.0 em EPSG:4326 pode vir na ordem latitude, longitude: no Québec a latitude fica entre 44 e 63
  if (a > 40 && a < 65 && b < -55 && b > -85) [a, b] = [b, a];
  if (Math.abs(a) > 180 || Math.abs(b) > 90) return null;   // projetado (não pedimos isso)
  return { lat: b, lon: a };
}
const VIEW_LABEL = { 'en-direct': 'Ao vivo', nord: 'Norte', sud: 'Sul', est: 'Leste', ouest: 'Oeste' };
function parseCameras(json, src) {
  const feats = Array.isArray(json) ? json : (json && Array.isArray(json.features) ? json.features : []);
  const out = [];
  feats.forEach((f, i) => {
    if (!f || typeof f !== 'object') return;
    const feat = f.properties || f.geometry ? f : { properties: f };
    const p = feat.properties || {}, c = coordsOf(feat); if (!c) return;
    const views = [], urls = [];
    // Ville de Montréal: imagem ao vivo e uma por direção
    Object.keys(p).forEach((k) => {
      const v = p[k]; if (!isUrl(v)) return;
      const m = /url[-_ ]?image[-_ ]?(?:direction[-_ ]?)?(en[-_ ]?direct|nord|sud|est|ouest)/i.exec(k);
      if (m) { const key = m[1].toLowerCase().replace(/[_ ]/g, '-'); views.push({ label: VIEW_LABEL[key] || key, url: v.trim(), deg: dirDeg(key) }); }
      else urls.push({ k, u: v.trim() });
    });
    urls.forEach(({ k, u }) => { if (/image|img|photo|snapshot/i.test(k) || (looksImg(u) && !looksVideo(u))) views.push({ label: views.length ? 'Vista ' + (views.length + 1) : 'Imagem', url: u, deg: null }); });
    if (src === 'q511') {   // MTMD: URL_FLUX_DONNEE é a página do vídeo; o clipe MP4 direto é camera.ashx?id=IDEcamera (toca no navegador; o servidor recebe 403 do Cloudflare)
      const ideK = findKey(p, /^IDEcamera$/i, (v) => str(v) !== '') || findKey(p, /IDEcamera/i, (v) => str(v) !== '');
      const ideId = ideK ? str(p[ideK]).replace(/[^\d]/g, '') : '';
      if (ideId) views.push({ label: 'Vidéo', url: 'https://quebec511.info/Carte/Fenetres/camera.ashx?id=' + ideId + '&format=mp4', deg: null, video: true });
    }
    const page = (urls.find(({ u }) => !views.some((w) => w.url === u)) || {}).u || null;
    const idK = findKey(p, /^(id|identifiant|id[-_ ]?cam(era)?|no[-_ ]?cam(era)?|num(ero)?[-_ ]?cam(era)?|code|nid|objectid|gid|fid)$/i, (v) => str(v) !== '');
    const nameK = findKey(p, /^(titre|title|nom|name|nom[-_ ]?cam(era)?|description|desc(ription)?[-_ ]?fr|localisation|emplacement|lieu|site)$/i, (v) => str(v).length > 2 && !isUrl(v))
      || findKey(p, /(titre|title|nom|name|descr|locali|emplac|lieu)/i, (v) => str(v).length > 2 && !isUrl(v));
    const roadK = findKey(p, /(autoroute|route|axe|voie|rue|road|troncon)/i, (v) => str(v).length > 1 && !isUrl(v));
    const dirK = findKey(p, /(direction|orientation|sens|azimut|cap|bearing)/i, (v) => v != null && str(v) !== '' && !isUrl(v));
    let name = nameK ? str(p[nameK]) : '';
    const ew = str(p['axe-routier-est-ouest']), ns = str(p['axe-routier-nord-sud']);
    if (!name && (ew || ns)) name = [ew, ns].filter(Boolean).join(' / ');
    const rawId = idK ? str(p[idK]) : String(i);
    out.push({
      id: (src === 'vdm' ? 'm' : 'q') + rawId.replace(/[^\w-]/g, '').slice(0, 24),
      src, name: name || 'Câmera ' + rawId, lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6),
      dir: dirK ? dirDeg(p[dirK]) : dirDeg(name),
      dirText: dirK ? str(p[dirK]).slice(0, 40) : ((name.match(/direction\s+([a-zàâäéèêëîïôöùûüÿç-]+)/i) || [])[1] || ''), road: roadK && roadK !== nameK ? str(p[roadK]).slice(0, 60) : '',
      views, page,
    });
  });
  // ids repetidos (duas direções da mesma câmera em linhas separadas): numera
  const seen = new Map();
  out.forEach((c) => { const n = seen.get(c.id) || 0; seen.set(c.id, n + 1); if (n) c.id += '-' + n; });
  return out;
}

function createCameraFeed(env) {
  const C = {
    disabled: yes(env.CAM_DISABLED),
    urls: { q511: env.CAM_MTMD_URL != null ? env.CAM_MTMD_URL : MTMD_URL, vdm: env.CAM_VDM_URL || '' },   // a lista da Ville passou a redirecionar para o Québec 511 (dez/2026): CAM_VDM_URL religa
    bbox: (env.CAM_BBOX || '45.30,-74.05,45.72,-73.35').split(',').map(Number),
    listMs: Math.max(1, Number(env.CAM_LIST_H) || 12) * 3600000,
    imgMs: Math.max(10, Number(env.CAM_IMG_S) || 30) * 1000,
  };
  const S = { state: C.disabled ? 'disabled' : 'idle', error: null, at: 0, list: [], byId: new Map(), sources: [], loading: null };
  const imgs = new Map(); let active = 0; const queue = [];
  const inBox = (c) => c.lat >= C.bbox[0] && c.lat <= C.bbox[2] && c.lon >= C.bbox[1] && c.lon <= C.bbox[3];

  async function getJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json, application/geo+json, */*', 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const txt = await res.text();
    try { return JSON.parse(txt); } catch (e) { throw new Error('resposta que não é JSON'); }
  }
  async function load() {
    if (C.disabled) return;
    S.state = 'loading';
    const all = [], sources = [];
    for (const src of Object.keys(C.urls)) {
      const url = C.urls[src]; if (!url) continue;
      try { const cams = parseCameras(await getJson(url), src).filter(inBox); all.push(...cams); sources.push({ src, label: SOURCES[src], count: cams.length, error: null }); }
      catch (e) { sources.push({ src, label: SOURCES[src], count: 0, error: e.name === 'TimeoutError' ? 'sem resposta' : e.message }); }
    }
    S.sources = sources; S.at = Date.now();
    if (all.length) { S.list = all; S.byId = new Map(all.map((c) => [c.id, c])); S.state = 'ok'; S.error = null; }
    else { S.state = S.list.length ? 'stale' : 'error'; S.error = sources.map((s) => s.label + ': ' + (s.error || 'nenhuma câmera na área')).join(' · '); }
    console.log('[câmeras] ' + sources.map((s) => s.label + ': ' + (s.error ? 'falhou (' + s.error + ')' : s.count + ' na área')).join(' · '));
  }
  function ensure() {
    if (C.disabled) return Promise.resolve();
    if (S.loading) return S.loading;
    if (S.at && Date.now() - S.at < (S.state === 'ok' ? C.listMs : 10 * 60000)) return Promise.resolve();
    S.loading = load().catch((e) => { S.state = 'error'; S.error = e.message; }).finally(() => { S.loading = null; });
    return S.loading;
  }
  async function catalog(waitMs = 20000) {
    await Promise.race([ensure(), new Promise((r) => setTimeout(r, waitMs))]);
    return {
      state: S.state, error: S.error, updatedAt: S.at, sources: S.sources,
      cameras: S.list.map((c) => ({ id: c.id, src: c.src, name: c.name, lat: c.lat, lon: c.lon, dir: c.dir, dirText: c.dirText, road: c.road, views: c.views.map((v) => v.label), stream: (c.views.find((v) => v.video) || {}).url || null, page: c.page })),
    };
  }
  // imagem de uma câmera: só endereços do catálogo, com cache curto e no máximo 6 buscas ao mesmo tempo
  const slot = () => new Promise((r) => { if (active < 6) { active++; r(); } else queue.push(r); });
  const free = () => { const n = queue.shift(); if (n) n(); else active--; };
  async function image(id, v) {
    const cam = S.byId.get(id); if (!cam) return { code: 404, error: 'câmera desconhecida' };
    const view = cam.views[Math.max(0, Math.min(cam.views.length - 1, Number(v) || 0))];
    if (!view) return { code: 404, error: 'esta câmera não tem imagem fixa' + (cam.page ? '; veja no site da fonte' : '') };
    const key = cam.id + '|' + view.url, hit = imgs.get(key);
    if (hit && Date.now() - hit.at < C.imgMs) return hit.p ? hit.p : hit.r;
    const p = (async () => {
      await slot();
      try {
        const res = await fetch(view.url, { headers: { Accept: 'image/*', 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
        if (!res.ok) return { code: 502, error: 'a fonte respondeu HTTP ' + res.status };
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 4 * 1048576) return { code: 502, error: 'imagem grande demais' };
        const type = (res.headers.get('content-type') || '').split(';')[0].trim();
        const magic = buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf.slice(0, 4).toString() === 'GIF8' ? 'image/gif' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
        if (!magic && !/^image\//.test(type)) return { code: 502, error: 'a fonte não devolveu uma imagem' };
        return { code: 200, type: magic || type, buf, at: Date.now() };
      } catch (e) { return { code: 504, error: e.name === 'TimeoutError' ? 'a fonte não respondeu' : e.message }; }
      finally { free(); }
    })();
    imgs.set(key, { at: Date.now(), p });
    const r = await p; imgs.set(key, { at: Date.now(), r: Object.assign(r, { at: r.at || Date.now() }) });
    if (imgs.size > 400) { const old = [...imgs.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100); old.forEach(([k]) => imgs.delete(k)); }
    return r;
  }
  return { catalog, image, status: () => ({ cameras: { state: S.state, error: S.error, count: S.list.length, lastAt: S.at } }), C, S };
}

module.exports = { createCameraFeed, parseCameras, dirDeg };
