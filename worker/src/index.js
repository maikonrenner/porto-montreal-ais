// API de dados do Montreal Live: as mesmas rotas que o servidor local (server.js) entrega à maquete do Viau, no plano
// grátis do Cloudflare Workers. O Worker só confere de qual site vem o pedido e passa para um único Durable Object
// ("Hub"), que guarda o estado:
//  - navios: uma conexão com o fluxo aberto da Open Waters (AIS, sem chave), ligada só enquanto alguém olha a maquete
//    (fecha 15 min depois do último pedido); navios guardados em SQLite, então nome e medidas voltam na hora;
//  - clima (Open-Meteo), nível do rio (IWLS, Pêches et Océans Canada), trânsito em volta da portaria (TomTom, chave em
//    secret), aviões (adsb.lol e adsb.fi) e o vídeo das câmeras da Garde côtière: buscados sob demanda e guardados
//    por alguns minutos, para que vários visitantes não multipliquem os pedidos às fontes.
import { DurableObject } from 'cloudflare:workers';

const UA = 'montreal-live/1.0 (+https://montreal-live.web.app)';
const ROUTES = new Set(['/api/vessels', '/api/weather', '/api/river', '/api/traffic', '/api/city-traffic', '/api/buses', '/api/stm-status', '/api/rt-vehicles', '/api/rt-alerts', '/api/rem-alerts', '/api/roadworks', '/api/cameras', '/api/camera-image', '/api/la-ronde', '/api/incidents', '/api/aircraft', '/api/dock-camera', '/api/dock-camera-video', '/api/health']);

/* ---------- trânsito da cidade: blocos vetoriais (Mapbox Vector Tile) da TomTom, como em lib/city.js ---------- */
const CITY_BBOX = [45.465, -73.64, 45.61, -73.48];
const r5 = (v) => Math.round(v * 1e5) / 1e5, r1 = (v) => Math.round(v * 10) / 10;
const UTF8 = new TextDecoder();
function readVarint(b, p) {
  let x = 0, s = 0, c;
  do { if (p >= b.length) throw new Error('protobuf truncado'); c = b[p++]; x += (c & 0x7f) * Math.pow(2, s); s += 7; } while (c & 0x80);
  return [x, p];
}
function pbFields(b, start, end, cb) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = start;
  while (p < end) {
    let key; [key, p] = readVarint(b, p);
    const f = Math.floor(key / 8), w = key & 7;
    if (w === 0) { let v; [v, p] = readVarint(b, p); cb(f, w, v); }
    else if (w === 1) { cb(f, w, dv.getFloat64(p, true)); p += 8; }
    else if (w === 2) { let len; [len, p] = readVarint(b, p); cb(f, w, [p, p + len]); p += len; }
    else if (w === 5) { cb(f, w, dv.getFloat32(p, true)); p += 4; }
    else throw new Error('tipo de campo protobuf ' + w);
  }
}
const pbStr = (b, r) => UTF8.decode(b.subarray(r[0], r[1]));
function pbPacked(b, r) { const out = []; let p = r[0], v; while (p < r[1]) { [v, p] = readVarint(b, p); out.push(v); } return out; }
function decodeMvt(b) {
  const layers = [];
  pbFields(b, 0, b.length, (f, w, v) => {
    if (f !== 3 || w !== 2) return;
    const L = { name: '', extent: 4096, keys: [], values: [], feats: [] };
    pbFields(b, v[0], v[1], (g, w2, x) => {
      if (g === 1 && w2 === 2) L.name = pbStr(b, x);
      else if (g === 5 && w2 === 0) L.extent = x;
      else if (g === 3 && w2 === 2) L.keys.push(pbStr(b, x));
      else if (g === 4 && w2 === 2) {
        let val = null;
        pbFields(b, x[0], x[1], (h, w3, y) => {
          if (h === 1 && w3 === 2) val = pbStr(b, y);
          else if (h === 2 || h === 3) val = y;
          else if (h === 4 || h === 5) val = y < 2 ** 53 ? y : null;
          else if (h === 6) val = y % 2 ? -(y + 1) / 2 : y / 2;
          else if (h === 7) val = !!y;
        });
        L.values.push(val);
      } else if (g === 2 && w2 === 2) {
        const F = { type: 0, tags: [], geom: [] };
        pbFields(b, x[0], x[1], (h, w3, y) => { if (h === 2 && w3 === 2) F.tags = pbPacked(b, y); else if (h === 3 && w3 === 0) F.type = y; else if (h === 4 && w3 === 2) F.geom = pbPacked(b, y); });
        L.feats.push(F);
      }
    });
    layers.push(L);
  });
  return layers;
}
function mvtLines(geom) {
  const lines = []; let x = 0, y = 0, cur = null, i = 0;
  while (i < geom.length) {
    const c = geom[i++], id = c & 7, n = c >>> 3;
    if (id === 7) continue;
    for (let k = 0; k < n && i + 1 < geom.length; k++) {
      const dx = geom[i++], dy = geom[i++];
      x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
      if (id === 1) { cur = [[x, y]]; lines.push(cur); } else if (id === 2 && cur) cur.push([x, y]);
    }
  }
  return lines;
}
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
function tilesFor(bbox, z) {
  const [latMin, lonMin, latMax, lonMax] = bbox, out = [];
  for (let x = lon2x(lonMin, z); x <= lon2x(lonMax, z); x++) for (let y = lat2y(latMax, z); y <= lat2y(latMin, z); y++) out.push({ z, x, y });
  return out;
}
function tileToLL(z, tx, ty, ext, gx, gy) {
  const n = 2 ** z, px = (tx + gx / ext) / n, py = (ty + gy / ext) / n;
  return [r5(Math.atan(Math.sinh(Math.PI * (1 - 2 * py))) * 180 / Math.PI), r5(px * 360 - 180)];
}
function simplifyLine(pts, minM) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], dy = (b[0] - a[0]) * 111320, dx = (b[1] - a[1]) * 78000;
    if (dx * dx + dy * dy >= minM * minM) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const TT_FC = { motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 4, street: 5, service: 5, track: 5 };
const TT_V4_CAT = { 'Motorway': 'motorway', 'International road': 'trunk', 'Major road': 'primary', 'Secondary road': 'secondary', 'Connecting road': 'tertiary', 'Major local road': 'tertiary', 'Local road': 'street', 'Minor local road': 'street' };
const inCity = (la, lo) => la >= CITY_BBOX[0] && la <= CITY_BBOX[2] && lo >= CITY_BBOX[1] && lo <= CITY_BBOX[3];
// trecho: { fc (1 via expressa … 5 local), sp, ff (km/h), jf (0–10), cl (fechado), pts [[lat, lon]…] }, o formato do canal /live
function normTomtom(buf, t, maxFc, stats) {
  const out = [];
  for (const L of decodeMvt(buf)) {
    if (!/flow/i.test(L.name)) continue;
    for (const F of L.feats) {
      if (F.type !== 2) continue;
      const p = {};
      for (let i = 0; i + 1 < F.tags.length; i += 2) p[L.keys[F.tags[i]]] = L.values[F.tags[i + 1]];
      const cat = String(p.road_category || TT_V4_CAT[p.road_type] || p.road_type || ''), fc = TT_FC[cat];
      if (stats) stats[cat] = (stats[cat] || 0) + 1;
      if (!fc || fc > maxFc) continue;
      const rel = num(p.relative_speed) ?? num(p.traffic_level), abs = num(p.absolute_speed), cl = p.road_closure ? 1 : 0;
      if (rel == null && !cl) continue;
      const rr = rel == null ? 0 : Math.max(0, Math.min(1, rel));
      for (const line of mvtLines(F.geom)) {
        if (line.length < 2) continue;
        const pts = line.map(([gx, gy]) => tileToLL(t.z, t.x, t.y, L.extent || 4096, gx, gy));
        if (!pts.some(([la, lo]) => inCity(la, lo))) continue;
        out.push({ fc, sp: abs != null ? r1(abs) : null, ff: abs != null && rr > 0.05 ? r1(abs / rr) : null, jf: r1((1 - rr) * 10), cl, pts: simplifyLine(pts, 15) });
      }
    }
  }
  return out;
}

/* ---------- STM (GTFS-realtime e estado do serviço), como em lib/city.js ---------- */
function decodeVehiclePositions(b) {
  let ts = 0; const list = [];
  pbFields(b, 0, b.length, (f, w, v) => {
    if (f === 1 && w === 2) pbFields(b, v[0], v[1], (g, w2, x) => { if (g === 3 && w2 === 0) ts = x; });
    if (f !== 2 || w !== 2) return;
    const e = {};
    pbFields(b, v[0], v[1], (g, w2, x) => {
      if (g === 1 && w2 === 2) e.eid = pbStr(b, x);
      if (g !== 4 || w2 !== 2) return;
      pbFields(b, x[0], x[1], (h, w3, y) => {
        if (h === 1 && w3 === 2) pbFields(b, y[0], y[1], (k, w4, z) => { if (k === 1 && w4 === 2) e.trip = pbStr(b, z); if (k === 5 && w4 === 2) e.route = pbStr(b, z); if (k === 6 && w4 === 0) e.dir = z; });
        else if (h === 2 && w3 === 2) pbFields(b, y[0], y[1], (k, w4, z) => { if (k === 1) e.lat = z; else if (k === 2) e.lon = z; else if (k === 3) e.brg = z; else if (k === 5) e.spd = z; });
        else if (h === 4 && w3 === 0) e.status = y;
        else if (h === 5 && w3 === 0) e.ts = y;
        else if (h === 8 && w3 === 2) pbFields(b, y[0], y[1], (k, w4, z) => { if (k === 1 && w4 === 2) e.vid = pbStr(b, z); if (k === 2 && w4 === 2) e.label = pbStr(b, z); });
        else if (h === 9 && w3 === 0) e.occ = y;
      });
    });
    if (e.lat != null && e.lon != null) list.push(e);
  });
  return { ts, list };
}
/* Chrono SAEIV (GTFS-Realtime): mesma chave para exo/RTL, muda só o código na URL (lib/chrono.js no servidor local) */
const CHRONO_FEEDS = [
  { code:'TRAINS', host:'exo', cls:'exotrain', label:'exo trains' },
  { code:'RTL', host:'rtl', cls:'rtl', label:'RTL' },
  { code:'CITLA', host:'exo', cls:'exobus', label:'exo Laurentides' },
  { code:'CITSV', host:'exo', cls:'exobus', label:'exo Sorel-Varennes' },
  { code:'CITSO', host:'exo', cls:'exobus', label:'exo Sud-Ouest' },
  { code:'CITCRC', host:'exo', cls:'exobus', label:'exo Chambly-Richelieu-Carignan' },
  { code:'CITVR', host:'exo', cls:'exobus', label:'exo Vallée-du-Richelieu' },
  { code:'MRCLASSO', host:'exo', cls:'exobus', label:"exo L'Assomption" },
  { code:'MRCLM', host:'exo', cls:'exobus', label:'exo Terrebonne-Mascouche' },
  { code:'OMITSJU', host:'exo', cls:'exobus', label:'exo Sainte-Julie' },
  { code:'CITPI', host:'exo', cls:'exobus', label:"exo La Presqu'Île" },
  { code:'LRRS', host:'exo', cls:'exobus', label:'exo Le Richelain et Roussillon' },
];
const REM_ALERTS_URL = 'https://storage.googleapis.com/transit-terminal-alerts-bucket-production/rem_montreal.pb';
function decodeFeedInfo(b) {
  let ts = 0, entities = 0;
  pbFields(b, 0, b.length, (f, w, v) => {
    if (f === 1 && w === 2) pbFields(b, v[0], v[1], (g, w2, x) => { if (g === 3 && w2 === 0) ts = x; });
    else if (f === 2 && w === 2) entities++;
  });
  return { ts, entities };
}
const METRO_LINES = { '1': { name: 'Verte', color: '#00a650' }, '2': { name: 'Orange', color: '#f58220' }, '4': { name: 'Jaune', color: '#ffd200' }, '5': { name: 'Bleue', color: '#0070c0' } };
function parseStmStatus(j) {
  let list = null;
  const isAlert = (x) => x && typeof x === 'object' && (x.description_texts || x.header_texts || x.informed_entities || x.descriptionTexts || x.headerTexts || x.informedEntities);
  const walk = (o, d) => {
    if (list || !o || d > 6) return;
    if (Array.isArray(o)) { if (o.some(isAlert)) { list = o; return; } o.forEach((x) => walk(x, d + 1)); }
    else if (typeof o === 'object') Object.values(o).forEach((v) => walk(v, d + 1));
  };
  walk(j, 0); list = list || [];
  const txt = (arr) => {
    if (!arr) return ''; if (typeof arr === 'string') return arr;
    const a = Array.isArray(arr) ? arr : [arr], lang = (t) => String(t.language || t.lang || '');
    const pick = a.find((t) => /^fr/i.test(lang(t))) || a.find((t) => /^en/i.test(lang(t))) || a[0];
    return String((pick && (pick.text ?? pick.value)) || '').trim();
  };
  const alerts = list.filter(isAlert).map((a) => {
    const ents = a.informed_entities || a.informedEntities || [];
    const routes = [...new Set((Array.isArray(ents) ? ents : [ents]).map((e) => String(e.route_short_name ?? e.routeShortName ?? e.route_id ?? e.routeId ?? '')).filter(Boolean))];
    return { routes, head: txt(a.header_texts || a.headerTexts), text: txt(a.description_texts || a.descriptionTexts), effect: String(a.effect || '') };
  });
  const metro = Object.entries(METRO_LINES).map(([id, m]) => {
    const own = alerts.filter((a) => a.routes.includes(id));
    // aviso de acesso, edícula, elevador ou escada rolante fechados não para a linha ("L'accès D … est fermé")
    const station = (a) => /(?<![\p{L}])(acc[èe]s|[ée]dicule|ascenseur|escalier|sortie|entr[ée]e)(?![\p{L}])/iu.test(`${a.head} ${a.text}`);
    const line = own.filter((a) => !station(a)), all = line.map((a) => `${a.head} ${a.text} ${a.effect}`).join(' ');
    const stopped = /(arr[êe]t de service|service interrompu|interruption|suspendu|NO_SERVICE)/i.test(all);
    const normal = !line.length || line.every((a) => /normal/i.test(`${a.head} ${a.text}`));
    return { line: id, name: m.name, color: m.color, state: stopped ? 'stopped' : normal ? 'normal' : 'slow', text: own.map((a) => a.text || a.head).filter(Boolean).join(' · ').slice(0, 400) || 'Service normal du métro' };
  });
  const bus = alerts.filter((a) => !a.routes.some((r) => METRO_LINES[r]) && (a.text || a.head));
  return { metro, busAlertCount: bus.length, busAlerts: bus.slice(0, 40).map((a) => ({ routes: a.routes.slice(0, 8), text: (a.text || a.head).slice(0, 240) })), parsed: alerts.length };
}

