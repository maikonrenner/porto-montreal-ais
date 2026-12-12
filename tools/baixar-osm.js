#!/usr/bin/env node
'use strict';
/*
 * Baixa do OpenStreetMap (Overpass API) os dados do metrô e dos cemitérios para o diorama:
 *   - metrô: as 4 linhas (relações route=subway com o traçado dos túneis), estações e entradas (railway=subway_entrance)
 *   - cemitérios Mont-Royal e Notre-Dame-des-Neiges: contorno, caminhos, prédios (mausoléus, capela, crematório),
 *     água e marcos históricos
 * Salva cemiterio-e-metro.json na pasta do projeto e mostra um resumo. Esse arquivo vai para o Claude, que gera
 * o traçado exato no diorama.
 *
 *   npm run baixar-osm                     metrô e cemitérios  → cemiterio-e-metro.json
 *   npm run baixar-osm -- saint-constant   ruas, prédios, água, trilhos e parques de Saint-Constant → saint-constant.json
 *   OVERPASS_URL=https://... npm run baixar-osm      (outro servidor Overpass)
 *
 * Não usa chave. Dados © colaboradores do OpenStreetMap, licença ODbL.
 */
const fs = require('fs');
const path = require('path');

const MODE = (process.argv[2] || 'metro').toLowerCase();
const METRO_BBOX = '45.43,-73.76,45.62,-73.45';
const CEM_BBOX = '45.495,-73.625,45.522,-73.585';
const QUERY_METRO = `[out:json][timeout:180];
(
  way["landuse"="cemetery"](${CEM_BBOX});
  relation["landuse"="cemetery"](${CEM_BBOX});
  way["amenity"="grave_yard"](${CEM_BBOX});
  relation["amenity"="grave_yard"](${CEM_BBOX});
)->.c;
relation["route"="subway"](${METRO_BBOX})->.m;
(
  node["station"="subway"](${METRO_BBOX});
  node["railway"="station"]["subway"="yes"](${METRO_BBOX});
  node["railway"="subway_entrance"](${METRO_BBOX});
  way["railway"="subway"](${METRO_BBOX});
  way["railway"="platform"]["subway"="yes"](${METRO_BBOX});
)->.st;
.c map_to_area->.a;
(
  .c;
  .m;
  .st;
  way["highway"](area.a);
  way["building"](area.a);
  way["natural"="water"](area.a);
  node["historic"](area.a);
  way["historic"](area.a);
  node["cemetery"](area.a);
  way["cemetery"](area.a);
);
out geom;`;
// Saint-Constant (Roussillon, rive sud): tudo dentro do limite do município
const QUERY_SC = `[out:json][timeout:240];
area["boundary"="administrative"]["name"="Saint-Constant"]["admin_level"="8"]->.a;
(
  relation["boundary"="administrative"]["name"="Saint-Constant"]["admin_level"="8"];
  way["highway"](area.a);
  way["railway"](area.a);
  node["railway"~"station|halt"](area.a);
  way["building"](area.a);
  way["landuse"](area.a);
  way["leisure"](area.a);
  way["natural"](area.a);
  way["waterway"](area.a);
  way["amenity"](area.a);
  node["amenity"~"school|place_of_worship|hospital|townhall|library|fire_station|police"](area.a);
  way["tourism"](area.a);
  node["tourism"](area.a);
);
out geom;`;
const MODES = {
  metro: { query: QUERY_METRO, file: 'cemiterio-e-metro.json', what: 'metrô e cemitérios' },
  'saint-constant': { query: QUERY_SC, file: 'saint-constant.json', what: 'Saint-Constant (ruas, prédios, água, trilhos e parques)' },
};
const M = MODES[MODE];
if (!M) { console.error('Opção desconhecida: ' + MODE + '. Use: npm run baixar-osm   ou   npm run baixar-osm -- saint-constant'); process.exit(1); }
const OUT = path.join(__dirname, '..', M.file);
const QUERY = M.query;

const SERVERS = process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const host = (u) => { try { return new URL(u).host; } catch { return u; } };
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

async function fetchFrom(url) {
  const t0 = Date.now();
  const tick = setInterval(() => process.stdout.write(`\r  ${host(url)}: esperando… ${Math.round((Date.now() - t0) / 1000)} s   `), 1000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'porto-montreal-ais/1.0 (diorama de Montreal)', Accept: 'application/json' },
      body: 'data=' + encodeURIComponent(QUERY),
      signal: AbortSignal.timeout(240000),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status + (res.status === 429 ? ' (servidor ocupado)' : res.status === 504 ? ' (tempo esgotado no servidor)' : ''));
    const text = await res.text();
    if (!text.trim().startsWith('{')) throw new Error('resposta que não é JSON');
    const data = JSON.parse(text);
    if (data.remark && /runtime error|timed out|out of memory/i.test(data.remark)) throw new Error('o servidor desistiu: ' + data.remark.slice(0, 120));
    return { text, data, secs: Math.round((Date.now() - t0) / 1000) };
  } finally { clearInterval(tick); process.stdout.write('\r' + ' '.repeat(60) + '\r'); }
}

