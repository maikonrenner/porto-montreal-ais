'use strict';
// Simulador local de trânsito (tiles vetoriais no formato TomTom Traffic e JSON no formato HERE v7) e de
// ônibus (GTFS-realtime em protobuf), para testar sem chaves:  node tools/mock-city.js  →
//   http://localhost:9997/maps/orbis/traffic/flow/vector/tile/{z}/{x}/{y} · /v7/flow · /vehiclePositions
// Tudo é fictício: lentidões em ondas que andam pelas avenidas do diorama, ônibus "TST-…".
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const path = require('path');
const R = require(path.join(__dirname, 'roads.json'));
const PORT = Number(process.env.MOCK_CITY_PORT) || 9997;
const t0 = Date.now();
const D2R = Math.PI / 180;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos(a[0] * D2R));
const brg = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * D2R), b[0] - a[0]) / D2R + 360) % 360;
// avenidas em pontos a cada ~150 m
function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(dist(a, b) / step)); for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  return out;
}
const ROADS = Object.entries(R.roads).map(([id, pts]) => ({ id, pts: densify(pts, 150) })).concat([{ id: 'jacques_cartier', pts: densify(R.bridge, 150), fc: 2 }]);

/* ---------- trânsito: trechos de ~600 m em cada sentido ---------- */
function flow() {
  const s = (Date.now() - t0) / 1000, results = [];
  ROADS.forEach((r, ri) => [1, -1].forEach((dir) => {
    const pts = dir > 0 ? r.pts : r.pts.slice().reverse();
    for (let i = 0; i < pts.length - 1; i += 4) {
      const seg = pts.slice(i, Math.min(i + 5, pts.length)); if (seg.length < 2) continue;
      const k = i / 4, ff = r.fc === 2 ? 19.4 : 13.9;    // m/s
      const wave = 0.5 + 0.5 * Math.sin(k * 0.7 - s / 40 * dir + ri * 1.3);
      const cong = Math.max(0, Math.min(0.92, (wave - 0.35) * 1.4 * (0.6 + 0.4 * Math.sin(s / 300 + ri))));
      results.push({
        location: { description: r.id, length: Math.round(seg.reduce((a, p, j) => a + (j ? dist(seg[j - 1], p) : 0), 0)), shape: { links: [{ points: seg.map(([lat, lng]) => ({ lat, lng })), length: 0, functionalClass: r.fc || 3 }] } },
        currentFlow: { speed: +(ff * (1 - cong)).toFixed(2), speedUncapped: +(ff * (1 - cong)).toFixed(2), freeFlow: ff, jamFactor: +(cong * 10).toFixed(1), confidence: 0.9, traversability: 'open' },
      });
    }
  }));
  return { sourceUpdated: new Date().toISOString(), results };
}

/* ---------- ônibus: protobuf GTFS-realtime escrito à mão ---------- */
const varint = (n) => { const out = []; while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); return Buffer.from(out); };
const key = (f, w) => varint(f * 8 + w);
const fVar = (f, v) => Buffer.concat([key(f, 0), varint(v)]);
const fStr = (f, str) => { const b = Buffer.from(str); return Buffer.concat([key(f, 2), varint(b.length), b]); };
const fMsg = (f, buf) => Buffer.concat([key(f, 2), varint(buf.length), buf]);
const fFloat = (f, v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); return Buffer.concat([key(f, 5), b]); };
const BUSES = [];
ROADS.forEach((r) => { const line = R.lines[r.id]; if (!line) return; const L = r.pts.reduce((a, p, j) => a + (j ? dist(r.pts[j - 1], p) : 0), 0), n = Math.max(2, Math.round(L / 1200)); for (let i = 0; i < n; i++) BUSES.push({ id: 'TST-' + line + '-' + i, line, r, L, off: (i / n) * L, dir: i % 2 ? -1 : 1 }); });
function posAt(r, d) {
  let acc = 0;
  for (let j = 1; j < r.pts.length; j++) { const a = r.pts[j - 1], b = r.pts[j], l = dist(a, b); if (acc + l >= d) { const k = (d - acc) / l; return { lat: a[0] + (b[0] - a[0]) * k, lon: a[1] + (b[1] - a[1]) * k, brg: brg(a, b) }; } acc += l; }
  const a = r.pts[r.pts.length - 2], b = r.pts[r.pts.length - 1]; return { lat: b[0], lon: b[1], brg: brg(a, b) };
}
function vehiclePositions() {
  const s = (Date.now() - t0) / 1000, now = Math.floor(Date.now() / 1000);
  const ents = BUSES.map((b, i) => {
    const cyc = (s % 60) < 12, v = cyc ? 0 : 6.5;     // para no ponto 12 s a cada minuto
    let d = (b.off + 6.5 * 48 / 60 * s * b.dir) % b.L; if (d < 0) d += b.L;
    const p = posAt(b.r, d), heading = b.dir > 0 ? p.brg : (p.brg + 180) % 360;
    const veh = Buffer.concat([
      fMsg(1, Buffer.concat([fStr(1, 'trip-' + b.id), fStr(5, b.line), fVar(6, b.dir > 0 ? 0 : 1)])),
      fMsg(2, Buffer.concat([fFloat(1, p.lat), fFloat(2, p.lon), fFloat(3, heading), fFloat(5, v)])),
      fVar(4, cyc ? 1 : 2), fVar(5, now), fMsg(8, Buffer.concat([fStr(1, b.id), fStr(2, b.id)])), fVar(9, (i + Math.floor(s / 60)) % 4),
    ]);
    return fMsg(2, Buffer.concat([fStr(1, 'e' + i), fMsg(4, veh)]));
  });
  return Buffer.concat([fMsg(1, Buffer.concat([fStr(1, '2.0'), fVar(2, 0), fVar(3, now)]))].concat(ents));
}

