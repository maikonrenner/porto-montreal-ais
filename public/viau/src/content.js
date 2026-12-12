// Textos da página em francês e inglês (os textos em português ficam no código só como referência),
// e o conteúdo de cada lugar com os números do momento.
export const LANGS = ['fr', 'en'];
const navLang = (() => { try { return (navigator.language || '').toLowerCase(); } catch (e) { return ''; } })();
export const state = { lang: navLang.startsWith('en') ? 'en' : 'fr' };
try { const s = localStorage.getItem('viau-lang'); if (LANGS.includes(s)) state.lang = s; } catch (e) { /* sem armazenamento */ }
export const tr = (pt, fr, en) => (state.lang === 'en' ? en : fr);

export const UI = {
  title: () => 'Terminal Viau',
  eyebrow: () => tr('Porto de Montréal · cais Viau', 'Port de Montréal · quai Viau', 'Port of Montréal · Viau wharf'),
  lead: () => tr('Escolha um lugar para entrar. Ou use as setas para fazer o tour.', 'Choisissez un lieu pour entrer. Ou utilisez les flèches pour la visite.', 'Pick a place to step in. Or use the arrows to take the tour.'),
  text: () => tr('Ver em texto', 'Voir en texte', 'View as text'),
  simMode: () => tr('Simulação', 'Simulation', 'Simulation'),
  phase: (id) => ({
    arrive: tr('chegada e manobra', 'arrivée et manœuvre', 'arrival and berthing'),
    discharge: tr('descarga', 'déchargement', 'discharge'),
    load: tr('embarque', 'chargement', 'loading'),
    depart: tr('saída', 'départ', 'departure'),
    empty: tr('cais vazio, próximo navio a caminho', 'quai vide, prochain navire en route', 'quay empty, next ship on the way'),
  })[id],
  simDay: () => tr('Dia simulado', 'Journée simulée', 'Simulated day'),
  phaseShort: (id) => ({ arrive: tr('Chegada', 'Arrivée', 'Arrival'), discharge: tr('Descarga', 'Déchargement', 'Discharge'), load: tr('Embarque', 'Chargement', 'Loading'), depart: tr('Saída', 'Départ', 'Departure') })[id],
  nextAt: (what, at) => tr(`Próximo: ${what} às ${at}`, `Prochaine étape : ${what} à ${at}`, `Next: ${what} at ${at}`),
  sunrise: () => tr('nascer', 'lever', 'sunrise'),
  sunset: () => tr('pôr', 'coucher', 'sunset'),
  speed: () => tr('Velocidade', 'Vitesse', 'Speed'),
  liveMode: () => tr('Ao vivo', 'En direct', 'Live'),
  shipModeLabel: () => tr('Navio', 'Navire', 'Ship'),
  home: () => tr('O terminal', 'Le terminal', 'The terminal'),
  loading: () => tr('O terminal está sendo montado', 'Le terminal est en montage', 'The terminal is being built'),
  hint: () => tr('As setas seguem em frente. Esc volta.', 'Les flèches avancent. Échap revient.', 'Arrows move on. Esc goes back.'),
  sound: () => tr('Clique para ligar o som', 'Cliquez pour activer le son', 'Click to turn sound on'),
  tour: () => tr('Passear', 'Balade', 'Wander'),
  live: () => tr('ao vivo', 'en direct', 'live'),
  sim: () => tr('simulado', 'simulé', 'simulated'),
  example: () => tr('exemplo', 'exemple', 'example'),
  quality: () => tr('Qualidade', 'Qualité', 'Quality'),
  time: () => tr('Hora', 'Heure', 'Time'), weather: () => tr('Clima', 'Météo', 'Weather'),
  disclaimer: () => tr('Estudo independente sobre o cais Viau do Porto de Montréal, sem ligação com nenhuma empresa. Maquete estilizada: só o que está marcado “ao vivo” vem de dados reais.', 'Étude indépendante sur le quai Viau du Port de Montréal, sans lien avec aucune entreprise. Maquette stylisée : seul ce qui est marqué « en direct » vient de données réelles.', 'Independent study of the Viau wharf at the Port of Montréal, not affiliated with any company. Stylized model: only what is marked “live” comes from real data.'),
};
export const TIME_MODES = [
  ['live', () => tr('Agora em Montréal', 'Maintenant à Montréal', 'Now in Montréal')],
  ['amanhecer', () => tr('Amanhecer', 'Aube', 'Dawn')], ['dia', () => tr('Meio-dia', 'Midi', 'Noon')],
  ['por', () => tr('Pôr do sol', 'Coucher du soleil', 'Sunset')], ['noite', () => tr('Noite', 'Nuit', 'Night')],
];
export const WX_MODES = [
  ['live', () => tr('Clima de agora', 'Météo actuelle', 'Current weather')], ['limpo', () => tr('Céu limpo', 'Ciel dégagé', 'Clear')],
  ['nublado', () => tr('Nublado', 'Nuageux', 'Overcast')], ['chuva', () => tr('Chuva', 'Pluie', 'Rain')], ['neve', () => tr('Neve', 'Neige', 'Snow')],
  ['verglas', () => tr('Verglas', 'Verglas', 'Freezing rain')], ['neblina', () => tr('Neblina', 'Brouillard', 'Fog')],
];
// situação de navegação do AIS (código 0–15) em francês e inglês
const NAV = { 0: ['En route (moteur)', 'Under way (engine)'], 1: ['Au mouillage', 'At anchor'], 2: ['Non maître de sa manœuvre', 'Not under command'], 3: ['Manœuvre restreinte', 'Restricted manoeuvrability'], 5: ['Amarré', 'Moored'], 6: ['Échoué', 'Aground'], 8: ['En route (voile)', 'Under way (sail)'] };
const navStatus = (n) => (n == null ? '—' : NAV[n] ? (state.lang === 'en' ? NAV[n][1] : NAV[n][0]) : (state.lang === 'en' ? 'Other' : 'Autre') + ' (' + n + ')');
export const condName = (c) => ({
  limpo: tr('Céu limpo', 'Ciel dégagé', 'Clear'), parcial: tr('Parcialmente nublado', 'Partiellement nuageux', 'Partly cloudy'), nublado: tr('Nublado', 'Nuageux', 'Overcast'),
  neblina: tr('Neblina', 'Brouillard', 'Fog'), garoa: tr('Garoa', 'Bruine', 'Drizzle'), chuva: tr('Chuva', 'Pluie', 'Rain'), tempestade: tr('Tempestade', 'Orage', 'Thunderstorm'),
  neve: tr('Neve', 'Neige', 'Snow'), verglas: tr('Verglas', 'Verglas', 'Freezing rain'),
}[c] || c);