/* ---------- obras (CIFS da Ville de Montréal) e alertas da TomTom, como em lib/roadworks.js ---------- */
const sstr = (v) => (v == null ? '' : String(v).trim());
function parsePolyline(v, geom) {
  let nums = [];
  if (typeof v === 'string') nums = v.trim().split(/[\s,;]+/).map(Number).filter((n) => isFinite(n));
  else if (Array.isArray(v)) nums = v.flat(2).map(Number).filter((n) => isFinite(n));
  if (!nums.length && geom && geom.coordinates) {
    const c = geom.type === 'Point' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates.flat() : geom.coordinates;
    nums = c.flat().map(Number);
    const pts = []; for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i + 1], nums[i]]);
    return pts;
  }
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { let a = nums[i], b = nums[i + 1]; if (a < -60 && b > 30) [a, b] = [b, a]; pts.push([a, b]); }
  return pts.filter(([la, lo]) => la > 40 && la < 65 && lo < -55 && lo > -85);
}
function cifsKind(type, sub, desc) {
  const t = (type + ' ' + sub).toUpperCase(), d = desc.toLowerCase();
  if (/ROAD_CLOSED/.test(t) || /fermeture compl|rue fermée|route fermée|chaussée fermée/.test(d)) return 'closed';
  if (/LANE_CLOSED|LANE/.test(t) || /voie fermée|voies fermées|entrave partielle|fermeture partielle/.test(d)) return 'lane';
  if (/ACCIDENT/.test(t)) return 'accident';
  if (/CONSTRUCTION|ROAD_WORK|WORK/.test(t) || /travaux|chantier/.test(d)) return 'work';
  if (/EVENT/.test(t)) return 'event';
  if (/HAZARD/.test(t)) return 'hazard';
  return 'work';
}
const isoT = (v) => { if (v == null || v === '') return null; const t = Date.parse(String(v)); return isFinite(t) ? t : null; };
function parseCifs(json) {
  let items = Array.isArray(json) ? json : json && (json.incidents || json.incident || json.events || json.items || json.features || json.data) || [];
  if (items && !Array.isArray(items) && Array.isArray(items.incident)) items = items.incident;
  if (!Array.isArray(items)) items = [];
  return items.map((it, i) => {
    const p = it.properties ? Object.assign({}, it.properties, { geometry: it.geometry }) : it;
    const loc = p.location || {};
    const pts = parsePolyline(loc.polyline != null ? loc.polyline : p.polyline, p.geometry || loc.geometry);
    const desc = sstr(p.description || p.desc || '');
    const lanes = p.lane_impact || p.laneImpact || null;
    return {
      id: sstr(p.id || p.incident_id || ('rw' + i)).slice(0, 60),
      type: sstr(p.type), subtype: sstr(p.subtype), kind: cifsKind(sstr(p.type), sstr(p.subtype), desc),
      street: sstr(loc.street || p.street || ''), desc: desc.slice(0, 600),
      dir: /ONE/i.test(sstr(loc.direction || p.direction)) ? 'one' : 'both',
      lanes: lanes && lanes.total_closed_lanes != null ? Number(lanes.total_closed_lanes) : null,
      start: isoT(p.starttime || p.start_time || p.start), end: isoT(p.endtime || p.end_time || p.end),
      updated: isoT(p.updatetime || p.update_time), url: sstr((p.source && p.source.url) || ''), pts,
    };
  }).filter((e) => e.pts.length);
}
// categorias de incidente da TomTom que viram alerta no mapa (o tipo do diorama e o rótulo em francês)
const TT_ALERT = { 1: { k: 'accident', label: 'Accident' }, 2: { k: 'hazard', label: 'Brouillard' }, 3: { k: 'hazard', label: 'Danger' }, 4: { k: 'hazard', label: 'Pluie' },
  5: { k: 'hazard', label: 'Verglas' }, 7: { k: 'lane', label: 'Voie fermée' }, 8: { k: 'closed', label: 'Route fermée' }, 9: { k: 'work', label: 'Travaux' },
  10: { k: 'hazard', label: 'Vent fort' }, 11: { k: 'hazard', label: 'Inondation' }, 14: { k: 'hazard', label: 'Véhicule en panne' } };

/* ---------- câmeras de trânsito, como em lib/cameras.js ---------- */
const CAM_URLS = {
  q511: 'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&typename=ms:infos_cameras&outfile=Camera&srsname=EPSG:4326&outputformat=geojson',
  // a lista da Ville de Montréal passou a redirecionar para o Québec 511 (dez/2026): as câmeras da cidade estão no q511
};
const CAM_SOURCES = { q511: 'Québec 511 (MTMD)', vdm: 'Ville de Montréal' };
const CAM_UA = 'Mozilla/5.0 (compatible; montreal-live/1.0; diorama)';
const isUrl = (v) => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim());
const looksImg = (u) => /\.(jpe?g|png|gif|webp)(\?|#|$)/i.test(u) || /(snapshot|image|img|photo|jpeg|camera\.ashx|cam\.ashx)/i.test(u);
const looksVideo = (u) => /\.(m3u8|mp4|webm)(\?|#|$)/i.test(u) || /(video|stream|flux|hls)/i.test(u);
function findKey(p, re, test) { for (const k of Object.keys(p)) if (re.test(k) && (!test || test(p[k]))) return k; return null; }
const DIR_WORDS = [[/^(n|nord|north)$/i, 0], [/^(ne|nord-est)$/i, 45], [/^(e|est|east)$/i, 90], [/^(se|sud-est)$/i, 135], [/^(s|sud|south)$/i, 180], [/^(so|sw|sud-ouest)$/i, 225], [/^(o|w|ouest|west)$/i, 270], [/^(no|nw|nord-ouest)$/i, 315]];
function dirDeg(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && isFinite(v)) return ((v % 360) + 360) % 360;
  const s = sstr(v), n = Number(s.replace(',', '.'));
  if (s && isFinite(n)) return ((n % 360) + 360) % 360;
  for (const [re, d] of DIR_WORDS) if (re.test(s)) return d;
  const m = /(nord|sud|est|ouest|north|south|east|west)/i.exec(s); if (m) return dirDeg(m[1]);
  return null;
}
function coordsOf(f) {
  const g = f.geometry || {}, p = f.properties || {};
  let c = g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' && g.coordinates ? g.coordinates[0] : null;
  if (!c) { const la = findKey(p, /^(lat|latitude|y)$/i), lo = findKey(p, /^(lon|lng|long|longitude|x)$/i); if (la && lo) c = [Number(p[lo]), Number(p[la])]; }
  if (!c || c.length < 2) return null;
  let [a, b] = c.map(Number);
  if (!isFinite(a) || !isFinite(b)) return null;
  if (a > 40 && a < 65 && b < -55 && b > -85) [a, b] = [b, a];
  if (Math.abs(a) > 180 || Math.abs(b) > 90) return null;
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
    Object.keys(p).forEach((k) => {
      const v = p[k]; if (!isUrl(v)) return;
      const m = /url[-_ ]?image[-_ ]?(?:direction[-_ ]?)?(en[-_ ]?direct|nord|sud|est|ouest)/i.exec(k);
      if (m) { const key = m[1].toLowerCase().replace(/[_ ]/g, '-'); views.push({ label: VIEW_LABEL[key] || key, url: v.trim(), deg: dirDeg(key) }); }
      else urls.push({ k, u: v.trim() });
    });
    urls.forEach(({ k, u }) => { if (/image|img|photo|snapshot/i.test(k) || (looksImg(u) && !looksVideo(u))) views.push({ label: views.length ? 'Vista ' + (views.length + 1) : 'Imagem', url: u, deg: null }); });
    if (src === 'q511') {   // MTMD: URL_FLUX_DONNEE é a página do vídeo; o clipe MP4 direto é camera.ashx?id=IDEcamera (toca no navegador; o servidor recebe 403 do Cloudflare)
      const ideK = findKey(p, /^IDEcamera$/i, (v) => sstr(v) !== '') || findKey(p, /IDEcamera/i, (v) => sstr(v) !== '');
      const ideId = ideK ? sstr(p[ideK]).replace(/[^\d]/g, '') : '';
      if (ideId) views.push({ label: 'Vidéo', url: 'https://quebec511.info/Carte/Fenetres/camera.ashx?id=' + ideId + '&format=mp4', deg: null, video: true });
    }
    const page = (urls.find(({ u }) => !views.some((w) => w.url === u)) || {}).u || null;
    const idK = findKey(p, /^(id|identifiant|id[-_ ]?cam(era)?|no[-_ ]?cam(era)?|num(ero)?[-_ ]?cam(era)?|code|nid|objectid|gid|fid)$/i, (v) => sstr(v) !== '');
    const nameK = findKey(p, /^(titre|title|nom|name|nom[-_ ]?cam(era)?|description|desc(ription)?[-_ ]?fr|localisation|emplacement|lieu|site)$/i, (v) => sstr(v).length > 2 && !isUrl(v))
      || findKey(p, /(titre|title|nom|name|descr|locali|emplac|lieu)/i, (v) => sstr(v).length > 2 && !isUrl(v));
    const roadK = findKey(p, /(autoroute|route|axe|voie|rue|road|troncon)/i, (v) => sstr(v).length > 1 && !isUrl(v));
    const dirK = findKey(p, /(direction|orientation|sens|azimut|cap|bearing)/i, (v) => v != null && sstr(v) !== '' && !isUrl(v));
    let name = nameK ? sstr(p[nameK]) : '';
    const ew = sstr(p['axe-routier-est-ouest']), ns = sstr(p['axe-routier-nord-sud']);
    if (!name && (ew || ns)) name = [ew, ns].filter(Boolean).join(' / ');
    const rawId = idK ? sstr(p[idK]) : String(i);
    out.push({ id: (src === 'vdm' ? 'm' : 'q') + rawId.replace(/[^\w-]/g, '').slice(0, 24), src, name: name || 'Câmera ' + rawId, lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6),
      dir: dirK ? dirDeg(p[dirK]) : dirDeg(name),
      dirText: dirK ? sstr(p[dirK]).slice(0, 40) : ((name.match(/direction\s+([a-zàâäéèêëîïôöùûüÿç-]+)/i) || [])[1] || ''), road: roadK && roadK !== nameK ? sstr(p[roadK]).slice(0, 60) : '', views, page });
  });
  const seen = new Map();
  out.forEach((c) => { const n = seen.get(c.id) || 0; seen.set(c.id, n + 1); if (n) c.id += '-' + n; });
  return out;
}

/* ---------- La Ronde, como em lib/park.js ---------- */
function parseThemeParks(json) {
  const list = Array.isArray(json && json.liveData) ? json.liveData : [];
  return list.filter((x) => x && x.entityType === 'ATTRACTION' && x.name).map((x) => ({ name: String(x.name), status: String(x.status || ''),
    wait: x.queue && x.queue.STANDBY && x.queue.STANDBY.waitTime != null ? Number(x.queue.STANDBY.waitTime) : null, updated: x.lastUpdated || null }));
}
function parseQueueTimes(json) {
  const rides = [];
  ((json && json.lands) || []).forEach((l) => (l.rides || []).forEach((r) => rides.push(r)));
  ((json && json.rides) || []).forEach((r) => rides.push(r));
  return rides.filter((r) => r && r.name).map((r) => ({ name: String(r.name), status: r.is_open ? 'OPERATING' : 'CLOSED', wait: r.wait_time != null ? Number(r.wait_time) : null, updated: r.last_updated || null }));
}

