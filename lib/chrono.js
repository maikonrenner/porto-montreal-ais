'use strict';
/*
 * Tempo real Chrono SAEIV (GTFS-Realtime): trens exo, ônibus exo por setor e RTL.
 * Portal: https://portail-developpeur.chrono-saeiv.com/ — assinatura do produto OpenData;
 * a MESMA chave serve todas as operadoras, muda só o código no caminho:
 *   https://{exo|rtl}.chrono-saeiv.com/api/opendata/v1/{CODIGO}/vehicleposition
 *   códigos: TRAINS, RTL, CITLA, CITSV, CITSO, CITCRC, CITVR, MRCLASSO, MRCLM, OMITSJU, CITPI, LRRS
 * Autenticação: header Ocp-Apim-Subscription-Key (chave só no servidor: CHRONO_API_KEY).
 * Polling de CHRONO_POLL_S (padrão 30 s/feed; mínimo 10 s aqui, e o portal pede >= 5 s entre
 * chamadas): uma consulta no servidor alimenta todos os navegadores, como nas outras fontes.
 * A STL não está neste portal (acesso direto à STL); o REM não tem vehiclePositions público —
 * dele só buscamos os service alerts públicos (contagem + timestamp do feed).
 *
 *   CHRONO_API_KEY   chave primária da assinatura OpenData (vazia = camada desligada)
 *   CHRONO_POLL_S    segundos entre consultas por feed (padrão 30)
 *   CHRONO_DISABLED=1 desliga além da falta de chave
 */
const FEEDS = [
  { code:'TRAINS',   host:'exo', cls:'exotrain', label:'exo trains' },
  { code:'RTL',      host:'rtl', cls:'rtl',      label:'RTL' },
  { code:'CITLA',    host:'exo', cls:'exobus',   label:'exo Laurentides' },
  { code:'CITSV',    host:'exo', cls:'exobus',   label:'exo Sorel-Varennes' },
  { code:'CITSO',    host:'exo', cls:'exobus',   label:'exo Sud-Ouest' },
  { code:'CITCRC',   host:'exo', cls:'exobus',   label:'exo Chambly-Richelieu-Carignan' },
  { code:'CITVR',    host:'exo', cls:'exobus',   label:'exo Vallée-du-Richelieu' },
  { code:'MRCLASSO', host:'exo', cls:'exobus',   label:"exo L'Assomption" },
  { code:'MRCLM',    host:'exo', cls:'exobus',   label:'exo Terrebonne-Mascouche' },
  { code:'OMITSJU',  host:'exo', cls:'exobus',   label:'exo Sainte-Julie' },
  { code:'CITPI',    host:'exo', cls:'exobus',   label:"exo La Presqu'Île" },
  { code:'LRRS',     host:'exo', cls:'exobus',   label:'exo Le Richelain et Roussillon' },
];
const REM_ALERTS_URL = 'https://storage.googleapis.com/transit-terminal-alerts-bucket-production/rem_montreal.pb';
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());
const r1 = (v) => Math.round(v * 10) / 10, r6 = (v) => Math.round(v * 1e6) / 1e6;

/* ---------- protobuf mínimo (mesmo espírito do decodeVehiclePositions de lib/city.js) ---------- */
function readVarint(b, p) {
  let result = 0, shift = 0, byte;
  do { byte = b[p++]; result |= (byte & 127) << shift; shift += 7; } while (byte & 128 && shift < 64);
  return [result >>> 0, p];
}
function fields(b, start, end, cb) {
  let p = start;
  while (p < end) {
    let key; [key, p] = readVarint(b, p);
    const f = key >> 3, w = key & 7;
    if (w === 0) { let v; [v, p] = readVarint(b, p); cb(f, w, v); }
    else if (w === 1) { cb(f, w, b.readDoubleLE(p)); p += 8; }
    else if (w === 2) { let len; [len, p] = readVarint(b, p); cb(f, w, [p, p + len]); p += len; }
    else if (w === 5) { cb(f, w, b.readFloatLE(p)); p += 4; }
    else throw new Error('tipo de campo protobuf ' + w);
  }
}
const str = (b, r) => b.toString('utf8', r[0], r[1]);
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
function decodeFeedInfo(b) {   // FeedMessage: timestamp do header + nº de entidades (alertas REM)
  let ts = 0, entities = 0;
  fields(b, 0, b.length, (f, w, v) => {
    if (f === 1 && w === 2) fields(b, v[0], v[1], (g, w2, x) => { if (g === 3 && w2 === 0) ts = x; });
    else if (f === 2 && w === 2) entities++;
  });
  return { ts, entities };
}

