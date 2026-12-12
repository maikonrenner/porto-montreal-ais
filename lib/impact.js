'use strict';
/*
 * Impacto do clima e das obras no trânsito, medido.
 * A cada IMPACT_LOG_S segundos (padrão 300), se há leitura nova do trânsito, o servidor grava uma linha em
 * data/historico/AAAA-MM.jsonl com a hora, o clima de agora (Open-Meteo), a condição (seco, chuva, neve,
 * verglas, neblina), a velocidade média das vias em relação ao fluxo livre e a dos trechos com obra.
 * /api/impact compara o agora com o histórico da mesma faixa de hora e do mesmo tipo de dia (útil ou fim de
 * semana): quanto as vias andam com chuva, neve ou verglas em relação ao tempo seco. Sem amostras suficientes
 * de uma condição, ela vem sem número (não é estimada aqui).
 *
 *   IMPACT_DISABLED=1   desliga a gravação
 *   IMPACT_LOG_S=300    intervalo entre gravações
 *   IMPACT_ALWAYS=1     mantém o trânsito sendo consultado mesmo sem ninguém com o diorama aberto
 *                       (histórico contínuo; gasta mais do limite mensal do provedor de trânsito)
 *   IMPACT_DAYS=120     dias de histórico usados na comparação
 */
const fs = require('fs');
const path = require('path');
const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());

// condição a partir do código WMO da Open-Meteo, da temperatura e da precipitação
function condOf(c) {
  if (!c) return 'dry';
  const k = Number(c.weather_code), t = Number(c.temperature_2m), p = Number(c.precipitation) || 0;
  if ([56, 57, 66, 67].includes(k)) return 'ice';                               // garoa ou chuva congelante
  if ((k >= 71 && k <= 77) || k === 85 || k === 86) return 'snow';
  if ((k >= 51 && k <= 55) || (k >= 61 && k <= 65) || (k >= 80 && k <= 82) || k >= 95) return isFinite(t) && t <= 0.5 && p > 0 ? 'ice' : 'rain';
  if (k === 45 || k === 48) return 'fog';
  return 'dry';
}
const mtl = (ms) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date(ms));
  const g = (t) => p.find((x) => x.type === t).value;
  return { ym: g('year') + '-' + g('month'), day: g('year') + g('month') + g('day'), hour: (+g('hour') % 24) + (+g('minute')) / 60, weekend: /Sat|Sun/.test(g('weekday')) };
};

