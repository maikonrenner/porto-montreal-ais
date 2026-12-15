'use strict';
/*
 * Montréal · navios (AIS) e aviões (ADS-B) em tempo real
 *
 * Uma única conexão com o aisstream.io (a chave fica só aqui no servidor) e uma
 * consulta ADS-B a cada poucos segundos alimentam todos os navegadores. O servidor:
 *   1. assina a área do porto (Victoria Bridge → Pointe-aux-Trembles)
 *   2. junta posição (PositionReport / Classe B) com dados estáticos (nome, tipo, destino, ETA)
 *   3. consulta os aviões num raio em volta de Montréal em várias fontes ao mesmo tempo
 *      (airplanes.live, adsb.lol, adsb.fi e, com credenciais, OpenSky) e junta pelo código ICAO
 *   4. envia ao navegador por WebSocket em /live e por REST em /api/vessels e /api/aircraft
 *   5. serve o diorama (pasta public/)
 *
 * Variáveis de ambiente:
 *   AISSTREAM_API_KEY  chave do aisstream.io (sem ela o servidor roda só com aviões)
 *   PORT               porta HTTP (padrão 8080)
 *   AIS_BBOX           latMin,lonMin,latMax,lonMax (padrão: área do porto)
 *   AIS_TTL_MIN        minutos sem posição até remover o navio (padrão 30)
 *   AIS_UPSTREAM_URL   só para testes com o simulador local (tools/mock-aisstream.js)
 *   ADSB_URL           modelos de URL separados por vírgula, com {lat} {lon} {r}
 *                      (padrão: airplanes.live e, se falhar, adsb.lol)
 *   ADSB_CENTER        lat,lon do centro da consulta (padrão 45.49,-73.64)
 *   ADSB_RADIUS_NM     raio em milhas náuticas (padrão 25, máximo 250)
 *   ADSB_POLL_S        intervalo entre consultas em segundos (padrão 6, mínimo 2)
 *   ADSB_DISABLED      1 para desligar os aviões
 *   ADSB_USER_AGENT    identificação enviada às fontes ADS-B
 *   ADSB_AIR_TTL_S     segundos no mapa sem posição nova, no ar (padrão 60)
 *   ADSB_GROUND_TTL_MIN minutos no mapa sem posição nova, parado no solo (padrão 20)
 *   OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET  credenciais OAuth2 da OpenSky (opcional)
 *   OPENSKY_POLL_S     intervalo da OpenSky em segundos (padrão 30)
 *   ATC_AIRPORTS       aeroportos do áudio da torre (LiveATC), padrão CYUL,CYHU
 *   ATC_RELAY          local (padrão: só no próprio computador e na rede de casa) ou off
 *   TOMTOM_API_KEY     chave grátis da TomTom (sem cartão) para o trânsito; sem ela, o diorama simula o pico
 *   TOMTOM_MONTHLY_BUDGET  máximo de tiles por mês (padrão 150000, abaixo da cota grátis); o intervalo se ajusta
 *   TOMTOM_ZOOM        zoom dos tiles de trânsito (padrão: 12, ou 13 se o 12 vier sem avenidas)
 *   TRAFFIC_PROVIDER   auto (padrão), tomtom, here (HERE_API_KEY; pede cartão) ou geojson (TRAFFIC_URL própria)
 *   TRAFFIC_POLL_S     intervalo mínimo entre consultas de trânsito em segundos (padrão 120)
 *   TRAFFIC_ALWAYS     1 para consultar mesmo sem ninguém com o diorama aberto
 *   TRAFFIC_BBOX       latMin,lonMin,latMax,lonMax da área de trânsito e ônibus (padrão: área do mapa)
 *   STM_API_KEY        chave da STM para os ônibus (GTFS-realtime); STM_GTFSRT_URL e STM_API_HEADER se mudarem
 *   BUS_POLL_S         segundos entre consultas dos ônibus (padrão 20)
 *   STM_STATUS_URL     estado do serviço da STM (métro e avisos); padrão: API i3 v2 "etatservice"
 *   STM_STATUS_POLL_S  segundos entre consultas do estado do serviço (padrão 60)
 *   PARK_POLL_S        segundos entre consultas dos tempos de espera do La Ronde (padrão 300; sem chave)
 *   PARK_DISABLED=1    desliga os tempos de espera do La Ronde
 *   ROADWORK_DISABLED=1  desliga as obras e interdições da Ville de Montréal (sem chave). ROADWORK_URL, ROADWORK_POLL_S
 *   WEATHER_URL        outra fonte de clima no formato da Open-Meteo (padrão: Open-Meteo, sem chave)
 *   CAM_DISABLED=1     desliga as câmeras de trânsito (Québec 511 e Ville de Montréal; sem chave). CAM_MTMD_URL, CAM_VDM_URL, CAM_BBOX, CAM_LIST_H, CAM_IMG_S
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocket, WebSocketServer } = require('ws');
const { createCityFeeds } = require('./lib/city');
const { createParkFeed } = require('./lib/park');
const { createCameraFeed } = require('./lib/cameras');
const { createRoadworkFeed } = require('./lib/roadworks');
const { createSchedule } = require('./lib/gtfs');
const { createImpact } = require('./lib/impact');
const { createRiver } = require('./lib/river');
const { createAtc } = require('./lib/atc');
const { createChronoFeeds } = require('./lib/chrono');

// lê o arquivo .env se existir (Node 20.12+)
(function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  if (typeof process.loadEnvFile === 'function') { try { process.loadEnvFile(file); return; } catch { /* lê abaixo */ } }
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
})();

