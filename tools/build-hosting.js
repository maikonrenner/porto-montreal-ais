// Monta a pasta publicada no Firebase Hosting (montreal-live.web.app):
//   /        diorama completo da cidade (v2, motor novo, com o Terminal Viau real no cais), com navios e aviões ao vivo do
//            Worker montreal-live-api (window.LIVE_API) e o horário planejado do transporte do dia (horario.json.gz)
//   /viau/   a maquete do Terminal Viau sozinha (os módulos dela também são usados pelo diorama), lendo o mesmo Worker
// Nenhuma chave vai para esta pasta.
//   python3 tools/migrar-webgpu.py && node tools/build-hosting.js && npx firebase-tools deploy --only hosting
//   node tools/build-hosting.js 20261210      horário de outro dia (AAAAMMDD)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const API = process.env.VIAU_API || 'https://montreal-live-api.maikonrenner.workers.dev';
const out = path.join(root, 'hosting', 'public');
try { for (const l of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) { const m = /^\s*(GTFS_[A-Z_]+)\s*=\s*(.*)\s*$/.exec(l); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch (e) {}
const ymd = process.argv[2] || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');

(async () => {
  fs.rmSync(out, { recursive: true, force: true });
  // maquete do Viau em /viau/, apontando para o Worker
  fs.cpSync(path.join(root, 'public', 'viau'), path.join(out, 'viau'), { recursive: true });
  const viauIndex = path.join(out, 'viau', 'index.html'), tag = '<script type="module" src="src/main.js"></script>';
  const viauHtml = fs.readFileSync(viauIndex, 'utf8');
  if (!viauHtml.includes(tag)) throw new Error('viau/index.html sem o script principal');
  fs.writeFileSync(viauIndex, viauHtml.replace(tag, `<script>window.VIAU_API = ${JSON.stringify(API)};</script>\n${tag}`));

  // painel de acessos também no endereço de antes (/painel/); ele lê o Worker com a chave ADMIN_KEY, sem nada guardado na pasta
  fs.cpSync(path.join(root, 'public', 'viau', 'painel'), path.join(out, 'painel'), { recursive: true });

  // page « à propos » de l'auteur (profil, CV en PDF et schéma de fonctionnement de l'app)
  fs.cpSync(path.join(root, 'public', 'about'), path.join(out, 'about'), { recursive: true });

  // le pré face à la croix du mont Royal (scène autonome : tirez un morceau de nuage, il devient un mouton)
  try { fs.cpSync(path.join(root, 'public', 'prado'), path.join(out, 'prado'), { recursive: true }); } catch (e) { console.log('[hosting] sem a pasta prado (' + e.message + ')'); }

  // image de partage (LinkedIn, Open Graph) pour la page du projet
  try { fs.cpSync(path.join(root, 'public', 'social'), path.join(out, 'social'), { recursive: true }); } catch (e) { console.log('[hosting] sem a pasta social (' + e.message + ')'); }

  // voz do boas-vindas do diorama (voice/fr|en/*.m4a, tocada ao entrar no explorar)
  try { fs.cpSync(path.join(root, 'public', 'voice'), path.join(out, 'voice'), { recursive: true }); } catch (e) { console.log('[hosting] sem a pasta voice (' + e.message + ')'); }

  // horário do transporte (GTFS abertos), um arquivo por dia: hoje e os próximos dias (DIAS, padrão 7). A página usa o
  // de hoje em Montréal, então o site publicado não fica preso ao dia do deploy. Sem ele, o transporte em movimento fica de fora.
  const DIAS = Math.max(1, Number(process.env.SCHEDULE_DAYS) || 7), days = [];
  const sch = require('../lib/gtfs').createSchedule(process.env, root);
  for (let i = 0; i < DIAS; i++) {
    const t = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + i)), d = t.toISOString().slice(0, 10).replace(/-/g, '');
    try { const gz = await sch.day(d); fs.writeFileSync(path.join(out, 'horario-' + d + '.json.gz'), gz); if (!i) fs.writeFileSync(path.join(out, 'horario.json.gz'), gz); days.push(d); }
    catch (e) { console.log('[hosting] sem o horário de ' + d + ' (' + e.message + ')'); }
  }
  const sched = days.length > 0;

  // robots.txt: rastreadores de IA e ferramentas de SEO fora; Google, Bing e as pré-visualizações de link (LinkedIn, Facebook) dentro
  const AI = ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'PerplexityBot', 'Perplexity-User', 'Bytespider', 'Amazonbot', 'meta-externalagent', 'cohere-ai', 'Diffbot', 'ImagesiftBot', 'Omgilibot', 'YouBot', 'AhrefsBot', 'SemrushBot', 'MJ12bot', 'DotBot', 'DataForSeoBot', 'BLEXBot', 'PetalBot', 'SeekportBot'];
  fs.writeFileSync(path.join(out, 'robots.txt'), AI.map((a) => `User-agent: ${a}\nDisallow: /\n`).join('\n') + '\nUser-agent: *\nDisallow: /painel/\nAllow: /\n');

  // diorama completo (v2) na raiz, no mesmo invólucro que o servidor local usa
  const frag = fs.readFileSync(path.join(root, 'public', 'diorama-v2.html'), 'utf8');
  const title = 'Montréal en direct · diorama 3D', desc = 'Maquette 3D de Montréal avec le Port et le Terminal Viau, navires et avions en temps réel, le transport du jour, la météo et le soleil.';
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="fr-CA"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<title>' + title + '</title><meta name="description" content="' + desc + '">' +
    '<meta property="og:title" content="' + title + '"><meta property="og:description" content="' + desc + '"><meta property="og:type" content="website">' +
    '<meta property="og:url" content="https://montreal-live.web.app/"><meta property="og:site_name" content="Montréal Live">' +
    '<meta property="og:image" content="https://montreal-live.web.app/social/montreal-live.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Montréal Live — diorama 3D de Montréal en temps réel">' +
    '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://montreal-live.web.app/social/montreal-live.png">' +
    '<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box;height:100%}body{margin:0}</style>' +
    '<script>window.__MAPA_DEFAULT__=true;window.LIVE_API=' + JSON.stringify(API) + ';' + (sched ? 'window.SCHEDULE_URL="horario.json.gz";window.SCHEDULE_DAYS=' + JSON.stringify(days) + ';' : '') + '</script>' +
    '</head><body>' + frag + '</body></html>');
  console.log('hosting/public pronto: diorama na raiz, maquete do Viau em /viau/; dados de ' + API + (sched ? '; horário de ' + days.join(', ') : ''));
})().catch((e) => { console.error(e); process.exit(1); });