// tipos de alerta de trânsito (TomTom e Ville de Montréal)
const ALERT_KIND = {
  accident: ['Acidente', 'Accident', 'Accident'], closed: ['Via fechada', 'Rue fermée', 'Road closed'], lane: ['Faixa fechada', 'Voie fermée', 'Lane closed'],
  work: ['Obra', 'Travaux', 'Roadwork'], jam: ['Engarrafamento', 'Bouchon', 'Traffic jam'], breakdown: ['Veículo parado', 'Véhicule en panne', 'Broken-down vehicle'],
  hazard: ['Perigo', 'Danger', 'Hazard'], event: ['Evento', 'Événement', 'Event'], fog: ['Neblina', 'Brouillard', 'Fog'], rain: ['Chuva forte', 'Forte pluie', 'Heavy rain'],
  ice: ['Gelo na pista', 'Chaussée glacée', 'Ice on road'], wind: ['Vento forte', 'Vents forts', 'Strong wind'], flood: ['Alagamento', 'Inondation', 'Flooding'],
};
export const alertKind = (k) => tr(...(ALERT_KIND[k] || ALERT_KIND.hazard));
// há quanto tempo: minutos, horas e, passando de dois dias (obras longas), dias
const ago = (t) => {
  if (!t) return ''; const m = Math.max(0, Math.round((Date.now() - t) / 60000)), h = Math.round(m / 60), d = Math.round(m / 1440);
  return m < 60 ? tr(`há ${m} min`, `depuis ${m} min`, `${m} min ago`) : h < 48 ? tr(`há ${h} h`, `depuis ${h} h`, `${h} h ago`) : tr(`há ${d} dias`, `depuis ${d} jours`, `${d} days ago`);
};
const distTxt = (d) => (d < 1000 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1).replace('.', state.lang === 'en' ? '.' : ',') + ' km');
// uma linha curta para o alerta: tipo · rua · distância · desde quando
export function alertLine(e) {
  const where = e.from || e.road || '';
  return [alertKind(e.kind), where, e.onRoad ? tr('na rua da maquete', 'devant le terminal', 'in front of the terminal') : distTxt(e.dist), ago(e.start || e.reported)].filter(Boolean).join(' · ');
}
const STATE_TXT = {
  'parado': ['parado', 'à l’arrêt', 'idle'], 'sem navio': ['sem navio', 'sans navire', 'no ship'], 'aguardando': ['aguardando', 'en attente', 'waiting'],
  'posicionando': ['posicionando', 'en position', 'positioning'], 'descendo': ['descendo o spreader', 'descend le palonnier', 'lowering'],
  'içando': ['içando', 'hisse', 'hoisting'], 'esperando caminhão': ['esperando caminhão', 'attend un camion', 'waiting for a truck'],
  'levando ao caminhão': ['levando ao caminhão', 'vers le camion', 'to the truck'], 'levando ao navio': ['levando ao navio', 'vers le navire', 'to the ship'], 'voltando': ['voltando', 'retour', 'returning'],
};
export const stateTxt = (s) => tr(...(STATE_TXT[s] || [s, s, s]));
const mmss = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const nf = (n) => n.toLocaleString(state.lang === 'en' ? 'en-CA' : 'fr-CA');