function translationText(b, r) {   // TranslationString: texto em francês se houver, senão o primeiro
  let fr = null, first = null;
  fields(b, r[0], r[1], (f, w, v) => {
    if (f !== 1 || w !== 2) return;
    let lang = '', text = '';
    fields(b, v[0], v[1], (k, w2, z) => { if (k === 1 && w2 === 2) lang = str(b, z); if (k === 2 && w2 === 2) text = str(b, z); });
    if (!first) first = text;
    if (/^fr/i.test(lang) && fr == null) fr = text;
  });
  return fr || first;
}
function decodeRemAlerts(b) {   // FeedEntity.alert (campos padrão do GTFS-Realtime)
  const alerts = [];
  fields(b, 0, b.length, (f, w, v) => {
    if (f !== 2 || w !== 2) return;
    const ent = { id:null, alert:null };
    fields(b, v[0], v[1], (g, w2, x) => {
      if (g === 1 && w2 === 2) ent.id = str(b, x);
      if (g !== 5 || w2 !== 2) return;
      const a = { cause:null, effect:null, severity:null, header:null, description:null, url:null, activePeriods:[], informed:[] };
      fields(b, x[0], x[1], (h, w3, y) => {
        if (h === 1 && w3 === 2) a.header = translationText(b, y);
        else if (h === 2 && w3 === 2) a.description = translationText(b, y);
        else if (h === 8 && w3 === 2) a.url = translationText(b, y);
        else if (h === 6 && w3 === 0) a.cause = y;
        else if (h === 7 && w3 === 0) a.effect = y;
        else if (h === 9 && w3 === 0) a.severity = y;
        else if (h === 5 && w3 === 2) {
          const p = { start:null, end:null };
          fields(b, y[0], y[1], (k, w4, z) => { if (k === 1 && w4 === 0) p.start = z * 1000; if (k === 2 && w4 === 0) p.end = z * 1000; });
          a.activePeriods.push(p);
        } else if (h === 3 && w3 === 2) {
          const inf = { agencyId:null, routeId:null, stopId:null, tripId:null };
          fields(b, y[0], y[1], (k, w4, z) => {
            if (k === 1 && w4 === 2) inf.agencyId = str(b, z);
            else if (k === 2 && w4 === 2) inf.routeId = str(b, z);
            else if (k === 3 && w4 === 2) inf.stopId = str(b, z);
            else if (k === 4 && w4 === 2) fields(b, z[0], z[1], (m, w5, q) => { if (m === 1 && w5 === 2) inf.tripId = str(b, q); if (m === 5 && w5 === 2 && !inf.routeId) inf.routeId = str(b, q); });
          });
          a.informed.push(inf);
        }
      });
      ent.alert = a;
    });
    if (ent.alert) alerts.push({ id:ent.id, agency:'REM', ...ent.alert, realtime:true, source:'gtfs-realtime-alerts' });
  });
  return alerts;
}

