'use strict';
/*
 * Simulador local do aisstream.io, só para testes.
 * Imita o protocolo real: assinatura em até 3 s, mensagens
 * PositionReport / ShipStaticData no mesmo formato JSON.
 * Os navios são fictícios (nomes "TESTE", MMSI começando com 9).
 *
 *   node tools/mock-aisstream.js            (porta 9999)
 *   AIS_UPSTREAM_URL=ws://localhost:9999 AISSTREAM_API_KEY=teste node server.js
 */
const { WebSocketServer } = require('ws');
const PORT = Number(process.env.MOCK_PORT) || 9999;
const SPEEDUP = Number(process.env.MOCK_SPEEDUP) || 25; // acelera o movimento para ver algo em minutos

// eixo do canal (lat, lon), rio acima → rio abaixo
const CH = [[45.4905, -73.5300], [45.4985, -73.5385], [45.5030, -73.5460], [45.5065, -73.5455], [45.5100, -73.5440], [45.5135, -73.5420], [45.5175, -73.5410], [45.5215, -73.5402], [45.5290, -73.5360], [45.5375, -73.5300], [45.5520, -73.5225], [45.5730, -73.5105], [45.5800, -73.5050], [45.5905, -73.4975], [45.6030, -73.4890]];
const R = 6371000, D2R = Math.PI / 180;
const dist = (a, b) => { const x = (b[1] - a[1]) * D2R * Math.cos((a[0] + b[0]) / 2 * D2R), y = (b[0] - a[0]) * D2R; return Math.hypot(x, y) * R; };
const brg = (a, b) => { const x = (b[1] - a[1]) * Math.cos(a[0] * D2R), y = b[0] - a[0]; return (Math.atan2(x, y) / D2R + 360) % 360; };
const SEG = CH.slice(1).map((p, i) => dist(CH[i], p));
const TOTAL = SEG.reduce((a, b) => a + b, 0);
function along(m) {
  m = Math.max(0, Math.min(TOTAL - 1, m));
  for (let i = 0; i < SEG.length; i++) {
    if (m <= SEG[i]) { const t = m / SEG[i], a = CH[i], b = CH[i + 1]; return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, cog: brg(a, b) }; }
    m -= SEG[i];
  }
  return { lat: CH[CH.length - 1][0], lon: CH[CH.length - 1][1], cog: 0 };
}

const SHIPS = [
  // atracados nos terminais
  { mmsi: 900000001, name: 'TESTE CONTAINER ALFA', type: 71, A: 240, B: 54, C: 16, D: 16, dest: 'MONTREAL', moored: [45.5728, -73.5150, 52] },
  { mmsi: 900000002, name: 'TESTE CONTAINER BRAVO', type: 70, A: 180, B: 40, C: 14, D: 14, dest: 'CAMTR', moored: [45.5900, -73.5015, 50] },
  { mmsi: 900000003, name: 'TESTE GRANELEIRO', type: 70, A: 160, B: 39, C: 12, D: 12, dest: 'MONTREAL', moored: [45.5372, -73.5330, 30] },
  { mmsi: 900000004, name: 'TESTE CRUZEIRO', type: 60, A: 200, B: 50, C: 16, D: 16, dest: 'MONTREAL', moored: [45.5038, -73.5505, 20] },
  { mmsi: 900000006, name: 'TESTE CONTAINER DELTA', type: 71, A: 200, B: 44, C: 15, D: 15, dest: 'MONTREAL', moored: [45.5798, -73.5082, 46] },
  { mmsi: 900000005, name: 'TESTE CONTAINER CHARLIE', type: 71, A: 220, B: 40, C: 15, D: 15, dest: 'MONTREAL', moored: [45.5521, -73.5250, 40] },
  // em movimento
  { mmsi: 900000011, name: 'TESTE ENTRANDO', type: 70, A: 180, B: 45, C: 15, D: 15, dest: 'MONTREAL', sog: 9.5, dir: -1, start: TOTAL - 300 },
  { mmsi: 900000012, name: 'TESTE SAINDO', type: 80, A: 150, B: 33, C: 13, D: 13, dest: 'QUEBEC', sog: 10.5, dir: 1, start: 4200 },
  { mmsi: 900000013, name: 'TESTE SEAWAY', type: 70, A: 170, B: 30, C: 12, D: 12, dest: 'TORONTO', sog: 8.0, dir: -1, start: 6500 },
  { mmsi: 900000014, name: 'TESTE REBOCADOR', type: 52, A: 20, B: 10, C: 5, D: 5, dest: 'MONTREAL', sog: 6.0, dir: 1, start: 7400, loop: [7000, 11500] },
  // classe B e fora do trecho do diorama
  { mmsi: 900000021, name: 'TESTE VELEIRO', type: 36, A: 8, B: 3, C: 2, D: 2, classB: true, sog: 4.5, dir: 1, start: 2600, loop: [2300, 3600] },
  { mmsi: 900000031, name: 'TESTE TANQUE EST', type: 80, A: 150, B: 30, C: 12, D: 12, dest: 'MONTREAL EST', moored: [45.6350, -73.4790, 45] },
];
SHIPS.forEach(s => { s.pos = s.start || 0; });