function createImpact(env, baseDir, src) {   // src: { traffic(): {segs, at}, weather(): Promise, roadworks(): [], touch() }
  const C = { disabled: yes(env.IMPACT_DISABLED), everyMs: Math.max(60, Number(env.IMPACT_LOG_S) || 300) * 1000, always: yes(env.IMPACT_ALWAYS), days: Number(env.IMPACT_DAYS) || 120, dir: path.resolve(baseDir, 'data/historico') };
  const S = { lastAt: 0, last: null, cache: null, cacheAt: 0, samples: 0 };
  function measure() {
    const tr = src.traffic(); if (!tr || !tr.segs || !tr.segs.length || Date.now() - tr.at > 12 * 60000) return null;
    let sum = 0, n = 0, sumA = 0, nA = 0, closed = 0; const mids = [];
    for (const s of tr.segs) {
      if (s.cl) closed++;
      if (!(s.sp > 0) || !(s.ff > 0)) continue;
      const r = Math.min(1.15, s.sp / s.ff); sum += r; n++; if (s.fc != null && s.fc <= 3) { sumA += r; nA++; }
      const m = s.pts[Math.floor(s.pts.length / 2)]; mids.push([m[0], m[1], r]);
    }
    if (n < 20) return null;
    // trechos com obra: segmentos a menos de ~70 m de um ponto de obra
    let rs = 0, rn = 0; const evs = src.roadworks() || [];
    for (const e of evs) for (const p of e.pts || []) for (const m of mids) { if (Math.abs(m[0] - p[0]) < 0.00063 && Math.abs(m[1] - p[1]) < 0.0009) { rs += m[2]; rn++; } }
    return { at: tr.at, ratio: +(sum / n).toFixed(4), n, art: nA ? +(sumA / nA).toFixed(4) : null, closed, rw: { events: evs.length, n: rn, ratio: rn ? +(rs / rn).toFixed(4) : null } };
  }
  async function tick() {
    if (C.disabled) return;
    if (C.always) src.touch();
    const m = measure(); if (!m || m.at === S.lastAt) return;
    let wx = null; try { const w = await src.weather(); wx = w && w.current; } catch (e) {}
    if (!wx) return;
    const t = mtl(m.at), rec = { t: m.at, day: t.day, h: +t.hour.toFixed(2), we: t.weekend ? 1 : 0, cond: condOf(wx),
      wx: { code: wx.weather_code, temp: wx.temperature_2m, precip: wx.precipitation, wind: wx.wind_speed_10m, gust: wx.wind_gusts_10m }, ratio: m.ratio, n: m.n, art: m.art, closed: m.closed, rw: m.rw };
    try { fs.mkdirSync(C.dir, { recursive: true }); fs.appendFileSync(path.join(C.dir, t.ym + '.jsonl'), JSON.stringify(rec) + '\n'); S.lastAt = m.at; S.last = rec; S.samples++; S.cache = null; }
    catch (e) { console.log('[impacto] não gravou: ' + e.message); }
  }
  function load() {
    const out = [], min = Date.now() - C.days * 86400000; let files = [];
    try { files = fs.readdirSync(C.dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort(); } catch (e) {}
    for (const f of files) for (const l of fs.readFileSync(path.join(C.dir, f), 'utf8').split('\n')) { if (!l) continue; try { const r = JSON.parse(l); if (r.t >= min && r.ratio > 0) out.push(r); } catch (e) {} }
    return out;
  }
  const group = (recs) => { const g = {}; for (const r of recs) { const o = g[r.cond] || (g[r.cond] = { sum: 0, n: 0, days: new Set() }); o.sum += r.ratio; o.n++; o.days.add(r.day); } const out = {}; for (const k in g) out[k] = { ratio: +(g[k].sum / g[k].n).toFixed(4), n: g[k].n, days: g[k].days.size }; return out; };
  async function summary() {
    if (S.cache && Date.now() - S.cacheAt < 120000) return S.cache;
    const recs = load(), now = mtl(Date.now()), m = measure();
    let wx = null; try { const w = await src.weather(); wx = w && w.current; } catch (e) {}
    const hd = (a, b) => { const d = Math.abs(a - b) % 24; return Math.min(d, 24 - d); };
    const slot = recs.filter((r) => !!r.we === now.weekend && hd(r.h, now.hour) <= 1), day = recs.filter((r) => r.h >= 6 && r.h <= 22);
    const bySlot = group(slot), byDay = group(day), factors = {};
    for (const c of ['rain', 'snow', 'ice', 'fog']) {
      const a = bySlot[c] && bySlot.dry && bySlot[c].n >= 6 && bySlot.dry.n >= 6 ? [bySlot[c], bySlot.dry, 'slot'] : byDay[c] && byDay.dry && byDay[c].n >= 12 && byDay.dry.n >= 12 ? [byDay[c], byDay.dry, 'day'] : null;
      if (a) factors[c] = { f: +(a[0].ratio / a[1].ratio).toFixed(3), n: a[0].n, days: a[0].days, basis: a[2] };
    }
    // obras: velocidade dos trechos com obra em relação à rede, nas amostras que tinham os dois
    const rwR = recs.filter((r) => r.rw && r.rw.ratio && r.rw.n >= 3); let rwF = null;
    if (rwR.length >= 6) rwF = { f: +(rwR.reduce((s, r) => s + r.rw.ratio / r.ratio, 0) / rwR.length).toFixed(3), n: rwR.length };
    S.cache = {
      recording: !C.disabled, always: C.always, everyS: C.everyMs / 1000, samples: recs.length, days: new Set(recs.map((r) => r.day)).size, firstAt: recs.length ? recs[0].t : null,
      now: { at: m ? m.at : null, cond: condOf(wx), ratio: m ? m.ratio : null, rw: m ? m.rw : null, wx: wx ? { code: wx.weather_code, temp: wx.temperature_2m, precip: wx.precipitation } : null },
      slot: { hour: +now.hour.toFixed(2), weekend: now.weekend, byCond: bySlot }, daytime: { byCond: byDay }, factors, roadworks: rwF,
    };
    S.cacheAt = Date.now(); return S.cache;
  }
  let timer = null;
  // grava no máximo uma vez por intervalo
  const tick0 = tick; let lastTry = 0;
  const gated = async () => { if (Date.now() - lastTry < C.everyMs - 1000) { if (C.always) src.touch(); return; } lastTry = Date.now(); await tick0(); };
  function startGated() { if (C.disabled || timer) return; timer = setInterval(() => gated().catch(() => {}), 30000); timer.unref(); }
  return { start: startGated, tick, summary, status: () => ({ impact: { recording: !C.disabled, always: C.always, lastAt: S.lastAt, samplesThisRun: S.samples } }), condOf, C, S };
}
module.exports = { createImpact, condOf };
