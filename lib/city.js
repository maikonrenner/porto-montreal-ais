'use strict';
/*
 * Trânsito e ônibus em tempo real para o diorama.
 *
 * Trânsito (velocidade por trecho de via): não existe dado público com a posição de cada carro.
 * O que existe é a velocidade atual e a velocidade de fluxo livre de cada trecho, medidas por
 * GPS de celulares e frotas. O diorama usa isso para a velocidade e a quantidade de carros em
 * cada avenida e para pintar as vias de verde, laranja e vermelho.
 *   - TRAFFIC_PROVIDER=tomtom (escolhido sozinho quando há TOMTOM_API_KEY): TomTom Traffic,
 *     Vector Flow Tiles (Orbis v2). A conta grátis não pede cartão. O servidor conta cada tile
 *     pedido, guarda o total do mês em data/tomtom-usage.json e espaça as consultas para
 *     nunca passar de TOMTOM_MONTHLY_BUDGET (padrão 150 mil, abaixo da cota grátis).
 *   - TRAFFIC_PROVIDER=here: HERE Traffic API v7 (https://data.traffic.hereapi.com/v7/flow),
 *     chave em HERE_API_KEY. Atenção: a HERE pede forma de pagamento no cadastro.
 *   - TRAFFIC_PROVIDER=geojson: qualquer URL que devolva GeoJSON de LineStrings com as
 *     propriedades speed e freeFlow (ou jamFactor 0–10). Serve para uma fonte própria.
 * As consultas param sozinhas quando ninguém está com o diorama aberto (TRAFFIC_ALWAYS=1 desliga isso).
 *
 * Ônibus: posições GPS da STM no formato GTFS-realtime (protobuf), chave em STM_API_KEY
 * (portail des développeurs da STM, dados abertos CC BY 4.0). O protobuf é lido aqui mesmo.
 */
const fs = require('fs');
const path = require('path');

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const r1 = (v) => Math.round(v * 10) / 10;
const yes = (v) => /^(1|true|yes|sim)$/i.test((v || '').trim());

const TOMTOM_TILE_URL = 'https://api.tomtom.com/maps/orbis/traffic/flow/vector/tile/{z}/{x}/{y}';
// reserva: Traffic API clássica (v4), usada se a chave não tiver o produto Orbis
const TOMTOM_V4_URL = 'https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf';
const HERE_URL = 'https://data.traffic.hereapi.com/v7/flow';

function config(env) {
  // padrão: a área da maquete (Verdun/Côte-Saint-Luc até Montréal-Est)
  const bbox = (env.TRAFFIC_BBOX || '45.465,-73.64,45.61,-73.48').split(',').map(Number);
  const tomKey = (env.TOMTOM_API_KEY || '').trim(), hereKey = (env.HERE_API_KEY || '').trim();
  let provider = (env.TRAFFIC_PROVIDER || 'auto').trim().toLowerCase();
  if (provider === 'auto') provider = tomKey ? 'tomtom' : hereKey ? 'here' : env.TRAFFIC_URL ? 'geojson' : 'none';
  const z = Number(env.TOMTOM_ZOOM);
  return {
    bbox,
    traffic: {
      provider,
      key: provider === 'tomtom' ? tomKey : provider === 'here' ? hereKey : '',
      url: env.TRAFFIC_URL || (provider === 'tomtom' ? TOMTOM_TILE_URL : provider === 'here' ? HERE_URL : ''),
      v4url: env.TOMTOM_V4_URL || TOMTOM_V4_URL,
      pollMs: Math.max(30, Number(env.TRAFFIC_POLL_S) || 120) * 1000,
      maxFc: Number(env.TRAFFIC_MAX_FC) || 4,
      zoom: z >= 10 && z <= 15 ? Math.round(z) : 'auto',
      budget: Math.max(100, Number(env.TOMTOM_MONTHLY_BUDGET) || 150000),
      always: yes(env.TRAFFIC_ALWAYS),
      disabled: yes(env.TRAFFIC_DISABLED),
    },
    bus: {
      key: (env.STM_API_KEY || '').trim(),
      url: env.STM_GTFSRT_URL || 'https://api.stm.info/pub/od/gtfs-rt/ic/v2/vehiclePositions',
      header: env.STM_API_HEADER || 'apikey',            // a documentação da STM pede o cabeçalho "apikey"
      pollMs: Math.max(10, Number(env.BUS_POLL_S) || 20) * 1000,
      disabled: yes(env.BUS_DISABLED),
    },
    // estado do serviço (métro e avisos de ônibus), API i3 da STM, mesma chave
    stat: {
      url: env.STM_STATUS_URL || 'https://api.stm.info/pub/od/i3/v2/messages/etatservice',
      pollMs: Math.max(30, Number(env.STM_STATUS_POLL_S) || 60) * 1000,
      disabled: yes(env.STM_STATUS_DISABLED),
    },
    usageFile: env.TOMTOM_USAGE_FILE || path.join(__dirname, '..', 'data', 'tomtom-usage.json'),
  };
}

