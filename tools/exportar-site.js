'use strict';
/*
 * Monta uma versão pública do diorama, que abre sem servidor (para GitHub Pages, Netlify ou qualquer hospedagem
 * de arquivos): site/index.html + site/horario.json.gz (o horário planejado do dia, lido dos GTFS abertos).
 * Nessa versão o transporte em movimento e o clima funcionam para qualquer visitante; navios, aviões e ônibus
 * ao vivo, trânsito, câmeras e obras continuam precisando do servidor (aparecem os dados de exemplo).
 * Nenhuma chave vai para a pasta site.
 *
 *   npm run exportar              horário de hoje (em Montréal)
 *   npm run exportar -- 20261113  horário de outro dia (AAAAMMDD)
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
try { for (const l of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) { const m = /^\s*(GTFS_[A-Z_]+)\s*=\s*(.*)\s*$/.exec(l); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]; } } catch (e) {}
const { createSchedule } = require('../lib/gtfs');
const ymd = process.argv[2] || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');
(async () => {
  const out = path.join(root, 'site'); fs.mkdirSync(out, { recursive: true });
  const frag = fs.readFileSync(path.join(root, 'public', 'diorama.html'), 'utf8');
  let sched = false;
  try { fs.writeFileSync(path.join(out, 'horario.json.gz'), await createSchedule(process.env, root).day(ymd)); sched = true; }
  catch (e) { console.log('[exportar] sem o horário do transporte (' + e.message + '); a página sai só com os dados de exemplo'); }
  const title = 'Montréal em movimento · diorama 3D', desc = 'Maquete 3D de Montréal com o transporte coletivo do dia em movimento (dados abertos STM, exo, STL e RTL), clima e sol em tempo real.';
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<title>' + title + '</title><meta name="description" content="' + desc + '">' +
    '<meta property="og:title" content="' + title + '"><meta property="og:description" content="' + desc + '"><meta property="og:type" content="website">' +
    '<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);box-sizing:border-box;height:100%}body{margin:0}</style>' +
    (sched ? '<script>window.SCHEDULE_URL="horario.json.gz";</script>' : '') + '</head><body>' + frag + '</body></html>');
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  console.log('[exportar] pronto: ' + out + (sched ? ' (horário de ' + ymd + ')' : ''));
})();
