'use strict';
// Simulador local de uma API ADS-B no formato "v2" (airplanes.live / adsb.lol), para testar
// sem internet:  node tools/mock-adsb.js   →  http://localhost:9998/v2/point/{lat}/{lon}/{r}
// Os voos são fictícios (indicativos TST..., hex f0000x) e se repetem em ciclos.
const http = require('http');
const PORT = Number(process.env.MOCK_ADSB_PORT) || 9998;
const D2R = Math.PI / 180, R = 6371000;

function offset(lat, lon, brg, m) {
  const d = m / R, b = brg * D2R, p1 = lat * D2R, l1 = lon * D2R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / D2R, l2 / D2R];
}
function dist(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * D2R / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin((lon2 - lon1) * D2R / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const CYHU = [45.5175, -73.4169], MONT_ROYAL = [45.5048, -73.5878];
const SIM = require('./yul-sim.json');
const t0 = Date.now();

// segue uma rota [lat, lon, pés|'G', nós], parado hold0 s no início e hold1 s no fim
function pathFlight(path, hold0, hold1) {
  const seg = []; let total = 0;
  for (let i = 1; i < path.length; i++) {
    const A = path[i - 1], B = path[i], d = dist(A[0], A[1], B[0], B[1]), v = Math.max(1.5, (A[3] + B[3]) / 2) * 0.5144;
    const brg = (Math.atan2(Math.sin((B[1] - A[1]) * D2R) * Math.cos(B[0] * D2R), Math.cos(A[0] * D2R) * Math.sin(B[0] * D2R) - Math.sin(A[0] * D2R) * Math.cos(B[0] * D2R) * Math.cos((B[1] - A[1]) * D2R)) / D2R + 360) % 360;
    seg.push({ t: d / v, brg: B[4] === 'push' ? (brg + 180) % 360 : brg }); total += d / v;   // no pushback o nariz fica para a frente
  }
  const alt = (v) => v === 'G' ? SIM.elev_ft : v;
  return {
    period: hold0 + total + hold1,
    at(s) {
      const P = path, last = P[P.length - 1];
      if (s < hold0) return { lat: P[0][0], lon: P[0][1], alt_baro: P[0][2] === 'G' ? 'ground' : P[0][2], gs: 0, track: seg[0].brg };
      s -= hold0;
      for (let i = 0; i < seg.length; i++) {
        if (s <= seg[i].t) {
          const A = P[i], B = P[i + 1], k = s / seg[i].t, ground = A[2] === 'G' && B[2] === 'G';
          const h = alt(A[2]) + (alt(B[2]) - alt(A[2])) * k;
          return { lat: A[0] + (B[0] - A[0]) * k, lon: A[1] + (B[1] - A[1]) * k, alt_baro: ground ? 'ground' : Math.round(h / 25) * 25,
            gs: Math.round(A[3] + (B[3] - A[3]) * k), track: seg[i].brg, baro_rate: ground ? undefined : Math.round((alt(B[2]) - alt(A[2])) / seg[i].t * 60) };
        }
        s -= seg[i].t;
      }
      return { lat: last[0], lon: last[1], alt_baro: last[2] === 'G' ? 'ground' : last[2], gs: 0, track: seg[seg.length - 1].brg };
    },
  };
}

// voos fictícios (indicativo TST..., hex f0000x)
const FLIGHTS = [
  Object.assign({ hex: 'f00001', flight: 'TST101', r: 'C-TSTA', t: 'A321', category: 'A3', delay: 0 }, pathFlight(SIM.arr1, 0, 150)),
  Object.assign({ hex: 'f00002', flight: 'TST202', r: 'C-TSTB', t: 'B77W', category: 'A5', delay: 200 }, pathFlight(SIM.arr2, 0, 150)),
  Object.assign({ hex: 'f00003', flight: 'TST303', r: 'C-TSTC', t: 'B38M', category: 'A3', delay: 0 }, pathFlight(SIM.dep1, 40, 20)),
  Object.assign({ hex: 'f00004', flight: 'TST404', r: 'C-TSTD', t: 'C172', category: 'A1', delay: 30 },
    pathFlight([[CYHU[0], CYHU[1], 'G', 0], [45.5165, -73.4300, 'G', 70], [45.515, -73.455, 900, 95], [45.512, -73.520, 2000, 105], [45.505, -73.600, 2800, 110], [45.490, -73.700, 3500, 110]], 30, 10)),
  { // helicóptero dando voltas no Mont Royal
    hex: 'f00005', flight: 'CTST5', r: 'C-TST5', t: 'B407', category: 'A7', period: 3600,
    at(s) {
      const w = 360 / 150, brg = (s * w) % 360, [lat, lon] = offset(MONT_ROYAL[0], MONT_ROYAL[1], brg, 1600);
      return { lat, lon, alt_baro: 1300, gs: 80, track: (brg + 90) % 360, baro_rate: 0 };
    },
  },
  Object.assign({ hex: 'f00006', flight: 'TST606', r: 'C-TSTF', t: 'B789', category: 'A5', delay: 80 },
    pathFlight([[45.420, -73.900, 36000, 470], [45.560, -73.500, 36000, 470], [45.700, -73.100, 36000, 470]], 0, 30)),
].concat(SIM.parked.map((g, i) => ({ // estacionados nos portões, com o transponder ligado
  // os de índice ímpar só aparecem na OpenSky simulada, com posição de minutos atrás
  // (como avião parado que quase não transmite), para testar a junção de fontes
  hex: 'f001' + String(i).padStart(2, '0'), flight: 'TST7' + (10 + i), r: 'C-TP' + i, t: i % 3 ? 'A320' : 'CRJ9', category: 'A3', period: 1e9, osOnly: i % 2 === 1,
  at: () => ({ lat: g.p[0], lon: g.p[1], alt_baro: 'ground', gs: 0, track: g.hdg }),
})));

function snapshot(lat, lon, rNm) {
  const now = Date.now(), s = (now - t0) / 1000, ac = [];
  for (const f of FLIGHTS) {
    const local = s - (f.delay || 0);
    if (local < 0) continue;
    const st = f.at(local % f.period);
    if (!st) continue;
    if (f.osOnly) continue;
    if (dist(lat, lon, st.lat, st.lon) > rNm * 1852) continue;
    ac.push({
      hex: f.hex, type: 'adsb_icao', flight: f.flight.padEnd(8, ' '), r: f.r, t: f.t, category: f.category,
      lat: +st.lat.toFixed(6), lon: +st.lon.toFixed(6), alt_baro: st.alt_baro, gs: st.gs, track: st.track,
      baro_rate: st.baro_rate, squawk: '1200', emergency: 'none', seen_pos: 0.4, seen: 0.2, messages: 1000,
    });
  }
  return { ac, msg: 'No error', now, total: ac.length, ctime: now, ptime: 1 };
}

// OpenSky simulada: POST /opensky/token e GET /opensky/states/all?lamin=..
function openskyStates() {
  const now = Date.now(), s = (now - t0) / 1000, states = [];
  for (const f of FLIGHTS) {
    const local = s - (f.delay || 0);
    if (local < 0) continue;
    const st = f.at(local % f.period);
    if (!st) continue;
    const g = st.alt_baro === 'ground', tp = Math.floor((f.osOnly ? now - 300000 : now - 4000) / 1000);
    states.push([f.hex, f.flight.padEnd(8, ' '), 'Canada', tp, tp, st.lon, st.lat, g ? null : st.alt_baro / 3.28084, g,
      st.gs / 1.943844, st.track, (st.baro_rate || 0) / 196.85, null, g ? null : st.alt_baro / 3.28084, '1200', false, 0, 4]);
  }
  return { time: Math.floor(now / 1000), states };
}

let last = 0;
http.createServer((req, res) => {
  if (req.url === '/opensky/token' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ access_token: 'tok-teste', expires_in: 1800, token_type: 'Bearer' }));
  }
  if (req.url.startsWith('/opensky/states/all')) {
    if (req.headers.authorization !== 'Bearer tok-teste') { res.writeHead(401); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(openskyStates()));
  }
  const m = /^\/v2\/point\/(-?[\d.]+)\/(-?[\d.]+)\/([\d.]+)\/?$/.exec(req.url);
  if (!m) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"msg":"not found"}'); }
  const now = Date.now();
  // mesmo limite das APIs reais: 1 requisição por segundo
  if (now - last < 1000) { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('{"msg":"rate limited"}'); }
  last = now;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(snapshot(Number(m[1]), Number(m[2]), Math.min(250, Number(m[3])))));
}).listen(PORT, () => console.log(`[mock-adsb] http://localhost:${PORT}/v2/point/{lat}/{lon}/{r}  (${FLIGHTS.length} voos fictícios)`));