// Québec 511 (MTMD, dados abertos CC BY 4.0), serviço WFS em GeoJSON: eventos (incidentes e fechamentos), obras do
// Ministère e condição da pista no inverno (neve, gelo, visibilidade), no formato de evento de /api/roadworks
const Q511_WFS = 'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&srsname=EPSG:4326&outputformat=geojson&typename=ms:';
const q511Text = (v) => String(v == null ? '' : v).replace(/<br\s*\/?>/gi, ' · ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/(\s*·\s*)+/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '').trim();
// "2026/08/14 22:30:00" na hora de Montréal (fuso aproximado pelo horário de verão do Canadá)
function q511Time(v) {
  const m = /^(\d{4})[/-](\d\d)[/-](\d\d)[ T](\d\d):(\d\d)/.exec(String(v || '')); if (!m) return null;
  const mo = Number(m[2]), off = mo >= 4 && mo <= 10 ? '-04:00' : '-05:00';
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${off}`); return isFinite(t) ? t : null;
}
const q511Pts = (g) => { const c = !g ? [] : g.type === 'LineString' ? g.coordinates : g.type === 'MultiLineString' ? g.coordinates.flat() : g.type === 'Point' ? [g.coordinates] : [];
  return c.filter(Array.isArray).map(([lo, la]) => [Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5]).slice(0, 120); };
async function q511Events(bbox, getJson, now = Date.now()) {
  const [s, w, n, e] = bbox, layer = (L) => getJson(`${Q511_WFS}${L}&bbox=${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`).then((d) => (d && d.features) || []);
  const [ev, ch, co] = await Promise.all(['evenements', 'chantiers_mtmdet', 'conditions_routieres'].map((L) => layer(L).catch(() => null)));
  if (!ev && !ch && !co) throw new Error('Québec 511 sem resposta');
  const out = [];
  for (const f of ev || []) {
    const p = f.properties || {}, pts = q511Pts(f.geometry); if (!pts.length) continue;
    const txt = [p.entrave, p.cause, p.consequence].map(q511Text).filter(Boolean).join(' · '), all = (txt + ' ' + q511Text(p.localisation)).toLowerCase();
    const kind = /fermeture compl|ferm[ée]e? compl|route ferm|autoroute ferm|bretelle ferm|acc[èe]s ferm/.test(all) ? 'closed' : /voie|partiel/.test(all) ? 'lane' : /accident|collision/.test(all) ? 'accident' : 'hazard';
    out.push({ id: 'q5e' + p.identifiant, type: 'Q511', subtype: 'evenement', kind, street: ['A-' + (p.numeroRoute || ''), q511Text(p.municipalite)].filter((x) => x && x !== 'A-').join(' · ').slice(0, 120),
      desc: ('Québec 511 · ' + [txt, q511Text(p.localisation), p.direction ? 'Direction ' + q511Text(p.direction) : '', p.detour ? 'Détour : ' + q511Text(p.detour) : ''].filter(Boolean).join(' · ')).slice(0, 600),
      dir: /et/i.test(String(p.direction || '')) ? 'both' : 'one', lanes: null, start: q511Time(p.enVigueurDepuis), end: null, updated: now, url: '', pts });
  }
  for (const f of ch || []) {
    const p = f.properties || {}, pts = q511Pts(f.geometry), start = q511Time(p.debut), end = q511Time(p.fin);
    if (!pts.length || (start && start > now + 5 * 60000) || (end && end < now)) continue;   // só as obras valendo agora
    const ent = q511Text(p.entrave), kind = /ferm/i.test(ent) ? (/voie|partiel/i.test(ent) ? 'lane' : 'closed') : 'work';
    out.push({ id: 'q5c' + p.identifiant, type: 'Q511', subtype: 'chantier', kind, street: ['A-' + (p.routeAutoroute || ''), q511Text(p.localisation)].filter((x) => x && x !== 'A-').join(' · ').slice(0, 120),
      desc: ('Québec 511 · ' + [q511Text(p.identificationDesTravaux), ent, q511Text(p.descriptionFrancais), p.detoursEtItinerairesFacultatifs ? 'Détour : ' + q511Text(p.detoursEtItinerairesFacultatifs) : ''].filter(Boolean).join(' · ')).slice(0, 600),
      dir: /deux|both|et/i.test(String(p.direction || '')) ? 'both' : 'one', lanes: null, start, end, updated: q511Time(p.miseAJour), url: '', pts });
  }
  for (const f of co || []) {
    const p = f.properties || {}, pts = q511Pts(f.geometry); if (!pts.length) continue;
    const road = q511Text(p.DescriptionEtatChausseeFR), vis = q511Text(p.DescriptionVisibiliteFR);
    const dry = p.CodeEtatChaussee === 'Ds' || /d[ée]gag[ée]e et s[èe]che/i.test(road), clear = !vis || /bonne/i.test(vis);
    if (dry && clear) continue;   // pista seca e visibilidade boa: sem alerta
    out.push({ id: 'q5r' + p.NumeroSegment, type: 'Q511', subtype: 'conditions', kind: 'hazard', street: [q511Text(p.NomRoute), q511Text(p.LocalisationDebutFR) + ' → ' + q511Text(p.LocalisationFinFR)].filter(Boolean).join(' · ').slice(0, 120),
      desc: ('Québec 511 · Chaussée : ' + road + (clear ? '' : ' · Visibilité : ' + vis) + (/oui|true|1/i.test(String(p.IndicateurPresenceLamesNeige)) ? ' · Déneigement en cours' : '')).slice(0, 600),
      dir: 'both', lanes: null, start: q511Time(p.EnVigueurDepuis), end: null, updated: now, url: '', pts });
  }
  return out;
}

const RATE = new Map();     // limite de mensagens por conexão (memória do Worker, nunca gravado)
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);   // sem a URL: a da TomTom leva a chave
  return r.json();
}

/* Voz ao vivo do Benoît (Deepgram Voice Agent, como no ElastoPlan): o navegador abre o WebSocket aqui
   (origem do site) e o Worker abre o do Deepgram com a chave (secret DEEPGRAM_API_KEY). A conversa
   pensa/fala no Deepgram; as ferramentas (dados do diorama) rodam no navegador. Teto de 6 min (custo). */
const AGENT_URL = 'https://agent.deepgram.com/v1/agent/converse';
// robôs: navegador que se declara robô, sem tela ou script; e redes de servidor (data center), onde não há visitante de verdade.
// O iCloud Private Relay (Akamai, Cloudflare, Fastly) e as redes de empresas (Microsoft, Google) ficam de fora: são pessoas.
const BOT_UA = /[a-z]bot\/|(^|[^a-z])bot\b|crawl|spider|slurp|headless|python-|curl\/|wget|httpclient|axios|node-fetch|go-http|java\/|scrapy|phantomjs|puppeteer|lighthouse/i;
const DC_NET = /\bovh|amazon|google cloud|digitalocean|hetzner|linode|vultr|choopa|contabo|scaleway|leaseweb|oracle cloud|alibaba|tencent|hostinger|ionos/i;
const isBotUA = (req) => !(req.headers.get('User-Agent') || '') || BOT_UA.test(req.headers.get('User-Agent') || '');
const AGENT_MAX_MS = 6 * 60 * 1000;
async function agentVoice(req, env, originOk) {
  const origin = req.headers.get('Origin') || '';
  const local = origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1');
  if (!originOk && !local) return new Response('origine refusée', { status: 403 });   // só a página do site abre a voz (script sem Origin não passa)
  if (isBotUA(req) || DC_NET.test((req.cf && req.cf.asOrganization) || '')) return new Response('robot refusé', { status: 403 });
  if (!env.DEEPGRAM_API_KEY) return new Response('DEEPGRAM_API_KEY absente', { status: 503 });
  const up = await fetch(AGENT_URL, { headers: { Upgrade: 'websocket', Authorization: `Token ${env.DEEPGRAM_API_KEY}` } });
  const upstream = up.webSocket;
  if (!upstream) return new Response(`Deepgram ${up.status}`, { status: 502 });
  const pair = new WebSocketPair();
  const client = pair[0], server = pair[1];
  upstream.accept();
  server.accept();
  const close = (code = 1000, reason = '') => { try { server.close(code, reason); } catch (e) {} try { upstream.close(code, reason); } catch (e) {} };
  const timer = setTimeout(() => close(1000, 'durée maximale'), AGENT_MAX_MS);
  server.addEventListener('message', (e) => { try { upstream.send(e.data); } catch (err) { close(1011); } });
  upstream.addEventListener('message', (e) => { try { server.send(e.data); } catch (err) { close(1011); } });
  server.addEventListener('close', () => { clearTimeout(timer); close(); });
  upstream.addEventListener('close', () => { clearTimeout(timer); close(); });
  server.addEventListener('error', () => close(1011));
  upstream.addEventListener('error', () => close(1011));
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'X-Captured-At', Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
    // voz ao vivo do Benoît (Deepgram): WebSocket permanece aberto, fora do CORS comum
    if (url.pathname === '/api/agent' && (req.headers.get('Upgrade') || '').toLowerCase() === 'websocket') return agentVoice(req, env, ok);
    // visitas: a maquete avisa quando alguém abre e quando sai; o painel lê com a chave de administrador
    if (url.pathname === '/api/hit' && req.method === 'POST') {
      if (!ok) return new Response(null, { status: 403 });
      const body = await req.text();
      if (body.length > 2000) return new Response(null, { status: 413, headers: cors });
      const cf = req.cf || {};
      const geo = { country: cf.country || null, region: cf.region || null, city: cf.city || null, lat: num(+cf.latitude), lon: num(+cf.longitude), net: cf.asOrganization || null, ua: (req.headers.get('User-Agent') || '').slice(0, 300) };
      await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/hit', { method: 'POST', body: JSON.stringify({ body, geo }) }));
      return new Response(null, { status: 204, headers: cors });
    }
    // CV baixado na página /about/ (FR ou EN): evento separado das visitas, para o painel mostrar quem chegou ao CV
    if (url.pathname === '/api/cv' && req.method === 'POST') {
      if (!ok) return new Response(null, { status: 403 });
      const ip = req.headers.get('CF-Connecting-IP') || 'x', now = Date.now(), rk = 'cv:' + ip;
      const hits = (RATE.get(rk) || []).filter((t) => now - t < 600e3);
      if (hits.length >= 40) return new Response(null, { status: 429, headers: cors });
      hits.push(now); RATE.set(rk, hits); if (RATE.size > 5000) RATE.clear();
      const body = await req.text();
      if (body.length > 1000) return new Response(null, { status: 413, headers: cors });
      const cf = req.cf || {};
      const geo = { country: cf.country || null, region: cf.region || null, city: cf.city || null, net: cf.asOrganization || null, ua: (req.headers.get('User-Agent') || '').slice(0, 300) };
      await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/cv', { method: 'POST', body: JSON.stringify({ body, geo }) }));
      return new Response(null, { status: 204, headers: cors });
    }
    // mensagens dos visitantes (balão no app): entram sem chave, com limite por conexão; o painel lê e organiza com a chave
    if (url.pathname === '/api/message' && req.method === 'POST') {
      if (!ok) return new Response(null, { status: 403 });
      const ip = req.headers.get('CF-Connecting-IP') || 'x', now = Date.now();
      // limite contra spam: até 5 mensagens a cada 10 min por conexão (só em memória, o IP não é guardado)
      const hits = (RATE.get(ip) || []).filter((t) => now - t < 600e3);
      if (hits.length >= 5) return json({ error: 'muitas mensagens' }, 429, cors);
      hits.push(now); RATE.set(ip, hits); if (RATE.size > 5000) RATE.clear();
      const body = await req.text();
      if (body.length > 6000) return json({ error: 'mensagem grande demais' }, 413, cors);
      const cf = req.cf || {};
      const r = await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/msg', { method: 'POST',
        body: JSON.stringify({ body, geo: { country: cf.country || null, region: cf.region || null, city: cf.city || null, net: cf.asOrganization || null } }) }));
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });
    }
    if (url.pathname === '/api/messages') {
      if (!env.ADMIN_KEY || req.headers.get('Authorization') !== 'Bearer ' + env.ADMIN_KEY) return json({ error: 'chave inválida' }, 401, cors);
      const r = await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/msgs', { method: req.method, body: req.method === 'POST' ? await req.text() : undefined }));
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
    }
    // perguntas ao Benoît (voz): entram sem chave, com limite por conexão; a leitura é só no painel (chave de administrador)
    if (url.pathname === '/api/benoit' && req.method === 'POST' && !(env.ADMIN_KEY && req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_KEY)) {   // com a chave do painel, cai na leitura/ações logo abaixo
      if (!ok || isBotUA(req)) return new Response(null, { status: 403 });
      const ip = req.headers.get('CF-Connecting-IP') || 'x', now = Date.now(), rk = 'benoit:' + ip;
      const hits = (RATE.get(rk) || []).filter((t) => now - t < 600e3);
      if (hits.length >= 30) return json({ error: 'muitas perguntas' }, 429, cors);
      hits.push(now); RATE.set(rk, hits); if (RATE.size > 5000) RATE.clear();
      const body = await req.text();
      if (body.length > 4000) return json({ error: 'pergunta longa demais' }, 413, cors);
      let b; try { b = JSON.parse(body); } catch (e) { return json({ error: 'formato' }, 400, cors); }
      const cf = req.cf || {};
      const r = await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/benoit-q', { method: 'POST', body: JSON.stringify({ q: b.q, canal: b.canal, sujet: b.sujet, refuse: b.refuse, rep: b.rep, lang: b.lang, me: !!b.me, geo: { country: cf.country || null, region: cf.region || null, city: cf.city || null, net: cf.asOrganization || null } }) }));
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });
    }
    // aberturas e falhas do Benoît (abriu, fechou sem pergunta, erro de microfone/serviço): sem chave, com limite;
    // serve para o painel distinguir "ninguém abriu" de "abriu, mas não concluiu pergunta" (ex.: webview do LinkedIn sem microfone)
    if (url.pathname === '/api/benoit-sessao' && req.method === 'POST') {
      if (!ok || isBotUA(req)) return new Response(null, { status: 403 });
      const ip = req.headers.get('CF-Connecting-IP') || 'x', now = Date.now(), rk = 'benoit-sessao:' + ip;
      const hits = (RATE.get(rk) || []).filter((t) => now - t < 600e3);
      if (hits.length >= 60) return new Response(null, { status: 429, headers: cors });
      hits.push(now); RATE.set(rk, hits); if (RATE.size > 5000) RATE.clear();
      const body = await req.text();
      if (body.length > 1000) return new Response(null, { status: 413, headers: cors });
      const cf = req.cf || {};
      const geo = { country: cf.country || null, region: cf.region || null, city: cf.city || null, net: cf.asOrganization || null, ua: (req.headers.get('User-Agent') || '').slice(0, 300) };
      await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/benoit-sessao', { method: 'POST', body: JSON.stringify({ body, geo }) }));
      return new Response(null, { status: 204, headers: cors });
    }
    if (url.pathname === '/api/benoit') {
      if (!env.ADMIN_KEY || req.headers.get('Authorization') !== 'Bearer ' + env.ADMIN_KEY) return json({ error: 'chave inválida' }, 401, cors);
      const r = await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/benoit', { method: req.method, body: req.method === 'POST' ? await req.text() : undefined }));
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
    }
    if (url.pathname === '/api/stats') {
      if (!env.ADMIN_KEY || req.headers.get('Authorization') !== 'Bearer ' + env.ADMIN_KEY) return json({ error: 'chave inválida' }, 401, cors);
      if (req.method === 'DELETE') {   // limpar uma visita (testes): ?sid=... ou ?vid=...
        const q = new URL(req.url).searchParams, sid = q.get('sid') || '', vid = q.get('vid') || '';
        if (!sid && !vid) return json({ error: 'sid ou vid faltando' }, 400, cors);
        await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/purge?sid=' + encodeURIComponent(sid) + '&vid=' + encodeURIComponent(vid)));
        return new Response(null, { status: 204, headers: cors });
      }
      const r = await env.STATS.get(env.STATS.idFromName('visitas')).fetch(new Request('https://stats/rows' + url.search));
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
    }
    if (req.method !== 'GET') return json({ error: 'método não aceito' }, 405, cors);
    if (!ROUTES.has(url.pathname)) return json({ error: 'não encontrado' }, 404, cors);
    // os dados só saem para a maquete (evita que outro site use o Worker, principalmente o vídeo das câmeras)
    if (!ok && url.pathname !== '/api/health') return json({ error: 'origem não autorizada' }, 403);
    if (url.pathname !== '/api/health' && isBotUA(req)) return json({ error: 'robô' }, 403, cors);   // robôs não levam os dados ao vivo
    // o nome muda quando uma versão nova precisa começar num objeto novo (a conexão do AIS mantém o antigo vivo)
    const hub = env.HUB.get(env.HUB.idFromName('montreal-8'));   // v8: rota nova /api/rt-vehicles (a v7 mantém o código antigo vivo via AIS)
    const r = await hub.fetch(new Request('https://hub' + url.pathname + url.search));
    const out = new Response(r.body, r);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
};

/* ------------------------------------------------------------------ */
/* AIS: tabelas e leitura das mensagens (iguais às do server.js)          */
/* ------------------------------------------------------------------ */
const MESSAGE_TYPES = ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport'];
const NAV_STATUS = {
  0: 'Navegando a motor', 1: 'Fundeado', 2: 'Sem governo', 3: 'Manobra restrita', 4: 'Restrito pelo calado', 5: 'Atracado', 6: 'Encalhado',
  7: 'Pescando', 8: 'Navegando a vela', 11: 'Rebocando a ré', 12: 'Empurrando', 14: 'AIS-SART', 15: 'Não informado',
};
function category(type) {
  if (type == null) return 'unknown';
  if (type >= 70 && type <= 79) return 'cargo';
  if (type >= 80 && type <= 89) return 'tanker';
  if (type >= 60 && type <= 69) return 'passenger';
  if (type >= 40 && type <= 49) return 'hsc';
  if (type === 31 || type === 32 || type === 52) return 'tug';
  if (type === 50) return 'pilot';
  if (type === 51) return 'sar';
  if (type === 55) return 'law';
  if (type === 36) return 'sailing';
  if (type === 37) return 'pleasure';
  if (type === 30) return 'fishing';
  if (type === 33) return 'dredger';
  if (type === 35) return 'military';
  return 'other';
}
const CATEGORY_PT = {
  cargo: 'Cargueiro', tanker: 'Navio-tanque', passenger: 'Passageiros', hsc: 'Alta velocidade', tug: 'Rebocador', pilot: 'Lancha de prático',
  sar: 'Busca e salvamento', law: 'Polícia/fiscalização', sailing: 'Veleiro', pleasure: 'Embarcação de lazer', fishing: 'Pesqueiro',
  dredger: 'Draga', military: 'Militar', other: 'Outro', unknown: 'Tipo não informado',
};
const clean = (s) => (typeof s === 'string' ? s.replace(/@+/g, ' ').replace(/\s+/g, ' ').trim() : '') || null;
function setDims(v, d) {
  if (!d) return;
  const L = (d.A || 0) + (d.B || 0), W = (d.C || 0) + (d.D || 0);
  if (L > 0 && L < 511) { v.length = L; v.dimA = d.A || 0; v.dimB = d.B || 0; }
  if (W > 0 && W < 63) { v.width = W; v.dimC = d.C || 0; v.dimD = d.D || 0; }
}
function etaIso(e) {
  if (!e || !e.Month || !e.Day || e.Month > 12 || e.Day > 31 || e.Hour > 23 || e.Minute > 59) return null;
  const now = new Date();
  let d = new Date(Date.UTC(now.getUTCFullYear(), e.Month - 1, e.Day, e.Hour || 0, e.Minute || 0));
  if (d.getTime() < now.getTime() - 30 * 864e5) d = new Date(Date.UTC(now.getUTCFullYear() + 1, e.Month - 1, e.Day, e.Hour || 0, e.Minute || 0));
  return d.toISOString();
}
function publicVessel(v) {
  const cat = category(v.type);
  return {
    mmsi: v.mmsi, name: v.name, callsign: v.callsign, imo: v.imo, type: v.type, category: cat, typeText: CATEGORY_PT[cat],
    cls: v.cls, lat: v.lat, lon: v.lon, sog: v.sog, cog: v.cog, heading: v.heading,
    navStatus: v.navStatus, navStatusText: v.navStatus != null ? (NAV_STATUS[v.navStatus] || 'Outro') : null,
    length: v.length, width: v.width, draught: v.draught, destination: v.destination, eta: v.eta, posAt: v.posAt,
    dimA: v.dimA ?? null, dimB: v.dimB ?? null, dimC: v.dimC ?? null, dimD: v.dimD ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Aviões (ADS-B): OpenSky (com as credenciais em secret), adsb.lol e adsb.fi, juntados pelo código ICAO */
/* ------------------------------------------------------------------ */
// adsb.lol e adsb.fi costumam recusar pedidos vindos da rede do Cloudflare (429/403); a OpenSky aceita com login.
// Cada fonte tem o seu intervalo mínimo: a OpenSky dá 4.000 créditos por dia, então no máximo um pedido a cada 30 s.
const ADSB = { lat: 45.49, lon: -73.64, nm: 25, airTtl: 60e3, groundTtl: 20 * 60e3 };
const ADSB_SOURCES = [
  { name: 'api.adsb.lol', every: 8e3, url: `https://api.adsb.lol/v2/point/${ADSB.lat}/${ADSB.lon}/${ADSB.nm}` },
  { name: 'opendata.adsb.fi', every: 8e3, url: `https://opendata.adsb.fi/api/v3/lat/${ADSB.lat}/lon/${ADSB.lon}/dist/${ADSB.nm}` },
];
const OPENSKY = { name: 'opensky-network.org', every: 30e3, token: 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', states: 'https://opensky-network.org/api/states/all' };
// vetor de estado da OpenSky: [icao24, callsign, país, time_position, last_contact, lon, lat, baro_altitude(m), on_ground,
// velocity(m/s), true_track, vertical_rate(m/s), sensors, geo_altitude(m), squawk, spi, position_source, category]
const OS_CAT = ['', '', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B1', 'B2', 'B3', 'B4', '', 'B6', 'B7', 'C1', 'C2', 'C3'];
function normOpenSky(v) {
  if (!Array.isArray(v) || typeof v[0] !== 'string') return null;
  const lat = num(v[6]), lon = num(v[5]);
  if (lat == null || lon == null) return null;
  const ground = v[8] === true, m = num(v[7]) ?? num(v[13]), ms = num(v[9]), vr = num(v[11]);
  return {
    hex: v[0].toLowerCase(), callsign: typeof v[1] === 'string' ? v[1].trim() || null : null, reg: null, type: null, desc: null,
    category: num(v[17]) != null ? (OS_CAT[v[17]] || null) : null, lat, lon, alt: ground ? 0 : (m != null ? Math.round(m * 3.28084) : null), ground,
    gs: ms != null ? ms * 1.943844 : null, track: num(v[10]), vrate: vr != null ? Math.round(vr * 196.85) : null,
    squawk: typeof v[14] === 'string' ? v[14] : null, emergency: v[14] === '7700' ? 'general' : v[14] === '7600' ? 'nordo' : v[14] === '7500' ? 'unlawful' : null,
    posAt: (num(v[3]) ?? num(v[4]) ?? Date.now() / 1000) * 1000,
  };
}
function normAircraft(a, nowMs) {
  if (!a || typeof a.hex !== 'string') return null;
  const lat = num(a.lat), lon = num(a.lon);
  if (lat == null || lon == null) return null;
  const seen = num(a.seen_pos) ?? num(a.seen) ?? 0, ground = a.alt_baro === 'ground';
  return {
    hex: a.hex.toLowerCase().replace(/^~/, ''), callsign: typeof a.flight === 'string' ? a.flight.trim() || null : null,
    reg: typeof a.r === 'string' ? a.r : null, type: typeof a.t === 'string' ? a.t : null, desc: typeof a.desc === 'string' ? a.desc : null,
    category: typeof a.category === 'string' ? a.category : null, lat, lon, alt: ground ? 0 : (num(a.alt_baro) ?? num(a.alt_geom)), ground,
    gs: num(a.gs), track: num(a.track) ?? num(a.true_heading) ?? num(a.mag_heading), vrate: num(a.baro_rate) ?? num(a.geom_rate),
    squawk: typeof a.squawk === 'string' ? a.squawk : null, emergency: typeof a.emergency === 'string' && a.emergency !== 'none' ? a.emergency : null,
    posAt: nowMs - seen * 1000,
  };
}

/* ------------------------------------------------------------------ */
/* Trânsito: velocidade dos trechos da rue Notre-Dame em volta da portaria */
/* ------------------------------------------------------------------ */
// três pontos cobrem a Notre-Dame dos dois lados da portaria e o acesso pela rue Viau (a maquete usa o que está a até 1,3 km)
const TRAFFIC_POINTS = [[45.5536, -73.5318], [45.549, -73.539], [45.558, -73.526]];

/* ------------------------------------------------------------------ */
/* Alertas em volta do cais: TomTom Incidents e obras da Ville          */
/* ------------------------------------------------------------------ */
// caixa de ~2,5 km em volta do Viau (lat, lon): Notre-Dame, Souligny, a A-25 e o pé da ponte-túnel
const ALERT_BOX = { s: 45.535, w: -73.560, n: 45.568, e: -73.505 };
const inAlertBox = (pts) => pts.some(([la, lo]) => la >= ALERT_BOX.s && la <= ALERT_BOX.n && lo >= ALERT_BOX.w && lo <= ALERT_BOX.e);
// categorias da TomTom (iconCategory) → tipo usado na maquete
const TT_KIND = { 1: 'accident', 2: 'fog', 3: 'hazard', 4: 'rain', 5: 'ice', 6: 'jam', 7: 'lane', 8: 'closed', 9: 'work', 10: 'wind', 11: 'flood', 14: 'breakdown' };
const ROADWORK_URL = 'https://api.montreal.ca/api/transportation/traffic-events-api/v1/export-cifs?type=json';
function rwKind(type, desc) {
  const t = String(type || '').toUpperCase(), d = String(desc || '').toLowerCase();
  if (/ROAD_CLOSED/.test(t) || /fermeture compl|rue fermée|chaussée fermée/.test(d)) return 'closed';
  if (/LANE/.test(t) || /voie fermée|voies fermées|entrave partielle/.test(d)) return 'lane';
  if (/ACCIDENT/.test(t)) return 'accident';
  if (/HAZARD/.test(t)) return 'hazard';
  if (/EVENT/.test(t)) return 'event';
  return 'work';
}
function rwPoints(loc) {
  const v = loc && loc.polyline; let nums = [];
  if (typeof v === 'string') nums = v.trim().split(/[\s,;]+/).map(Number).filter((n) => isFinite(n));
  else if (Array.isArray(v)) nums = v.flat(2).map(Number).filter((n) => isFinite(n));
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { let a = nums[i], b = nums[i + 1]; if (a < -60 && b > 30) [a, b] = [b, a]; pts.push([a, b]); }
  return pts.filter(([la, lo]) => la > 40 && la < 65 && lo < -55 && lo > -85);
}

/* ------------------------------------------------------------------ */
/* Nível do rio: IWLS, estação Montréal Jetée no 1 (15520)              */
/* ------------------------------------------------------------------ */
const IWLS = 'https://api-iwls.dfo-mpo.gc.ca/api/v1';
const CAMS = ['Longueuil', 'IleCharron'];

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.vessels = new Map(); this.dirty = new Set();
    this.ws = null; this.connecting = null; this.upstream = 'disconnected'; this.lastMessageAt = 0; this.lastError = null; this.lastAsk = 0;
    this.memo = new Map(); this.air = new Map(); this.riverStation = null; this.airSrc = {}; this.osToken = null;
    this.bbox = (env.AIS_BBOX || '45.44,-73.66,45.70,-73.40').split(',').map(Number);
    this.ttl = (Number(env.AIS_TTL_MIN) || 30) * 60e3;
    ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec('CREATE TABLE IF NOT EXISTS vessels (mmsi INTEGER PRIMARY KEY, data TEXT NOT NULL, seen INTEGER NOT NULL)');
      sql.exec('DELETE FROM vessels WHERE seen < ?', Date.now() - 3 * 86400e3);
      for (const row of sql.exec('SELECT data FROM vessels')) { try { const v = JSON.parse(row.data); this.vessels.set(v.mmsi, v); } catch (e) { /* linha estragada: ignora */ } }
    });
  }

  async fetch(req) {
    const url = new URL(req.url);
    try {
      switch (url.pathname) {
        case '/api/vessels': return await this.vesselsNow();
        case '/api/weather': return json(await this.cached('weather', 5 * 60e3, () => this.weather()));
        case '/api/river': return json(await this.cached('river', 10 * 60e3, () => this.river()));
        case '/api/traffic': return json(await this.cached('traffic', 2 * 60e3, () => this.traffic()));
        case '/api/city-traffic': return json(await this.cached('cityTraffic', 3 * 60e3, () => this.cityTraffic()));
        case '/api/buses': return json(await this.cached('buses', 20e3, () => this.buses()));
        case '/api/stm-status': return json(await this.cached('stmStatus', 60e3, () => this.stmStatus()));
        case '/api/rt-vehicles': return json(await this.cached('chronoRt', 30e3, () => this.chronoVehicles()));
        case '/api/rem-alerts': return json(await this.cached('remAlerts', 5 * 60e3, () => this.remAlerts()));
        case '/api/rt-alerts': return json(await this.cached('chronoAlerts', 5 * 60e3, () => this.rtAlerts()));
        case '/api/roadworks': return json(await this.cached('roadworks', 5 * 60e3, () => this.roadworks()));
        case '/api/cameras': return json(await this.cached('cameras', 12 * 3600e3, () => this.cameras()));
        case '/api/camera-image': return await this.cameraImage(url);
        case '/api/la-ronde': return json(await this.cached('laRonde', 5 * 60e3, () => this.laRonde()));
        case '/api/incidents': return json(await this.cached('incidents', 4 * 60e3, () => this.incidents()));
        case '/api/aircraft': return json(await this.cached('aircraft', 8e3, () => this.aircraft()));
        case '/api/dock-camera': case '/api/dock-camera-video': return await this.camera(url);
        case '/api/health': return json({ ais: { upstream: this.upstream, lastMessageAt: this.lastMessageAt, error: this.lastError, vessels: this.vessels.size },
          cached: Object.fromEntries([...this.memo].map(([k, v]) => [k, { at: v.at, error: v.error || null }])), adsb: this.airSrc });
      }
      return json({ error: 'não encontrado' }, 404);
    } catch (e) { return json({ error: String((e && e.message) || e) }, 502); }
  }

  // guarda o resultado por `ttl`; se a fonte falhar, devolve o último que deu certo
  async cached(key, ttl, fn) {
    let c = this.memo.get(key);
    if (c && c.data && Date.now() - c.at < ttl) return c.data;
    if (!c) { c = { at: 0, data: null }; this.memo.set(key, c); }
    c.p ??= fn().then((d) => { c.data = d; c.at = Date.now(); c.error = null; }, (e) => { c.error = String(e.message || e); }).finally(() => { c.p = null; });
    await c.p;
    if (!c.data) throw new Error(c.error || 'sem dados');
    return c.data;
  }

  /* ---------------- navios ---------------- */
  async vesselsNow() {
    this.lastAsk = Date.now();
    if (!this.ws) await Promise.race([this.connectAis(), new Promise((r) => setTimeout(r, 4000))]);
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + 60e3);
    const now = Date.now();
    const list = [...this.vessels.values()].filter((v) => v.lat != null && now - (v.posAt || 0) < this.ttl).map(publicVessel);
    return json({ upstream: this.upstream, lastMessageAt: this.lastMessageAt, error: this.lastError, updatedAt: now, vessels: list,
      source: 'Open Waters AIS (openwaters.io) · aisstream.io' });
  }
  connectAis() {
    if (this.ws) return Promise.resolve();
    this.connecting ??= (async () => {
      this.upstream = 'connecting';
      try {
        // fluxo aberto (v1, sem chave): a Open Waters pede um User-Agent com o nome do app e um contato
        const resp = await fetch('https://ais.openwaters.io/v1/stream', { headers: { Upgrade: 'websocket', 'User-Agent': UA } });
        const ws = resp.webSocket;
        if (!ws) throw new Error('Open Waters HTTP ' + resp.status);
        ws.accept();
        const [a, b, c, d] = this.bbox;
        ws.send(JSON.stringify({ type: 'subscribe', bbox: [[a, b, c, d]] }));
        ws.addEventListener('message', (e) => this.onMessage(e.data));
        ws.addEventListener('close', () => this.dropAis('fechada'));
        ws.addEventListener('error', () => this.dropAis('erro na conexão'));
        this.ws = ws; this.upstream = 'connected'; this.lastError = null; this.lastMessageAt = this.lastMessageAt || Date.now();
      } catch (e) { this.upstream = 'error'; this.lastError = String(e.message || e); }
      finally { this.connecting = null; }
    })();
    return this.connecting;
  }
  dropAis(why) {
    if (this.ws) { try { this.ws.close(1000, why.slice(0, 60)); } catch (e) { /* já fechada */ } }
    this.ws = null; this.upstream = 'disconnected';
  }
  onMessage(data) {
    let m; try { m = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)); } catch (e) { return; }
    this.lastMessageAt = Date.now();
    if (m.type === 'error') { this.lastError = String(m.message || m.error || 'erro'); return; }
    if (m.type !== 'event' || !MESSAGE_TYPES.includes(m.msg_type)) return;
    this.onAis(m.msg_type, m.message || {}, m.mmsi, m.lat, m.lon, Date.parse(m.time) || Date.now());
  }
  onAis(type, body, mmsiIn, metaLat, metaLon, t) {
    const mmsi = Number(mmsiIn || body.UserID); if (!mmsi) return;
    let v = this.vessels.get(mmsi);
    if (!v) { v = { mmsi, name: null, callsign: null, imo: null, type: null, cls: null, lat: null, lon: null, sog: null, cog: null, heading: null,
      navStatus: null, length: null, width: null, draught: null, destination: null, eta: null, posAt: 0, staticAt: 0 }; this.vessels.set(mmsi, v); }
    switch (type) {
      case 'PositionReport': case 'StandardClassBPositionReport': case 'ExtendedClassBPositionReport': {
        const lat = num(body.Latitude) ?? num(metaLat), lon = num(body.Longitude) ?? num(metaLon);
        if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;
        v.lat = lat; v.lon = lon;
        v.sog = num(body.Sog) != null && body.Sog < 102.2 ? body.Sog : null;
        v.cog = num(body.Cog) != null && body.Cog < 360 ? body.Cog : null;
        v.heading = num(body.TrueHeading) != null && body.TrueHeading < 360 ? body.TrueHeading : null;
        v.cls = type === 'PositionReport' ? 'A' : 'B';
        if (type === 'PositionReport') v.navStatus = num(body.NavigationalStatus);
        if (type === 'ExtendedClassBPositionReport') { v.name = clean(body.Name) || v.name; if (body.Type) v.type = body.Type; setDims(v, body.Dimension); }
        v.posAt = t;
        break;
      }
      case 'ShipStaticData':
        v.name = clean(body.Name) || v.name; v.callsign = clean(body.CallSign) || v.callsign; v.imo = body.ImoNumber || v.imo;
        if (body.Type) v.type = body.Type;
        setDims(v, body.Dimension);
        v.draught = num(body.MaximumStaticDraught) || v.draught; v.destination = clean(body.Destination) || v.destination; v.eta = etaIso(body.Eta) || v.eta;
        v.staticAt = Date.now();
        break;
      case 'StaticDataReport':
        if (body.ReportA && body.ReportA.Valid) v.name = clean(body.ReportA.Name) || v.name;
        if (body.ReportB && body.ReportB.Valid) { if (body.ReportB.ShipType) v.type = body.ReportB.ShipType; v.callsign = clean(body.ReportB.CallSign) || v.callsign; setDims(v, body.ReportB.Dimension); }
        v.staticAt = Date.now();
        break;
      default: return;
    }
    this.dirty.add(mmsi);
  }
  flush() {
    const sql = this.ctx.storage.sql;
    for (const mmsi of this.dirty) {
      const v = this.vessels.get(mmsi); if (!v) continue;
      sql.exec('INSERT OR REPLACE INTO vessels (mmsi, data, seen) VALUES (?, ?, ?)', mmsi, JSON.stringify(v), Math.max(v.posAt || 0, v.staticAt || 0));
    }
    this.dirty.clear();
  }
  // a cada minuto: grava os navios; sem visitas há 15 min, fecha a conexão e para; parada há 10 min, reconecta
  async alarm() {
    this.flush();
    const now = Date.now();
    if (now - this.lastAsk > 15 * 60e3) { this.dropAis('sem visitas'); return; }
    if (this.ws && now - this.lastMessageAt > 10 * 60e3) this.dropAis('sem mensagens');
    if (!this.ws) await this.connectAis();
    await this.ctx.storage.setAlarm(now + 60e3);
  }

  /* ---------------- clima, rio, trânsito, aviões ---------------- */
  async weather() {
    const j = await getJSON('https://api.open-meteo.com/v1/forecast?latitude=45.5517&longitude=-73.5268&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,cloud_cover&timezone=America%2FToronto&wind_speed_unit=kmh');
    if (!j.current) throw new Error('Open-Meteo sem dados');
    return { source: 'Open-Meteo', at: Date.now(), current: j.current };
  }
  async river() {
    if (!this.riverStation) {
      const list = await getJSON(`${IWLS}/stations?code=15520`);
      if (!Array.isArray(list) || !list.length) throw new Error('estação IWLS não encontrada');
      const s = list[0]; this.riverStation = { id: s.id, code: s.code, name: s.officialName, lat: s.latitude, lon: s.longitude };
    }
    const st = this.riverStation, now = Date.now(), iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
    const [recent, month] = await Promise.all([
      getJSON(`${IWLS}/stations/${st.id}/data?time-series-code=wlo&from=${iso(now - 3 * 3600e3)}&to=${iso(now)}&resolution=FIVE_MINUTES`),
      getJSON(`${IWLS}/stations/${st.id}/data?time-series-code=wlo&from=${iso(now - 30 * 86400e3)}&to=${iso(now)}&resolution=SIXTY_MINUTES`),
    ]);
    const ok = (a) => (Array.isArray(a) ? a : []).filter((d) => d && typeof d.value === 'number' && d.qcFlagCode !== '3');
    const r = ok(recent), m = ok(month);
    if (!r.length) throw new Error('sem leitura recente do rio');
    const last = r[r.length - 1], mean = m.length ? m.reduce((s, d) => s + d.value, 0) / m.length : last.value;
    const prev = r.find((d) => Date.parse(d.eventDate) >= Date.parse(last.eventDate) - 3600e3) || r[0];
    return { source: 'IWLS · Pêches et Océans Canada', station: st, level: +last.value.toFixed(3), mean30: +mean.toFixed(3), delta: +(last.value - mean).toFixed(3),
      trend: +(last.value - prev.value).toFixed(3), at: Date.parse(last.eventDate) };
  }
  // Trânsito da cidade inteira para o diorama (montreal-live.web.app): os blocos vetoriais de fluxo da TomTom no zoom 12
  // (6 blocos cobrem a maquete), decodificados aqui como no servidor local (lib/city.js). Uma consulta a cada 3 min no
  // máximo, só enquanto alguém pede; o contador do mês fica guardado e para antes da cota grátis.
  // ---- tudo o que o servidor local entrega ao diorama, para o site publicado (mesmos formatos de server.js) ----
  // ônibus da STM: GTFS-realtime (protobuf) com a chave em secret; a mesma consulta serve todos os visitantes
  async buses() {
    const key = this.env.STM_API_KEY;
    if (!key) return { state: 'sem-chave', at: Date.now(), buses: [] };
    const res = await fetch('https://api.stm.info/pub/od/gtfs-rt/ic/v2/vehiclePositions', { headers: { apikey: key, Accept: 'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403) throw new Error('chave da STM recusada (HTTP ' + res.status + ')');
    if (!res.ok) throw new Error('STM HTTP ' + res.status);
    const feed = decodeVehiclePositions(new Uint8Array(await res.arrayBuffer())), now = Date.now();
    const buses = feed.list.filter((v) => inCity(v.lat, v.lon) && (!v.ts || now - v.ts * 1000 < 5 * 60000)).map((v) => ({
      id: v.vid || v.label || v.eid, route: v.route || null, dir: v.dir ?? null, lat: Math.round(v.lat * 1e6) / 1e6, lon: Math.round(v.lon * 1e6) / 1e6,
      brg: v.brg != null ? Math.round(v.brg) : null, spd: v.spd != null ? r1(v.spd) : null, ts: v.ts ? v.ts * 1000 : null, occ: v.occ ?? null,
    }));
    return { state: 'connected', at: feed.ts ? feed.ts * 1000 : now, buses };
  }
  // estado do serviço da STM (métro e avisos de ônibus), API i3 com a mesma chave
  async stmStatus() {
    const key = this.env.STM_API_KEY;
    if (!key) return { state: 'sem-chave', at: Date.now() };
    const res = await fetch('https://api.stm.info/pub/od/i3/v2/messages/etatservice', { headers: { apikey: key, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('STM estado HTTP ' + res.status);
    return { state: 'connected', at: Date.now(), ...parseStmStatus(await res.json()) };
  }
  // veículos exo/RTL em tempo real (Chrono SAEIV, GTFS-Realtime): a mesma chave (secret CHRONO_API_KEY) serve
  // todos os códigos; uma consulta por feed a cada 30 s no máximo, cache compartilhado entre visitantes
  async chronoVehicles() {
    const key = this.env.CHRONO_API_KEY;
    const sources = CHRONO_FEEDS.map((f) => ({ code:f.code, cls:f.cls, label:f.label, ok:false, n:0, error:key ? null : 'sem chave', at:0 }));
    if (!key) return { state:'sem-chave', at:Date.now(), vehicles:[], sources };
    const vehicles = [];
    await Promise.all(CHRONO_FEEDS.map(async (f, i) => {
      try {
        const url = 'https://' + f.host + '.chrono-saeiv.com/api/opendata/v1/' + f.code + '/vehicleposition';
        let res = await fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': key, Accept:'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
        if (res.status === 401 || res.status === 403)   // a documentação do portal também aceita ?token= (query)
          res = await fetch(url + '?token=' + encodeURIComponent(key), { headers: { Accept:'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
        if (res.status === 401 || res.status === 403) throw new Error('chave Chrono recusada (HTTP ' + res.status + ')');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const feed = decodeVehiclePositions(new Uint8Array(await res.arrayBuffer())), now = Date.now();
        const list = feed.list.filter((v) => isFinite(v.lat) && isFinite(v.lon) && (!v.ts || now - v.ts * 1000 < 15 * 60000)).map((v) => ({
          id: v.vid || v.label || v.eid || null, route: v.route || null, trip: v.trip || null, dir: v.dir ?? null,
          lat: Math.round(v.lat * 1e6) / 1e6, lon: Math.round(v.lon * 1e6) / 1e6,
          brg: v.brg != null ? Math.round(v.brg) : null, spd: v.spd != null ? r1(v.spd) : null,
          ts: v.ts ? v.ts * 1000 : (feed.ts ? feed.ts * 1000 : null), occ: v.occ ?? null, src:f.code, cls:f.cls,
        }));
        vehicles.push(...list);
        sources[i] = { ...sources[i], ok:true, n:list.length, error:null, at:now };
      } catch (e) { sources[i] = { ...sources[i], error:(e && e.message) || String(e) }; }
    }));
    return { state: sources.some((s) => s.ok) ? 'connected' : 'error', at:Date.now(), vehicles, sources };
  }
  // alertas de serviço do REM (feed público protobuf, sem chave): só contagem + timestamp por enquanto
  async remAlerts() {
    try {
      const res = await fetch(REM_ALERTS_URL, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const info = decodeFeedInfo(new Uint8Array(await res.arrayBuffer()));
      return { state:'ok', at:Date.now(), feedTs: info.ts ? info.ts * 1000 : null, entities: info.entities, error:null };
    } catch (e) { return { state:'error', at:Date.now(), feedTs:null, entities:0, error:(e && e.message) || String(e) }; }
  }
  // alertas de serviço Chrono por código (operação alert, 5 em 5 min; 404 do portal = nenhum alerta)
  async rtAlerts() {
    const key = this.env.CHRONO_API_KEY;
    const sources = CHRONO_FEEDS.map((f) => ({ code:f.code, cls:f.cls, ok:false, n:0, error:key ? null : 'sem chave', at:0 }));
    if (!key) return { state:'sem-chave', at:Date.now(), total:0, sources };
    await Promise.all(CHRONO_FEEDS.map(async (f, i) => {
      try {
        const url = 'https://' + f.host + '.chrono-saeiv.com/api/opendata/v1/' + f.code + '/alert';
        let res = await fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': key, Accept:'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
        if (res.status === 401 || res.status === 403)
          res = await fetch(url + '?token=' + encodeURIComponent(key), { headers: { Accept:'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
        if (res.status === 404) { sources[i] = { ...sources[i], ok:true, n:0, error:null, at:Date.now() }; return; }
        if (res.status === 401 || res.status === 403) throw new Error('chave Chrono recusada (HTTP ' + res.status + ')');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const info = decodeFeedInfo(new Uint8Array(await res.arrayBuffer()));
        sources[i] = { ...sources[i], ok:true, n:info.entities, error:null, at:Date.now() };
      } catch (e) { sources[i] = { ...sources[i], error:(e && e.message) || String(e) }; }
    }));
    return { state: sources.some((s) => s.ok) ? 'ok' : 'error', at:Date.now(), total: sources.reduce((n, s) => n + (s.ok ? s.n : 0), 0), sources };
  }
  // obras e interdições da Ville de Montréal (CIFS) + alertas da TomTom na cidade (gelo, acidente, via fechada…),
  // no formato de /api/roadworks do servidor; os da TomTom entram como mais um evento com a descrição dela
  async roadworks() {
    const now = Date.now(), events = [], errors = [];
    try {
      const r = await fetch('https://api.montreal.ca/api/transportation/traffic-events-api/v1/export-cifs?type=json', { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      for (const e of parseCifs(await r.json())) if (e.pts.some(([la, lo]) => inCity(la, lo)) && (e.start == null || e.start <= now + 5 * 60000) && (e.end == null || e.end >= now)) events.push(e);
    } catch (e) { errors.push('Ville de Montréal: ' + e.message); }
    const key = this.env.TOMTOM_API_KEY;
    if (key) {
      try {
        const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,roadNumbers}}}';
        const [s, w, n, e] = CITY_BBOX;
        const d = await getJSON(`https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}&bbox=${w},${s},${e},${n}&fields=${encodeURIComponent(fields)}&language=fr-FR&timeValidityFilter=present`);
        for (const it of d.incidents || []) {
          const p = it.properties || {}, g = it.geometry || {};
          const kind = TT_ALERT[p.iconCategory]; if (!kind) continue;   // engarrafamento comum fica de fora: as cores das vias já mostram
          const pts = (g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : []).filter(Array.isArray).map(([lo, la]) => [r5(la), r5(lo)]);
          if (!pts.length) continue;
          const desc = (p.events || []).map((x) => x.description).filter(Boolean).join(' · ');
          events.push({ id: 'tt' + String(p.id || events.length).slice(0, 40), type: 'TOMTOM', subtype: String(p.iconCategory), kind: kind.k,
            street: [p.roadNumbers && p.roadNumbers.join(', '), p.from].filter(Boolean).join(' · ').slice(0, 120), desc: ((kind.label ? kind.label + ' · ' : '') + desc).slice(0, 600),
            dir: 'one', lanes: null, start: Date.parse(p.startTime) || null, end: Date.parse(p.endTime) || null, updated: now, url: '', pts: pts.slice(0, 80) });
        }
      } catch (e) { errors.push('TomTom: ' + e.message); }
    }
    try { events.push(...(await q511Events(CITY_BBOX, (u) => getJSON(u), now))); } catch (e) { errors.push('Québec 511: ' + e.message); }
    if (!events.length && errors.length) throw new Error(errors.join(' · '));
    return { state: 'ok', error: errors.join(' · ') || null, at: now, total: events.length, source: 'Ville de Montréal · Québec 511' + (key ? ' · TomTom' : ''), events };
  }
  // câmeras de trânsito (Québec 511 e Ville de Montréal), só a lista; a imagem passa por /api/camera-image
  async cameras() {
    const all = [], sources = [];
    for (const [src, url] of Object.entries(CAM_URLS)) {
      try {
        const r = await fetch(url, { headers: { Accept: 'application/json, application/geo+json, */*', 'User-Agent': CAM_UA }, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const cams = parseCameras(await r.json(), src).filter((c) => c.lat >= 45.30 && c.lat <= 45.72 && c.lon >= -74.05 && c.lon <= -73.35);
        all.push(...cams); sources.push({ src, label: CAM_SOURCES[src], count: cams.length, error: null });
      } catch (e) { sources.push({ src, label: CAM_SOURCES[src], count: 0, error: e.name === 'TimeoutError' ? 'sem resposta' : e.message }); }
    }
    this.camById = new Map(all.map((c) => [c.id, c]));
    if (!all.length) throw new Error(sources.map((s) => s.label + ': ' + (s.error || 'nenhuma câmera')).join(' · '));
    return { state: 'ok', error: null, updatedAt: Date.now(), sources,
      cameras: all.map((c) => ({ id: c.id, src: c.src, name: c.name, lat: c.lat, lon: c.lon, dir: c.dir, dirText: c.dirText, road: c.road, views: c.views.map((v) => v.label), stream: (c.views.find((v) => v.video) || {}).url || null, page: c.page })) };
  }
  // imagem de uma câmera: só endereços que vieram das listas, nunca um endereço mandado pelo navegador; cache de 30 s
  async cameraImage(url) {
    if (!this.camById) await this.cached('cameras', 12 * 3600e3, () => this.cameras()).catch(() => null);
    const cam = this.camById && this.camById.get(url.searchParams.get('id') || '');
    if (!cam) return json({ error: 'câmera desconhecida' }, 404);
    const view = cam.views[Math.max(0, Math.min(cam.views.length - 1, Number(url.searchParams.get('v')) || 0))];
    if (!view) return json({ error: 'esta câmera não tem imagem fixa' }, 404);
    this.camImgs ??= new Map();
    const k = cam.id + '|' + view.url, hit = this.camImgs.get(k);
    if (hit && Date.now() - hit.at < 30e3) return new Response(hit.buf, { headers: { 'Content-Type': hit.type, 'Cache-Control': 'no-store', 'X-Captured-At': String(hit.at) } });
    const r = await fetch(view.url, { headers: { Accept: 'image/*', 'User-Agent': CAM_UA }, redirect: 'follow', signal: AbortSignal.timeout(12000) }).catch((e) => ({ ok: false, status: e.name === 'TimeoutError' ? 504 : 502 }));
    if (!r.ok) return json({ error: 'a fonte respondeu HTTP ' + r.status }, 502);
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > 4 * 1048576) return json({ error: 'imagem grande demais' }, 502);
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    const magic = buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf[0] === 0x47 && buf[1] === 0x49 ? 'image/gif' : null;
    if (!magic && !/^image\//.test(type)) return json({ error: 'a fonte não devolveu uma imagem' }, 502);
    const at = Date.now();
    this.camImgs.set(k, { at, buf, type: magic || type });
    if (this.camImgs.size > 200) this.camImgs.delete(this.camImgs.keys().next().value);
    return new Response(buf, { headers: { 'Content-Type': magic || type, 'Cache-Control': 'no-store', 'X-Captured-At': String(at) } });
  }
  // La Ronde: tempos de espera (ThemeParks.wiki; Queue-Times de reserva), sem chave
  async laRonde() {
    let rides = [], source = null, err = null;
    try { rides = parseThemeParks(await getJSON('https://api.themeparks.wiki/v1/entity/d2bef7bc-f9fc-4272-a6f1-2539d7413911/live')); source = 'themeparks'; } catch (e) { err = e; }
    if (!rides.length) { try { const r = parseQueueTimes(await getJSON('https://queue-times.com/parks/48/queue_times.json')); if (r.length) { rides = r; source = 'queue-times'; err = null; } } catch (e) { err = err || e; } }
    if (!rides.length && err) throw err;
    return { type: 'parkWaits', state: rides.length ? 'connected' : 'closed', source, at: Date.now(), rides };
  }

  async cityTraffic() {
    const key = this.env.TOMTOM_API_KEY;
    if (!key) return { state: 'sem-chave', source: null, at: Date.now(), segs: [] };
    const month = new Date().toISOString().slice(0, 7), budget = Number(this.env.TOMTOM_CITY_BUDGET) || 100000;
    const use = (await this.ctx.storage.get('ttUse')) || { month, used: 0 };
    if (use.month !== month) { use.month = month; use.used = 0; }
    this.ttZoom ??= 12;
    let tiles = tilesFor(CITY_BBOX, this.ttZoom);
    if (use.used + tiles.length > budget) throw new Error(`cota do mês usada (${use.used} de ${budget} blocos)`);
    const segs = [], stats = {};
    for (const t of tiles) { const b = await this.ttTile(t, key); use.used++; if (b && b.length) segs.push(...normTomtom(b, t, 4, stats)); }
    // no zoom 12 a TomTom pode trazer só as vias rápidas; sem avenidas, passa para o 13 nas próximas consultas
    const urban = (stats.primary || 0) + (stats.secondary || 0) + (stats.tertiary || 0);
    if (this.ttZoom === 12 && urban < 30) this.ttZoom = 13;
    await this.ctx.storage.put('ttUse', use);
    return { state: 'ok', source: 'TomTom', at: Date.now(), zoom: tiles[0].z, used: use.used, segs };
  }
  async ttTile(t, key) {
    this.ttApi ??= 'orbis';
    const fill = (tpl) => tpl.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
    const headers = { Accept: 'application/vnd.mapbox-vector-tile', 'User-Agent': UA };
    let u;
    if (this.ttApi === 'orbis') {
      u = new URL(fill('https://api.tomtom.com/maps/orbis/traffic/flow/vector/tile/{z}/{x}/{y}'));
      u.searchParams.set('apiVersion', '2'); u.searchParams.set('key', key);
      u.searchParams.set('attributes', 'tags(road_category,relative_speed,absolute_speed,road_closure),roadCategories(motorway,trunk,primary,secondary,tertiary)');
      Object.assign(headers, { 'TomTom-Api-Key': key, 'TomTom-Api-Version': '2' });
    } else {
      u = new URL(fill('https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf'));
      u.searchParams.set('key', key); u.searchParams.set('roadTypes', '[0,1,2,3,4,5]'); u.searchParams.set('tags', '[road_type,traffic_level,road_closure,road_category]');
    }
    const res = await fetch(u, { headers, signal: AbortSignal.timeout(20000) });
    // a chave pode não ter o produto Orbis: passa para a Traffic API clássica (v4)
    if ((res.status === 403 || res.status === 404) && this.ttApi === 'orbis') { this.ttApi = 'v4'; return this.ttTile(t, key); }
    if (res.status === 204) return new Uint8Array(0);
    if (!res.ok) throw new Error('TomTom HTTP ' + res.status);   // sem a URL: ela leva a chave
    return new Uint8Array(await res.arrayBuffer());
  }

  async traffic() {
    const key = this.env.TOMTOM_API_KEY;
    if (!key) return { state: 'sem-chave', source: null, lastAt: Date.now(), segments: [] };
    const res = await Promise.allSettled(TRAFFIC_POINTS.map(([la, lo]) => getJSON(`https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${la},${lo}&unit=KMPH&key=${encodeURIComponent(key)}`)));
    const segments = [], seen = new Set();
    for (const r of res) {
      const f = r.status === 'fulfilled' && r.value && r.value.flowSegmentData; if (!f) continue;
      const pts = ((f.coordinates && f.coordinates.coordinate) || []).map((c) => [c.latitude, c.longitude]);
      const id = pts.length ? pts[0].join() + '|' + pts[pts.length - 1].join() : String(segments.length);
      if (seen.has(id)) continue; seen.add(id);
      segments.push({ fc: Number(String(f.frc || '').replace('FRC', '')) || null, sp: num(f.currentSpeed), ff: num(f.freeFlowSpeed), jf: null, cl: !!f.roadClosure, pts });
    }
    if (!segments.length) throw new Error('TomTom sem resposta');
    return { state: 'ok', source: 'TomTom', lastAt: Date.now(), segments };
  }
  // alertas perto do cais: acidentes, congestionamentos, vias e faixas fechadas, obras (TomTom + Ville de Montréal)
  async incidents() {
    const key = this.env.TOMTOM_API_KEY, out = [], errors = [];
    if (key) {
      try {
        const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,length,delay,roadNumbers,lastReportTime}}}';
        const u = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}&bbox=${ALERT_BOX.w},${ALERT_BOX.s},${ALERT_BOX.e},${ALERT_BOX.n}&fields=${encodeURIComponent(fields)}&language=fr-FR&timeValidityFilter=present`;
        const d = await getJSON(u);
        for (const it of d.incidents || []) {
          const p = it.properties || {}, g = it.geometry || {};
          const c = g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : [];
          const pts = (c || []).filter((x) => Array.isArray(x)).map(([lo, la]) => [la, lo]);
          if (!pts.length) continue;
          out.push({ id: 'tt' + String(p.id || out.length).slice(0, 40), src: 'TomTom', kind: TT_KIND[p.iconCategory] || 'hazard', mag: num(p.magnitudeOfDelay),
            desc: ((p.events || []).map((e) => e.description).filter(Boolean).join(' · ') || '').slice(0, 300),
            from: p.from || null, to: p.to || null, road: (p.roadNumbers || []).join(', ') || null, delay: num(p.delay), length: num(p.length),
            start: Date.parse(p.startTime) || null, end: Date.parse(p.endTime) || null, reported: Date.parse(p.lastReportTime) || null, pts: pts.slice(0, 60) });
        }
      } catch (e) { errors.push('TomTom: ' + e.message); }
    }
    // obras e interdições da Ville (o feed é da cidade inteira: fica só o que está valendo agora na caixa do cais)
    const rw = await this.cached('roadworks', 10 * 60e3, async () => {
      const r = await fetch(ROADWORK_URL, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(), now = Date.now(), list = [];
      const items = Array.isArray(j) ? j : (j.incidents || j.incident || j.events || []);
      for (const it of items) {
        const loc = it.location || {}, pts = rwPoints(loc); if (!pts.length || !inAlertBox(pts)) continue;
        const start = Date.parse(it.starttime) || null, end = Date.parse(it.endtime) || null;
        if ((start && start > now + 5 * 60e3) || (end && end < now)) continue;
        const desc = String(it.description || '').slice(0, 300);
        list.push({ id: 'vm' + String(it.id || list.length).slice(0, 40), src: 'Ville de Montréal', kind: rwKind(it.type, desc), mag: null, desc,
          from: loc.street || null, to: null, road: loc.street || null, delay: null, length: null, start, end, reported: Date.parse(it.updatetime) || null,
          dir: /ONE/i.test(String(loc.direction || '')) ? 'one' : 'both', pts: pts.slice(0, 60) });
      }
      return list;
    }).catch((e) => { errors.push('Ville: ' + e.message); return []; });
    if (!key && !rw.length && errors.length) throw new Error(errors.join('; '));
    return { state: 'ok', at: Date.now(), sources: [key ? 'TomTom' : null, 'Ville de Montréal'].filter(Boolean), errors, incidents: [...out, ...rw] };
  }
  async openSky() {
    const id = this.env.OPENSKY_CLIENT_ID, secret = this.env.OPENSKY_CLIENT_SECRET;
    if (!id || !secret) throw new Error('sem credenciais');
    if (!this.osToken || Date.now() > this.osToken.exp - 60e3) {
      const r = await fetch(OPENSKY.token, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('token HTTP ' + r.status);
      const j = await r.json(); this.osToken = { v: j.access_token, exp: Date.now() + (Number(j.expires_in) || 1800) * 1000 };
    }
    const dLat = ADSB.nm / 60, dLon = dLat / Math.cos(ADSB.lat * Math.PI / 180);
    const q = `?lamin=${(ADSB.lat - dLat).toFixed(3)}&lomin=${(ADSB.lon - dLon).toFixed(3)}&lamax=${(ADSB.lat + dLat).toFixed(3)}&lomax=${(ADSB.lon + dLon).toFixed(3)}&extended=1`;
    let d;
    try { d = await getJSON(OPENSKY.states + q, { Authorization: 'Bearer ' + this.osToken.v }); }
    catch (e) { if (/HTTP 401/.test(e.message)) this.osToken = null; throw e; }
    return (d && Array.isArray(d.states) ? d.states : []).map(normOpenSky).filter(Boolean);
  }
  async readsb(src) {
    const d = await getJSON(src.url), arr = Array.isArray(d.ac) ? d.ac : Array.isArray(d.aircraft) ? d.aircraft : null;
    if (!arr) throw new Error('resposta sem a lista');
    const nowMs = num(d.now) && Math.abs(d.now - Date.now()) < 120e3 ? d.now : Date.now();
    return arr.map((x) => normAircraft(x, nowMs)).filter(Boolean);
  }
  async aircraft() {
    const now = Date.now(), ok = [];
    const srcs = [...ADSB_SOURCES.map((s) => ({ ...s, run: () => this.readsb(s) })), { ...OPENSKY, run: () => this.openSky() }];
    // cada fonte respeita o próprio intervalo; uma fonte que falhou espera mais (até 5 min) antes de tentar de novo
    const due = srcs.filter((s) => { const st = this.airSrc[s.name]; return !st || now - st.at >= (st.error ? Math.min(300e3, s.every * 2 ** Math.min(5, st.fails)) : s.every); });
    const res = await Promise.allSettled(due.map((s) => s.run()));
    res.forEach((r, i) => {
      const s = due[i], st = this.airSrc[s.name] ||= { at: 0, error: null, fails: 0, n: 0 };
      st.at = now;
      if (r.status !== 'fulfilled') { st.error = String((r.reason && r.reason.message) || r.reason); st.fails++; return; }
      st.error = null; st.fails = 0; st.n = r.value.length;
      for (const a of r.value) {
        const old = this.air.get(a.hex);
        if (old && old.posAt > a.posAt + 500) { for (const k of ['callsign', 'reg', 'type', 'desc', 'category', 'squawk']) if (!old[k] && a[k]) old[k] = a[k]; continue; }
        if (old) for (const k of ['callsign', 'reg', 'type', 'desc', 'category']) if (!a[k] && old[k]) a[k] = old[k];
        a.stillSince = a.ground && (a.gs == null || a.gs < 3) ? (old && old.stillSince) || a.posAt : 0;
        this.air.set(a.hex, a);
      }
    });
    for (const [name, st] of Object.entries(this.airSrc)) if (!st.error && now - st.at < 120e3) ok.push(name);
    // sem nenhuma fonte agora: devolve o que ainda vale da última leitura (lista vazia com o tempo), sem erro
    const list = [];
    for (const [hex, a] of this.air) {
      const age = now - a.posAt, ttl = a.ground && a.stillSince ? ADSB.groundTtl : a.ground ? 3 * ADSB.airTtl : ADSB.airTtl;
      if (age > ttl) { this.air.delete(hex); continue; }
      const { stillSince, ...pub } = a; pub.seen = Math.round(age / 1000); list.push(pub);
    }
    return { state: ok.length ? 'connected' : 'sem-fonte', source: ok.join(' + ') || null, updatedAt: now, aircraft: list,
      ...(ok.length ? {} : { errors: Object.fromEntries(Object.entries(this.airSrc).map(([k, v]) => [k, v.error])) }) };
  }

  /* ---------------- câmeras da Garde côtière ---------------- */
  async camera(url) {
    const video = url.pathname.endsWith('video'), cam = url.searchParams.get('cam') || 'Longueuil';
    if (!CAMS.includes(cam)) return json({ error: 'câmera desconhecida' }, 404);
    const file = cam + (video ? '.mp4' : '.jpg');
    const c = await this.cached('cam:' + file, 5 * 60e3, async () => {
      const r = await fetch(`https://e-nav.ccg-gcc.gc.ca/nvss-svsn/sequences/${file}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('câmera HTTP ' + r.status);
      return { buf: await r.arrayBuffer(), modified: Date.parse(r.headers.get('last-modified') || '') || Date.now() };
    });
    // cópia por resposta: o mesmo vídeo atende vários visitantes durante os 5 min
    return new Response(c.buf.slice(0), { headers: { 'Content-Type': video ? 'video/mp4' : 'image/jpeg', 'Cache-Control': 'max-age=60', 'X-Captured-At': String(c.modified) } });
  }
}

/* ------------------------------------------------------------------ */
/* Visitas (painel de acessos)                                           */
/* ------------------------------------------------------------------ */
// Uma linha por abertura da maquete. Sem IP: só o que a Cloudflare já sabe da região (país, região, cidade e o centro
// aproximado da cidade), o tipo de aparelho e navegador, de onde a pessoa veio (site ou ?src= do link) e o tempo na
// página. O "vid" é um número aleatório guardado no navegador, só para contar pessoas diferentes. "net" é a rede de
// onde veio o acesso (operadora ou empresa, como a Cloudflare informa), nunca o IP. Guarda 400 dias.
function device(ua) {
  const mob = /Mobi|Android|iPhone|iPod/i.test(ua), tab = /iPad|Tablet/i.test(ua);
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Outro';
  const br = /LinkedInApp/i.test(ua) ? 'LinkedIn (app)' : /FBAN|FBAV|Instagram/i.test(ua) ? 'Facebook/Instagram (app)' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Outro';
  return { kind: tab ? 'tablet' : mob ? 'celular' : 'computador', os, br };
}
const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);

export class Stats extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS hits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, vid TEXT, sid TEXT, me INTEGER DEFAULT 0,
      country TEXT, region TEXT, city TEXT, lat REAL, lon REAL, src TEXT, ref TEXT, kind TEXT, os TEXT, br TEXT, lang TEXT, w INTEGER, h INTEGER, dur INTEGER DEFAULT 0)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS hits_ts ON hits(ts)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS hits_sid ON hits(sid)');
    try { this.sql.exec('ALTER TABLE hits ADD COLUMN net TEXT'); } catch (e) { /* coluna já existe */ }
    try { this.sql.exec('ALTER TABLE hits ADD COLUMN site TEXT'); } catch (e) { /* coluna já existe: visitas antigas ficam sem o site */ }
    try { this.sql.exec('ALTER TABLE hits ADD COLUMN ua TEXT'); } catch (e) { /* coluna já existe: a identificação do navegador mostra o nome dos robôs no painel */ }
    // downloads do CV na página /about/ (quem baixou o CV em francês ou em inglês)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cv (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, vid TEXT, sid TEXT, me INTEGER DEFAULT 0,
      ev TEXT NOT NULL, lang TEXT, country TEXT, region TEXT, city TEXT, net TEXT, src TEXT, ref TEXT, kind TEXT, br TEXT)`);
    // mensagens deixadas no balão do app
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, name TEXT, contact TEXT, msg TEXT NOT NULL,
      lang TEXT, vid TEXT, country TEXT, region TEXT, city TEXT, net TEXT, read INTEGER DEFAULT 0)`);
    // perguntas feitas ao Benoît no diorama (voz): monitoramento na página /painel/
    this.sql.exec(`CREATE TABLE IF NOT EXISTS benoit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, canal TEXT, q TEXT NOT NULL, sujet TEXT, refuse INTEGER DEFAULT 0, rep TEXT, lang TEXT, country TEXT, region TEXT, city TEXT, net TEXT)`);
    try { this.sql.exec('ALTER TABLE benoit ADD COLUMN me INTEGER DEFAULT 0'); } catch (e) { /* coluna já existe: conversas do dono ficam marcadas e saem do painel */ }
    // aberturas/falhas do Benoît: quem abriu a voz mas não concluiu pergunta (conta separada das perguntas)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS benoit_sessao (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ev TEXT NOT NULL, me INTEGER DEFAULT 0, vid TEXT,
      lang TEXT, country TEXT, region TEXT, city TEXT, net TEXT, kind TEXT, br TEXT)`);
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/hit') {
      const { body, geo } = await req.json();
      let b; try { b = JSON.parse(body); } catch (e) { return new Response(null, { status: 400 }); }
      const sid = clip(b.sid, 40);
      if (!sid) return new Response(null, { status: 400 });
      if (b.t === 'end') {
        const d = Math.max(0, Math.min(6 * 3600, Math.round(+b.dur || 0)));
        this.sql.exec('UPDATE hits SET dur = MAX(dur, ?) WHERE sid = ?', d, sid);
        return new Response(null, { status: 204 });
      }
      const dv = device(geo.ua || '');
      this.sql.exec(`INSERT INTO hits (ts, vid, sid, me, country, region, city, lat, lon, net, src, ref, kind, os, br, lang, w, h, site, ua)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, Date.now(), clip(b.vid, 40), sid, b.me ? 1 : 0, geo.country, geo.region, geo.city, geo.lat, geo.lon, clip(geo.net, 80),
        clip(b.src, 40), clip(b.ref, 80), dv.kind, dv.os, dv.br, clip(b.lang, 12), num(b.w) && Math.round(b.w), num(b.h) && Math.round(b.h),
        clip(b.site, 20) || (clip(b.src, 40) === 'diorama' ? 'diorama' : null), clip(geo.ua, 300));
      if (Math.random() < 0.02) this.sql.exec('DELETE FROM hits WHERE ts < ?', Date.now() - 400 * 864e5);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/cv') {
      const { body, geo } = await req.json();
      let b; try { b = JSON.parse(body); } catch (e) { return new Response(null, { status: 400 }); }
      const ev = b.ev === 'cv-en' ? 'cv-en' : 'cv-fr';
      const dv = device(geo.ua || '');
      this.sql.exec(`INSERT INTO cv (ts, vid, sid, me, ev, lang, country, region, city, net, src, ref, kind, br)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, Date.now(), clip(b.vid, 40), clip(b.sid, 40), b.me ? 1 : 0, ev, clip(b.lang, 12),
        geo.country, geo.region, geo.city, clip(geo.net, 80), clip(b.src, 40), clip(b.ref, 80), dv.kind, dv.br);
      if (Math.random() < 0.02) this.sql.exec('DELETE FROM cv WHERE ts < ?', Date.now() - 400 * 864e5);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/msg') {
      const { body, geo } = await req.json();
      let b; try { b = JSON.parse(body); } catch (e) { return json({ error: 'formato' }, 400); }
      if (b.hp) return json({ ok: true });                                   // campo-isca preenchido: robô, ignora em silêncio
      const msg = typeof b.msg === 'string' ? b.msg.trim() : '';
      if (msg.length < 2 || msg.length > 2000) return json({ error: 'mensagem vazia ou longa demais' }, 400);
      this.sql.exec(`INSERT INTO msgs (ts, name, contact, msg, lang, vid, country, region, city, net) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        Date.now(), clip((b.name || '').trim(), 80) || null, clip((b.contact || '').trim(), 160) || null, msg, clip(b.lang, 12), clip(b.vid, 40),
        geo.country, geo.region, geo.city, clip(geo.net, 80));
      return json({ ok: true });
    }
    if (url.pathname === '/msgs') {
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch (e) { return json({ error: 'formato' }, 400); }
        const id = Math.floor(+b.id);
        if (b.action === 'read' || b.action === 'unread') this.sql.exec('UPDATE msgs SET read = ? WHERE id = ?', b.action === 'read' ? 1 : 0, id);
        else if (b.action === 'delete') this.sql.exec('DELETE FROM msgs WHERE id = ?', id);
        else return json({ error: 'ação' }, 400);
      }
      const rows = this.sql.exec('SELECT * FROM msgs ORDER BY ts DESC LIMIT 300').toArray();
      return json({ rows, unread: rows.filter((r) => !r.read).length });
    }
    if (url.pathname === '/benoit-q') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'formato' }, 400); }
      const q = typeof b.q === 'string' ? b.q.trim() : '';
      if (q.length < 1 || q.length > 500) return json({ error: 'pergunta vazia ou longa demais' }, 400);
      this.sql.exec('INSERT INTO benoit (ts, canal, q, sujet, refuse, rep, lang, country, region, city, net, me) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        Date.now(), clip(b.canal, 10) || 'voix', q, clip(b.sujet, 80), b.refuse ? 1 : 0, clip(b.rep, 1200), clip(b.lang, 12),
        (b.geo && b.geo.country) || null, (b.geo && b.geo.region) || null, (b.geo && b.geo.city) || null, clip(b.geo && b.geo.net, 80), b.me ? 1 : 0);
      if (Math.random() < 0.02) this.sql.exec('DELETE FROM benoit WHERE ts < ?', Date.now() - 400 * 864e5);
      return json({ ok: true });
    }
    if (url.pathname === '/benoit-sessao') {
      const { body, geo } = await req.json();
      let b; try { b = JSON.parse(body); } catch (e) { return new Response(null, { status: 400 }); }
      const ev = ['abriu', 'sem-pergunta', 'erro'].includes(b.ev) ? b.ev : 'abriu';
      const dv = device(geo.ua || '');
      this.sql.exec(`INSERT INTO benoit_sessao (ts, ev, me, vid, lang, country, region, city, net, kind, br)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, Date.now(), ev, b.me ? 1 : 0, clip(b.vid, 40), clip(b.lang, 12),
        geo.country, geo.region, geo.city, clip(geo.net, 80), dv.kind, dv.br);
      if (Math.random() < 0.02) this.sql.exec('DELETE FROM benoit_sessao WHERE ts < ?', Date.now() - 400 * 864e5);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/benoit') {
      if (req.method === 'POST') {
        let b; try { b = await req.json(); } catch (e) { return json({ error: 'formato' }, 400); }
        const id = Math.floor(+b.id);
        if (b.action === 'delete') this.sql.exec('DELETE FROM benoit WHERE id = ?', id);
        else return json({ error: 'ação' }, 400);
      }
      const days = Math.max(1, Math.min(400, +url.searchParams.get('days') || 400));
      const cut = Date.now() - days * 864e5;
      const rows = this.sql.exec('SELECT * FROM benoit WHERE ts >= ? ORDER BY ts DESC LIMIT 300', cut).toArray();
      const tot = this.sql.exec("SELECT COUNT(*) AS n, SUM(canal = 'voix') AS v, SUM(refuse) AS r, MAX(ts) AS last FROM benoit WHERE ts >= ?", cut).toArray()[0] || {};
      const sessions = this.sql.exec('SELECT ts, ev, me, vid, lang, country, region, city, net, kind, br FROM benoit_sessao WHERE ts >= ? ORDER BY ts DESC LIMIT 500', cut).toArray();
      return json({ rows, stats: { total: tot.n || 0, voix: tot.v || 0, refuse: tot.r || 0, last: tot.last || null }, sessions });
    }
    if (url.pathname === '/rows') {
      const days = Math.max(1, Math.min(400, +url.searchParams.get('days') || 30));
      const cut = Date.now() - days * 864e5;
      const rows = this.sql.exec(`SELECT ts, vid, me, country, region, city, lat, lon, net, src, ref, kind, os, br, lang, w, h, dur, site, ua FROM hits
        WHERE ts >= ? ORDER BY ts DESC LIMIT 20000`, cut).toArray();
      const events = this.sql.exec(`SELECT ts, vid, me, ev, lang, country, region, city, net, src, ref, kind, br FROM cv
        WHERE ts >= ? ORDER BY ts DESC LIMIT 5000`, cut).toArray();
      return json({ days, now: Date.now(), rows, events });
    }
    if (url.pathname === '/purge') {   // apaga as visitas de um navegador (sid) ou de um número de teste (vid), usado só para limpar testes
      const sid = url.searchParams.get('sid') || '', vid = url.searchParams.get('vid') || '';
      if (sid) { this.sql.exec('DELETE FROM hits WHERE sid = ?', sid); this.sql.exec('DELETE FROM cv WHERE sid = ?', sid); }
      if (vid) { this.sql.exec('DELETE FROM hits WHERE vid = ?', vid); this.sql.exec('DELETE FROM cv WHERE vid = ?', vid); this.sql.exec('DELETE FROM benoit_sessao WHERE vid = ?', vid); }
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  }
}