/* ---------- trânsito no formato TomTom: Mapbox Vector Tile com a camada "Traffic flow" ---------- */
const zz = (n) => (n << 1) ^ (n >> 31);
const fPacked = (f, arr) => { const body = Buffer.concat(arr.map(varint)); return Buffer.concat([key(f, 2), varint(body.length), body]); };
const fDouble = (f, v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return Buffer.concat([key(f, 1), b]); };
function congestion(k, dir, ri, s) {
  const wave = 0.5 + 0.5 * Math.sin(k * 0.7 - s / 40 * dir + ri * 1.3);
  return Math.max(0, Math.min(0.92, (wave - 0.35) * 1.4 * (0.6 + 0.4 * Math.sin(s / 300 + ri))));
}
function ttTile(z, x, y, v4) {
  const s = (Date.now() - t0) / 1000, EXT = 4096, n = 2 ** z;
  const keys = v4 ? ['road_type', 'traffic_level', 'absolute_speed', 'traffic_road_coverage'] : ['road_category', 'relative_speed', 'absolute_speed', 'part_of_two_way_road'], vals = [], vIdx = new Map();
  const val = (t, v) => { const k = t + v; if (!vIdx.has(k)) { vIdx.set(k, vals.length); vals.push(t === 's' ? fStr(1, v) : t === 'd' ? fDouble(3, v) : fVar(7, v ? 1 : 0)); } return vIdx.get(k); };
  const toTile = ([lat, lon]) => { const r = lat * D2R; return [Math.round(((lon + 180) / 360 * n - x) * EXT), Math.round(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n - y) * EXT)]; };
  const feats = [];
  ROADS.forEach((r, ri) => {
    // como na TomTom real, os zooms baixos só trazem as vias rápidas (aqui: a ponte); avenidas a partir do 13
    if (z < 13 && r.fc !== 2) return;
    [1, -1].forEach((dir) => {
      const pts = dir > 0 ? r.pts : r.pts.slice().reverse();
      for (let i = 0; i < pts.length - 1; i += 4) {
        const seg = pts.slice(i, Math.min(i + 5, pts.length)); if (seg.length < 2) continue;
        const tp = seg.map(toTile);
        if (!tp.some(([a, b]) => a >= -128 && a <= EXT + 128 && b >= -128 && b <= EXT + 128)) continue;
        const cong = congestion(i / 4, dir, ri, s), ff = r.fc === 2 ? 70 : 50;
        const tags = v4 ? [0, val('s', r.fc === 2 ? 'International road' : 'Major road'), 1, val('d', +(1 - cong).toFixed(2)), 3, val('s', 'one_side')]
          : [0, val('s', r.fc === 2 ? 'trunk' : 'primary'), 1, val('d', +(1 - cong).toFixed(2)), 2, val('d', +(ff * (1 - cong)).toFixed(1)), 3, val('b', true)];
        const geom = []; let cx = 0, cy = 0;
        tp.forEach(([px, py], j) => { if (j === 0) geom.push(1 | (1 << 3)); else if (j === 1) geom.push(2 | ((tp.length - 1) << 3)); geom.push(zz(px - cx), zz(py - cy)); cx = px; cy = py; });
        feats.push(fMsg(2, Buffer.concat([fPacked(2, tags), fVar(3, 2), fPacked(4, geom)])));
      }
      // uma rua local que o servidor deve descartar
      if (ri === 0 && dir > 0) feats.push(fMsg(2, Buffer.concat([fPacked(2, [0, val('s', v4 ? 'Local road' : 'street'), 1, val('d', 0.5)]), fVar(3, 2), fPacked(4, [9, 0, 0, 10, 100, 100])])));
    });
  });
  const layer = Buffer.concat([fVar(15, 2), fStr(1, 'Traffic flow'), ...feats, ...keys.map((k) => fStr(3, k)), ...vals.map((v) => fMsg(4, v)), fVar(5, EXT)]);
  return fMsg(3, layer);
}
let ttCount = 0;