export const PLACES = [
  { id: 'navio', label: () => tr('Navio', 'Navire', 'Ship') },
  { id: 'guindastes', label: () => tr('Guindastes', 'Portiques', 'Cranes') },
  { id: 'patio', label: () => tr('Pátio', 'Parc', 'Yard') },
  { id: 'portaria', label: () => tr('Portaria', 'Guérite', 'Gate') },
  { id: 'ferrovia', label: () => tr('Ferrovia', 'Rail', 'Rail') },
  { id: 'sobre', label: () => tr('Sobre o case', 'À propos', 'About') },
];

// conteúdo do painel de cada lugar; s = números da operação, live = dados reais
export function panel(id, s, live, ship) {
  const LIVE = UI.live(), SIM = UI.sim();
  if (id === 'navio' && ship && ship.sim) return {
    title: tr('O navio (simulação)', 'Le navire (simulation)', 'The ship (simulation)'),
    text: tr('Modo simulação: um dia acelerado no cais. Duas escalas por dia, às 5 h e às 17 h: um porta-contêineres de demonstração, sem nome, chega, os guindastes descarregam e embarcam, e ele sai. A linha do tempo embaixo mostra a hora simulada. Para ver o cais, a hora e o clima de agora, toque em “Ao vivo” no alto da tela.',
      'Mode simulation : une journée accélérée au quai. Deux escales par jour, à 5 h et à 17 h : un porte-conteneurs de démonstration, sans nom, arrive, les portiques déchargent et rechargent, puis il repart. La ligne du temps en bas montre l’heure simulée. Pour voir le quai, l’heure et la météo de maintenant, touchez « En direct » en haut de l’écran.',
      'Simulation mode: an accelerated day at the quay. Two calls a day, at 5 am and 5 pm: a nameless demo container ship arrives, the cranes unload and load it, then it leaves. The timeline at the bottom shows the simulated time. To see the quay, time and weather as they are now, tap “Live” at the top of the screen.'),
    cta: tr('Seguir um contêiner', 'Suivre un conteneur', 'Follow a container'),
    rows: [
      [tr('Navio', 'Navire', 'Ship'), tr('navio de demonstração', 'navire de démonstration', 'demo ship'), SIM],
      [tr('Comprimento × boca', 'Longueur × largeur', 'Length × beam'), Math.round(ship.len) + ' m × ' + ship.beam.toFixed(1) + ' m', SIM],
      [tr('Contêineres no convés', 'Conteneurs en pontée', 'Boxes on deck'), nf(s.shipBoxes), SIM],
      [tr('Fase da escala', 'Étape de l’escale', 'Call stage'), UI.phase(ship.simPhase || 'discharge'), SIM],
      [tr('Movimentos nesta visita', 'Mouvements pendant la visite', 'Moves this visit'), nf(s.movesTotal), SIM],
      ...(live.river ? [[tr('Nível do rio (Jetée no 1)', 'Niveau du fleuve (Jetée no 1)', 'River level (Jetée no 1)'), live.river.level.toFixed(2) + ' m (' + (live.river.delta >= 0 ? '+' : '') + live.river.delta.toFixed(2) + ')', LIVE]] : []),
    ],
  };
  if (id === 'navio') {
    const v = live.vessel, st = live.vesselState;
    const head = st === 'atracado' ? tr(`Atracado agora no cais da Viau, segundo o AIS: ${v.name}.`, `À quai maintenant à Viau, selon l’AIS : ${v.name}.`, `Berthed at Viau right now, per AIS: ${v.name}.`)
      : st === 'vazio' ? tr('Nenhum navio atracado na Viau agora, segundo o AIS. Os guindastes esperam.', 'Aucun navire à quai à Viau en ce moment, selon l’AIS. Les portiques attendent.', 'No ship berthed at Viau right now, per AIS. The cranes wait.')
        : tr('Sem dados do AIS agora. O cais só mostra navio de verdade, com o nome dele: volta a aparecer quando o sinal voltar.', 'Pas de données AIS en ce moment. Le quai ne montre que de vrais navires, avec leur nom : ils reviennent avec le signal.', 'No AIS data right now. The dock only shows real ships, with their names: they come back with the signal.');
    return {
      title: tr('O navio', 'Le navire', 'The ship'),
      text: head + ' ' + tr('Os guindastes descarregam contêiner por contêiner; quando o navio esvazia, começam a carregar de novo.', 'Les portiques déchargent conteneur par conteneur ; quand le navire est vide, ils rechargent.', 'The cranes unload box by box; once the ship is empty they start loading again.'),
      cta: tr('Seguir um contêiner', 'Suivre un conteneur', 'Follow a container'),
      rows: [
        [tr('Navio', 'Navire', 'Ship'), st === 'atracado' ? v.name : '—', LIVE],
        ...(st === 'atracado' ? [
          [tr('Comprimento × boca', 'Longueur × largeur', 'Length × beam'), (v.length ? v.length + ' m' : '—') + ' × ' + (v.width ? v.width + ' m' : '—'), LIVE],
          [tr('Calado', 'Tirant d’eau', 'Draught'), v.draught ? v.draught.toFixed(1) + ' m' : '—', LIVE],
          [tr('Proa para', 'Proue vers', 'Bow toward'), (v.heading ?? v.cog) != null ? Math.round(v.heading ?? v.cog) + '°' : '—', LIVE],
          [tr('Situação AIS', 'Statut AIS', 'AIS status'), navStatus(v.navStatus), LIVE],
          [tr('Destino informado', 'Destination déclarée', 'Reported destination'), v.destination || '—', LIVE],
          ['MMSI · IMO', (v.mmsi || '—') + (v.imo ? ' · ' + v.imo : ''), LIVE],
          [tr('Última posição', 'Dernière position', 'Last position'), v.posAt ? Math.max(0, Math.round((Date.now() - v.posAt) / 60000)) + ' min' : '—', LIVE],
        ] : []),
        [tr('Contêineres no convés', 'Conteneurs en pontée', 'Boxes on deck'), nf(s.shipBoxes), SIM],
        [tr('Operação', 'Opération', 'Operation'), s.mode === 'discharge' ? tr('descarga', 'déchargement', 'discharge') : s.mode === 'load' ? tr('embarque', 'chargement', 'loading') : tr('descarga e embarque', 'déchargement et chargement', 'discharge and loading'), SIM],
        [tr('Movimentos nesta visita', 'Mouvements pendant la visite', 'Moves this visit'), nf(s.movesTotal), SIM],
        ...(live.river ? [[tr('Nível do rio (Jetée no 1)', 'Niveau du fleuve (Jetée no 1)', 'River level (Jetée no 1)'), live.river.level.toFixed(2) + ' m (' + (live.river.delta >= 0 ? '+' : '') + live.river.delta.toFixed(2) + ')', LIVE]] : [[tr('Nível do rio', 'Niveau du fleuve', 'River level'), '—', UI.example()]]),
        [tr('Gelo no rio', 'Glace sur le fleuve', 'River ice'), tr('estimado pela temperatura', 'estimée selon la température', 'estimated from temperature'), SIM],
      ],
    };
  }
  if (id === 'guindastes') return {
    title: tr('Guindastes de cais', 'Portiques de quai', 'Ship-to-shore cranes'),
    text: tr('Portêineres Liebherr pós-Panamax, nas medidas reais: 18,3 m entre trilhos, 48 m de alcance sobre o rio, 15 m para trás e 33,5 m de altura de elevação. Um ciclo leva cerca de um minuto nesta maquete.', 'Portiques Liebherr post-Panamax, aux dimensions réelles : 18,3 m entre les rails, 48 m de portée sur le fleuve, 15 m vers l’arrière et 33,5 m de hauteur de levage. Un cycle prend environ une minute dans cette maquette.', 'Liebherr post-Panamax cranes at real size: 18.3 m rail span, 48 m outreach over the river, 15 m backreach and 33.5 m lift height. A cycle takes about a minute in this model.'),
    cta: tr('Ver da cabine', 'Voir depuis la cabine', 'See from the cab'),
    rows: [
      [tr('Movimentos por hora', 'Mouvements à l’heure', 'Moves per hour'), nf(s.movesHour), SIM],
      ...s.craneStates.map((c, i) => [tr('Guindaste ', 'Portique ', 'Crane ') + (i + 1), stateTxt(c), SIM]),
      [tr('Altura da lança', 'Hauteur de flèche', 'Boom height'), '45 m', tr('maquete', 'maquette', 'model')],
    ],
  };
  if (id === 'patio') return {
    title: tr('O pátio', 'Le parc', 'The yard'),
    text: tr('Como na foto de satélite, os blocos correm paralelos ao cais: seis fileiras e uma faixa de caminhão embaixo de cada pórtico sobre pneus (RTG), com pilhas de até cinco. Atrás ficam a oficina, os vazios com as empilhadeiras de alcance e o feixe de trilhos.', 'Comme sur la photo satellite, les blocs sont parallèles au quai : six rangées et une voie de camion sous chaque portique sur pneus (RTG), avec des piles jusqu’à cinq. Derrière : l’atelier, les vides avec les chariots cavaliers et le faisceau ferroviaire.', 'As in the satellite image, blocks run parallel to the quay: six rows and a truck lane under each rubber-tyred gantry (RTG), stacked up to five high. Behind them sit the workshop, the empties with reach stackers and the rail yard.'),
    cta: tr('Ver ocupação por bloco', 'Voir l’occupation par bloc', 'Show occupancy by block'),
    rows: [
      [tr('Contêineres no pátio', 'Conteneurs au parc', 'Boxes in the yard'), nf(s.yardBoxes), SIM],
      [tr('Ocupação', 'Occupation', 'Occupancy'), Math.round((100 * s.yardBoxes) / s.yardCap) + '%', SIM],
      [tr('Movimentos de RTG por hora', 'Mouvements RTG à l’heure', 'RTG moves per hour'), nf(s.rtgHour), SIM],
      [tr('RTG trabalhando', 'RTG au travail', 'RTGs working'), s.rtgBusy + ' / 6', SIM],
      [tr('Tratores de pátio ocupados', 'Tracteurs occupés', 'Yard tractors busy'), s.trucksBusy + ' / 7', SIM],
    ],
  };
  if (id === 'portaria') {
    const T = live.traffic, ok = T && T.state === 'ok';
    const slow = ok ? Math.round((1 - Math.min(1, T.ratio)) * 100) : 0;
    const A0 = live.incidents && live.incidents.list && live.incidents.list[0];
    const aline = A0 ? tr('Alerta agora: ', 'Alerte en ce moment : ', 'Alert right now: ') + alertLine(A0) + (A0.desc ? ' (' + A0.desc + ')' : '') + '. ' : '';
    const tline = ok ? tr(`Agora, nas ruas em volta da portaria, o trânsito anda a ${T.kmh} km/h (normal: ${T.free}). `, `En ce moment, autour de la guérite, la circulation roule à ${T.kmh} km/h (normal : ${T.free}). `, `Right now, around the gate, traffic moves at ${T.kmh} km/h (normal: ${T.free}). `)
      : tr('Sem dados de trânsito ao vivo nesta versão; com o servidor do projeto e a chave da TomTom, a lentidão real da rue Notre-Dame entra aqui. ', 'Pas de données de circulation en direct ici ; avec le serveur du projet et la clé TomTom, la congestion réelle de la rue Notre-Dame apparaît ici. ', 'No live traffic in this version; with the project server and a TomTom key, real congestion on rue Notre-Dame shows up here. ');
    return {
    title: tr('A portaria', 'La guérite', 'The truck gate'),
    text: (s.gateOpen ? '' : tr('A portaria está fechada agora: as carretas de fora entram de segunda a sexta, das 5h às 22h. Com navio atracado, guindastes e tratores de pátio seguem no turno da noite. ', 'La guérite est fermée en ce moment : les camions de l’extérieur entrent du lundi au vendredi, de 5 h à 22 h. Avec un navire à quai, les portiques et les tracteurs de cour continuent la nuit. ', 'The gate is closed right now: outside trucks come in Monday to Friday, 5 am to 10 pm. With a ship at berth, cranes and yard tractors keep working the night shift. ')) + aline + tline + tr('Com a rua lenta, as carretas chegam mais espaçadas e andam devagar até a cabine.', 'Quand la rue est lente, les camions arrivent plus espacés et roulent lentement jusqu’à la guérite.', 'When the street is slow, trucks arrive further apart and crawl to the booth.'),
    cta: tr('Seguir uma carreta', 'Suivre un camion', 'Follow a truck'),
    rows: [
      [tr('Portaria', 'Guérite', 'Gate'), s.gateOpen ? tr('aberta até 22h', 'ouverte jusqu’à 22 h', 'open until 10 pm') : (s.gateOpensIn === 0 ? tr('fechada, abre às 5h', 'fermée, ouvre à 5 h', 'closed, opens 5 am') : s.gateOpensIn === 1 ? tr('fechada, abre amanhã às 5h', 'fermée, ouvre demain à 5 h', 'closed, opens tomorrow 5 am') : tr('fechada até segunda às 5h', 'fermée jusqu’à lundi 5 h', 'closed until Monday 5 am')), LIVE],
      [tr('Na fila', 'En file', 'In line'), nf(s.gateQueue), SIM],
      [tr('Entradas por hora', 'Entrées à l’heure', 'Entries per hour'), nf(s.gateHour), SIM],
      [tr('Carretas no terminal', 'Camions au terminal', 'Trucks inside'), nf(s.roadIn), SIM],
      ...(ok && T.road ? [[tr('Rue Notre-Dame agora', 'Rue Notre-Dame maintenant', 'Rue Notre-Dame now'), T.road.kmh + ' km/h (' + tr('normal ', 'normal ', 'normal ') + T.road.free + ')', LIVE]] : []),
      ...(ok ? [[tr('Velocidade média em volta', 'Vitesse moyenne autour', 'Average speed nearby'), T.kmh + ' / ' + T.free + ' km/h', LIVE], [tr('Lentidão', 'Ralentissement', 'Slowdown'), slow + '%', LIVE], [tr('Trechos fechados', 'Tronçons fermés', 'Closed segments'), nf(T.closed), LIVE]] : []),
      ...(s.carsOnRoad != null ? [[tr('Carros na rua da maquete', 'Voitures dans la rue', 'Cars on the street'), nf(s.carsOnRoad) + ' · ' + Math.round(s.carsKmh) + ' km/h', ok ? tr('estimado', 'estimé', 'estimated') : SIM]] : []),
      ...(live.incidents && live.incidents.list ? (live.incidents.list.length ? live.incidents.list.slice(0, 5).map((e) => [alertKind(e.kind), alertLine(e).split(' · ').slice(1).join(' · ') || '—', LIVE]) : [[tr('Alertas por perto', 'Alertes à proximité', 'Alerts nearby'), tr('nenhum agora', 'aucune en ce moment', 'none right now'), LIVE]]) : []),
    ],
  };
  }
  if (id === 'ferrovia') {
    const ts = { carregando: tr('carregando', 'en chargement', 'loading'), saindo: tr('saindo', 'en départ', 'departing'), fora: tr('em viagem', 'en route', 'away'), chegando: tr('chegando', 'en arrivée', 'arriving') }[s.trainState];
    return {
      title: tr('O trem', 'Le train', 'The train'),
      text: tr('O terminal tem quatro linhas próprias (cabem 70 vagões de 89 pés) ao lado da linha do Port de Montréal, que liga à CN e à CPKC. Aqui há vagões parados nas outras linhas e um trem de nove vagões que sai e volta cheio.', 'Le terminal a quatre voies (70 wagons de 89 pieds) à côté de la voie du Port de Montréal, reliée au CN et au CPKC. Ici, des wagons attendent sur les autres voies et un train de neuf wagons part et revient chargé.', 'The terminal has four tracks of its own (room for 70 89-ft cars) next to the Port of Montréal line, which links to CN and CPKC. Here, cars wait on the other tracks and a nine-car train leaves and comes back loaded.') + ' ' + tr('A posição real dos trens de carga da CN e da CPKC não é pública (só clientes têm acesso), então aqui o trem é simulado.', 'La position réelle des trains de marchandises du CN et du CPKC n’est pas publique (réservée aux clients) : ici, le train est simulé.', 'Real positions of CN and CPKC freight trains are not public (customers only), so the train here is simulated.'),
      cta: tr('Acompanhar o trem', 'Suivre le train', 'Follow the train'),
      rows: [
        [tr('Situação', 'État', 'Status'), ts, SIM],
        [tr('Contêineres no trem', 'Conteneurs à bord', 'Boxes on board'), nf(s.trainBoxes), SIM],
        [tr('Próxima saída em', 'Prochain départ dans', 'Next departure in'), s.trainState === 'carregando' ? mmss(s.trainCountdown) : '—', SIM],
      ],
    };
  }
  // sobre o case
  return {
    title: tr('Sobre este case', 'À propos de ce projet', 'About this case'),
    text: tr('O cais Viau, no Porto de Montréal, como uma maquete viva. A hora e o sol são os de Montréal agora; o clima e o navio vêm de dados ao vivo quando o servidor do projeto está rodando. Tudo é gerado por código com Three.js r187 e WebGPU, sem nenhum modelo 3D baixado.', 'Le quai Viau, au Port de Montréal, en maquette vivante. L’heure et le soleil sont ceux de Montréal maintenant ; la météo et le navire viennent de données en direct quand le serveur du projet tourne. Tout est généré par code avec Three.js r187 et WebGPU, sans aucun modèle 3D téléchargé.', 'The Viau wharf at the Port of Montréal as a living model. Time and sun are Montréal’s right now; weather and the ship come from live data when the project server runs. Everything is generated in code with Three.js r187 and WebGPU, with no downloaded 3D model.'),
    cta: UI.text(),
    rows: [
      [tr('Inaugurado', 'Inauguré', 'Opened'), tr('novembro de 2016', 'novembre 2016', 'November 2016'), tr('fato', 'fait', 'fact')],
      [tr('Capacidade prevista após a 2ª fase', 'Capacité prévue après la 2e phase', 'Planned capacity after phase 2'), '600 000 TEU', tr('fato', 'fait', 'fact')],
      [tr('Operação', 'Exploitation', 'Operation'), tr('24 h, o ano inteiro', '24 h sur 24, toute l’année', '24/7, all year'), tr('fato', 'fait', 'fact')],
      [tr('Objetos na maquete', 'Objets dans la maquette', 'Objects in the model'), nf(s.props || 0), tr('maquete', 'maquette', 'model')],
    ],
  };
}