/* ---------------- estado do serviço da STM (i3): tolera variações no formato ---------------- */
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

/* ---------------- protobuf mínimo ---------------- */
function readVarint(b, p) {
  let x = 0, s = 0, c;
  do { if (p >= b.length) throw new Error('protobuf truncado'); c = b[p++]; x += (c & 0x7f) * Math.pow(2, s); s += 7; } while (c & 0x80);
  return [x, p];
}
function fields(b, start, end, cb) {
  let p = start;
  while (p < end) {
    let key; [key, p] = readVarint(b, p);
    const f = Math.floor(key / 8), w = key & 7;
    if (w === 0) { let v; [v, p] = readVarint(b, p); cb(f, w, v); }
    else if (w === 1) { cb(f, w, b.readDoubleLE(p)); p += 8; }
    else if (w === 2) { let len; [len, p] = readVarint(b, p); cb(f, w, [p, p + len]); p += len; }
    else if (w === 5) { cb(f, w, b.readFloatLE(p)); p += 4; }
    else throw new Error('tipo de campo protobuf ' + w);
  }
}
const str = (b, r) => b.toString('utf8', r[0], r[1]);
function packed(b, r) { const out = []; let p = r[0], v; while (p < r[1]) { [v, p] = readVarint(b, p); out.push(v); } return out; }

// GTFS-realtime: FeedMessage{1 header{3 timestamp}, 2 entity{1 id, 4 vehicle{1 trip{1 trip_id, 5 route_id, 6 direction_id},
//   2 position{1 lat, 2 lon, 3 bearing, 5 speed}, 4 current_status, 5 timestamp, 8 vehicle{1 id, 2 label}, 9 occupancy_status}}}
function decodeVehiclePositions(b) {
  let ts = 0; const list = [];
  fields(b, 0, b.length, (f, w, v) => {
    if (f === 1 && w === 2) fields(b, v[0], v[1], (g, w2, x) => { if (g === 3 && w2 === 0) ts = x; });
    if (f !== 2 || w !== 2) return;
    const e = {};
    fields(b, v[0], v[1], (g, w2, x) => {
      if (g === 1 && w2 === 2) e.eid = str(b, x);
      if (g !== 4 || w2 !== 2) return;
      fields(b, x[0], x[1], (h, w3, y) => {
        if (h === 1 && w3 === 2) fields(b, y[0], y[1], (k, w4, z) => { if (k === 1 && w4 === 2) e.trip = str(b, z); if (k === 5 && w4 === 2) e.route = str(b, z); if (k === 6 && w4 === 0) e.dir = z; });
        else if (h === 2 && w3 === 2) fields(b, y[0], y[1], (k, w4, z) => { if (k === 1) e.lat = z; else if (k === 2) e.lon = z; else if (k === 3) e.brg = z; else if (k === 5) e.spd = z; });
        else if (h === 4 && w3 === 0) e.status = y;
        else if (h === 5 && w3 === 0) e.ts = y;
        else if (h === 8 && w3 === 2) fields(b, y[0], y[1], (k, w4, z) => { if (k === 1 && w4 === 2) e.vid = str(b, z); if (k === 2 && w4 === 2) e.label = str(b, z); });
        else if (h === 9 && w3 === 0) e.occ = y;
      });
    });
    if (e.lat != null && e.lon != null) list.push(e);
  });
  return { ts, list };
}

