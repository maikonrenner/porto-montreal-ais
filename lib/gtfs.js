'use strict';
/*
 * Horário planejado do transporte coletivo (GTFS) para o replay "um dia em movimento".
 * O servidor baixa os GTFS abertos das redes (STM, exo, STL, RTL e o que mais estiver em GTFS_FEEDS), lê o dia
 * pedido (calendar + calendar_dates) e entrega um resumo compacto em /api/schedule:
 *   routes   : [nome curto da linha, classe, cor (sem #) ou null]
 *   shapes   : traçados (lat, lon em inteiros de 1e-5 grau), simplificados
 *   patterns : [shape, [fração do traçado ×1000 em cada parada], [segundos desde a partida em cada parada], rota]
 *   trips    : [pattern, partida em segundos desde a meia-noite, classe]; partida negativa = viagem de ontem que passa da meia-noite
 * Muitas viagens repetem o mesmo padrão, então o arquivo fica pequeno (alguns MB com gzip).
 * É o horário previsto, não a posição ao vivo.
 *
 *   GTFS_DISABLED=1     desliga
 *   GTFS_FEEDS=id|classe|url,id|classe|url   troca a lista (classe: stm, exobus, exotrain, stl, rtl, rem)
 *   GTFS_EXTRA=id|classe|url,...             acrescenta (por exemplo o REM)
 *   GTFS_MAX_AGE_D=7    dias até baixar o zip de novo
 *   GTFS_DIR=data/gtfs  pasta dos zips e do resumo do dia
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const yes = (v) => /^(1|true|yes|sim)$/i.test(String(v || '').trim());
const EXO = ['citcrc', 'cithsl', 'citla', 'citpi', 'citsv', 'citso', 'citvr', 'mrclasso', 'mrclm', 'omitsju', 'lrrs'];   // citrous e citlr saíram da lista pública da exo (404 nas URLs novas)
const EXO_BASE = 'https://exo.quebec/uploads/ressources-telechargeables/a-propos/donnees-ouvertes';   // página "Données ouvertes" da exo (os antigos /xdata/* redirecionam e morrem)
const DEFAULT_FEEDS = [
  ['stm', 'stm', 'https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip'],
  ['exo-trains', 'exotrain', EXO_BASE + '/trains/google_transit.zip'],
  ...EXO.map((c) => ['exo-' + c, 'exobus', EXO_BASE + '/' + c + '/google_transit.zip']),
  ['stl', 'stl', 'https://www.stlaval.ca/datas/opendata/GTF_STL.zip'],
  ['rtl', 'rtl', 'https://www.rtl-longueuil.qc.ca/transit/latestfeed/RTL.zip'],
  ['rem', 'rem', 'https://gtfs.gpmmom.ca/gtfs/gtfs.zip'],   // REM (planejado): só estático público; tempo real = só alertas (lib/chrono.js)
];
const parseFeeds = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const p = x.split('|'); return p.length >= 3 ? [p[0], p[1], p.slice(2).join('|')] : null; }).filter(Boolean);

/* ---------------- zip: lê uma entrada em fluxo (sem dependências) ---------------- */
function zipEntries(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, n = Math.min(size, 66000), tail = Buffer.alloc(n);
    fs.readSync(fd, tail, 0, n, size - n);
    let i = n - 22; while (i >= 0 && tail.readUInt32LE(i) !== 0x06054b50) i--;
    if (i < 0) throw new Error('zip inválido');
    let count = tail.readUInt16LE(i + 10), cdSize = tail.readUInt32LE(i + 12), cdOff = tail.readUInt32LE(i + 16);
    if (cdOff === 0xffffffff || count === 0xffff) {   // zip64
      const j = i - 20; if (j < 0 || tail.readUInt32LE(j) !== 0x07064b50) throw new Error('zip64 sem localizador');
      const eo = Number(tail.readBigUInt64LE(j + 8)), e = Buffer.alloc(56); fs.readSync(fd, e, 0, 56, eo);
      count = Number(e.readBigUInt64LE(32)); cdSize = Number(e.readBigUInt64LE(40)); cdOff = Number(e.readBigUInt64LE(48));
    }
    const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
    const out = {}; let p = 0;
    for (let k = 0; k < count && p + 46 <= cd.length; k++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10); let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32); let off = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nl);
      let x = p + 46 + nl; const xe = x + el;
      while (x + 4 <= xe) {   // campo extra zip64
        const id = cd.readUInt16LE(x), sz = cd.readUInt16LE(x + 2); let q = x + 4;
        if (id === 1) { if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(q)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(q)); q += 8; } if (off === 0xffffffff) off = Number(cd.readBigUInt64LE(q)); }
        x += 4 + sz;
      }
      out[name.replace(/^.*\//, '').toLowerCase()] = { method, csize, usize, off };
      p += 46 + nl + el + cl;
    }
    return out;
  } finally { fs.closeSync(fd); }
}
function zipStream(file, ent) {
  const fd = fs.openSync(file, 'r'), h = Buffer.alloc(30); fs.readSync(fd, h, 0, 30, ent.off); fs.closeSync(fd);
  if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('entrada de zip inválida');
  const start = ent.off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
  if (!ent.csize) { const { Readable } = require('stream'); return Readable.from([]); }
  const raw = fs.createReadStream(file, { start, end: start + ent.csize - 1 });
  if (ent.method === 0) return raw;
  if (ent.method !== 8) throw new Error('compressão de zip não suportada: ' + ent.method);
  return raw.pipe(zlib.createInflateRaw());
}
function splitCsv(line) {
  if (line.indexOf('"') < 0) return line.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
// lê um CSV do zip linha a linha: onRow(campos, índice das colunas)
async function readCsv(file, ents, name, onRow) {
  const ent = ents[name]; if (!ent) return false;
  const st = zipStream(file, ent); let rest = '', cols = null;
  const dec = new (require('string_decoder').StringDecoder)('utf8');
  const feed = (txt) => {
    let a = 0, b;
    while ((b = txt.indexOf('\n', a)) >= 0) {
      let line = txt.slice(a, b); a = b + 1; if (line.endsWith('\r')) line = line.slice(0, -1); if (!line) continue;
      const f = splitCsv(line);
      if (!cols) { cols = {}; f.forEach((c, i) => { cols[c.replace(/^﻿/, '').trim()] = i; }); } else onRow(f, cols);
    }
    return txt.slice(a);
  };
  for await (const chunk of st) rest = feed(rest + dec.write(chunk));
  rest = feed(rest + dec.end() + '\n');
  return true;
}

/* ---------------- geometria ---------------- */
const KX = 78.2, KY = 111.2;   // km por grau em Montréal (lon, lat)
const dKm = (a, b) => Math.hypot((a[1] - b[1]) * KX, (a[0] - b[0]) * KY);
function simplify(pts, tolKm) {   // Douglas-Peucker
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let mx = 0, mi = -1;
    const ax = pts[a][1] * KX, ay = pts[a][0] * KY, bx = pts[b][1] * KX - ax, by = pts[b][0] * KY - ay, L = bx * bx + by * by || 1e-12;
    for (let i = a + 1; i < b; i++) { const px = pts[i][1] * KX - ax, py = pts[i][0] * KY - ay, t = Math.max(0, Math.min(1, (px * bx + py * by) / L)), d = Math.hypot(px - t * bx, py - t * by); if (d > mx) { mx = d; mi = i; } }
    if (mx > tolKm) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const hms = (s) => { const p = String(s || '').trim().split(':'); return p.length < 3 ? NaN : (+p[0]) * 3600 + (+p[1]) * 60 + (+p[2]); };

function classOf(base, routeType, shortName) {
  const t = Number(routeType);
  if (base === 'stm') { if (t === 1) return 'metro'; const n = parseInt(shortName, 10); return n >= 300 && n < 400 ? 'stmnight' : 'stm'; }
  if (base === 'exotrain' || base === 'exobus') return t === 2 ? 'exotrain' : 'exobus';
  if (base === 'rem') return 'rem';
  return base;
}

/* ---------------- um feed, um dia ---------------- */
const ymdShift = (ymd, d) => { const t = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + d)); return t.toISOString().slice(0, 10).replace(/-/g, ''); };
async function servicesOn(file, ents, ymd) {   // service_id que rodam no dia (calendar + exceções do calendar_dates)
  const dateN = Number(ymd), services = new Set();
  const dow = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay()];
  await readCsv(file, ents, 'calendar.txt', (f, c) => { if (f[c[dow]] === '1' && Number(f[c.start_date]) <= dateN && Number(f[c.end_date]) >= dateN) services.add(f[c.service_id]); });
  await readCsv(file, ents, 'calendar_dates.txt', (f, c) => { if (Number(f[c.date]) !== dateN) return; if (f[c.exception_type] === '1') services.add(f[c.service_id]); else services.delete(f[c.service_id]); });
  return services;
}
// O dia vai da meia-noite à meia-noite. No GTFS, o que roda depois da meia-noite pertence ao serviço do dia
// anterior (horários 24:00+). Por isso entram também as viagens de ontem que ainda rodam depois de 00:00,
// com a partida negativa (segundos antes da meia-noite); as de hoje com partida 24:00+ são as da noite seguinte.
async function readFeed(file, base, ymd, out) {
  const ents = zipEntries(file);
  const services = await servicesOn(file, ents, ymd), prevServices = await servicesOn(file, ents, ymdShift(ymd, -1));
  if (!services.size && !prevServices.size) return { trips: 0, note: 'sem serviço nesse dia' };
  const routes = new Map();
  await readCsv(file, ents, 'routes.txt', (f, c) => {
    const sn = (c.route_short_name != null ? String(f[c.route_short_name] || '') : '').trim();
    const ln = (c.route_long_name != null ? String(f[c.route_long_name] || '') : '').trim();
    routes.set(f[c.route_id], {
      cls: classOf(base, f[c.route_type], sn),
      name: sn || ln || String(f[c.route_id]),
      long: ln, color: (c.route_color != null ? String(f[c.route_color] || '').trim() : ''),
    });
  });
  const trips = new Map(), usedShapes = new Set();
  await readCsv(file, ents, 'trips.txt', (f, c) => {
    const sid = f[c.service_id], cur = services.has(sid), prev = prevServices.has(sid); if (!cur && !prev) return;
    const sh = c.shape_id != null ? f[c.shape_id] : ''; if (sh) usedShapes.add(sh);
    const ri = routes.get(f[c.route_id]);
    trips.set(f[c.trip_id], { cur, prev, cls: ri ? ri.cls : base, sh, st: [], rname: ri ? ri.name : String(f[c.route_id] || ''), rlong: ri ? ri.long : '', rcolor: ri ? ri.color : '' });
  });
  if (!trips.size) return { trips: 0 };
  const stops = new Map();
  await readCsv(file, ents, 'stops.txt', (f, c) => stops.set(f[c.stop_id], [Number(f[c.stop_lat]), Number(f[c.stop_lon])]));
  const shapes = new Map();
  await readCsv(file, ents, 'shapes.txt', (f, c) => {
    const id = f[c.shape_id]; if (!usedShapes.has(id)) return;
    let a = shapes.get(id); if (!a) shapes.set(id, (a = []));
    a.push([Number(f[c.shape_pt_sequence]), Number(f[c.shape_pt_lat]), Number(f[c.shape_pt_lon])]);
  });
  await readCsv(file, ents, 'stop_times.txt', (f, c) => {
    const t = trips.get(f[c.trip_id]); if (!t) return;
    const ti = hms(f[c.departure_time] || f[c.arrival_time]); if (!isFinite(ti)) return;
    t.st.push([Number(f[c.stop_sequence]), ti, f[c.stop_id]]);
  });
  // traçados: ordena, simplifica e mede
  const shapeIdx = new Map();
  const addShape = (key, pts) => {
    const s = simplify(pts, 0.012), cum = [0]; for (let i = 1; i < s.length; i++) cum.push(cum[i - 1] + dKm(s[i - 1], s[i]));
    const o = { pts: s, cum, len: cum[cum.length - 1] || 0.001, idx: out.shapes.length };
    out.shapes.push(s.flatMap((p) => [Math.round(p[0] * 1e5), Math.round(p[1] * 1e5)])); out.shapeLen.push(Math.round(o.len * 1000));
    shapeIdx.set(key, o); return o;
  };
  // distância de cada parada ao longo do traçado (procura sempre para a frente)
  const project = (sh, pts) => {
    const fr = []; let seg = 0;
    for (const p of pts) {
      let best = 1e9, bs = seg, bt = 0; const end = Math.min(sh.pts.length - 1, seg + 80);
      for (let i = seg; i < end; i++) {
        const a = sh.pts[i], b = sh.pts[i + 1], bx = (b[1] - a[1]) * KX, by = (b[0] - a[0]) * KY, px = (p[1] - a[1]) * KX, py = (p[0] - a[0]) * KY, L = bx * bx + by * by || 1e-12;
        const t = Math.max(0, Math.min(1, (px * bx + py * by) / L)), d = Math.hypot(px - t * bx, py - t * by);
        if (d < best - 1e-6) { best = d; bs = i; bt = t; }
      }
      seg = bs; fr.push(Math.round(1000 * (sh.cum[bs] + bt * (sh.cum[bs + 1] - sh.cum[bs])) / sh.len));
    }
    for (let i = 1; i < fr.length; i++) if (fr[i] < fr[i - 1]) fr[i] = fr[i - 1];
    return fr;
  };
  const patIdx = new Map(), routeIdx = new Map(); let n = 0;
  if (!out.routes) out.routes = [];
  for (const t of trips.values()) {
    if (t.st.length < 2) continue;
    t.st.sort((a, b) => a[0] - b[0]);
    const ids = t.st.map((s) => s[2]), t0 = t.st[0][1], rel = t.st.map((s) => s[1] - t0);
    for (let i = 1; i < rel.length; i++) if (rel[i] < rel[i - 1]) rel[i] = rel[i - 1];
    if (rel[rel.length - 1] <= 0) continue;
    const deps = [];   // partidas desta viagem no dia: a de hoje e/ou a de ontem que passa da meia-noite (−86400)
    if (t.cur) deps.push(t0);
    if (t.prev && t0 + rel[rel.length - 1] > 86400) deps.push(t0 - 86400);
    if (!deps.length) continue;
    let rti = -1;   // rota (linha) desta viagem, para o filtro por linha nas telas
    if (t.rname) {
      const rk = t.cls + '|' + t.rname + '|' + (t.rlong || '') + '|' + (t.rcolor || '');
      rti = routeIdx.get(rk);
      if (rti == null) { rti = out.routes.length; out.routes.push([t.rname, t.cls, t.rcolor || null]); routeIdx.set(rk, rti); }
    }
    const key = t.sh + '|' + ids.join(',') + '|' + rel.join(',') + '|' + rti;
    let pi = patIdx.get(key);
    if (pi == null) {
      const spts = ids.map((id) => stops.get(id)).filter(Boolean); if (spts.length !== ids.length) continue;
      let sh = t.sh ? shapeIdx.get(t.sh) : null;
      if (!sh && t.sh && shapes.has(t.sh)) sh = addShape(t.sh, shapes.get(t.sh).sort((a, b) => a[0] - b[0]).map((p) => [p[1], p[2]]));
      if (!sh || sh.pts.length < 2) { const k2 = 'stops|' + ids.join(','); sh = shapeIdx.get(k2) || addShape(k2, spts); }
      if (sh.pts.length < 2) continue;
      pi = out.patterns.length; out.patterns.push([sh.idx, project(sh, spts), rel, rti]); patIdx.set(key, pi);
    }
    let ci = out.classes.indexOf(t.cls); if (ci < 0) { ci = out.classes.length; out.classes.push(t.cls); }
    for (const d of deps) { out.trips.push([pi, d, ci]); n++; }
  }
  return { trips: n };
}

