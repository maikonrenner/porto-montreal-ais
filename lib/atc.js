'use strict';
/*
 * Áudio real da torre (LiveATC), para escuta pessoal no próprio computador.
 *
 * Mesmo caminho do projeto FlightRadar / SENTINEL 643: o servidor descobre os canais de cada aeroporto pelos
 * links .pls oficiais da LiveATC (os que o site oferece para players de mídia) e repassa o stream MP3 para o
 * navegador, que toca o som e mede o volume para mostrar quando alguém está falando. Nada é gravado.
 *
 * Os termos da LiveATC não permitem usar os streams em produtos de terceiros nem retransmiti-los. Por isso o
 * repasse só atende quem está no próprio computador ou na rede de casa (ATC_RELAY=local, o padrão): num
 * servidor aberto na internet, o áudio não sai para os visitantes. ATC_RELAY=off desliga.
 *
 *   ATC_AIRPORTS=CYUL,CYHU   aeroportos (código OACI)
 *   ATC_RELAY=local          local | off
 *   ATC_MAX_LISTENERS=3      streams repassados ao mesmo tempo
 */
const fs = require('fs');
const path = require('path');

// sufixos que a LiveATC costuma usar nos mounts (ex.: cyul_twr, cyul_app)
const SUFFIXES = ['', '1', '2', '3', '_twr', '_twr1', '_twr2', '_twr3', '_app', '_app2', '_dep', '_gnd', '_del', '_ctr', '_atis', '_ramp', '_ctaf', '_co'];
// com agente de navegador a LiveATC pede o desafio do Cloudflare; um agente de player simples passa
const UA = 'montreal-diorama/1.0 (hobby)';
const TTL = 7 * 86400 * 1000;

// função do canal pelo nome e pelo mount
function roleOf(mount, title) {
  const s = (mount + ' ' + title).toLowerCase();
  if (/atis/.test(s)) return 'atis';
  if (/_gnd|ground|sol\b/.test(s)) return 'gnd';
  if (/_del|delivery|clearance|prévol|prevol/.test(s)) return 'del';
  if (/_ramp|ramp|apron/.test(s)) return 'ramp';
  if (/_dep|departure|départ/.test(s)) return 'dep';
  if (/_app|approach|arrival|terminal|approche/.test(s)) return 'app';
  if (/_ctr|center|centre/.test(s)) return 'ctr';
  if (/_twr|tower|tour/.test(s)) return 'twr';
  return 'mix';
}
function isLocalAddr(a) {
  a = String(a || '').replace(/^::ffff:/, '');
  return a === '::1' || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^(fc|fd|fe80)/i.test(a);
}

