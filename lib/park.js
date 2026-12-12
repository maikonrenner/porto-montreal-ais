'use strict';
/*
 * La Ronde: tempo de espera de cada brinquedo, ao vivo, sem chave.
 *   1) ThemeParks.wiki (api.themeparks.wiki/v1/entity/{id}/live): os mesmos dados do aplicativo do parque.
 *   2) Queue-Times.com (queue-times.com/parks/48/queue_times.json), se a primeira falhar ou vier vazia.
 *      Os termos da Queue-Times pedem o crédito "Powered by Queue-Times.com" com link; o diorama mostra
 *      o link no cartão quando os dados vêm de lá.
 * As duas atualizam a cada ~5 min; o servidor consulta a cada PARK_POLL_S (padrão 300 s), só com alguém olhando.
 * Com o parque fechado as fontes ficam vazias: o diorama volta para a estimativa por hora e temporada.
 *
 *   PARK_DISABLED=1             desliga
 *   PARK_THEMEPARKS_ID=...      id do parque na ThemeParks.wiki (padrão: La Ronde)
 *   PARK_QUEUETIMES_ID=48       id do parque na Queue-Times
 *   PARK_POLL_S=300
 */
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());

function parseThemeParks(json) {
  const list = Array.isArray(json && json.liveData) ? json.liveData : [];
  return list.filter((x) => x && x.entityType === 'ATTRACTION' && x.name).map((x) => ({
    name: String(x.name),
    status: String(x.status || ''),
    wait: x.queue && x.queue.STANDBY && x.queue.STANDBY.waitTime != null ? Number(x.queue.STANDBY.waitTime) : null,
    updated: x.lastUpdated || null,
  }));
}
function parseQueueTimes(json) {
  const rides = [];
  ((json && json.lands) || []).forEach((l) => (l.rides || []).forEach((r) => rides.push(r)));
  ((json && json.rides) || []).forEach((r) => rides.push(r));
  return rides.filter((r) => r && r.name).map((r) => ({
    name: String(r.name),
    status: r.is_open ? 'OPERATING' : 'CLOSED',
    wait: r.wait_time != null ? Number(r.wait_time) : null,
    updated: r.last_updated || null,
  }));
}

function createParkFeed(env, onChange, opts = {}) {
  const C = {
    disabled: yes(env.PARK_DISABLED),
    tpUrl: env.PARK_THEMEPARKS_URL || `https://api.themeparks.wiki/v1/entity/${env.PARK_THEMEPARKS_ID || 'd2bef7bc-f9fc-4272-a6f1-2539d7413911'}/live`,
    qtUrl: env.PARK_QUEUETIMES_URL || `https://queue-times.com/parks/${env.PARK_QUEUETIMES_ID || '48'}/queue_times.json`,
    pollMs: Math.max(60, Number(env.PARK_POLL_S) || 300) * 1000,
  };
  const park = { state: C.disabled ? 'disabled' : 'connecting', error: null, at: 0, source: null, rides: [], fails: 0 };
  const P = { timer: null, idle: false, busy: false, lastPoll: 0 };
  let lastTouch = 0;
  const watched = () => (opts.viewers ? opts.viewers() > 0 : true) || Date.now() - lastTouch < 10 * 60000;
  const set = (state, error) => { const ch = park.state !== state || (park.error || null) !== (error || null); park.state = state; park.error = error || null; if (ch) onChange('status'); };
  const schedule = (ms) => { clearTimeout(P.timer); P.timer = setTimeout(poll, Math.max(1000, ms)); if (P.timer.unref) P.timer.unref(); };

  async function get(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'porto-montreal-ais (diorama)' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  async function poll() {
    if (P.busy) return;
    if (!watched()) { P.idle = true; return; }
    P.busy = true; P.lastPoll = Date.now();
    let next = C.pollMs, rides = [], source = null, err = null;
    try { rides = parseThemeParks(await get(C.tpUrl)); source = 'themeparks'; } catch (e) { err = e; }
    if (!rides.length) {
      try { const r = parseQueueTimes(await get(C.qtUrl)); if (r.length) { rides = r; source = 'queue-times'; err = null; } } catch (e) { err = err || e; }
    }
    if (rides.length || !err) {
      const changed = JSON.stringify(rides) !== JSON.stringify(park.rides);
      park.rides = rides; park.source = source; park.at = Date.now(); park.fails = 0;
      set(rides.length ? 'connected' : 'closed', null);
      if (changed) onChange('parkWaits');
    } else {
      park.fails++;
      const msg = err && err.name === 'TimeoutError' ? 'sem resposta em 15 s' : err && err.cause && err.cause.code ? `sem conexão (${err.cause.code})` : (err && err.message) || String(err);
      console.warn('[la ronde]', msg);
      next = Math.min(30 * 60000, C.pollMs * Math.pow(2, Math.min(2, park.fails - 1)));
      set('error', msg);
    }
    P.busy = false;
    schedule(next);
  }
  return {
    start() {
      if (C.disabled) return;
      console.log(`[la ronde] tempos de espera (ThemeParks.wiki, Queue-Times de reserva) a cada ${C.pollMs / 1000}s`);
      poll();
    },
    touch() { lastTouch = Date.now(); if (!C.disabled && P.idle) { P.idle = false; schedule(P.lastPoll + C.pollMs - Date.now()); } },
    status: () => ({ park: { state: park.state, error: park.error, source: park.source, lastAt: park.at, rides: park.rides.length } }),
    msg: () => (park.at && !C.disabled ? { type: 'parkWaits', state: park.state, source: park.source, at: park.at, rides: park.rides } : null),
    data: park,
  };
}

module.exports = { createParkFeed, parseThemeParks, parseQueueTimes };