export const SOURCES = [
  ['Canada.ca, nov. 2016 — Port of Montréal expands global reach thanks to new container terminal', 'https://www.canada.ca/en/housing-infrastructure-communities/news/2016/11/port-montreal-expands-global-reach-thanks-new-container-terminal.html'],
  ['Green Marine — New Viau terminal has the environment at the heart of its design and operation', 'https://green-marine.org/stayinformed/news/new-viau-terminal-has-the-environment-at-the-heart-of-its-design-and-operation/'],
  ['FreightWaves, 2019 — Montreal’s Viau Terminal set for second expansion', 'https://www.freightwaves.com/news/montreals-viau-terminal-set-for-second-expansion'],
  // dados ao vivo
  ['Navires (AIS) — Open Waters AIS, avec aisstream.io', 'https://openwaters.io/ais/'],
  ['Caméras — Garde côtière canadienne (Longueuil, île Charron)', 'https://navigation-electronique.canada.ca/sujets/cameras/index-fr'],
  ['Niveau du fleuve — IWLS, Pêches et Océans Canada (Montréal, jetée no 1)', 'https://www.tides.gc.ca/'],
  ['Météo — Open-Meteo', 'https://open-meteo.com/'],
  ['Circulation — TomTom Traffic', 'https://www.tomtom.com/traffic-index/'],
  ['Avions (ADS-B) — adsb.lol et adsb.fi', 'https://adsb.lol/'],
];