// Mapbox Vector Tile: Tile{3 layer{1 name, 2 feature{2 tags*, 3 type, 4 geometry*}, 3 keys, 4 values, 5 extent}}
function decodeMvt(b) {
  const layers = [];
  fields(b, 0, b.length, (f, w, v) => {
    if (f !== 3 || w !== 2) return;
    const L = { name: '', extent: 4096, keys: [], values: [], feats: [] };
    fields(b, v[0], v[1], (g, w2, x) => {
      if (g === 1 && w2 === 2) L.name = str(b, x);
      else if (g === 5 && w2 === 0) L.extent = x;
      else if (g === 3 && w2 === 2) L.keys.push(str(b, x));
      else if (g === 4 && w2 === 2) {
        let val = null;
        fields(b, x[0], x[1], (h, w3, y) => {
          if (h === 1 && w3 === 2) val = str(b, y);
          else if (h === 2 || h === 3) val = y;                         // float / double
          else if (h === 4 || h === 5) val = y < 2 ** 53 ? y : null;    // int / uint
          else if (h === 6) val = y % 2 ? -(y + 1) / 2 : y / 2;          // sint (zigzag)
          else if (h === 7) val = !!y;                                   // bool
        });
        L.values.push(val);
      } else if (g === 2 && w2 === 2) {
        const F = { type: 0, tags: [], geom: [] };
        fields(b, x[0], x[1], (h, w3, y) => { if (h === 2 && w3 === 2) F.tags = packed(b, y); else if (h === 3 && w3 === 0) F.type = y; else if (h === 4 && w3 === 2) F.geom = packed(b, y); });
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
    if (id === 7) continue;                       // ClosePath (só em polígonos)
    for (let k = 0; k < n && i + 1 < geom.length; k++) {
      const dx = geom[i++], dy = geom[i++];
      x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
      if (id === 1) { cur = [[x, y]]; lines.push(cur); } else if (id === 2 && cur) cur.push([x, y]);
    }
  }
  return lines;
}

/* ---------------- tiles (Web Mercator) ---------------- */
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

/* ---------------- normalização do trânsito ---------------- */
// trecho: { fc (classe funcional 1 = via expressa … 5 = local), sp, ff (km/h), jf (0–10), cl (fechado), pts [[lat, lon]…] }
function simplify(pts, minM) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], dy = (b[0] - a[0]) * 111320, dx = (b[1] - a[1]) * 78000;
    if (dx * dx + dy * dy >= minM * minM) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function normHere(data, maxFc) {
  const out = [];
  for (const r of data.results || []) {
    const cf = r.currentFlow || {}, links = (r.location && r.location.shape && r.location.shape.links) || [];
    if (!links.length) continue;
    const fc = Math.min(...links.map((l) => l.functionalClass || 5));
    if (fc > maxFc) continue;
    const pts = [];
    links.forEach((l) => (l.points || []).forEach((p) => { const q = [r5(p.lat), r5(p.lng)], last = pts[pts.length - 1]; if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q); }));
    if (pts.length < 2) continue;
    // a HERE dá as velocidades em m/s
    const sp = num(cf.speed), ff = num(cf.freeFlow);
    out.push({ fc, sp: sp != null ? r1(sp * 3.6) : null, ff: ff != null ? r1(ff * 3.6) : null, jf: num(cf.jamFactor), cl: cf.traversability === 'closed' ? 1 : 0, pts: simplify(pts, 15) });
  }
  return out;
}
function normGeojson(data, maxFc) {
  const out = [];
  for (const f of data.features || []) {
    const g = f.geometry || {}, p = f.properties || {};
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const fc = num(p.functionalClass) || num(p.fc) || 3;
    if (fc > maxFc) continue;
    for (const c of lines) {
      if (!c || c.length < 2) continue;
      out.push({ fc, sp: num(p.speed), ff: num(p.freeFlow) ?? num(p.freeflow), jf: num(p.jamFactor), cl: p.closed ? 1 : 0, pts: simplify(c.map(([lo, la]) => [r5(la), r5(lo)]), 15) });
    }
  }
  return out;
}
// TomTom: road_category → classe funcional no mesmo esquema da HERE; as alças (_link) ficam de fora
const TT_FC = { motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 4, street: 5, service: 5, track: 5 };
const TT_CATS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
// API clássica: road_type em texto
const TT_V4_CAT = { 'Motorway': 'motorway', 'International road': 'trunk', 'Major road': 'primary', 'Secondary road': 'secondary', 'Connecting road': 'tertiary', 'Major local road': 'tertiary', 'Local road': 'street', 'Minor local road': 'street' };
function normTomtom(buf, t, maxFc, inBox, stats) {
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
        if (!pts.some(([la, lo]) => inBox(la, lo))) continue;
        out.push({ fc, sp: abs != null ? r1(abs) : null, ff: abs != null && rr > 0.05 ? r1(abs / rr) : null, jf: r1((1 - rr) * 10), cl, pts: simplify(pts, 15) });
      }
    }
  }
  return out;
}

