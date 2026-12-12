// Dados ao vivo. Rodando pelo servidor do projeto porto-montreal-ais, a página lê o clima de agora
// (/api/weather) e os navios do AIS (/api/vessels) e procura um navio atracado no cais da Viau.
// Sem o servidor, tenta a Open-Meteo direto; se nada responder, a maquete diz que está sem dados ao vivo.
import * as L from './layout.js';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast?latitude=45.5517&longitude=-73.5268&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation,cloud_cover&timezone=America%2FToronto&wind_speed_unit=kmh';
const API = (window.VIAU_API || '').replace(/\/$/, '');

async function getJSON(url, ms = 8000) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// distância em metros de um ponto até o trecho do cais
function distToBerth(lat, lon) {
  const [[la1, lo1], [la2, lo2]] = L.VIAU_BERTH, k = Math.cos(45.55 * Math.PI / 180) * 111320, m = 110540;
  const ax = lo1 * k, ay = la1 * m, bx = lo2 * k, by = la2 * m, px = lon * k, py = lat * m;
  const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
}

const GATE = { lat: 45.5536, lon: -73.5318 };   // portaria da Viau, na rue Notre-Dame (aproximado)
function near(la, lo) { return Math.hypot((la - GATE.lat) * 110540, (lo - GATE.lon) * 111320 * Math.cos(45.55 * Math.PI / 180)); }
// gravidade de cada tipo de alerta (para ordenar e para a cor)
const SEV = { accident: 4, closed: 4, breakdown: 3, jam: 3, lane: 2, flood: 3, ice: 3, hazard: 2, fog: 1, rain: 1, wind: 1, work: 1, event: 1 };
function segLen(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot((pts[i][0] - pts[i - 1][0]) * 110540, (pts[i][1] - pts[i - 1][1]) * 78000); return l; }

/**
 * Embarcações em movimento no trecho da maquete: navio saindo do cais ou chegando, rebocadores, barcos de serviço,
 * qualquer uma com sinal AIS. Entra quem anda a 0,5 nó ou mais, está do lado do rio (até 1,5 km do cais) e cruza a
 * faixa da maquete ao longo do cais. Cada uma vem com a posição local (x ao longo do cais, z para a cidade) e a
 * velocidade em m/s em x e z, para o desenho seguir entre uma leitura e outra. O navio atracado fica de fora.
 */
export function passingShips(list, docked) {
  const out = [];
  for (const v of list) {
    if (v.lat == null || (docked && v.mmsi === docked.mmsi)) continue;
    if (v.sog == null || v.sog < 0.5 || v.sog > 30) continue;
    if (v.posAt && Date.now() - v.posAt > 5 * 60e3) continue;   // posição velha: já saiu do alcance ou parou de transmitir
    const p = L.toLocal(v.lat, v.lon), len = v.length || 30;
    if (p.z > 20 || p.z < -1500 || Math.abs(p.x) > L.BASE.x1 + len / 2 + 400) continue;
    const c = (v.cog != null && v.cog < 360 ? v.cog : v.heading) ?? null; if (c == null) continue;
    // velocidade local: um passo de 100 m no rumo, convertido pelo mesmo toLocal
    const r = c * Math.PI / 180, q = L.toLocal(v.lat + Math.cos(r) * 100 / 110540, v.lon + Math.sin(r) * 100 / (111320 * Math.cos(v.lat * Math.PI / 180)));
    const ms = v.sog * 0.514444;
    out.push({ ...v, x: p.x, z: p.z, vx: (q.x - p.x) / 100 * ms, vz: (q.z - p.z) / 100 * ms, at: Date.now() });
  }
  return out.sort((a, b) => Math.abs(a.z) - Math.abs(b.z));
}