function summarySC(data) {
  const els = data.elements || [], t = (e) => e.tags || {};
  const n = (f) => els.filter(f).length;
  return {
    boundary: els.some((e) => e.type === 'relation' && t(e).boundary === 'administrative'),
    roads: n((e) => e.type === 'way' && t(e).highway && !/footway|path|cycleway|steps|service|track/.test(t(e).highway)),
    paths: n((e) => e.type === 'way' && /footway|path|cycleway|steps|track/.test(t(e).highway || '')),
    service: n((e) => e.type === 'way' && t(e).highway === 'service'),
    buildings: n((e) => e.type === 'way' && t(e).building),
    rail: n((e) => e.type === 'way' && t(e).railway),
    water: n((e) => e.type === 'way' && (t(e).waterway || t(e).natural === 'water')),
    parks: n((e) => e.type === 'way' && (t(e).leisure === 'park' || t(e).landuse === 'grass')),
  };
}
function summary(data) {
  const els = data.elements || [];
  const t = (e) => e.tags || {};
  const rels = els.filter((e) => e.type === 'relation' && t(e).route === 'subway');
  const lines = {};
  rels.forEach((r) => { const k = t(r).ref || t(r).colour || t(r).name || '?'; lines[k] = (lines[k] || 0) + (r.members || []).filter((m) => m.type === 'way').length; });
  const stations = new Set(els.filter((e) => e.type === 'node' && (t(e).station === 'subway' || (t(e).railway === 'station' && t(e).subway === 'yes'))).map((e) => t(e).name).filter(Boolean));
  const entrances = els.filter((e) => e.type === 'node' && t(e).railway === 'subway_entrance').length;
  const tracks = els.filter((e) => e.type === 'way' && t(e).railway === 'subway').length;
  const cems = els.filter((e) => t(e).landuse === 'cemetery' || t(e).amenity === 'grave_yard').map((e) => t(e).name || '(sem nome)');
  const paths = els.filter((e) => e.type === 'way' && t(e).highway).length;
  const buildings = els.filter((e) => e.type === 'way' && t(e).building).length;
  const marks = els.filter((e) => t(e).historic || t(e).cemetery).length;
  return { rels: rels.length, lines, stations: stations.size, entrances, tracks, cems, paths, buildings, marks };
}

(async () => {
  console.log('Baixando ' + M.what + ' do OpenStreetMap (pode levar de 20 s a 3 min)…');
  let got = null;
  for (const url of SERVERS) {
    console.log('  tentando ' + host(url));
    try { got = await fetchFrom(url); console.log(`  ok: ${mb(got.text.length)} em ${got.secs} s`); break; }
    catch (e) { console.log('  falhou: ' + (e.name === 'TimeoutError' ? 'sem resposta em 4 min' : e.cause && e.cause.code ? 'sem conexão (' + e.cause.code + ')' : e.message)); }
  }
  if (!got) { console.error('\nNenhum servidor Overpass respondeu agora. Espere alguns minutos e rode de novo.'); process.exit(1); }
  fs.writeFileSync(OUT, got.text);
  if (MODE === 'saint-constant') {
    const c = summarySC(got.data);
    console.log('\nSalvo em: ' + OUT);
    console.log('\nO que veio:');
    console.log(`  limite do município: ${c.boundary ? 'sim' : 'NÃO'}`);
    console.log(`  ${c.roads} ruas e avenidas, ${c.service} vias de serviço, ${c.paths} calçadas, ciclovias e trilhas`);
    console.log(`  ${c.buildings} prédios, ${c.rail} trechos de trilho, ${c.water} rios e lagos, ${c.parks} parques e gramados`);
    if (!c.boundary || c.roads < 100) console.log('\nAtenção: veio pouca coisa. Mande o arquivo assim mesmo; se faltar algo, rode de novo mais tarde.');
    console.log('\nAgora anexe o arquivo ' + M.file + ' na conversa com o Claude.');
    return;
  }
  const s = summary(got.data);
  console.log('\nSalvo em: ' + OUT);
  console.log('\nO que veio:');
  console.log(`  metrô: ${s.rels} relações de linha (${Object.entries(s.lines).map(([k, n]) => k + ': ' + n + ' trechos').join(', ') || 'nenhuma'})`);
  console.log(`         ${s.tracks} trechos de trilho, ${s.stations} estações, ${s.entrances} entradas`);
  console.log(`  cemitérios: ${s.cems.join(', ') || 'nenhum'}`);
  console.log(`         ${s.paths} caminhos, ${s.buildings} prédios, ${s.marks} marcos históricos`);
  const warn = [];
  if (s.rels < 4) warn.push('vieram menos de 4 linhas de metrô');
  if (s.stations < 50) warn.push('vieram poucas estações');
  if (s.entrances < 50) warn.push('vieram poucas entradas');
  if (!s.cems.some((n) => /mont[- ]?royal|mount royal/i.test(n))) warn.push('o Cimetière Mont-Royal não veio');
  if (warn.length) console.log('\nAtenção: ' + warn.join('; ') + '. Mande o arquivo assim mesmo; se faltar algo, rode de novo mais tarde.');
  console.log('\nAgora anexe o arquivo cemiterio-e-metro.json na conversa com o Claude.');
})();