const CFG = {
  apiKey: (process.env.AISSTREAM_API_KEY || '').trim(),
  // fonte dos navios: Open Waters (padrão; fluxo aberto, sem chave, que inclui o que o aisstream recebe) ou aisstream.io
  // (encerra em 31/12/2026). AIS_PROVIDER=aisstream volta ao antigo; AIS_PROVIDER=off desliga.
  aisProvider: (process.env.AIS_PROVIDER || 'openwaters').trim().toLowerCase(),
  upstream: process.env.AIS_UPSTREAM_URL || ((process.env.AIS_PROVIDER || 'openwaters').trim().toLowerCase() === 'aisstream' ? 'wss://stream.aisstream.io/v0/stream' : 'wss://ais.openwaters.io/v1/stream'),
  userAgent: (process.env.AIS_USER_AGENT || 'terminal-viau-diorama/1.0 (local)').trim(),
  port: Number(process.env.PORT) || 8080,
  bbox: (process.env.AIS_BBOX || '45.44,-73.66,45.70,-73.40').split(',').map(Number),
  ttlMs: (Number(process.env.AIS_TTL_MIN) || 30) * 60 * 1000,
  publicDir: path.join(__dirname, 'public'),
  cacheFile: path.join(__dirname, 'data', 'vessels.json'),
  adsb: {
    disabled: /^(1|true|yes|sim)$/i.test((process.env.ADSB_DISABLED || '').trim()),
    urls: (process.env.ADSB_URL || 'https://api.airplanes.live/v2/point/{lat}/{lon}/{r},https://api.adsb.lol/v2/point/{lat}/{lon}/{r},https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{r}')
      .split(',').map((u) => u.trim()).filter(Boolean),
    center: (process.env.ADSB_CENTER || '45.49,-73.64').split(',').map(Number),
    radiusNm: Math.min(250, Math.max(1, Number(process.env.ADSB_RADIUS_NM) || 25)),
    pollMs: Math.max(2, Number(process.env.ADSB_POLL_S) || 6) * 1000,
    userAgent: (process.env.ADSB_USER_AGENT || 'montreal-diorama/1.0').trim(),
    // tempo que um avião fica no mapa sem posição nova: no ar e parado no solo
    airTtlMs: Math.max(20, Number(process.env.ADSB_AIR_TTL_S) || 60) * 1000,
    groundTtlMs: Math.max(1, Number(process.env.ADSB_GROUND_TTL_MIN) || 20) * 60 * 1000,
  },
  opensky: {
    id: (process.env.OPENSKY_CLIENT_ID || '').trim(),
    secret: (process.env.OPENSKY_CLIENT_SECRET || '').trim(),
    disabled: /^(1|true|yes|sim)$/i.test((process.env.OPENSKY_DISABLED || '').trim()),
    // 1 crédito por consulta (área pequena); 4000 créditos/dia na conta grátis -> 30 s gasta 2880
    pollMs: Math.max(10, Number(process.env.OPENSKY_POLL_S) || 30) * 1000,
    tokenUrl: (process.env.OPENSKY_TOKEN_URL || 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token').trim(),
    statesUrl: (process.env.OPENSKY_URL || 'https://opensky-network.org/api/states/all').trim(),
  },
};
CFG.openWaters = CFG.aisProvider === 'openwaters';
CFG.aisOn = CFG.openWaters || (CFG.aisProvider === 'aisstream' && !!CFG.apiKey);
if (!CFG.aisOn) console.warn('Navios no modo simulado (AIS_PROVIDER=off, ou aisstream sem AISSTREAM_API_KEY; veja .env.example).');
// trânsito e ônibus (lib/city.js); as mensagens vão para os navegadores conectados
const city = createCityFeeds(process.env, (what) => {
  if (what === 'status') broadcast({ type: 'status', ...statusPayload() });
  else if (what === 'traffic') { const m = city.trafficMsg(); if (m) broadcast(m); }
  else if (what === 'buses') { const m = city.busesMsg(); if (m) broadcast(m); }
  else if (what === 'stmStatus') { const m = city.stmMsg(); if (m) broadcast(m); }
}, { viewers: () => (wss ? wss.clients.size : 0) });   // sem ninguém olhando, as consultas de trânsito e ônibus param
// tempos de espera do La Ronde (sem chave)
const cams = createCameraFeed(process.env);
const roadworks = createRoadworkFeed(process.env);
const schedule = createSchedule(process.env, __dirname);
// clima de agora em Montréal (Open-Meteo, sem chave): o diorama abre no tempo real; cache de 5 min
const WEATHER_URL = process.env.WEATHER_URL || 'https://api.open-meteo.com/v1/forecast?latitude=45.5017&longitude=-73.5673&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,cloud_cover&timezone=America%2FToronto&wind_speed_unit=kmh';
const wx = { at: 0, data: null, p: null };
async function weatherNow() {
  if (wx.data && Date.now() - wx.at < 5 * 60000) return wx.data;
  if (!wx.p) wx.p = (async () => {
    try {
      const r = await fetch(WEATHER_URL, { headers: { 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); if (!j.current) throw new Error('sem dados');
      wx.data = { source: 'Open-Meteo', at: Date.now(), current: j.current }; wx.at = Date.now();
    } finally { wx.p = null; }
  })();
  await wx.p; return wx.data;
}
const impact = createImpact(process.env, __dirname, { traffic: () => city.traffic, weather: weatherNow, roadworks: () => roadworks.S.list, touch: () => city.touch() });
const atc = createAtc(process.env, __dirname);
// tempo real Chrono SAEIV (exo trens/ônibus + RTL; chave em CHRONO_API_KEY) — mesma chave para todas, muda o código na URL
const chrono = createChronoFeeds(process.env, (what) => {
  if (what === 'status') broadcast({ type: 'status', ...statusPayload() });
  else if (what === 'vehicles') { const m = chrono.msg(); if (m) broadcast(m); }
});
const river = createRiver(process.env);
const park = createParkFeed(process.env, (what) => {
  if (what === 'status') broadcast({ type: 'status', ...statusPayload() });
  else if (what === 'parkWaits') { const m = park.msg(); if (m) broadcast(m); }
}, { viewers: () => (wss ? wss.clients.size : 0) });
if (CFG.adsb.center.length !== 2 || CFG.adsb.center.some(Number.isNaN)) {
  console.error('ADSB_CENTER inválido. Use lat,lon');
  process.exit(1);
}
if (CFG.bbox.length !== 4 || CFG.bbox.some(Number.isNaN)) {
  console.error('AIS_BBOX inválido. Use latMin,lonMin,latMax,lonMax');
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Tabelas AIS                                                          */
/* ------------------------------------------------------------------ */
const MESSAGE_TYPES = [
  'PositionReport',               // classe A (navios comerciais): tipos 1, 2, 3
  'StandardClassBPositionReport', // classe B (barcos menores, lazer): tipo 18
  'ExtendedClassBPositionReport', // classe B com nome e tipo: tipo 19
  'ShipStaticData',               // classe A: nome, IMO, tipo, dimensões, destino, ETA: tipo 5
  'StaticDataReport',             // classe B: nome e tipo: tipo 24
];
const NAV_STATUS = {
  0: 'Navegando a motor', 1: 'Fundeado', 2: 'Sem governo', 3: 'Manobra restrita',
  4: 'Restrito pelo calado', 5: 'Atracado', 6: 'Encalhado', 7: 'Pescando',
  8: 'Navegando a vela', 11: 'Rebocando a ré', 12: 'Empurrando', 14: 'AIS-SART', 15: 'Não informado',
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
  cargo: 'Cargueiro', tanker: 'Navio-tanque', passenger: 'Passageiros', hsc: 'Alta velocidade', tug: 'Rebocador',
  pilot: 'Lancha de prático', sar: 'Busca e salvamento', law: 'Polícia/fiscalização', sailing: 'Veleiro',
  pleasure: 'Embarcação de lazer', fishing: 'Pesqueiro', dredger: 'Draga', military: 'Militar', other: 'Outro', unknown: 'Tipo não informado',
};

/* ------------------------------------------------------------------ */
/* Estado dos navios                                                    */
/* ------------------------------------------------------------------ */
const vessels = new Map();   // mmsi -> registro
const dirty = new Set();     // mmsi alterados desde o último envio
let upstreamState = CFG.aisOn ? 'connecting' : 'disabled';
let lastMessageAt = 0;
let lastError = null;
let messagesTotal = 0;

const clean = (s) => (typeof s === 'string' ? s.replace(/@+/g, ' ').replace(/\s+/g, ' ').trim() : '') || null;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function vessel(mmsi) {
  let v = vessels.get(mmsi);
  if (!v) {
    v = { mmsi, name: null, callsign: null, imo: null, type: null, cls: null, lat: null, lon: null, sog: null, cog: null, heading: null,
      navStatus: null, length: null, width: null, draught: null, destination: null, eta: null, posAt: 0, staticAt: 0 };
    vessels.set(mmsi, v);
  }
  return v;
}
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
function parseTime(s) {
  if (typeof s !== 'string') return 0;
  const t = Date.parse(s.replace(/ \+0000 UTC$/, 'Z').replace(' ', 'T'));
  return Number.isFinite(t) ? t : 0;
}

function onAis(m) {
  const type = m.MessageType;
  const body = m.Message && m.Message[type];
  const meta = m.MetaData || {};
  if (!body) return;
  const mmsi = Number(meta.MMSI || body.UserID);
  if (!mmsi) return;
  const v = vessel(mmsi);
  const metaName = clean(meta.ShipName);
  if (metaName && !v.name) v.name = metaName;
  const now = Date.now();

  switch (type) {
    case 'PositionReport':
    case 'StandardClassBPositionReport':
    case 'ExtendedClassBPositionReport': {
      const lat = num(body.Latitude) ?? num(meta.Latitude) ?? num(meta.latitude);
      const lon = num(body.Longitude) ?? num(meta.Longitude) ?? num(meta.longitude);
      if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;
      v.lat = lat; v.lon = lon;
      v.sog = num(body.Sog) != null && body.Sog < 102.2 ? body.Sog : null;
      v.cog = num(body.Cog) != null && body.Cog < 360 ? body.Cog : null;
      v.heading = num(body.TrueHeading) != null && body.TrueHeading < 360 ? body.TrueHeading : null;
      v.cls = type === 'PositionReport' ? 'A' : 'B';
      if (type === 'PositionReport') v.navStatus = num(body.NavigationalStatus);
      if (type === 'ExtendedClassBPositionReport') {
        v.name = clean(body.Name) || v.name;
        if (body.Type) v.type = body.Type;
        setDims(v, body.Dimension);
      }
      v.posAt = parseTime(meta.time_utc) || now;
      break;
    }
    case 'ShipStaticData':
      v.name = clean(body.Name) || v.name;
      v.callsign = clean(body.CallSign) || v.callsign;
      v.imo = body.ImoNumber || v.imo;
      if (body.Type) v.type = body.Type;
      setDims(v, body.Dimension);
      v.draught = num(body.MaximumStaticDraught) || v.draught;
      v.destination = clean(body.Destination) || v.destination;
      v.eta = etaIso(body.Eta) || v.eta;
      v.staticAt = now;
      break;
    case 'StaticDataReport':
      if (body.ReportA && body.ReportA.Valid) v.name = clean(body.ReportA.Name) || v.name;
      if (body.ReportB && body.ReportB.Valid) {
        if (body.ReportB.ShipType) v.type = body.ReportB.ShipType;
        v.callsign = clean(body.ReportB.CallSign) || v.callsign;
        setDims(v, body.ReportB.Dimension);
      }
      v.staticAt = now;
      break;
    default:
      return;
  }
  if (v.lat != null) dirty.add(mmsi);
}

function publicVessel(v) {
  const cat = category(v.type);
  return {
    mmsi: v.mmsi, name: v.name, callsign: v.callsign, imo: v.imo, type: v.type, category: cat, typeText: CATEGORY_PT[cat],
    cls: v.cls, lat: v.lat, lon: v.lon, sog: v.sog, cog: v.cog, heading: v.heading,
    navStatus: v.navStatus, navStatusText: v.navStatus != null ? (NAV_STATUS[v.navStatus] || 'Outro') : null,
    length: v.length, width: v.width, draught: v.draught, destination: v.destination, eta: v.eta, posAt: v.posAt,
    // distâncias da antena GPS até proa (A), popa (B), bombordo (C) e boreste (D): a maquete usa para pôr o casco no lugar certo
    dimA: v.dimA ?? null, dimB: v.dimB ?? null, dimC: v.dimC ?? null, dimD: v.dimD ?? null,
  };
}
const positioned = () => [...vessels.values()].filter((v) => v.lat != null).map(publicVessel);

/* ------------------------------------------------------------------ */
/* Conexão com o aisstream.io                                           */
/* ------------------------------------------------------------------ */
let up = null, backoff = 1000, keepAlive = null, awaitingPong = false;
function connectUpstream() {
  setUpstream('connecting');
  // a Open Waters recusa conexão sem User-Agent que identifique o app
  up = new WebSocket(CFG.upstream, { perMessageDeflate: true, handshakeTimeout: 10000, headers: { 'User-Agent': CFG.userAgent } });
  up.on('open', () => {
    // o aisstream fecha a conexão se a assinatura não chegar em 3 s; a Open Waters (v1) usa o próprio formato
    const [latMin, lonMin, latMax, lonMax] = CFG.bbox;
    up.send(JSON.stringify(CFG.openWaters
      ? { type: 'subscribe', bbox: [[latMin, lonMin, latMax, lonMax]] }
      : { APIKey: CFG.apiKey, BoundingBoxes: [[[latMin, lonMin], [latMax, lonMax]]], FilterMessageTypes: MESSAGE_TYPES }));
    backoff = 1000; awaitingPong = false; lastError = null;
    setUpstream('connected');
    console.log('[ais] conectado; área', CFG.bbox.join(', '));
    clearInterval(keepAlive);
    keepAlive = setInterval(() => {
      if (!up || up.readyState !== WebSocket.OPEN) return;
      if (awaitingPong || Date.now() - lastMessageAt > 10 * 60 * 1000 && lastMessageAt) { console.warn('[ais] conexão parada, reconectando'); up.terminate(); return; }
      awaitingPong = true; up.ping();
    }, 30000);
  });
  up.on('pong', () => { awaitingPong = false; });
  up.on('message', (data) => {
    lastMessageAt = Date.now(); messagesTotal++;
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.error) { lastError = String(m.error); console.error('[ais] erro do provedor:', lastError); setUpstream('error'); return; }
    if (m.MessageType === 'SubscriptionConfirmation') { console.log('[ais] assinatura confirmada', JSON.stringify(m.Message || {})); return; }
    if (CFG.openWaters) {
      // Open Waters v1: welcome/ack/error e eventos; o evento vira o envelope do aisstream (mesmos nomes de mensagem)
      if (m.type === 'welcome') { console.log('[ais] Open Waters:', m.role, JSON.stringify(m.limits || {})); return; }
      if (m.type === 'error') { lastError = String(m.message || m.error || 'erro'); console.error('[ais] erro do provedor:', lastError); return; }
      if (m.type !== 'event' || !m.msg_type || !MESSAGE_TYPES.includes(m.msg_type)) return;
      onAis({ MessageType: m.msg_type, Message: { [m.msg_type]: m.message }, MetaData: { MMSI: m.mmsi, latitude: m.lat, longitude: m.lon, time_utc: m.time } });
      return;
    }
    onAis(m);
  });
  up.on('error', (e) => { lastError = e.message; console.error('[ais] erro:', e.message); });
  up.on('close', (code, reason) => {
    clearInterval(keepAlive);
    const r = reason && reason.toString();
    if (r) lastError = r;
    setUpstream(upstreamState === 'error' ? 'error' : 'disconnected');
    console.warn(`[ais] conexão fechada (${code}${r ? ': ' + r : ''}); nova tentativa em ${backoff / 1000}s`);
    setTimeout(connectUpstream, backoff);
    backoff = Math.min(backoff * 2, 60000);
  });
}
function setUpstream(s) {
  upstreamState = s;
  broadcast({ type: 'status', ...statusPayload() });
}
const statusPayload = () => ({
  upstream: upstreamState, lastMessageAt, error: lastError, vessels: positioned().length, bbox: CFG.bbox,
  adsb: { state: air.state, error: air.error, source: air.source, lastAt: air.at, aircraft: air.list.length, ground: air.list.filter((a) => a.ground).length,
    sources: air.srcs.map((x) => ({ name: x.name, ok: x.ok, n: x.n, error: x.error })) },
  ...city.status(),
  ...chrono.status(),
  ...park.status(),
  ...cams.status(),
  ...roadworks.status(),
  ...schedule.status(),
  ...impact.status(),
});

/* ------------------------------------------------------------------ */
/* Aviões: ADS-B por consulta periódica                                 */
/* ------------------------------------------------------------------ */
// Várias fontes ao mesmo tempo, juntadas pelo código ICAO (hex):
//  - readsb/"v2" (airplanes.live, adsb.lol, adsb.fi): { ac: [...], now }
//    alt_baro em pés ou "ground"; gs em nós; baro_rate em pés/min; seen_pos em s
//  - OpenSky Network (states/all, OAuth2), se OPENSKY_CLIENT_ID/SECRET existirem
// Cada fonte vê receptores diferentes; juntando, aparecem mais aviões no solo.
// Fica a posição mais recente de cada avião. No solo, parado, ele fica no mapa
// até ADSB_GROUND_TTL_MIN sem posição nova (muitos só transmitem de vez em quando).
const air = { state: CFG.adsb.disabled ? 'disabled' : 'connecting', error: null, source: null, at: 0, list: [], timer: null,
  store: new Map(), srcs: [] };
function normAircraft(a, nowMs) {
  if (!a || typeof a.hex !== 'string') return null;
  const lat = num(a.lat), lon = num(a.lon);
  if (lat == null || lon == null) return null;
  const seen = num(a.seen_pos) ?? num(a.seen) ?? 0;
  const ground = a.alt_baro === 'ground';
  const alt = ground ? 0 : (num(a.alt_baro) ?? num(a.alt_geom));
  const callsign = typeof a.flight === 'string' ? a.flight.trim() || null : null;
  return {
    hex: a.hex.toLowerCase().replace(/^~/, ''), callsign, reg: typeof a.r === 'string' ? a.r : null, type: typeof a.t === 'string' ? a.t : null,
    desc: typeof a.desc === 'string' ? a.desc : null, category: typeof a.category === 'string' ? a.category : null,
    lat, lon, alt, ground, gs: num(a.gs), track: num(a.track) ?? num(a.true_heading) ?? num(a.mag_heading),
    vrate: num(a.baro_rate) ?? num(a.geom_rate), squawk: typeof a.squawk === 'string' ? a.squawk : null,
    emergency: typeof a.emergency === 'string' && a.emergency !== 'none' ? a.emergency : null,
    posAt: nowMs - seen * 1000,
  };
}
// vetor de estado da OpenSky: [icao24, callsign, país, time_position, last_contact, lon, lat,
// baro_altitude(m), on_ground, velocity(m/s), true_track, vertical_rate(m/s), sensors, geo_altitude(m), squawk, spi, position_source, category]
const OS_CAT = ['', '', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B1', 'B2', 'B3', 'B4', '', 'B6', 'B7', 'C1', 'C2', 'C3'];
function normOpenSky(v) {
  if (!Array.isArray(v) || typeof v[0] !== 'string') return null;
  const lat = num(v[6]), lon = num(v[5]);
  if (lat == null || lon == null) return null;
  const ground = v[8] === true, m = num(v[7]) ?? num(v[13]);
  const ms = num(v[9]), vr = num(v[11]);
  return {
    hex: v[0].toLowerCase(), callsign: typeof v[1] === 'string' ? v[1].trim() || null : null, reg: null, type: null, desc: null,
    category: num(v[17]) != null ? (OS_CAT[v[17]] || null) : null,
    lat, lon, alt: ground ? 0 : (m != null ? Math.round(m * 3.28084) : null), ground,
    gs: ms != null ? ms * 1.943844 : null, track: num(v[10]), vrate: vr != null ? Math.round(vr * 196.85) : null,
    squawk: typeof v[14] === 'string' ? v[14] : null,
    emergency: v[14] === '7700' ? 'general' : v[14] === '7600' ? 'nordo' : v[14] === '7500' ? 'unlawful' : null,
    posAt: (num(v[3]) ?? num(v[4]) ?? Date.now() / 1000) * 1000,
  };
}
function adsbUrl(tpl) {
  const [lat, lon] = CFG.adsb.center;
  return tpl.replace('{lat}', lat.toFixed(4)).replace('{lon}', lon.toFixed(4)).replace('{r}', String(Math.round(CFG.adsb.radiusNm)));
}
function setAir(state, error, force) {
  const changed = force || state !== air.state || (error || null) !== air.error;
  air.state = state; air.error = error || null;
  if (changed) broadcast({ type: 'status', ...statusPayload() });
}
// junta um avião de uma fonte no estoque
function airMerge(a, src) {
  const old = air.store.get(a.hex);
  if (old && old.posAt > a.posAt + 500) {
    // posição mais velha que a guardada: só completa dados que faltam
    for (const k of ['callsign', 'reg', 'type', 'desc', 'category', 'squawk']) if (!old[k] && a[k]) old[k] = a[k];
    old.srcs.add(src);
    return;
  }
  const rec = { ...a, srcs: old ? old.srcs : new Set() };
  rec.srcs.add(src);
  if (old) for (const k of ['callsign', 'reg', 'type', 'desc', 'category']) if (!rec[k] && old[k]) rec[k] = old[k];
  // parado no solo desde quando (para saber se pode ficar mais tempo no mapa)
  const still = a.ground && (a.gs == null || a.gs < 3);
  rec.stillSince = still ? (old && old.stillSince ? old.stillSince : a.posAt) : 0;
  air.store.set(a.hex, rec);
}
function airPublish() {
  const now = Date.now(), list = [];
  for (const [hex, r] of air.store) {
    const age = now - r.posAt;
    const ttl = r.ground && r.stillSince ? CFG.adsb.groundTtlMs : r.ground ? 3 * CFG.adsb.airTtlMs : CFG.adsb.airTtlMs;
    if (age > ttl) { air.store.delete(hex); continue; }
    const { srcs, stillSince, posAt, ...pub } = r;
    pub.seen = Math.round(age / 1000);
    pub.src = [...srcs].join('+');
    list.push(pub);
  }
  air.list = list;
  air.at = now;
  const ok = air.srcs.filter((s) => s.ok).map((s) => s.name);
  const src = ok.join(' + ') || null, srcChanged = src !== air.source;
  air.source = src;
  if (ok.length) setAir('connected', null, srcChanged);
  else if (air.srcs.every((s) => s.fails > 0)) {
    setAir('error', air.srcs.map((s) => s.name + ': ' + s.error).join('; '));
  }
  broadcast({ type: 'aircraft', aircraft: list, at: air.at, sent: now });
}
async function airFetch(url, headers) {
  const res = await fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': CFG.adsb.userAgent, ...headers }, signal: AbortSignal.timeout(10000) });
  if (res.status === 429) throw new Error('limite de requisições (429)');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
function readsbSource(tpl) {
  const url = adsbUrl(tpl);
  return { name: new URL(url).host, pollMs: CFG.adsb.pollMs, async poll() {
    const data = await airFetch(url);
    const arr = data && (Array.isArray(data.ac) ? data.ac : Array.isArray(data.aircraft) ? data.aircraft : null);
    if (!arr) throw new Error('resposta sem a lista "ac"');
    // "now" da resposta (ms) corrige o relógio de seen_pos
    const nowMs = num(data.now) && Math.abs(data.now - Date.now()) < 120000 ? data.now : Date.now();
    return arr.map((a) => normAircraft(a, nowMs)).filter(Boolean);
  } };
}
function openSkySource() {
  const [lat, lon] = CFG.adsb.center, dLat = CFG.adsb.radiusNm / 60, dLon = dLat / Math.cos(lat * Math.PI / 180);
  const q = `?lamin=${(lat - dLat).toFixed(3)}&lomin=${(lon - dLon).toFixed(3)}&lamax=${(lat + dLat).toFixed(3)}&lomax=${(lon + dLon).toFixed(3)}&extended=1`;
  let token = null, tokenExp = 0;
  async function getToken() {
    if (token && Date.now() < tokenExp - 60000) return token;
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: CFG.opensky.id, client_secret: CFG.opensky.secret });
    const res = await fetch(CFG.opensky.tokenUrl, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('token OpenSky HTTP ' + res.status + (res.status === 401 ? ' (confira OPENSKY_CLIENT_ID/SECRET)' : ''));
    const j = await res.json();
    token = j.access_token; tokenExp = Date.now() + (Number(j.expires_in) || 1800) * 1000;
    return token;
  }
  return { name: 'opensky-network.org', pollMs: CFG.opensky.pollMs, async poll() {
    const tk = await getToken();
    let data;
    try { data = await airFetch(CFG.opensky.statesUrl + q, { Authorization: 'Bearer ' + tk }); }
    catch (e) { if (/HTTP 401/.test(e.message)) token = null; throw e; }
    return (data && Array.isArray(data.states) ? data.states : []).map(normOpenSky).filter(Boolean);
  } };
}
function startAdsb() {
  air.srcs = CFG.adsb.urls.map(readsbSource);
  if (CFG.opensky.id && CFG.opensky.secret && !CFG.opensky.disabled) air.srcs.push(openSkySource());
  air.srcs.forEach((s, i) => { s.ok = false; s.fails = 0; s.error = null; s.n = 0; });
  const run = async (s) => {
    let next = s.pollMs;
    try {
      const list = await s.poll();
      for (const a of list) airMerge(a, s.name);
      if (s.fails) console.log(`[adsb] ${s.name} de volta`);
      s.ok = true; s.fails = 0; s.error = null; s.n = list.length;
    } catch (e) {
      s.fails++; s.ok = false;
      s.error = (e && e.name === 'TimeoutError') ? 'sem resposta em 10 s' : (e && e.message) || String(e);
      if (s.fails <= 3 || s.fails % 20 === 0) console.warn(`[adsb] ${s.name}: ${s.error}`);
      next = Math.min(300000, s.pollMs * Math.pow(2, Math.min(5, s.fails)));
    }
    s.timer = setTimeout(() => run(s), next);
  };
  // fontes desencontradas para não bater juntas
  air.srcs.forEach((s, i) => setTimeout(() => run(s), i * 700));
  air.timer = setInterval(airPublish, CFG.adsb.pollMs);
  setTimeout(airPublish, 2500);
}

/* ------------------------------------------------------------------ */
/* Servidor HTTP + WebSocket para o navegador                          */
/* ------------------------------------------------------------------ */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon' };
// imagem fixa da Garde côtière (renovada a cada 30 min na fonte); guardada 5 min aqui para não pedir a cada visitante
// a maquete mostra o vídeo dos últimos ~2 min (cerca de 6 quadros por segundo) que a câmera publica a cada 30 min;
// a imagem fixa segue disponível em /api/dock-camera
// câmeras da Guarda Costeira que veem o lado leste do porto: Longueuil (de frente para o cais) e Île Charron
// (rio abaixo, olhando rio acima ao longo do cais). Só estas, para o endereço não virar um proxy aberto.
const DOCK_CAMS = ['Longueuil', 'IleCharron'];
const dockCache = {}, dockPending = {};
function dockCamera(kind = 'jpg', cam = 'Longueuil') {
  if (!DOCK_CAMS.includes(cam)) return Promise.reject(new Error('câmera desconhecida'));
  const key = cam + '.' + kind, c = dockCache[key];
  if (c && Date.now() - c.at < 5 * 60 * 1000) return Promise.resolve(c);
  dockPending[key] ??= fetch(`https://e-nav.ccg-gcc.gc.ca/nvss-svsn/sequences/${key}`, { signal: AbortSignal.timeout(45000) }).then(async (r) => {
    if (!r.ok) throw new Error(`câmera: HTTP ${r.status}`);
    const modified = Date.parse(r.headers.get('last-modified') || '') || null;
    dockCache[key] = { buf: Buffer.from(await r.arrayBuffer()), at: Date.now(), modified };
    return dockCache[key];
  }).finally(() => { dockPending[key] = null; });
  return c ? dockPending[key].catch(() => c) : dockPending[key];
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}
// alertas em volta do cais Viau (mesmo formato do Worker): incidentes da TomTom (mesma chave do trânsito) e obras da Ville
const ALERT_BOX = { s: 45.535, w: -73.560, n: 45.568, e: -73.505 };
const TT_KIND = { 1: 'accident', 2: 'fog', 3: 'hazard', 4: 'rain', 5: 'ice', 6: 'jam', 7: 'lane', 8: 'closed', 9: 'work', 10: 'wind', 11: 'flood', 14: 'breakdown' };
let incMemo = { at: 0, data: null, p: null };
async function incidentsNow() {
  if (incMemo.data && Date.now() - incMemo.at < 4 * 60e3) return incMemo.data;
  incMemo.p ??= (async () => {
    const out = [], errors = [], key = process.env.TOMTOM_API_KEY, nm = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    if (key) {
      try {
        const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,length,delay,roadNumbers,lastReportTime}}}';
        const r = await fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}&bbox=${ALERT_BOX.w},${ALERT_BOX.s},${ALERT_BOX.e},${ALERT_BOX.n}&fields=${encodeURIComponent(fields)}&language=fr-FR&timeValidityFilter=present`, { signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        for (const it of d.incidents || []) {
          const p = it.properties || {}, g = it.geometry || {};
          const pts = (g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : []).filter(Array.isArray).map(([lo, la]) => [la, lo]);
          if (!pts.length) continue;
          out.push({ id: 'tt' + String(p.id || out.length).slice(0, 40), src: 'TomTom', kind: TT_KIND[p.iconCategory] || 'hazard', mag: nm(p.magnitudeOfDelay),
            desc: ((p.events || []).map((e) => e.description).filter(Boolean).join(' · ') || '').slice(0, 300), from: p.from || null, to: p.to || null,
            road: (p.roadNumbers || []).join(', ') || null, delay: nm(p.delay), length: nm(p.length), start: Date.parse(p.startTime) || null, end: Date.parse(p.endTime) || null,
            reported: Date.parse(p.lastReportTime) || null, pts: pts.slice(0, 60) });
        }
      } catch (e) { errors.push('TomTom: ' + e.message); }
    }
    try {
      const rw = await roadworks.data();
      for (const e of rw.events || []) {
        if (!e.pts.some(([la, lo]) => la >= ALERT_BOX.s && la <= ALERT_BOX.n && lo >= ALERT_BOX.w && lo <= ALERT_BOX.e)) continue;
        out.push({ id: 'vm' + e.id, src: 'Ville de Montréal', kind: e.kind, mag: null, desc: e.desc, from: e.street || null, to: null, road: e.street || null,
          delay: null, length: null, start: e.start, end: e.end, reported: e.updated, dir: e.dir, pts: e.pts.slice(0, 60) });
      }
    } catch (e) { errors.push('Ville: ' + e.message); }
    incMemo = { at: Date.now(), data: { state: 'ok', at: Date.now(), sources: [key ? 'TomTom' : null, 'Ville de Montréal'].filter(Boolean), errors, incidents: out }, p: null };
    return incMemo.data;
  })().finally(() => { incMemo.p = null; });
  return incMemo.p;
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/vessels') return json(res, 200, { ...statusPayload(), updatedAt: Date.now(), vessels: positioned() });
  if (url.pathname === '/api/traffic' || url.pathname === '/api/buses' || url.pathname === '/api/stm-status') city.touch();
  if (url.pathname === '/api/la-ronde') { park.touch(); return json(res, 200, park.msg() || { type: 'parkWaits', state: park.data.state, rides: [] }); }
  if (url.pathname === '/api/stm-status') return json(res, 200, { ...city.status().stm, ...(city.stm.data || {}) });
  if (url.pathname === '/api/traffic') return json(res, 200, { ...city.status().traffic, segments: city.traffic.segs });
  if (url.pathname === '/api/buses') return json(res, 200, { ...city.status().buses, buses: city.buses.list });
  if (url.pathname === '/api/rt-vehicles') return json(res, 200, chrono.msg() || { state:'disabled', vehicles:[], sources:[] });
  if (url.pathname === '/api/rem-alerts') return json(res, 200, chrono.remMsg());
  if (url.pathname === '/api/rt-alerts') return json(res, 200, chrono.rtAlertsMsg());
  if (url.pathname === '/api/impact') { city.touch(); impact.summary().then((d) => json(res, 200, d)).catch((e) => json(res, 500, { error: e.message })); return; }
  if (url.pathname === '/api/schedule') {   // horário planejado do dia (GTFS), já em gzip
    const d = url.searchParams.get('date') || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');
    schedule.day(d).then((gz) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=600', 'Access-Control-Allow-Origin': '*' }); res.end(gz); })
      .catch((e) => json(res, 503, { error: e.message, ...schedule.status() }));
    return;
  }
  if (url.pathname === '/api/incidents') { incidentsNow().then((d) => json(res, 200, d)).catch((e) => json(res, 502, { error: e.message })); return; }
  if (url.pathname === '/api/roadworks') { roadworks.data().then((d) => json(res, 200, d)).catch((e) => json(res, 500, { error: e.message })); return; }
  if (url.pathname === '/api/river') { river.now().then((d) => json(res, 200, d)).catch((e) => json(res, 502, { error: e.message })); return; }
  if (url.pathname === '/api/weather') { weatherNow().then((d) => json(res, 200, d)).catch((e) => json(res, 502, { error: e.message })); return; }
  if (url.pathname === '/api/cameras') { cams.catalog().then((d) => json(res, 200, d)).catch((e) => json(res, 500, { error: e.message })); return; }
  if (url.pathname === '/api/dock-camera' || url.pathname === '/api/dock-camera-video') {   // câmera da Garde côtière em Longueuil (cais Viau), pela mesma origem para o navegador poder tratar a imagem
    const video = url.pathname.endsWith('video');
    dockCamera(video ? 'mp4' : 'jpg', url.searchParams.get('cam') || 'Longueuil').then((r) => { res.writeHead(200, { 'Content-Type': video ? 'video/mp4' : 'image/jpeg', 'Content-Length': r.buf.length, 'Cache-Control': 'max-age=60', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Captured-At', 'X-Captured-At': String(r.modified || r.at) }); res.end(r.buf); })
      .catch((e) => json(res, /desconhecida/.test(e.message) ? 404 : 502, { error: e.message }));
    return;
  }
  if (url.pathname === '/api/camera-image') {
    cams.catalog(1).then(() => cams.image(url.searchParams.get('id') || '', url.searchParams.get('v'))).then((r) => {
      if (r.code !== 200) return json(res, r.code, { error: r.error });
      res.writeHead(200, { 'Content-Type': r.type, 'Cache-Control': 'max-age=15', 'Access-Control-Allow-Origin': '*', 'X-Captured-At': String(r.at || Date.now()) });
      res.end(r.buf);
    }).catch((e) => json(res, 500, { error: e.message }));
    return;
  }
  if (url.pathname === '/api/atc/feeds') return json(res, 200, atc.feeds());
  if (url.pathname.startsWith('/api/atc/stream/')) { atc.stream(req, res, url.pathname.slice(16)); return; }
  if (url.pathname === '/api/aircraft') return json(res, 200, { ...statusPayload().adsb, updatedAt: air.at, aircraft: air.list });
  if (url.pathname === '/api/health') {
    const ok = (upstreamState === 'connected' || upstreamState === 'disabled') && air.state !== 'error';
    return json(res, ok ? 200 : 503, { ...statusPayload(), clients: wss.clients.size, messagesTotal });
  }
  if (url.pathname === '/' || url.pathname === '/index.html') return serveDiorama(res, 'diorama-v2.html', true);   // principal = V2 na raiz, igual ao publicado: mapa completo + transporte em movimento (/api/schedule)
  if (url.pathname === '/v2' || url.pathname === '/v2/') return serveDiorama(res, 'diorama-v2.html');   // diorama no motor novo (WebGPU) com o Terminal Viau real
  // maquete do cais Viau (public/viau), com clima, rio, navio e aviões ao vivo deste servidor
  if (url.pathname === '/viau') { res.writeHead(302, { Location: '/viau/' }); return res.end(); }
  if (url.pathname === '/viau/' || url.pathname === '/viau/index.html') return serveViau(res);
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(CFG.publicDir, rel);
  if (!file.startsWith(CFG.publicDir + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': path.extname(file).toLowerCase() === '.html' ? 'no-cache' : 'public, max-age=3600' });
    res.end(buf);
  });
});

// A maquete do Terminal Viau também é um fragmento (o mesmo publicado como artifact); aqui ela ganha
// o documento completo e o endereço da API, para ler o clima e o AIS deste servidor.
function serveViau(res) {
  fs.readFile(path.join(CFG.publicDir, 'viau', 'index.html'), 'utf8', (err, frag) => {
    if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('public/viau/index.html não encontrado'); }
    const html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
      '<script>window.VIAU_API="";</script></head><body>' + frag + '</body></html>';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(html);
  });
}

// O diorama é um fragmento HTML (o mesmo publicado como artifact). Aqui ele ganha o
// documento completo e a variável que liga o modo ao vivo.
function serveDiorama(res, file = 'diorama-v2.html', mapa = false) {   // mapa: abre no mapa completo, como o site publicado (build-hosting.js)
  fs.readFile(path.join(CFG.publicDir, file), 'utf8', (err, frag) => {
    if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('public/' + file + ' não encontrado'); }
    const html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
      '<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box;height:100%}body{margin:0}</style>' +
      '<script>window.AIS_LIVE_URL=(location.protocol==="https:"?"wss://":"ws://")+location.host+"/live";' + (mapa ? 'window.__MAPA_DEFAULT__=true;' : '') + '</script>' +
      '</head><body>' + frag + '</body></html>';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(html);
  });
}

const wss = new WebSocketServer({ server, path: '/live', perMessageDeflate: true });
function broadcast(obj) {
  if (!wss) return;
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(s);
}
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'status', ...statusPayload() }));
  if (CFG.aisOn) ws.send(JSON.stringify({ type: 'snapshot', vessels: positioned(), at: Date.now() }));
  if (air.state === 'connected' && air.at) ws.send(JSON.stringify({ type: 'aircraft', aircraft: air.list, at: air.at, sent: Date.now() }));
  city.touch(); park.touch();
  const pm = park.msg(); if (pm) ws.send(JSON.stringify(pm));
  const cm = chrono.msg(); if (cm && cm.vehicles && cm.vehicles.length) ws.send(JSON.stringify(cm));
  const tm = city.trafficMsg(), bm = city.busesMsg(), sm = city.stmMsg();
  if (sm) ws.send(JSON.stringify(sm));
  if (tm) ws.send(JSON.stringify(tm));
  if (bm) ws.send(JSON.stringify(bm));
});

// envia as mudanças em lote, uma vez por segundo
setInterval(() => {
  if (!dirty.size) return;
  const list = [];
  for (const m of dirty) { const v = vessels.get(m); if (v && v.lat != null) list.push(publicVessel(v)); }
  dirty.clear();
  if (list.length) broadcast({ type: 'update', vessels: list, at: Date.now() });
}, 1000);

// remove navios sem posição recente
setInterval(() => {
  const now = Date.now(), gone = [];
  for (const [m, v] of vessels) {
    const ref = v.posAt || v.staticAt;
    if (now - ref > CFG.ttlMs) { vessels.delete(m); if (v.lat != null) gone.push(m); }
  }
  if (gone.length) broadcast({ type: 'remove', mmsi: gone });
}, 60000);

// mantém as conexões dos navegadores vivas
setInterval(() => { for (const c of wss.clients) { if (!c.isAlive) { c.terminate(); continue; } c.isAlive = false; c.ping(); } }, 30000);

// guarda nomes e destinos entre reinícios (dados estáticos chegam só a cada ~6 min)
function loadCache() {
  try {
    const arr = JSON.parse(fs.readFileSync(CFG.cacheFile, 'utf8'));
    const now = Date.now();
    for (const v of arr) if (v && v.mmsi && now - (v.posAt || 0) < CFG.ttlMs) vessels.set(v.mmsi, v);
    console.log(`[cache] ${vessels.size} navios carregados`);
  } catch { /* primeira execução */ }
}
function saveCache() {
  try {
    fs.mkdirSync(path.dirname(CFG.cacheFile), { recursive: true });
    fs.writeFileSync(CFG.cacheFile, JSON.stringify([...vessels.values()]));
  } catch (e) { console.warn('[cache] não foi possível salvar:', e.message); }
}
if (CFG.aisOn) setInterval(saveCache, 60000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (CFG.aisOn) saveCache(); process.exit(0); });

if (CFG.aisOn) loadCache();
server.listen(CFG.port, () => {
  console.log(`Diorama em http://localhost:${CFG.port}  ·  /api/vessels  ·  /api/aircraft  ·  /api/traffic  ·  /api/buses  ·  /api/la-ronde  ·  tempo real em ws://localhost:${CFG.port}/live`);
  city.start();
  impact.start();
  atc.start();
  chrono.start();
  park.start();
  if (CFG.aisOn) connectUpstream();
  if (!CFG.adsb.disabled) {
    console.log(`[adsb] raio de ${CFG.adsb.radiusNm} nm em volta de ${CFG.adsb.center.join(', ')}, a cada ${CFG.adsb.pollMs / 1000}s`);
    startAdsb();
    console.log(`[adsb] fontes: ${air.srcs.map((x) => x.name).join(', ')}${air.srcs.some((x) => x.name.includes('opensky')) ? '' : '  (OpenSky desligado: sem OPENSKY_CLIENT_ID/SECRET)'}`);
  }
});