function createChronoFeeds(env, onChange) {
  const C = {
    disabled: yes(env.CHRONO_DISABLED),
    key: String(env.CHRONO_API_KEY || '').trim(),
    pollMs: Math.min(600, Math.max(10, Number(env.CHRONO_POLL_S) || 30)) * 1000,
  };
  const S = {
    state: C.disabled ? 'disabled' : (C.key ? 'connecting' : 'sem-chave'),
    error: null, at: 0, vehicles: [], feedTs: 0,
    sources: FEEDS.map((f) => ({ ...f, ok:false, fails:0, error:null, at:0, n:0, vehicles:[], timer:null,
                                  alerts:{ ok:false, n:0, at:0, error:null } })),
    rem: { state:'idle', at:0, feedTs:0, entities:0, error:null },
  };
  const log = (m) => console.log('[chrono] ' + m);
  const emit = (w) => { try { onChange && onChange(w); } catch (e) { log('onChange: ' + e.message); } };
  const rebuild = () => { S.vehicles = S.sources.flatMap((s) => s.vehicles); };
  const srcState = () => (S.sources.some((s) => s.ok) ? 'connected' : (C.key ? 'error' : S.state));
  function setState(st, err) {
    const ch = st !== S.state || (err || null) !== S.error;
    S.state = st; S.error = err || null;
    if (ch) emit('status');
  }
  async function authFetch(url) {   // header primeiro; se o APIM recusar, repete com ?token= (documentado no portal)
    const accept = { Accept: 'application/x-protobuf', 'User-Agent': 'porto-montreal-ais (diorama)' };
    let res = await fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': C.key, ...accept }, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403)
      res = await fetch(url + '?token=' + encodeURIComponent(C.key), { headers: accept, signal: AbortSignal.timeout(15000) });
    return res;
  }
  async function poll(src) {
    let next = C.pollMs;
    try {
      const url = 'https://' + src.host + '.chrono-saeiv.com/api/opendata/v1/' + src.code + '/vehicleposition';
      const res = await authFetch(url);
      if (res.status === 401 || res.status === 403) throw new Error('chave Chrono recusada (HTTP ' + res.status + ')');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const feed = decodeVehiclePositions(Buffer.from(await res.arrayBuffer()));
      const now = Date.now();
      src.vehicles = feed.list
        .filter((v) => isFinite(v.lat) && isFinite(v.lon) && (!v.ts || now - v.ts * 1000 < 15 * 60000))
        .map((v) => ({
          id: v.vid || v.label || v.eid || null, route: v.route || null, trip: v.trip || null, dir: v.dir ?? null,
          lat: r6(v.lat), lon: r6(v.lon), brg: v.brg != null ? Math.round(v.brg) : null,
          spd: v.spd != null ? r1(v.spd) : null, ts: v.ts ? v.ts * 1000 : (feed.ts ? feed.ts * 1000 : null),
          occ: v.occ ?? null, src: src.code, cls: src.cls,
        }));
      S.feedTs = feed.ts ? feed.ts * 1000 : now;
      if (src.fails) log(src.code + ' de volta (' + src.vehicles.length + ' veículos)');
      src.ok = true; src.fails = 0; src.error = null; src.n = src.vehicles.length; src.at = now;
      S.at = src.at; rebuild();
      setState(srcState(), null);
      emit('vehicles');
    } catch (e) {
      src.fails++; src.ok = false;
      src.error = (e && e.name === 'TimeoutError') ? 'sem resposta em 15 s' : (e && e.message) || String(e);
      if (src.fails <= 3 || src.fails % 20 === 0) log(src.code + ': ' + src.error);
      next = Math.min(300000, C.pollMs * 2 ** Math.min(3, Math.max(0, src.fails - 1)));
      rebuild();
      setState(srcState(), srcState() === 'error' ? src.code + ': ' + src.error : null);
    }
    src.timer = setTimeout(() => poll(src), next);
  }
  async function pollAlert(src) {   // alertas de serviço do código (5 em 5 min; 404 do portal = nenhum alerta)
    try {
      const url = 'https://' + src.host + '.chrono-saeiv.com/api/opendata/v1/' + src.code + '/alert';
      const res = await authFetch(url);
      if (res.status === 404) { src.alerts = { ok:true, n:0, at:Date.now(), error:null }; return; }
      if (res.status === 401 || res.status === 403) throw new Error('chave Chrono recusada (HTTP ' + res.status + ')');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const info = decodeFeedInfo(Buffer.from(await res.arrayBuffer()));
      src.alerts = { ok:true, n:info.entities, at:Date.now(), error:null };
    } catch (e) {
      src.alerts = { ok:false, n:src.alerts.n, at:src.alerts.at, error:((e && e.name === 'TimeoutError') ? 'sem resposta em 15 s' : (e && e.message) || String(e)) };
      log(src.code + '/alert: ' + src.alerts.error);
    }
  }
  async function pollRem() {
    try {
      const res = await fetch(REM_ALERTS_URL, { headers: { 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      const info = decodeFeedInfo(buf);
      let alerts = [];
      try { alerts = decodeRemAlerts(buf); } catch (e) { log('rem decode alertas: ' + e.message); }
      S.rem = { state:'ok', at:Date.now(), feedTs: info.ts ? info.ts * 1000 : null, entities: info.entities, alerts, error:null };
    } catch (e) {
      S.rem = { ...S.rem, state:'error', error: (e && e.message) || String(e) };
    }
    emit('status');
  }
  function start() {
    setInterval(pollRem, 5 * 60000); pollRem();
    if (C.disabled) { log('desligado (CHRONO_DISABLED=1)'); return; }
    if (!C.key) { log('sem CHRONO_API_KEY: exo/RTL em tempo real desligados (segue o horário planejado)'); return; }
    log(S.sources.length + ' feeds (exo trens/ônibus + RTL) a cada ' + (C.pollMs / 1000) + ' s');
    S.sources.forEach((s, i) => { s.timer = setTimeout(() => poll(s), i * 1200); });
    S.sources.forEach((s, i) => {   // alertas: 1ª rodada espaçada (>= 5 s entre chamadas), depois de 5 em 5 min
      setTimeout(() => { pollAlert(s); setInterval(() => pollAlert(s), 300000); }, 3000 + i * 5000);
    });
  }
  const msg = () => (C.disabled ? null : {
    type:'rtVehicles', state:S.state, error:S.error, at:S.at, vehicles:S.vehicles,
    sources:S.sources.map((s) => ({ code:s.code, cls:s.cls, label:s.label, ok:s.ok, n:s.n, error:s.error, at:s.at, alerts:s.alerts })),
    rem:{ state:S.rem.state, at:S.rem.at, feedTs:S.rem.feedTs, entities:S.rem.entities, error:S.rem.error },
  });
  return {
    start, msg,
    remMsg: () => ({ type:'remAlerts', ...S.rem }),
    rtAlertsMsg: () => ({
      state: !C.key ? 'sem-chave' : (S.sources.some((s) => s.alerts.ok) ? 'ok' : 'error'), at: Date.now(),
      total: S.sources.reduce((n, s) => n + (s.alerts.ok ? s.alerts.n : 0), 0),
      sources: S.sources.map((s) => ({ code:s.code, cls:s.cls, ok:s.alerts.ok, n:s.alerts.n, error:s.alerts.error, at:s.alerts.at })),
    }),
    status: () => ({ rt: { state:S.state, error:S.error, at:S.at, count:S.vehicles.length,
      sources:S.sources.map((s) => ({ code:s.code, cls:s.cls, ok:s.ok, n:s.n, error:s.error, at:s.at, alerts:s.alerts })),
      rem:{ state:S.rem.state, at:S.rem.at, feedTs:S.rem.feedTs, entities:S.rem.entities, error:S.rem.error } } }),
    S, C,
  };
}
module.exports = { createChronoFeeds, decodeVehiclePositions, decodeFeedInfo, FEEDS, REM_ALERTS_URL };
