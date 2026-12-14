'use strict';
/*
 * Ônibus da STL (Laval) ao vivo pelo feed público Umo IQ (antigo NextBus), SEM chave:
 *   https://retro.umoiq.com/service/publicJSONFeed?command=vehicleLocations&a=stl&t=0
 * Campos por veículo: id, routeTag (ex.: "65S" — número + direção), dirTag, lat, lon,
 * heading, speedKmHr, secsSinceReport, predictable. Sem trip_id: o casamento com o
 * planejamento é por linha (routeTag sem a letra final de direção) e direção.
 * Regras do feed: polling no máximo a cada 10 s — aqui STL_POLL_S (padrão 20 s, mín. 10),
 * cache compartilhado no servidor para todos os navegadores.
 * O GTFS-RT oficial da STL (protobuf) continua dependendo de pedido direto à STL;
 * este feed público resolve a camada visual de Laval enquanto isso.
 *
 *   STL_POLL_S=20        segundos entre consultas (mín. 10)
 *   STL_DISABLED=1       desliga
 */
const FEED_URL = 'https://retro.umoiq.com/service/publicJSONFeed?command=vehicleLocations&a=stl&t=0';
const DIR_LETTER = { N:'nord', E:'est', S:'sud', O:'ouest' };
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());
const r1 = (v) => Math.round(v * 10) / 10, r6 = (v) => Math.round(v * 1e6) / 1e6;

/* "65S" -> { route:"65", dirLetter:"S", dirName:"sud" }; sem sufixo cardinal, fica como veio */
function splitRouteTag(tag) {
  const m = /^(\d+)([NSEO])$/i.exec(String(tag || '').trim());
  if (!m) return { route: String(tag || ''), dirLetter: null, dirName: null };
  return { route: m[1], dirLetter: m[2].toUpperCase(), dirName: DIR_LETTER[m[2].toUpperCase()] || null };
}
function normalizeVehicle(v, now) {
  const lat = Number(v.lat), lon = Number(v.lon);
  if (!isFinite(lat) || !isFinite(lon)) return null;
  const secs = Number(v.secsSinceReport);
  if (isFinite(secs) && secs > 300) return null;              // sem reportar há >5 min: fora do mapa
  const { route, dirLetter, dirName } = splitRouteTag(v.routeTag);
  const kmh = Number(v.speedKmHr);
  return {
    id: String(v.id), route, routeRaw: String(v.routeTag || ''), dirLetter, dirName,
    dir: v.dirTag || null, lat: r6(lat), lon: r6(lon),
    brg: v.heading != null && isFinite(Number(v.heading)) ? Math.round(Number(v.heading)) : null,
    spd: isFinite(kmh) ? r1(kmh / 3.6) : null,                 // m/s, como o resto do projeto
    ts: isFinite(secs) ? now - secs * 1000 : now,
    stale: !isFinite(secs) ? false : secs > 120,               // esmaecer no mapa quem passou de 2 min
    predictable: v.predictable === 'true' || v.predictable === true,
    occ: null, trip: null, src: 'STL-Umo', cls: 'stl',
  };
}

function createStlFeed(env, onChange) {
  const C = {
    disabled: yes(env.STL_DISABLED),
    pollMs: Math.min(600, Math.max(10, Number(env.STL_POLL_S) || 20)) * 1000,
  };
  const S = { state: C.disabled ? 'disabled' : 'connecting', error: null, at: 0, lastTime: null, vehicles: [], fails: 0 };
  const log = (m) => console.log('[stl] ' + m);
  const emit = (w) => { try { onChange && onChange(w); } catch (e) { log('onChange: ' + e.message); } };
  async function poll() {
    let next = C.pollMs;
    try {
      const res = await fetch(FEED_URL, { headers: { Accept: 'application/json', 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const now = Date.now();
      const list = Array.isArray(j.vehicle) ? j.vehicle : [];
      S.vehicles = list.map((v) => normalizeVehicle(v, now)).filter(Boolean);
      S.lastTime = j.lastTime && j.lastTime.time != null ? Number(j.lastTime.time) : null;
      S.at = now;
      if (S.fails) log('de volta (' + S.vehicles.length + ' ônibus)');
      S.fails = 0;
      const changed = S.state !== 'connected';
      S.state = 'connected'; S.error = null;
      emit('vehicles');
      if (changed) emit('status');
    } catch (e) {
      S.fails++;
      S.error = (e && e.name === 'TimeoutError') ? 'sem resposta em 15 s' : (e && e.message) || String(e);
      if (S.fails <= 3 || S.fails % 20 === 0) log(S.error);
      if (S.state !== 'error') { S.state = 'error'; emit('status'); }
      next = Math.min(300000, C.pollMs * 2 ** Math.min(3, Math.max(0, S.fails - 1)));
    }
    setTimeout(poll, next);
  }
  function start() {
    if (C.disabled) { log('desligado (STL_DISABLED=1)'); return; }
    log('feed público Umo (sem chave) a cada ' + (C.pollMs / 1000) + ' s');
    poll();
  }
  const msg = () => (C.disabled ? null : {
    type:'stlBuses', state:S.state, error:S.error, at:S.at, lastTime:S.lastTime, vehicles:S.vehicles,
  });
  return {
    start, msg,
    status: () => ({ stl: { state:S.state, error:S.error, at:S.at, count:S.vehicles.length } }),
    S, C,
  };
}
module.exports = { createStlFeed, normalizeVehicle, splitRouteTag, FEED_URL };