/* ---------------- contador da cota grátis (TomTom) ---------------- */
const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const monthEnd = (d = new Date()) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
function createUsage(file, budget) {
  let u = { month: monthKey(), used: 0 };
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.month === u.month && Number.isFinite(j.used)) u = j; } catch { /* primeira vez */ }
  const roll = () => { const m = monthKey(); if (u.month !== m) u = { month: m, used: 0 }; };
  return {
    get used() { roll(); return u.used; },
    get month() { roll(); return u.month; },
    budget,
    add(n) { roll(); u.used += n; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(u)); } catch (e) { console.warn('[trânsito] não salvou o contador:', e.message); } },
    // intervalo que gasta o que sobrou do mês por igual, como se alguém olhasse o tempo todo
    paceMs(perPoll, minMs) { roll(); const left = Math.max(1, budget - u.used), polls = left / perPoll; return Math.max(minMs, Math.ceil((monthEnd() - Date.now()) / polls)); },
    fits(n) { roll(); return u.used + n <= budget; },
  };
}

/* ---------------- os dois coletores ---------------- */
function createCityFeeds(env, onChange, opts = {}) {
  const C = config(env);
  const [latMin, lonMin, latMax, lonMax] = C.bbox;
  const inBox = (la, lo) => la >= latMin && la <= latMax && lo >= lonMin && lo <= lonMax;
  const P = C.traffic.provider;
  const SRC = { tomtom: 'TomTom', here: 'HERE' };

  const traffic = { state: 'disabled', error: null, source: null, at: 0, segs: [], fails: 0 };
  const buses = { state: 'disabled', error: null, at: 0, list: [], fails: 0, method: 'GET' };
  const stm = { state: 'disabled', error: null, at: 0, data: null, fails: 0 };
  const trafficOn = !C.traffic.disabled && P !== 'none' && (P === 'geojson' ? !!C.traffic.url : !!C.traffic.key);
  const busOn = !C.bus.disabled && !!C.bus.key;
  if (trafficOn) traffic.state = 'connecting';
  if (busOn) buses.state = 'connecting';
  const statOn = busOn && !C.stat.disabled;
  if (statOn) stm.state = 'connecting';

  const set = (o, state, error, extra) => { const ch = o.state !== state || (o.error || null) !== (error || null) || extra; o.state = state; o.error = error || null; if (ch) onChange('status'); };

  // só consulta quando alguém está olhando (navegador conectado ou /api chamada nos últimos 10 min)
  let lastTouch = 0;
  const watched = () => C.traffic.always || (opts.viewers ? opts.viewers() > 0 : true) || Date.now() - lastTouch < 10 * 60000;

  /* ---- TomTom ---- */
  const usage = P === 'tomtom' ? createUsage(C.usageFile, C.traffic.budget) : null;
  const tt = { zoom: C.traffic.zoom === 'auto' ? 12 : C.traffic.zoom, api: 'orbis', ok: false, attrs: true, etags: new Map(), everyMs: 0 };
  const ttTiles = () => tilesFor(C.bbox, tt.zoom);
  async function ttTile(t) {
    const api = tt.api, withAttrs = tt.attrs, fill = (tpl) => tpl.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
    const headers = { Accept: 'application/vnd.mapbox-vector-tile' };
    let u;
    if (api === 'orbis') {
      u = new URL(fill(C.traffic.url));
      u.searchParams.set('apiVersion', '2');
      u.searchParams.set('key', C.traffic.key);
      if (withAttrs) u.searchParams.set('attributes', `tags(road_category,relative_speed,absolute_speed,road_closure),roadCategories(${TT_CATS.join(',')})`);
      Object.assign(headers, { 'TomTom-Api-Key': C.traffic.key, 'TomTom-Api-Version': '2' });
    } else {
      u = new URL(fill(C.traffic.v4url));
      u.searchParams.set('key', C.traffic.key);
      if (withAttrs) { u.searchParams.set('roadTypes', '[0,1,2,3,4,5]'); u.searchParams.set('tags', '[road_type,traffic_level,road_closure,road_category]'); }
    }
    const k = `${api}/${t.z}/${t.x}/${t.y}`, prev = tt.etags.get(k);
    if (prev && prev.etag && prev.attrs === withAttrs) headers['If-None-Match'] = prev.etag;
    let res;   // conta só o que chegou à TomTom (resposta ou tempo esgotado), não falha de rede local
    try { res = await fetch(u, { headers, signal: AbortSignal.timeout(20000) }); } catch (e) { if (e && e.name === 'TimeoutError') usage.add(1); throw e; }
    usage.add(1);
    if (res.status === 304 && prev) { tt.ok = true; return prev.buf; }
    if (res.status === 400 && withAttrs) { if (tt.attrs) console.warn('[trânsito] a TomTom recusou os filtros opcionais; seguindo sem eles'); tt.attrs = false; return ttTile(t); }
    // a chave pode não ter o produto Orbis: tenta uma vez a Traffic API clássica
    if ((res.status === 403 || res.status === 404) && api === 'orbis' && !tt.ok) {
      if (tt.api === 'orbis') { console.warn(`[trânsito] Orbis respondeu HTTP ${res.status}; usando a Traffic API clássica (v4)`); tt.api = 'v4'; tt.attrs = true; }
      return ttTile(t);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`chave recusada (HTTP ${res.status}); confira se a chave tem o produto Traffic API`);
    if (res.status === 429) throw new Error('limite da TomTom atingido (429); nada é cobrado, as consultas voltam depois');
    if (res.status === 204) { tt.ok = true; return Buffer.alloc(0); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    tt.ok = true;
    tt.etags.set(k, { etag: res.headers.get('etag'), buf, attrs: withAttrs });
    return buf;
  }
  async function fetchTomtom() {
    let tiles = ttTiles();
    if (!usage.fits(tiles.length)) {
      const e = new Error(`cota reservada do mês usada (${usage.used} de ${usage.budget} tiles); volta no dia 1`); e.quota = true; throw e;
    }
    const segs = [], stats = {};
    for (let i = 0; i < tiles.length; i += 3) {               // no máximo 3 pedidos ao mesmo tempo
      const bufs = await Promise.all(tiles.slice(i, i + 3).map(ttTile));
      bufs.forEach((b, j) => { if (b.length) segs.push(...normTomtom(b, tiles[i + j], C.traffic.maxFc, inBox, stats)); });
    }
    // no zoom 12 a TomTom pode trazer só as vias rápidas; sem avenidas, sobe para 13 (mais tiles por consulta)
    const urban = (stats.primary || 0) + (stats.secondary || 0) + (stats.tertiary || 0);
    if (C.traffic.zoom === 'auto' && tt.zoom === 12 && urban < 30) {
      tt.zoom = 13;
      console.log(`[trânsito] o zoom 12 trouxe poucas avenidas (${urban}); passando para o zoom 13 (${ttTiles().length} tiles por consulta)`);
      return fetchTomtom();                                    // refaz já, para o mapa não ficar só com as vias rápidas
    }
    tt.everyMs = usage.paceMs(tiles.length, C.traffic.pollMs);
    if (!tt.logged) { tt.logged = true; console.log(`[trânsito] TomTom: ${Object.entries(stats).map(([k, v]) => k + ' ' + v).join(', ') || 'nenhum trecho'}`); }
    return segs;
  }

  async function fetchHereOrGeojson() {
    let url = C.traffic.url;
    if (P === 'here') {
      const u = new URL(url);
      u.searchParams.set('in', `bbox:${lonMin},${latMin},${lonMax},${latMax}`);
      u.searchParams.set('locationReferencing', 'shape');
      u.searchParams.set('apiKey', C.traffic.key);
      url = u.toString();
    }
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 401 || res.status === 403) throw new Error('chave recusada (HTTP ' + res.status + ')');
    if (res.status === 429) throw new Error('limite de requisições (429)');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return P === 'geojson' ? normGeojson(data, C.traffic.maxFc) : normHere(data, C.traffic.maxFc);
  }

  const T = { timer: null, idle: false, busy: false, lastPoll: 0 };
  const B = { timer: null, idle: false, busy: false, lastPoll: 0 };
  const nextTrafficMs = () => (P === 'tomtom' ? Math.max(C.traffic.pollMs, tt.everyMs || usage.paceMs(ttTiles().length, C.traffic.pollMs)) : C.traffic.pollMs);
  // setTimeout não aceita mais de ~24 dias; espera longa vira nova checagem a cada 6 h
  const schedule = (S, fn, ms) => { clearTimeout(S.timer); S.timer = setTimeout(fn, Math.min(6 * 3600e3, Math.max(0, ms))); };

  async function pollTraffic() {
    if (T.busy) return;
    if (!watched()) { T.idle = true; return; }
    T.busy = true; T.lastPoll = Date.now();
    let next = nextTrafficMs();
    try {
      const segs = P === 'tomtom' ? await fetchTomtom() : await fetchHereOrGeojson();
      next = nextTrafficMs();
      traffic.segs = segs; traffic.at = Date.now(); traffic.fails = 0;
      const src = SRC[P] || new URL(C.traffic.url).host;
      const srcChanged = traffic.source !== src; traffic.source = src;
      set(traffic, 'connected', null, srcChanged);
      onChange('traffic');
    } catch (e) {
      traffic.fails++;
      const msg = e && e.name === 'TimeoutError' ? 'sem resposta em 20 s' : e && e.cause && e.cause.code ? `sem conexão (${e.cause.code})` : (e && e.message) || String(e);
      console.warn('[trânsito]', msg);
      next = e && e.quota ? monthEnd() - Date.now() + 60000 : Math.min(30 * 60000, nextTrafficMs() * Math.pow(2, Math.min(3, traffic.fails - 1)));
      set(traffic, 'error', msg);
    }
    T.busy = false;
    schedule(T, pollTraffic, next);
  }

  async function pollBuses() {
    if (B.busy) return;
    if (!watched()) { B.idle = true; return; }
    B.busy = true; B.lastPoll = Date.now();
    let next = C.bus.pollMs;
    try {
      const get = () => fetch(C.bus.url, { method: buses.method, headers: { [C.bus.header]: C.bus.key, Accept: 'application/x-protobuf' }, signal: AbortSignal.timeout(15000) });
      let res = await get();
      if (res.status === 405) { buses.method = buses.method === 'GET' ? 'POST' : 'GET'; console.warn('[stm] método recusado; tentando ' + buses.method); res = await get(); }   // a v1 era POST, a v2 é GET
      if (res.status === 401 || res.status === 403) throw new Error('chave recusada (HTTP ' + res.status + ')');
      if (res.status === 429) throw new Error('limite de requisições (429)');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      const feed = decodeVehiclePositions(buf);
      const now = Date.now();
      buses.list = feed.list.filter((v) => inBox(v.lat, v.lon) && (!v.ts || now - v.ts * 1000 < 5 * 60000)).map((v) => ({
        id: v.vid || v.label || v.eid, route: v.route || null, dir: v.dir ?? null, lat: Math.round(v.lat * 1e6) / 1e6, lon: Math.round(v.lon * 1e6) / 1e6,
        brg: v.brg != null ? Math.round(v.brg) : null, spd: v.spd != null ? r1(v.spd) : null, ts: v.ts ? v.ts * 1000 : null, occ: v.occ ?? null,
      }));
      buses.at = feed.ts ? feed.ts * 1000 : now; buses.fails = 0;
      set(buses, 'connected', null);
      onChange('buses');
    } catch (e) {
      buses.fails++;
      const msg = e && e.name === 'TimeoutError' ? 'sem resposta em 15 s' : e && e.cause && e.cause.code ? `sem conexão (${e.cause.code})` : (e && e.message) || String(e);
      console.warn('[stm]', msg);
      next = Math.min(5 * 60000, C.bus.pollMs * Math.pow(2, Math.min(3, buses.fails - 1)));
      set(buses, 'error', msg);
    }
    B.busy = false;
    schedule(B, pollBuses, next);
  }

  const S2 = { timer: null, idle: false, busy: false, lastPoll: 0 };
  async function pollStatus() {
    if (S2.busy) return;
    if (!watched()) { S2.idle = true; return; }
    S2.busy = true; S2.lastPoll = Date.now();
    let next = C.stat.pollMs;
    try {
      const res = await fetch(C.stat.url, { headers: { [C.bus.header]: C.bus.key, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.status === 401 || res.status === 403) throw new Error('chave recusada (HTTP ' + res.status + '); confira se a chave tem a API "État du Service (v2)"');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = parseStmStatus(await res.json());
      const changed = JSON.stringify(data.metro) !== JSON.stringify(stm.data && stm.data.metro) || data.busAlertCount !== (stm.data && stm.data.busAlertCount);
      stm.data = data; stm.at = Date.now(); stm.fails = 0;
      set(stm, 'connected', null);
      onChange('stmStatus', changed);
    } catch (e) {
      stm.fails++;
      const msg = e && e.name === 'TimeoutError' ? 'sem resposta em 15 s' : e && e.cause && e.cause.code ? `sem conexão (${e.cause.code})` : (e && e.message) || String(e);
      console.warn('[stm estado]', msg);
      next = Math.min(15 * 60000, C.stat.pollMs * Math.pow(2, Math.min(3, stm.fails - 1)));
      set(stm, 'error', msg);
    }
    S2.busy = false;
    schedule(S2, pollStatus, next);
  }

  // alguém abriu o diorama ou chamou a API: retoma as consultas que estavam paradas
  function touch() {
    lastTouch = Date.now();
    if (trafficOn && T.idle) { T.idle = false; schedule(T, pollTraffic, T.lastPoll + nextTrafficMs() - Date.now()); }
    if (busOn && B.idle) { B.idle = false; schedule(B, pollBuses, B.lastPoll + C.bus.pollMs - Date.now()); }
    if (statOn && S2.idle) { S2.idle = false; schedule(S2, pollStatus, S2.lastPoll + C.stat.pollMs - Date.now()); }
  }

  return {
    start() {
      if (trafficOn) {
        if (P === 'tomtom') {
          const n = ttTiles().length;
          console.log(`[trânsito] TomTom Traffic, zoom ${tt.zoom} (${n} tiles por consulta); ${usage.used} de ${usage.budget} tiles usados em ${usage.month}; uma consulta a cada ~${Math.round(usage.paceMs(n, C.traffic.pollMs) / 1000)} s`);
        } else console.log(`[trânsito] ${P === 'geojson' ? C.traffic.url : 'HERE Traffic v7'}, a cada ${C.traffic.pollMs / 1000}s`);
        if (!C.traffic.always) console.log('[trânsito] as consultas param quando ninguém está com o diorama aberto');
        pollTraffic();
      } else console.log('[trânsito] sem TOMTOM_API_KEY: o diorama usa o modelo de horário de pico');
      if (busOn) { console.log(`[stm] GTFS-realtime a cada ${C.bus.pollMs / 1000}s`); pollBuses(); }
      if (statOn) { console.log(`[stm] estado do serviço (métro e avisos) a cada ${C.stat.pollMs / 1000}s`); pollStatus(); }
      else console.log('[stm] sem STM_API_KEY: o diorama mostra ônibus de exemplo');
    },
    touch,
    status: () => ({
      traffic: {
        state: traffic.state, error: traffic.error, source: traffic.source, lastAt: traffic.at, segments: traffic.segs.length,
        ...(usage ? { quota: { api: tt.api, month: usage.month, used: usage.used, budget: usage.budget, zoom: tt.zoom, tilesPerPoll: ttTiles().length, everyS: Math.round(nextTrafficMs() / 1000), paused: T.idle } } : {}),
      },
      buses: { state: buses.state, error: buses.error, lastAt: buses.at, count: buses.list.length },
      stm: { state: stm.state, error: stm.error, lastAt: stm.at },
    }),
    stmMsg: () => (stm.state === 'connected' && stm.data ? { type: 'stmStatus', at: stm.at, ...stm.data } : null),
    trafficMsg: () => (traffic.state === 'connected' && traffic.at ? { type: 'traffic', source: traffic.source, at: traffic.at, segs: traffic.segs } : null),
    busesMsg: () => (buses.state === 'connected' && buses.at ? { type: 'buses', at: buses.at, buses: buses.list } : null),
    traffic, buses, stm,
  };
}

module.exports = { createCityFeeds, parseStmStatus, decodeVehiclePositions, decodeMvt, mvtLines, tilesFor, normHere, normGeojson, normTomtom };