function timeUtc() { return new Date().toISOString().replace('T', ' ').replace('Z', '000000 +0000 UTC'); }
function position(s) {
  if (s.moored) return { lat: s.moored[0], lon: s.moored[1], cog: 0, hdg: s.moored[2], sog: 0, nav: 5 };
  const p = along(s.pos);
  const cog = s.dir > 0 ? p.cog : (p.cog + 180) % 360;
  return { lat: p.lat, lon: p.lon, cog, hdg: Math.round(cog), sog: s.sog, nav: 0 };
}
function posMsg(s) {
  const p = position(s), type = s.classB ? 'StandardClassBPositionReport' : 'PositionReport';
  const body = { MessageID: s.classB ? 18 : 1, RepeatIndicator: 0, UserID: s.mmsi, Valid: true, Sog: p.sog, PositionAccuracy: true, Longitude: p.lon, Latitude: p.lat, Cog: p.cog, TrueHeading: p.hdg, Timestamp: new Date().getUTCSeconds(), Raim: false, CommunicationState: 0 };
  if (!s.classB) Object.assign(body, { NavigationalStatus: p.nav, RateOfTurn: 0, SpecialManoeuvreIndicator: 0, Spare: 0 });
  return { MessageType: type, MetaData: { MMSI: s.mmsi, MMSI_String: s.mmsi, ShipName: s.name.padEnd(20, ' '), latitude: p.lat, longitude: p.lon, time_utc: timeUtc() }, Message: { [type]: body } };
}
function staticMsg(s) {
  const p = position(s);
  if (s.classB) return { MessageType: 'StaticDataReport', MetaData: { MMSI: s.mmsi, ShipName: s.name, latitude: p.lat, longitude: p.lon, time_utc: timeUtc() }, Message: { StaticDataReport: { MessageID: 24, UserID: s.mmsi, Valid: true, PartNumber: false, ReportA: { Valid: true, Name: s.name }, ReportB: { Valid: true, ShipType: s.type, CallSign: 'TST' + (s.mmsi % 1000), Dimension: { A: s.A, B: s.B, C: s.C, D: s.D } } } } };
  const eta = new Date(Date.now() + 5 * 3600e3);
  return { MessageType: 'ShipStaticData', MetaData: { MMSI: s.mmsi, ShipName: s.name, latitude: p.lat, longitude: p.lon, time_utc: timeUtc() }, Message: { ShipStaticData: { MessageID: 5, UserID: s.mmsi, Valid: true, AisVersion: 0, ImoNumber: 9000000 + (s.mmsi % 1000), CallSign: 'TST' + (s.mmsi % 1000), Name: (s.name + '@@@@').padEnd(20, '@'), Type: s.type, Dimension: { A: s.A, B: s.B, C: s.C, D: s.D }, FixType: 1, Eta: { Month: eta.getUTCMonth() + 1, Day: eta.getUTCDate(), Hour: eta.getUTCHours(), Minute: eta.getUTCMinutes() }, MaximumStaticDraught: 9.5, Destination: s.dest || '', Dte: false, Spare: false } } };
}

const inside = (b, p) => { const [[a1, o1], [a2, o2]] = b; return p.lat >= Math.min(a1, a2) && p.lat <= Math.max(a1, a2) && p.lon >= Math.min(o1, o2) && p.lon <= Math.max(o1, o2); };
const wss = new WebSocketServer({ port: PORT, perMessageDeflate: true });
wss.on('connection', (ws) => {
  let sub = null;
  const deadline = setTimeout(() => { if (!sub) ws.close(4000, 'subscription not received in 3 seconds'); }, 3000);
  ws.on('message', (data) => {
    let m; try { m = JSON.parse(data); } catch { ws.send(JSON.stringify({ error: 'invalid json' })); return ws.close(); }
    if (!m.APIKey || !Array.isArray(m.BoundingBoxes)) { ws.send(JSON.stringify({ error: 'Api Key Is Not Valid' })); return ws.close(); }
    sub = m; clearTimeout(deadline);
    console.log('[mock] assinatura recebida', JSON.stringify({ BoundingBoxes: m.BoundingBoxes, FilterMessageTypes: m.FilterMessageTypes }));
    const send = (msg) => { if (ws.readyState !== 1) return; const pos = position(SHIPS.find(s => s.mmsi === msg.MetaData.MMSI)); if (sub.BoundingBoxes.some(b => inside(b, pos)) && (!sub.FilterMessageTypes || sub.FilterMessageTypes.includes(msg.MessageType))) ws.send(JSON.stringify(msg)); };
    SHIPS.forEach(s => { send(staticMsg(s)); send(posMsg(s)); });
    ws.timers = [
      setInterval(() => SHIPS.forEach(s => { if (!s.moored || Math.random() < 0.2) send(posMsg(s)); }), 2000),
      setInterval(() => SHIPS.forEach(s => send(staticMsg(s))), 30000),
    ];
  });
  ws.on('close', () => { clearTimeout(deadline); (ws.timers || []).forEach(clearInterval); });
});
setInterval(() => {
  SHIPS.forEach(s => {
    if (s.moored) return;
    s.pos += s.dir * s.sog * 0.5144 * SPEEDUP * 0.5;
    if (s.loop) { if (s.pos > s.loop[1]) { s.pos = s.loop[1]; s.dir = -1; } if (s.pos < s.loop[0]) { s.pos = s.loop[0]; s.dir = 1; } }
    else if (s.pos < 0 || s.pos > TOTAL) { s.pos = s.dir > 0 ? 0 : TOTAL; }
  });
}, 500);
console.log(`[mock] aisstream simulado em ws://localhost:${PORT} (canal ${Math.round(TOTAL)} m)`);