export class Live {
  constructor() { this.server = null; this.weather = null; this.vessel = undefined; this.vesselState = 'sem-dados'; this.passing = []; this.traffic = null; this.incidents = null; this.river = null; this.aircraft = []; this.listeners = []; }
  on(f) { this.listeners.push(f); }
  emit() { this.listeners.forEach((f) => f(this)); }
  async start() {
    await this.pollWeather();
    await this.pollVessels();
    setInterval(() => this.pollWeather(), 10 * 60e3);
    this.schedVessels();
    await this.pollTraffic();
    setInterval(() => this.pollTraffic(), 2 * 60e3);
    this.pollIncidents(); setInterval(() => this.pollIncidents(), 3 * 60e3);
    await this.pollRiver();
    setInterval(() => this.pollRiver(), 10 * 60e3);
    this.pollAircraft(); setInterval(() => this.pollAircraft(), 10e3);
  }
  async pollWeather() {
    try {
      const d = await getJSON(API + '/api/weather'); this.server = true;
      const c = d.current; this.weather = { source: 'servidor (Open-Meteo)', code: c.weather_code, temp: c.temperature_2m, wind: c.wind_speed_10m, windDir: c.wind_direction_10m, clouds: c.cloud_cover, at: Date.now() };
    } catch (e) {
      if (this.server !== true) this.server = false;
      try { const d = await getJSON(OPEN_METEO); const c = d.current; this.weather = { source: 'Open-Meteo', code: c.weather_code, temp: c.temperature_2m, wind: c.wind_speed_10m, windDir: c.wind_direction_10m, clouds: c.cloud_cover, at: Date.now() }; }
      catch (e2) { if (!this.weather) this.weather = null; }
    }
    this.emit();
  }
  // trânsito em volta da portaria (TomTom pelo servidor): velocidade medida contra a de fluxo livre
  async pollTraffic() {
    if (this.server === false) { this.traffic = null; this.emit(); return; }
    try {
      const d = await getJSON(API + '/api/traffic');
      const segs = (d.segments || []).filter((s) => s.sp != null && s.ff > 0 && (s.pts || []).some(([la, lo]) => near(la, lo) < 1300));
      if (!segs.length) { this.traffic = { state: d.state || 'sem-dados', n: 0 }; this.emit(); return; }
      let w = 0, sp = 0, ff = 0, closed = 0;
      for (const s of segs) { const len = Math.max(1, segLen(s.pts)); w += len; sp += s.sp * len; ff += s.ff * len; if (s.cl) closed++; }
      const ratio = Math.max(0.05, Math.min(1.2, sp / ff));
      // trecho da rue Notre-Dame que passa atrás do cais (o que está dentro da maquete): velocidade só dele
      let wr = 0, spr = 0, ffr = 0;
      for (const s of segs) for (let i = 1; i < s.pts.length; i++) {
        const a = L.toLocal(...s.pts[i - 1]), b = L.toLocal(...s.pts[i]), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
        if (mx < L.BASE.x0 - 150 || mx > L.BASE.x1 + 150 || Math.abs(mz - (L.ROAD_Z[0] + L.ROAD_Z[1]) / 2) > 60) continue;
        const len = Math.hypot(b.x - a.x, b.z - a.z); wr += len; spr += s.sp * len; ffr += s.ff * len;
      }
      this.traffic = { state: 'ok', n: segs.length, kmh: Math.round(sp / w), free: Math.round(ff / w), ratio, closed, source: d.source || 'TomTom', at: d.lastAt || Date.now(),
        road: wr > 20 ? { kmh: Math.round(spr / wr), free: Math.round(ffr / wr), ratio: Math.max(0.05, Math.min(1.2, spr / ffr)) } : null };
    } catch (e) { this.traffic = null; }
    this.emit();
  }
  // alertas perto do cais (TomTom Incidents e obras da Ville de Montréal, pelo servidor): acidente, engarrafamento,
  // via ou faixa fechada, obra. Cada um com a posição na maquete, a distância até a portaria e se cai na rue Notre-Dame
  // da maquete (aí aparece em 3D no lugar). Os mais graves e mais perto vêm primeiro.
  async pollIncidents() {
    if (this.server === false) { this.incidents = null; this.emit(); return; }
    try {
      const d = await getJSON(API + '/api/incidents', 15000), now = Date.now(), out = [];
      for (const e of d.incidents || []) {
        if (!e.pts || !e.pts.length) continue;
        if (e.end && e.end < now) continue;
        let best = null;
        for (const [la, lo] of e.pts) { const dist = near(la, lo); if (!best || dist < best.dist) best = { la, lo, dist }; }
        if (best.dist > 2200) continue;
        const loc = L.toLocal(best.la, best.lo), roadZ = (L.ROAD_Z[0] + L.ROAD_Z[1]) / 2;
        const onRoad = e.pts.some(([la, lo]) => { const q = L.toLocal(la, lo); return q.x > L.BASE.x0 && q.x < L.BASE.x1 && Math.abs(q.z - roadZ) < 45; });
        const xs = e.pts.map(([la, lo]) => L.toLocal(la, lo).x).filter((x) => x > L.BASE.x0 && x < L.BASE.x1);
        out.push({ ...e, dist: Math.round(best.dist), x: loc.x, z: loc.z, onRoad, x0: xs.length ? Math.min(...xs) : loc.x, x1: xs.length ? Math.max(...xs) : loc.x,
          sev: SEV[e.kind] ?? 1 });
      }
      out.sort((a, b) => b.sev - a.sev || a.dist - b.dist);
      this.incidents = { state: 'ok', list: out, sources: d.sources || [], at: d.at || now };
    } catch (e) { this.incidents = this.incidents && this.incidents.list ? { ...this.incidents, state: 'stale' } : null; }
    this.emit();
  }
  // nível do rio em Montréal (IWLS, Pêches et Océans Canada) pelo servidor: nível agora e diferença para a média de 30 dias
  async pollRiver() {
    if (this.server === false) { this.river = null; this.emit(); return; }
    try { const d = await getJSON(API + '/api/river'); this.river = typeof d.level === 'number' ? d : null; } catch (e) { this.river = null; }
    this.emit();
  }
  // aviões (ADS-B) pelo servidor; entre leituras a maquete anda com cada um pelo rumo e velocidade
  async pollAircraft() {
    if (this.server === false) { this.aircraft = []; return; }
    try { const d = await getJSON(API + '/api/aircraft'); this.aircraft = d.aircraft || []; } catch (e) { /* mantém a última lista */ }
  }
  // com navio passando, a posição é lida a cada 15 s (senão a cada 60 s)
  schedVessels() { clearTimeout(this.vT); this.vT = setTimeout(async () => { await this.pollVessels(); this.schedVessels(); }, this.passing.length ? 15e3 : 60e3); }
  async pollVessels() {
    if (this.server === false) { this.vesselState = 'sem-dados'; this.emit(); return; }
    try {
      const d = await getJSON(API + '/api/vessels'); this.server = true;
      // só conclui "cais vazio" se o AIS estiver mesmo chegando (conectado, com navios no ar e mensagem recente)
      const flowing = d.upstream === 'connected' && (d.vessels || []).length > 0 && (!d.lastMessageAt || Date.now() - d.lastMessageAt < 5 * 60e3);
      if (!flowing) { this.vessel = null; this.vesselState = 'sem-dados'; this.passing = []; this.emit(); return; }
      const near = (d.vessels || []).filter((v) => v.lat != null && distToBerth(v.lat, v.lon) < 160 && (v.sog == null || v.sog < 1.5) && (v.length == null || v.length > 90));
      near.sort((a, b) => (b.length || 0) - (a.length || 0));
      this.vessel = near[0] || null; this.vesselState = this.vessel ? 'atracado' : 'vazio';
      this.passing = passingShips(d.vessels || [], this.vessel);
    } catch (e) { this.vesselState = 'sem-dados'; }
    this.emit();
  }
}