/* ---------- câmeras de trânsito fictícias: lista no formato do WFS do MTMD e da Ville de Montréal, imagens PNG ---------- */
const CAMS_Q = [['3125', 45.5352, -73.6340, 'Autoroute 15 à la hauteur du boulevard Crémazie', 'Nord'], ['3130', 45.5195, -73.6003, 'Autoroute 15 / avenue Van Horne', 'Sud'], ['3201', 45.4915, -73.5590, 'Autoroute 720 / Ville-Marie, sortie Guy', 'Est'],
  ['3302', 45.5075, -73.5290, 'Pont Jacques-Cartier, entrée Montréal', 'Est'], ['3410', 45.4710, -73.7400, 'Autoroute 20 près de l\'aéroport', 'Ouest'], ['3502', 45.3760, -73.5650, 'Autoroute 30 à Saint-Constant', 'Ouest']];
const CAMS_M = [[101, 45.5017, -73.5673, 'Sainte-Catherine', 'Peel'], [102, 45.5150, -73.5600, 'Sherbrooke', 'Saint-Denis'], [103, 45.5240, -73.5820, 'Mont-Royal', 'du Parc'], [104, 45.5090, -73.5530, 'Notre-Dame', 'Berri']];
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function png(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const [r, g, b] = px(x, y), o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, cr]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function camPng(id) {   // pista cinza, faixas, céu, carros que andam com o tempo
  const s = (Date.now() - t0) / 1000, seed = [...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0);
  return png(320, 180, (x, y) => {
    if (y < 60) return [150 + (seed % 40), 185, 215];
    const lane = Math.floor(((x - 160) * 60 / (y - 40) + 160) / 40);
    const mark = Math.abs(((x - 160) * 60 / (y - 40) + 160) % 80 - 40) < 2 && (y + Math.floor(s * 20)) % 24 < 12;
    const car = ((y * 3 + lane * 37 + Math.floor(s * 30) + seed) % 90) < 10 && lane > 1 && lane < 7;
    if (mark) return [235, 230, 200];
    if (car) return [[200, 40, 40], [40, 80, 160], [230, 230, 230], [40, 40, 45]][(lane + seed) % 4];
    return [88, 92, 96];
  });
}

