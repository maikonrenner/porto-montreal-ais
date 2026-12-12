'use strict';
/*
 * Obras e interdições em tempo real da Ville de Montréal ("Entraves à la circulation", dados abertos CC BY 4.0),
 * no formato CIFS (o mesmo do Waze): cada item tem tipo e subtipo (via fechada, faixa fechada, obra, acidente,
 * perigo, evento), rua, sentido, o trecho como uma linha de coordenadas e início/fim.
 * O servidor baixa o feed (no máximo a cada ROADWORK_POLL_S segundos, só quando alguém pede), guarda só o que
 * está valendo agora na região do diorama e entrega em /api/roadworks.
 *
 *   ROADWORK_DISABLED=1   desliga
 *   ROADWORK_URL=...      outro endereço (padrão: api.montreal.ca, export-cifs em JSON)
 *   ROADWORK_POLL_S=300   intervalo mínimo entre consultas
 *   ROADWORK_BBOX=latMin,lonMin,latMax,lonMax
 */
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());
const URL0 = 'https://api.montreal.ca/api/transportation/traffic-events-api/v1/export-cifs?type=json';
const str = (v) => (v == null ? '' : String(v).trim());

// a linha vem como texto "lat lon lat lon …" (CIFS), lista de pares ou GeoJSON
function parsePolyline(v, geom) {
  let nums = [];
  if (typeof v === 'string') nums = v.trim().split(/[\s,;]+/).map(Number).filter((n) => isFinite(n));
  else if (Array.isArray(v)) nums = v.flat(2).map(Number).filter((n) => isFinite(n));
  if (!nums.length && geom && geom.coordinates) {
    const c = geom.type === 'Point' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates.flat() : geom.coordinates;
    nums = c.flat().map(Number); // GeoJSON: lon, lat
    const pts = []; for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i + 1], nums[i]]);
    return pts;
  }
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) { let a = nums[i], b = nums[i + 1]; if (a < -60 && b > 30) [a, b] = [b, a]; pts.push([a, b]); }
  return pts.filter(([la, lo]) => la > 40 && la < 65 && lo < -55 && lo > -85);
}
function kindOf(type, sub, desc) {
  const t = (type + ' ' + sub).toUpperCase(), d = desc.toLowerCase();
  if (/ROAD_CLOSED/.test(t) || /fermeture compl|rue fermée|route fermée|chaussée fermée/.test(d)) return 'closed';
  if (/LANE_CLOSED|LANE/.test(t) || /voie fermée|voies fermées|entrave partielle|fermeture partielle/.test(d)) return 'lane';
  if (/ACCIDENT/.test(t)) return 'accident';
  if (/CONSTRUCTION|ROAD_WORK|WORK/.test(t) || /travaux|chantier/.test(d)) return 'work';
  if (/EVENT/.test(t)) return 'event';
  if (/HAZARD/.test(t)) return 'hazard';
  return 'work';
}
const iso = (v) => { if (v == null || v === '') return null; const t = Date.parse(String(v)); return isFinite(t) ? t : null; };
function parseCifs(json) {
  let items = Array.isArray(json) ? json : json && (json.incidents || json.incident || json.events || json.items || json.features || json.data) || [];
  if (items && !Array.isArray(items) && Array.isArray(items.incident)) items = items.incident;
  if (!Array.isArray(items)) items = [];
  return items.map((it, i) => {
    const p = it.properties ? Object.assign({}, it.properties, { geometry: it.geometry }) : it;
    const loc = p.location || {};
    const pts = parsePolyline(loc.polyline != null ? loc.polyline : p.polyline, p.geometry || loc.geometry);
    const desc = str(p.description || p.desc || '');
    const lanes = p.lane_impact || p.laneImpact || null;
    return {
      id: str(p.id || p.incident_id || ('rw' + i)).slice(0, 60),
      type: str(p.type), subtype: str(p.subtype), kind: kindOf(str(p.type), str(p.subtype), desc),
      street: str(loc.street || p.street || ''), desc: desc.slice(0, 600),
      dir: /ONE/i.test(str(loc.direction || p.direction)) ? 'one' : 'both',
      lanes: lanes && lanes.total_closed_lanes != null ? Number(lanes.total_closed_lanes) : null,
      start: iso(p.starttime || p.start_time || p.start), end: iso(p.endtime || p.end_time || p.end),
      updated: iso(p.updatetime || p.update_time), url: str((p.source && p.source.url) || ''), pts,
    };
  }).filter((e) => e.pts.length);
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

function createRoadworkFeed(env) {
  const C = {
    disabled: yes(env.ROADWORK_DISABLED), url: env.ROADWORK_URL || URL0,
    pollMs: Math.max(60, Number(env.ROADWORK_POLL_S) || 300) * 1000,
    bbox: (env.ROADWORK_BBOX || '45.30,-74.05,45.72,-73.35').split(',').map(Number),
    q511: !yes(env.Q511_DISABLED),   // Q511_DISABLED=1 desliga o Québec 511
  };
  const S = { state: C.disabled ? 'disabled' : 'idle', error: null, at: 0, list: [], total: 0, loading: null };
  const inBox = (e) => e.pts.some(([la, lo]) => la >= C.bbox[0] && la <= C.bbox[2] && lo >= C.bbox[1] && lo <= C.bbox[3]);
  async function load() {
    S.state = 'loading';
    // duas fontes independentes: a Ville de Montréal (CIFS) e o Québec 511 (eventos, obras do MTMD e condição da pista)
    const now = Date.now(), list = [], errors = [];
    try {
      const r = await fetch(C.url, { headers: { Accept: 'application/json', 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('resposta que não é JSON'); }
      const all = parseCifs(j);
      S.total = all.length;
      list.push(...all.filter((e) => inBox(e) && (e.start == null || e.start <= now + 5 * 60000) && (e.end == null || e.end >= now)));
    } catch (e) { errors.push('Ville de Montréal: ' + (e.name === 'TimeoutError' ? 'sem resposta' : e.message)); }
    if (C.q511) {
      const getJson = (u) => fetch(u, { headers: { Accept: 'application/json', 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(30000) }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
      try { list.push(...(await q511Events(C.bbox, getJson, now))); } catch (e) { errors.push('Québec 511: ' + e.message); }
    }
    if (list.length || !errors.length) { S.list = list; S.state = 'ok'; S.error = errors.join(' · ') || null; }
    else { S.state = S.list.length ? 'stale' : 'error'; S.error = errors.join(' · '); }
    console.log('[obras] ' + list.length + ' valendo agora na área' + (errors.length ? ' · falhou: ' + errors.join(' · ') : ''));
    S.at = Date.now();
  }
  function ensure() {
    if (C.disabled) return Promise.resolve();
    if (S.loading) return S.loading;
    if (S.at && Date.now() - S.at < (S.state === 'ok' ? C.pollMs : 120000)) return Promise.resolve();
    S.loading = load().finally(() => { S.loading = null; });
    return S.loading;
  }
  async function data() {
    await Promise.race([ensure(), new Promise((r) => setTimeout(r, 25000))]);
    return { state: S.state, error: S.error, at: S.at, total: S.total, source: 'Ville de Montréal' + (C.q511 ? ' · Québec 511' : ''), events: S.list };
  }
  return { data, status: () => ({ roadworks: { state: S.state, error: S.error, count: S.list.length, lastAt: S.at } }), S, C };
}
module.exports = { createRoadworkFeed, parseCifs, parsePolyline };