function createSchedule(env, baseDir) {
  const C = {
    disabled: yes(env.GTFS_DISABLED), dir: path.resolve(baseDir, env.GTFS_DIR || 'data/gtfs'), maxAgeMs: (Number(env.GTFS_MAX_AGE_D) || 7) * 86400000,
    feeds: (env.GTFS_FEEDS ? parseFeeds(env.GTFS_FEEDS) : DEFAULT_FEEDS).concat(parseFeeds(env.GTFS_EXTRA)),
  };
  const S = { state: C.disabled ? 'disabled' : 'idle', error: null, day: null, feeds: {}, building: new Map(), progress: '' };
  const log = (m) => console.log('[horário] ' + m);
  async function download(id, url) {
    const file = path.join(C.dir, id + '.zip');
    try { const st = fs.statSync(file); if (st.size > 1000 && Date.now() - st.mtimeMs < C.maxAgeMs) return file; } catch (e) {}
    S.progress = 'baixando ' + id;
    const r = await fetch(url, { headers: { 'User-Agent': 'porto-montreal-ais (diorama)' }, redirect: 'follow', signal: AbortSignal.timeout(180000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1000 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('não é um zip');
    fs.writeFileSync(file + '.tmp', buf); fs.renameSync(file + '.tmp', file);
    log(id + ': baixado (' + (buf.length / 1e6).toFixed(1) + ' MB)');
    return file;
  }
  async function build(ymd) {
    fs.mkdirSync(C.dir, { recursive: true });
    const cache = path.join(C.dir, 'dia-' + ymd + '-v4.json.gz');   // v4 = com as viagens de ontem que passam da meia-noite; caches antigos são ignorados
    try { const st = fs.statSync(cache); if (Date.now() - st.mtimeMs < C.maxAgeMs) return fs.readFileSync(cache); } catch (e) {}
    S.state = 'building'; const t0 = Date.now();
    const out = { date: ymd, prevDay: true, classes: [], routes: [], shapes: [], shapeLen: [], patterns: [], trips: [], feeds: {} };
    for (const [id, base, url] of C.feeds) {
      try {
        const file = await download(id, url); S.progress = 'lendo ' + id;
        const r = await readFeed(file, base, ymd, out); out.feeds[id] = { ok: true, trips: r.trips, note: r.note || null };
        log(id + ': ' + r.trips + ' viagens' + (r.note ? ' (' + r.note + ')' : ''));
      } catch (e) { out.feeds[id] = { ok: false, error: e.name === 'TimeoutError' ? 'sem resposta' : e.message }; log(id + ': falhou (' + out.feeds[id].error + ')'); }
    }
    out.trips.sort((a, b) => a[1] - b[1]);
    S.feeds = out.feeds; S.progress = '';
    if (!out.trips.length) { S.state = 'error'; S.error = 'nenhum GTFS pôde ser lido'; throw new Error(S.error); }
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(out)));
    fs.writeFileSync(cache, gz);
    for (const f of fs.readdirSync(C.dir)) if (/^dia-\d{8}.*\.json\.gz$/.test(f) && f !== path.basename(cache)) { try { if (Date.now() - fs.statSync(path.join(C.dir, f)).mtimeMs > 3 * 86400000) fs.unlinkSync(path.join(C.dir, f)); } catch (e) {} }
    S.state = 'ok'; S.error = null; S.day = ymd;
    log(out.trips.length + ' viagens em ' + ymd + ', ' + out.patterns.length + ' padrões, ' + out.shapes.length + ' traçados, ' + (gz.length / 1e6).toFixed(1) + ' MB, ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
    return gz;
  }
  // devolve o gzip do dia (uma montagem por vez por dia)
  function day(ymd) {
    if (C.disabled) return Promise.reject(new Error('desligado'));
    if (!/^\d{8}$/.test(ymd)) return Promise.reject(new Error('data inválida'));
    let p = S.building.get(ymd);
    if (!p) { p = build(ymd).finally(() => S.building.delete(ymd)); S.building.set(ymd, p); p.catch((e) => { S.state = 'error'; S.error = e.message; }); }
    return p;
  }
  return { day, status: () => ({ schedule: { state: S.state, error: S.error, day: S.day, progress: S.progress, feeds: S.feeds } }), S, C };
}
module.exports = { createSchedule, zipEntries, readCsv, readFeed, simplify };