// LiveATC simulada: /liveatc/play/<mount>.pls e /liveatc/stream/<mount> (WAV sem fim, chiado com rajadas de "fala")
const ATC_MOCK = { cyul_twr: 'CYUL Tower (TESTE)', cyul_gnd: 'CYUL Ground (TESTE)', cyul_app: 'CYUL Approach (TESTE)', cyul_dep: 'CYUL Departure (TESTE)', cyul_del: 'CYUL Delivery (TESTE)', cyul_atis: 'CYUL ATIS (TESTE)' };
function atcMockStream(res) {
  const SR = 8000, hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0); hdr.writeUInt32LE(0xffffffff, 4); hdr.write('WAVE', 8); hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(SR, 24); hdr.writeUInt32LE(SR * 2, 28); hdr.writeUInt16LE(2, 32); hdr.writeUInt16LE(16, 34); hdr.write('data', 36); hdr.writeUInt32LE(0xffffffff, 40);
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }); res.write(hdr);
  let n = 0;
  const tick = setInterval(() => {
    const b = Buffer.alloc(SR / 10 * 2);   // 100 ms
    for (let i = 0; i < SR / 10; i++, n++) {
      const t = n / SR, talk = (t % 9) < 2.6, env = talk ? 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 3.2) : 0;
      const v = (Math.random() * 2 - 1) * 700 + (talk ? Math.sin(t * 2 * Math.PI * (180 + 60 * Math.sin(t * 7))) * 9000 * env : 0);
      b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
    }
    if (!res.write(b) && res.destroyed) clearInterval(tick);
  }, 100);
  res.on('close', () => clearInterval(tick));
}
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const pls = /^\/liveatc\/play\/([a-z0-9_]+)\.pls$/.exec(u.pathname);
  if (pls) {
    if (!ATC_MOCK[pls[1]]) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': 'audio/x-scpls' });
    return res.end(`[playlist]\nNumberOfEntries=1\nFile1=http://localhost:${PORT}/liveatc/stream/${pls[1]}\nTitle1=${ATC_MOCK[pls[1]]}\nLength1=-1\nVersion=2\n`);
  }
  const st = /^\/liveatc\/stream\/([a-z0-9_]+)$/.exec(u.pathname);
  if (st && ATC_MOCK[st[1]]) return atcMockStream(res);
  if (u.pathname === '/v7/flow') {
    if (!u.searchParams.get('apiKey')) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"error":"Unauthorized"}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(flow()));
  }
  const tm = /^\/maps\/orbis\/traffic\/flow\/vector\/tile\/(\d+)\/(\d+)\/(\d+)$/.exec(u.pathname) || /^\/traffic\/map\/4\/tile\/flow\/relative\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(u.pathname);
  if (tm) {
    ttCount++;
    const v4 = u.pathname.startsWith('/traffic/');
    if (!v4 && process.env.MOCK_TT_NO_ORBIS) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"detailedError":{"code":"FORBIDDEN","message":"product not enabled"}}'); }
    if (!req.headers['tomtom-api-key'] && !u.searchParams.get('key')) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end('{"detailedError":{"code":"FORBIDDEN","message":"API key missing"}}'); }
    if (process.env.MOCK_TT_REJECT_ATTRS && (u.searchParams.get('attributes') || u.searchParams.get('tags'))) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"detailedError":{"code":"INVALID_REQUEST","message":"attributes"}}'); }
    const body = ttTile(+tm[1], +tm[2], +tm[3], v4), etag = 'W/"' + crypto.createHash('md5').update(body).digest('hex').slice(0, 13) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
    const gz = /gzip/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, { 'Content-Type': 'application/vnd.mapbox-vector-tile', ETag: etag, ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
    return res.end(gz ? zlib.gzipSync(body) : body);
  }
  if (u.pathname === '/etatservice') {
    if (!req.headers.apikey) { res.writeHead(403); return res.end(); }
    // formato parecido com o da API i3 v2 da STM; a linha laranja fica lenta e a azul para por alguns minutos de vez em quando
    const m = Math.floor((Date.now() - t0) / 60000) % 6, now = Math.floor(Date.now() / 1000);
    const txt = (fr, en) => [{ language: 'fr', text: fr }, { language: 'en', text: en }];
    const alerts = [
      { active_periods: { start: now - 3600 }, informed_entities: [{ route_short_name: '1' }], header_texts: txt('Ligne verte', 'Green line'), description_texts: txt('Service normal du métro', 'Normal métro service') },
      { active_periods: { start: now - 600 }, informed_entities: [{ route_short_name: '2' }], header_texts: txt('Ligne orange', 'Orange line'), description_texts: m < 3 ? txt('Service normal du métro', 'Normal métro service') : txt('Ralentissement entre Berri-UQAM et Jean-Talon (TESTE)', 'Slowdown between Berri-UQAM and Jean-Talon (TEST)') },
      { active_periods: { start: now - 3600 }, informed_entities: [{ route_short_name: '4' }], header_texts: txt('Ligne jaune', 'Yellow line'), description_texts: txt('Service normal du métro', 'Normal métro service') },
      { active_periods: { start: now - 300 }, informed_entities: [{ route_short_name: '5' }], header_texts: txt('Ligne bleue', 'Blue line'), description_texts: m === 5 ? txt('Arrêt de service entre Snowdon et Saint-Michel (TESTE)', 'Service stopped between Snowdon and Saint-Michel (TEST)') : txt('Service normal du métro', 'Normal métro service') },
      { active_periods: { start: now - 7200 }, informed_entities: [{ route_short_name: '24' }, { direction_id: 'E' }], header_texts: txt('Ligne 24', 'Route 24'), description_texts: txt('Arrêt déplacé au coin Sherbrooke / Saint-Denis (TESTE)', 'Stop moved at Sherbrooke / Saint-Denis (TEST)') },
      { active_periods: { start: now - 7200 }, informed_entities: [{ route_short_name: '80' }], header_texts: txt('Ligne 80', 'Route 80'), description_texts: txt('Détour avenue du Parc (TESTE)', 'Detour on avenue du Parc (TEST)') },
    ];
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ header: { timestamp: now }, alerts }));
  }
  if (u.pathname === '/laronde-live') {
    // formato da ThemeParks.wiki (liveData); as filas mudam a cada minuto e um brinquedo para de vez em quando
    const m = Math.floor((Date.now() - t0) / 60000), rides = [['Goliath', 45], ['Le Monstre', 25], ['Monstre - Voie 2', 20], ['Vampire', 40], ['Ednör', 35], ['Dragon', 15], ['Boomerang', 20], ['Toboggan Nordique', 30], ['Titan', 35], ['Démon', 20], ['Chaos', 25], ['Manitou', 15], ['Vol Ultime', 20], ['Orbite', 15], ['Slingshot', 5], ['Catapulte', 10], ['Vertigo', 15], ['Disco Ronde', 10], ['Condor', 15], ['Bateau Pirate', 10], ['Splash', 30], ['Aqua Twist', 5], ['Tourbillon', 10], ['Phoenix', 15], ['Autos Tamponneuses', 15], ['Grande Roue', 10], ['Grand Carrousel', 5], ['Tour de Ville', 10], ['La Marche du Mille-pattes', 10], ['Pommes d\'Api', 5]];
    const liveData = rides.map(([name, w], i) => ({ id: 'tst' + i, name, entityType: 'ATTRACTION', status: (m + i) % 17 === 0 ? 'DOWN' : 'OPERATING', queue: { STANDBY: { waitTime: Math.max(0, Math.round((w * (0.7 + 0.6 * Math.abs(Math.sin(m * 0.7 + i)))) / 5) * 5) } }, lastUpdated: new Date().toISOString() }));
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ id: 'tst', name: 'La Ronde (TESTE)', entityType: 'PARK', liveData }));
  }
  if (u.pathname === '/cameras-mtmd.geojson') {
    // ordem latitude, longitude, como alguns WFS 2.0 em EPSG:4326 devolvem
    const features = CAMS_Q.map(([id, la, lo, nom, dir]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [la, lo] }, properties: { IdCamera: id, Description: nom + ' (TESTE)', Direction: dir, Region: 'Montréal', UrlImage: `http://localhost:${PORT}/cam/q${id}.png`, UrlVideo: `https://www.quebec511.info/fr/Diffusion/Camera.aspx?id=${id}` } }));
    res.writeHead(200, { 'Content-Type': 'application/geo+json' }); return res.end(JSON.stringify({ type: 'FeatureCollection', features }));
  }
  if (u.pathname === '/cameras-vdm.json') {
    const features = CAMS_M.map(([id, la, lo, ew, ns]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] }, properties: { 'id-camera': id, nid: id + 1000, titre: ew + ' / ' + ns + ' (TESTE)', 'axe-routier-est-ouest': ew, 'axe-routier-nord-sud': ns, url: 'https://ville.montreal.qc.ca/circulation/', 'url-image-en-direct': `http://localhost:${PORT}/cam/m${id}.png`, 'url-image-direction-nord': `http://localhost:${PORT}/cam/m${id}n.png`, 'url-image-direction-sud': `http://localhost:${PORT}/cam/m${id}s.png`, description: null } }));
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ type: 'FeatureCollection', features }));
  }
  const cm = /^\/cam\/([\w-]+)\.png$/.exec(u.pathname);
  if (cm) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(camPng(cm[1])); }
  if (u.pathname === '/weather') {
    // formato da Open-Meteo (current): nublado, 6 °C, vento de noroeste com rajadas
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ current: { time: new Date().toISOString().slice(0, 16), temperature_2m: 6.2, apparent_temperature: 1.8, weather_code: 3, wind_speed_10m: 38, wind_direction_10m: 300, wind_gusts_10m: 62, precipitation: 0, cloud_cover: 90 } }));
  }
  if (u.pathname === '/gtfs-test.zip') {   // GTFS de teste: uma linha por avenida do simulador, viagens o dia todo
    const zlib = require('zlib');
    const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const F = { 'calendar.txt': ['service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', 'S,1,1,1,1,1,1,1,20200101,20991231'], 'routes.txt': ['route_id,route_short_name,route_type'], 'trips.txt': ['route_id,service_id,trip_id,shape_id'], 'stops.txt': ['stop_id,stop_lat,stop_lon'], 'shapes.txt': ['shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence'], 'stop_times.txt': ['trip_id,arrival_time,departure_time,stop_id,stop_sequence'] };
    const hm = (t) => String(Math.floor(t / 3600)).padStart(2, '0') + ':' + String(Math.floor(t / 60) % 60).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
    Object.entries(R.roads).forEach(([id, pts], ri) => {
      const type = ri === 0 ? 1 : 3, name = ri === 0 ? '1' : ri === 1 ? '361' : String(10 + ri);
      F['routes.txt'].push(id + ',' + name + ',' + type);
      pts.forEach((p, i) => { F['shapes.txt'].push(id + ',' + p[0] + ',' + p[1] + ',' + i); F['stops.txt'].push(id + '_' + i + ',' + p[0] + ',' + p[1]); });
      for (let t0 = 5 * 3600 + ri * 60, k = 0; t0 < 25 * 3600; t0 += 600, k++) {
        const tid = id + '_' + k, rev = k % 2 === 1; F['trips.txt'].push(id + ',S,' + tid + ',' + (rev ? '' : id));
        pts.forEach((_, i) => { const j = rev ? pts.length - 1 - i : i; F['stop_times.txt'].push(tid + ',' + hm(t0 + i * 90) + ',' + hm(t0 + i * 90) + ',' + id + '_' + j + ',' + (i + 1)); });
      }
    });
    const parts = [], cd = []; let off = 0;
    for (const [name, lines] of Object.entries(F)) {
      const raw = Buffer.from(lines.join('\r\n') + '\r\n'), z = zlib.deflateRawSync(raw), nb = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(raw), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc(raw), 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
      parts.push(h, nb, z); cd.push(c, nb); off += 30 + nb.length + z.length;
    }
    const cdb = Buffer.concat(cd), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(F).length, 8); e.writeUInt16LE(Object.keys(F).length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
    res.writeHead(200, { 'Content-Type': 'application/zip' }); return res.end(Buffer.concat([...parts, cdb, e]));
  }
  if (u.pathname === '/roadworks-cifs') {
    // formato CIFS como o da Ville de Montréal; trechos das avenidas do simulador
    const now = Date.now(), iso = (t) => new Date(t).toISOString(), ids = Object.keys(R.roads);
    const take = (id, a, b) => R.roads[id].slice(a, b).map(([la, lo]) => la + ' ' + lo).join(' ');
    const ev = [];
    ids.slice(0, 6).forEach((id, i) => {
      const n = R.roads[id].length; if (n < 3) return;
      const a = Math.floor(n * 0.4), b = Math.min(n, a + 2);
      const kinds = [['ROAD_CLOSED', 'ROAD_CLOSED_CONSTRUCTION', 'Fermeture complète pour travaux de réfection (TESTE)'], ['HAZARD', 'HAZARD_ON_ROAD_LANE_CLOSED', 'Une voie fermée, travaux d\'aqueduc (TESTE)'], ['CONSTRUCTION', '', 'Travaux de chaussée (TESTE)']];
      const [type, subtype, description] = kinds[i % 3];
      ev.push({ id: 'TST-' + i, type, subtype, description, location: { street: id.replace(/_/g, ' '), direction: i % 2 ? 'ONE_DIRECTION' : 'BOTH_DIRECTIONS', polyline: take(id, a, b) }, starttime: iso(now - 86400000), endtime: iso(now + 7 * 86400000), source: { reference: 'TST', name: 'Ville de Montréal (TESTE)', url: 'https://montreal.ca/' }, creationtime: iso(now - 90000000), updatetime: iso(now - 3600000) });
    });
    ev.push({ id: 'TST-old', type: 'CONSTRUCTION', subtype: '', description: 'Obra que já terminou (não deve aparecer)', location: { street: 'x', direction: 'BOTH_DIRECTIONS', polyline: take(ids[0], 0, 2) }, starttime: iso(now - 9e8), endtime: iso(now - 86400000) });
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ incidents: ev, timestamp: iso(now) }));
  }
  if (u.pathname === '/__count') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ tomtomTiles: ttCount })); }
  if (u.pathname === '/vehiclePositions') {
    if (!req.headers.apikey) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/x-protobuf' }); return res.end(vehiclePositions());
  }
  res.writeHead(404); res.end();
}).listen(PORT, () => console.log(`[mock-city] trânsito em http://localhost:${PORT}/maps/orbis/traffic/flow/vector/tile/{z}/{x}/{y} e /v7/flow · ônibus em /vehiclePositions (${BUSES.length} ônibus fictícios)`));