function createAtc(env, root) {
  const icaos = String(env.ATC_AIRPORTS || 'CYUL,CYHU').split(',').map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z]{4}$/.test(s));
  const relay = String(env.ATC_RELAY || 'local').trim().toLowerCase() === 'off' ? 'off' : 'local';
  const maxL = Math.max(1, Number(env.ATC_MAX_LISTENERS) || 3);
  const plsUrl = String(env.ATC_PLS_URL || 'https://www.liveatc.net/play/{mount}.pls');
  const cacheFile = env.ATC_CACHE_FILE || path.join(root, 'data', 'liveatc.json');
  let db = {};
  try { db = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (e) {}
  const running = new Set(), live = new Set();

  async function probe(mount) {
    try {
      const r = await fetch(plsUrl.replace('{mount}', mount), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        const t = (await r.text()).slice(0, 4000);
        if (t.startsWith('[playlist]')) {
          const url = /File1=(\S+)/.exec(t), title = /Title1=(.+)/.exec(t);
          const tt = title ? title[1].trim() : mount.toUpperCase();
          return { mount, url: url ? url[1] : 'http://d.liveatc.net/' + mount, title: tt, role: roleOf(mount, tt) };
        }
      }
    } catch (e) { /* segue para o stream direto */ }
    return probeStream(mount);
  }
  // Desde dez/2026 o link .pls devolve a página inicial da LiveATC: o canal é confirmado pelo próprio stream
  // (d.liveatc.net/<mount> redireciona para o servidor de áudio e responde audio/mpeg; mount inexistente dá 404).
  async function probeStream(mount) {
    const ac = new AbortController();
    try {
      const url = 'https://d.liveatc.net/' + mount;
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Icy-MetaData': '0' }, signal: AbortSignal.any ? AbortSignal.any([ac.signal, AbortSignal.timeout(8000)]) : ac.signal, redirect: 'follow' });
      const ok = r.ok && /audio/i.test(r.headers.get('content-type') || '');
      ac.abort();   // só a confirmação: o áudio não é baixado aqui
      if (!ok) return null;
      const role = roleOf(mount, '');
      const name = { twr: 'Tower', app: 'Approach', dep: 'Departure', gnd: 'Ground', del: 'Delivery', ramp: 'Ramp', ctr: 'Center', atis: 'ATIS' }[role];
      return { mount, url, title: mount.split('_')[0].toUpperCase() + (name ? ' ' + name : ''), role };
    } catch (e) { ac.abort(); return null; }
  }
  async function discover(icao) {
    if (running.has(icao)) return; running.add(icao);
    try {
      const lc = icao.toLowerCase(), found = [];
      // um canal de cada vez: com vários streams abertos juntos a LiveATC recusa parte deles (e o canal some da lista)
      for (const s of SUFFIXES) { const f = await probe(lc + s); if (f) found.push(f); }
      const seen = new Set(), feeds = [];   // mesmo canal com dois mounts (cyul_twr e cyul_twr2): fica o primeiro
      for (const f of found) { const k = f.title.toLowerCase(); if (!seen.has(k)) { seen.add(k); feeds.push(f); } }
      // uma descoberta que não achou nada (sem internet, LiveATC fora) não fica guardada por 7 dias
      db[icao] = { t: feeds.length ? Date.now() : Date.now() - TTL + 15 * 60000, feeds };
      try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(db, null, 1)); } catch (e) {}
      console.log(`[atc] LiveATC ${icao}: ${feeds.length} canal(is)${feeds.length ? ' · ' + feeds.map((f) => f.title).join(', ') : ''}`);
    } finally { running.delete(icao); }
  }
  function feeds() {
    let pending = false;
    const airports = icaos.map((icao) => {
      const e = db[icao];
      if (!e || Date.now() - e.t > TTL) { pending = true; discover(icao); }
      return { icao, feeds: ((e && e.feeds) || []).map(({ mount, title, role }) => ({ mount, title, role })) };
    });
    return { relay, airports, pending: pending || running.size > 0 };
  }
  const byMount = (m) => { for (const k of icaos) { const f = ((db[k] && db[k].feeds) || []).find((x) => x.mount === m); if (f) return f; } return null; };

  // GET /api/atc/stream/<mount>: repassa o MP3. Um stream da LiveATC por pedido; fecha quando o navegador fecha.
  async function stream(req, res, mount) {
    const deny = (code, msg) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ error: msg })); };
    if (relay === 'off') return deny(403, 'repasse do áudio desligado (ATC_RELAY=off)');
    if (!isLocalAddr(req.socket.remoteAddress)) return deny(403, 'o áudio da torre só toca no próprio computador ou na rede de casa (escuta pessoal; os termos da LiveATC não permitem retransmitir)');
    const f = /^[a-z0-9_]{3,24}$/.test(mount) ? byMount(mount) : null;
    if (!f) return deny(404, 'canal desconhecido');
    if (live.size >= maxL) return deny(429, 'muitos canais tocando ao mesmo tempo');
    const ac = new AbortController(), tok = {}; live.add(tok);
    const done = () => { live.delete(tok); ac.abort(); };
    res.on('close', done);   // o navegador fechou ou trocou de canal
    try {
      const t0 = setTimeout(() => ac.abort(), 12000);
      const up = await fetch(f.url, { headers: { 'User-Agent': UA, 'Icy-MetaData': '0' }, signal: ac.signal, redirect: 'follow' });
      clearTimeout(t0);
      if (!up.ok || !up.body) { done(); return deny(502, 'LiveATC respondeu HTTP ' + up.status); }
      // CORS liberado: o navegador precisa ler o áudio para medir a fala
      res.writeHead(200, { 'Content-Type': up.headers.get('content-type') || 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' });
      const rd = up.body.getReader();
      for (;;) {
        const { done: end, value } = await rd.read();
        if (end || res.destroyed) break;
        if (!res.write(Buffer.from(value))) await new Promise((ok) => res.once('drain', ok));
      }
    } catch (e) {
      if (!res.headersSent) deny(502, e.name === 'AbortError' ? 'LiveATC sem resposta' : e.message);
    } finally { done(); if (!res.writableEnded) res.end(); }
  }
  function start() {
    if (relay === 'off') return console.log('[atc] áudio da torre desligado (ATC_RELAY=off)');
    feeds();
    console.log(`[atc] áudio da torre (LiveATC) para ${icaos.join(', ')}: só no próprio computador e na rede de casa`);
  }
  return { feeds, stream, start, status: () => ({ relay, listeners: live.size, airports: icaos.map((k) => ({ icao: k, feeds: ((db[k] && db[k].feeds) || []).length })) }) };
}
module.exports = { createAtc, roleOf, isLocalAddr };
