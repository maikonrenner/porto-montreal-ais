# Montréal ao vivo: diorama com navios e aviões em tempo real

Diorama 3D de Montreal (Three.js) em geografia real, com o Porto de Montréal, os navios do rio São Lourenço (AIS via [aisstream.io](https://aisstream.io)) e os aviões chegando e saindo de YUL e Saint-Hubert (ADS-B via [airplanes.live](https://airplanes.live), com [adsb.lol](https://adsb.lol) de reserva).

```
aisstream.io  ──WebSocket (chave)──┐
                                   ├──▶  server.js  ──WebSocket /live──▶  navegador (diorama)
airplanes.live / adsb.lol ──HTTP───┘        │
                                            └── REST /api/vessels, /api/aircraft (para o seu app)
```

O navegador nunca vê a chave AIS. O aisstream.io não aceita conexões diretas do navegador e permite só 3 conexões por conta; as APIs ADS-B pedem no máximo 1 consulta por segundo. Por isso uma única conexão e uma única consulta no servidor alimentam todos os usuários.

## Começar

1. Crie a chave AIS em https://aisstream.io (login com GitHub → API Keys). Os aviões não precisam de chave.
2. Instale e configure:

   ```bash
   npm install
   cp .env.example .env      # cole a chave em AISSTREAM_API_KEY
   npm start
   ```

3. Abra http://localhost:8080. Os selos da lista mudam para **AIS ao vivo** (aba Navios) e **ADS-B ao vivo** (aba Aviões).

Sem chave AIS o servidor sobe só com os aviões, e os navios ficam no modo simulado.

### Quais chaves são necessárias

Nenhuma é obrigatória: sem chave, cada camada roda simulada. Todas as que o servidor usa por padrão são grátis e nenhuma pede cartão:

| Chave | Para quê | Onde | Custo |
|---|---|---|---|
| — | navios reais | Open Waters (`AIS_PROVIDER=openwaters`, padrão; fluxo aberto, uso pessoal grátis) | sem chave |
| `AISSTREAM_API_KEY` | navios reais pela fonte antiga (`AIS_PROVIDER=aisstream`) | aisstream.io; encerra em 31/12/2026 e não aceita contas novas | grátis |
| `TOMTOM_API_KEY` | trânsito real | developer.tomtom.com (conta grátis, "no credit card required") | grátis; o servidor se limita a 150 mil tiles/mês |
| `STM_API_KEY` | ônibus reais e estado do metrô | portal de desenvolvedores da STM | dados abertos, CC BY 4.0 |
| — | aviões | airplanes.live / adsb.lol | sem chave |
| — | tempo de espera do La Ronde | ThemeParks.wiki / Queue-Times.com | sem chave |

A HERE continua suportada (`HERE_API_KEY`), mas a própria HERE pede uma forma de pagamento já no cadastro, mesmo no plano grátis.

Para testar sem internet, `npm run dev` sobe os simuladores locais (navios "TESTE", voos "TST", trânsito em ondas no formato da TomTom e ônibus "TST-…") junto com o servidor. O simulador de aviões faz pousos na 24R, uma decolagem pela 24L com táxi até a cabeceira e aviões parados nos portões (rotas em `tools/yul-sim.json`).

## Diorama no motor do Viau (v2, em andamento)

Versão do diorama no mesmo motor da maquete do Viau (three 0.187, WebGPU) com o **Terminal Viau real montado no cais**:
http://localhost:8080/v2. Estado, como gerar (`python3 tools/migrar-webgpu.py`) e pendências em
[MIGRACAO-WEBGPU.md](MIGRACAO-WEBGPU.md).

## A maquete

- **Geografia real**: cerca de 13,9 × 9,4 km, do Pont Victoria a Montréal-Est, girada 10,5° para o rio correr na horizontal. Escala de 13,8 unidades por km. O relevo e os prédios usam a mesma escala vertical (~4×), então a cruz do Mont Royal fica na altura das torres mais altas do centro, como na cidade real.
- **Mont Royal**: os três cumes (Croix 233 m com a cruz, Outremont 211 m, Westmount 201 m), Chalet e mirante Kondiaronk, Lac aux Castors (172 m) com o pavilhão de 1958 e a pista de patinação, Escadaria Peel, Chemin Olmsted, cemitério Notre-Dame-des-Neiges, Université de Montréal.
- **Cimetière Mont-Royal** (1852, 67 ha, cerca de 200 mil sepulturas, sítio histórico nacional desde 1998): na encosta norte, com o contorno, os caminhos, os mausoléus e os marcos históricos do OpenStreetMap e cerca de 15 mil túmulos em fileiras ao longo dos caminhos (lápides de granito em vários tons, placas no chão, obeliscos, cruzes e jazigos de família), árvores menores entre as fileiras e um cartão com a história e os sepultados conhecidos. A posição de cada túmulo é ilustrativa (não existe dado aberto com ela). O **Cimetière Notre-Dame-des-Neiges** (1854, 139 ha, o maior do Canadá) segue o mesmo modelo, com cerca de 22 mil túmulos, os caminhos reais e os túmulos históricos com nome (Sir George-Étienne Cartier, Calixa Lavallée e outros) como marcos clicáveis.
- **Metrô em camada subterrânea** (caixa **Subsolo** ou aba **Metrô**): as quatro linhas da STM que passam pela maquete (verde, laranja, amarela e azul, 45 estações) correm em túneis abaixo do chão, no traçado real do OpenStreetMap, com as estações e as entradas nas posições reais. No modo Subsolo a cidade se apaga: prédios viram só um vulto, as árvores somem, o trânsito (cores das avenidas, carros, ônibus e faróis) fica quase invisível, as cores ficam lavadas e os marcos da superfície esmaecem, para os túneis coloridos, as estações e os trens ficarem em destaque. De longe, cada linha ganha uma faixa larga na sua cor. Cada estação fica na profundidade real da plataforma (de 4,3 m em Longueuil a 29,6 m em Charlevoix; Berri-UQAM tem três níveis: laranja a 10,7 m, verde a 16,8 m e amarela a 27,4 m). Ao tocar numa estação, toda a superfície (prédios, ruas, chão e árvores) fica transparente, como no modo Subsolo, e aparecem só a estação e os túneis coloridos de cada linha seguindo pela cidade, com os trens passando: a plataforma com faixa amarela e bancos, os túneis, o mezanino com catracas e bilheteria, as escadas rolantes e o corredor até a entrada. As entradas ficam sempre fora da rua, num lote livre de frente para a calçada, com o pavilhão e a placa do metrô; só os túneis e os acessos são subterrâneos. Os trens (azuis e brancos, com a faixa da cor da linha) circulam no intervalo da STM para a hora do dia e param em cada estação; o cartão da estação mostra os próximos trens em cada sentido (Angrignon, Honoré-Beaugrand, Côte-Vertu, Montmorency, Snowdon, Saint-Michel, Berri-UQAM, Longueuil).

- **Oratoire Saint-Joseph** na encosta noroeste do Westmount Summit, com os jardins arborizados subindo atrás até o cume e a escadaria (dois lances de concreto e o central de madeira) descendo até o chemin Queen-Mary.
- O relevo do maciço é interpolado a partir de pontos de controle reais (`MASSIF_CP` em `public/diorama.html`): picos, Lac aux Castors, colo da Côte-des-Neiges, esplanada do Oratoire.
- **La Ronde** (aba **La Ronde**): a ponta norte da ilha no formato real, desenhado sobre a vista de satélite, com o Lac des Dauphins, a marina e o quebra-mar, o estacionamento norte e o dique da Voie maritime. O parque fica num aterro plano e os brinquedos estão nas posições do aplicativo do parque: Goliath, Le Monstre (madeira, pista dupla), Le Vampire, Ednör (por cima do lago), Dragon, Boomerang, Toboggan Nordique, Titan, Démon, Chaos, Manitou, Vol Ultime, Orbite, Slingshot, Catapulte, Vertigo, Grande Roue, carrossel, Condor, Bateau Pirate, Splash e a área infantil. Os trens das montanhas-russas andam, os brinquedos giram, visitantes andam pelos caminhos e fazem fila, e o estacionamento enche com a lotação. Cada rótulo mostra o tempo de espera (verde até 10 min, laranja até 30, vermelho acima). O traçado de cada pista é aproximado. A entrada é a antiga estação do Expo Express, ao lado da alça em laço que desce da ponte.
- **Île Sainte-Hélène**: Mont Boullé com a Tour de Lévis, o Forte (1820–1824), a Biosphère, *Trois disques* de Calder, Espace 67 e o metrô Jean-Drapeau, o complexo aquático com três piscinas e La Ronde na ponta norte (Goliath, Le Monstre, roda-gigante).
- **Île Notre-Dame**: Circuit Gilles-Villeneuve (traçado real), Cassino, Plage Jean-Doré e jardins das Floralies.
- **Pont Jacques-Cartier**: eixo real do OpenStreetMap, de Montréal a Longueuil. Sobre o canal principal, a treliça cantilever alta (vão de 334 m, 47 m livres para os navios) com os quatro pináculos nos pontos mais altos; sobre a Voie maritime, junto de Longueuil, a treliça Warren alteada em 1957–58; no resto, treliças sob o tabuleiro em pilares de concreto. Tabuleiro de 23 m com cinco faixas. Na ilha, o tabuleiro passa sobre o portal de pedra com quatro torres, e as alças reais (a do laço que desce para La Ronde e o Parc Jean-Drapeau, e as de Longueuil) sobem até a altura do tabuleiro. Também: Pont de la Concorde, Pont des Îles e Pont Victoria.
- **Parque Olímpico** (botão **Parque Olímpico**): Stade olympique com os 38 consoles (4 truncados na base da torre), a pele de vidro verde-água e a cobertura branca; a Tour de Montréal inclinada a 45° com o funicular nas costas e o observatório; o Biodôme (antigo velódromo) em forma de concha com as faixas de claraboias; o Planetário de dois cones; o Stade Saputo, o campo do Complexo Saputo, a Aréna Maurice-Richard e a esplanada com os anéis olímpicos. Ao lado, o Jardim Botânico (estufas, Insectarium, jardins japonês e chinês, lagos e arboreto) e o Parque Maisonneuve. As posições vêm das coordenadas do estádio, do Biodôme, do Stade Saputo e das estações Pie-IX e Viau; para caber o detalhe, essa região aparece ampliada 1,7 vez (a vizinhança se ajusta suavemente).
- **Vieux-Port** (botão **Vieux-Port**): cais com paredes retas de concreto, traçados sobre a vista de satélite e calibrados pela Tour de l'Horloge e pelo Marché Bonsecours. A Grande Roue (60 m, 42 gôndolas) fica na ilha da bacia Bonsecours, com o espelho d'água em meia-lua, o pavilhão de vidro, o anfiteatro e as passarelas. Tem também a Tour de l'Horloge com a praia de guarda-sóis azuis, a marina da bacia de l'Horloge, as tendas do Cirque du Soleil no Quai Jacques-Cartier, o Centre des sciences no Quai King-Edward, o Quai des Convoyeurs com a torre de transbordo e o Grand Quai com a cobertura verde e a Tour du Port.
- **Ruas reais (OpenStreetMap)**: autoestradas, avenidas, ruas, ruelas e ruas de pedestres nas posições reais, com calçadas, faixas pintadas, faixas de pedestre nos cruzamentos de avenidas, viadutos com pilares (Métropolitaine, Ville-Marie) e túneis escondidos. A margem dos rios se ajusta às ruas (Longueuil, Bonaventure, ilhas), então nenhuma via nem carro fica na água. Os carros andam nas avenidas e autoestradas reais, no sentido certo das ruas de mão única. Dados © colaboradores do OpenStreetMap (ODbL); o crédito aparece no rodapé do diorama.
- **Arquitetura por bairro**: os prédios ficam de frente para as ruas reais, ocupando os quarteirões entre as ruas e as ruelas. Plateau, Rosemont, Mile End e Hochelaga têm fileiras de plex de tijolo com escadas externas de ferro, sacadas, cornijas e falsas mansardas, e ruelas verdes arborizadas no meio dos quarteirões; nas avenidas, o térreo vira comércio com toldos. O Vieux-Montréal tem pedra cinza com vitrines em arco e telhados de folha de flandres com chaminés; o Golden Square Mile, mansões com mansardas e águas-furtadas; Westmount e Outremont, casas de tijolo com empenas; Côte-des-Neiges, prédios de apartamento; o centro, torres de vidro e de escritórios (as reais da lista nas posições reais); junto ao porto, galpões; em Longueuil, bangalôs. Igrejas com flechas prateadas espalhadas pelos bairros (as com nome estão nas posições reais; as outras são genéricas), o Hôtel de Ville e a catedral Marie-Reine-du-Monde. Tudo isso é uma única malha com um atlas de fachadas, e as janelas acendem à noite.
- **Porto**: Grand Quai, terminal de grãos, Viau e Maisonneuve (em azul), Racine e Cast.
- **Aeroporto Montréal-Trudeau (YUL)**: uma segunda maquete, na mesma escala e na posição real, 15 km a oeste do centro (botão **Aeroporto YUL**). Tem as duas pistas em uso (06L/24R e 06R/24L, pelas cabeceiras reais), a antiga 10/28 que hoje é pista de táxi, pistas de táxi, pátio, terminal com os três píeres e as pontes de embarque, edifício-garagem, torre, hangares do lado da Côte-Vertu e luzes de pista, de táxi e de aproximação que acendem à noite e com neblina. Os aviões que chegam cruzam o espaço entre as duas maquetes na altitude certa, pousam, taxiam e estacionam; os que saem fazem o caminho inverso.
- **Modo God's Eye** (botão **Modo deus**, na barra de baixo), com ideias do [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view) (licença MIT), refeitas para esta maquete:
  - Sensores, teclas **1 a 6**: Normal, CRT (tela de tubo com linhas e distorção), NVG (visão noturna verde, mais clara à noite), FLIR (térmico branco-quente) e Ironbow (térmico colorido), nos quais carros, ônibus, trens, barcos, aviões e pessoas aparecem quentes, e Noir (preto e branco).
  - **HUD** (tecla **H**): mira, coordenadas do ponto que a câmera olha, rumo com fita de bússola, distância, altitude, hora UTC e de Montréal, e quantos aviões, navios, ônibus, trens e carros estão à vista.
  - **Detecção** (tecla **D**): caixas com identificação sobre aviões (altitude e velocidade), navios, ônibus, trens e os carros perto do centro da vista, com controle de densidade.
  - **Cabine**: toque num avião e use **Cabine** no cartão (ou a tecla **C**) para ir dentro dele, olhando para a frente, com a linha do horizonte inclinando nas curvas; **N** troca para o avião mais próximo à frente e **Esc** sai. O sensor pode ser trocado durante o voo.
- **Câmeras de trânsito** (caixa **Câmeras** ou aba **Câmeras**): as câmeras do Québec 511 (Ministère des Transports et de la Mobilité durable, dados abertos CC BY 4.0) e da Ville de Montréal viram postes com a câmera apontada para a direção informada, com uma luz vermelha piscando para achar de longe. A aba lista as mais perto do que você está olhando. Ao tocar numa câmera, o cartão mostra a imagem de agora (atualiza a cada 30 s), as vistas por direção quando a fonte tem, e o link para o site da fonte; o cone azul mostra para onde ela olha. **Precisa do servidor:** ele baixa a lista (a cada 12 h) e repassa as imagens, porque o navegador não pode buscá-las direto. No visualizador publicado a aba explica isso. O servidor só busca endereços que vieram das listas oficiais. No terminal aparece quantas câmeras vieram de cada fonte (`[câmeras] Québec 511 (MTMD): … na área`).
- **Obras e interdições** (caixa **Obras e interdições** em **Camadas**): as entraves da Ville de Montréal em tempo real (dados abertos CC BY 4.0, no formato CIFS, o mesmo do Waze). Cada uma aparece no trecho real: via fechada com barreiras listradas e placa, faixa fechada e obra com cones, acidente, perigo e evento com placa, e luzes amarelas piscando. Os carros 3D reagem: numa via fechada param na barreira e depois desviam (somem da via); numa faixa fechada andam a cerca de 35% da velocidade, e a fila se forma antes, como nos trechos lentos. A camada **Trânsito** pinta o trecho de acordo. Toque numa obra para ver tipo, sentido, desde quando, até quando, a descrição da Ville e o link para a fonte. **Precisa do servidor**, que baixa o feed no máximo a cada 5 min (`ROADWORK_POLL_S`) e só guarda o que está valendo agora na área do diorama. No terminal aparece quantas estão valendo na área (`[obras] … valendo agora na área (… no feed)`).
- **Alertas no mapa**: o selo vermelho **⚠ N obras e interdições** no painel do título (ou **Camadas → Ver alertas no mapa**) deixa prédios, árvores e o resto translúcidos, mantém o chão, as vias e os carros (para ver as filas) e mostra cada obra e interdição em vermelho piscando: a faixa do trecho afetado sobre a via e um anel no local. A lista ao lado vai das vias fechadas e acidentes até as obras e perigos, com a data de fim; tocar num item leva até ele e abre o cartão.
- **Tempo real**: o mapa abre na hora de Montréal, que anda sozinha, e no clima de agora: temperatura, tipo de tempo, velocidade, direção e rajadas do vento, da [Open-Meteo](https://open-meteo.com/) (sem chave), pelo servidor (`/api/weather`) ou direto do navegador, atualizado a cada 10 min. A seta ao lado do vento aponta para onde ele sopra, e as nuvens e as folhas vão nessa direção. Sem conexão (como no visualizador publicado), o mapa usa a média climática do mês para a hora do dia e diz "Estimado · média de novembro". Em **Clima e hora** dá para simular outra condição (tempo, hora, vento, acelerar o dia); **Voltar ao tempo real** desfaz.
- **Sol na posição real**: a direção e a altura do sol (e das sombras) seguem a posição real do sol sobre Montréal para a data e a hora, com o horário de verão. **Clima e hora** mostra a hora do nascer e do pôr do sol do dia (em 3 de novembro, 6:38 e 16:40; em 21 de junho, 5:06 e 20:48; em 21 de dezembro, 7:32 e 16:14). O cálculo é o algoritmo simplificado da NOAA, com erro de cerca de um minuto.
- **Estação automática e folhas**: a estação vem da data de Montréal (dá para escolher outra em **Clima e hora**). Cada árvore muda de cor e perde as folhas no seu ritmo: brotam de fim de abril a fim de maio, mudam de cor de meados de setembro a meados de outubro e caem de 10 de outubro a 10 de novembro. Árvore sem folhas mostra os galhos; os pinheiros (cerca de 12%) ficam verdes. Perto da câmera, folhas caem das copas que ainda têm folha e vão com o vento real; rajadas acima de ~25 km/h derrubam as folhas que restam mais depressa.
- **Controles**: a barra de baixo tem quatro botões, cada um abre o seu painel: **Clima e hora**, **Ir para**, **Camadas** (rótulos, trânsito, obras e interdições, câmeras, subsolo, som, girar) e **Modo deus**. Os créditos das fontes ficam no canto de baixo, à direita.
- **Idioma**: o seletor **PT · FR · EN**, ao lado do título, troca a interface para português, francês ou inglês: botões, painéis, abas, selos, estados, linhas dos cartões, HUD, caixas da detecção, avisos de clima, folhas e sol, nomes dos tipos de lugar e os rótulos do mapa que têm nome em português (Centro → Centre-ville/Downtown, Porto de Montréal → Port de Montréal/Port of Montréal). A escolha fica salva no navegador; na primeira visita vale o idioma do navegador (francês ou inglês), senão português. As descrições longas dos lugares continuam em português, e a descrição de cada obra vem em francês, como a Ville publica.

As margens e os cais foram traçados à mão sobre coordenadas públicas; são aproximados.

## Cais Viau em miniatura

Uma segunda maquete, separada do diorama da cidade, feita como estudo de caso: o cais Viau do Porto de Montréal, com a mesma experiência de site-maquete clicável. Abra em `http://localhost:8080/viau/`.

- **Lugares**: Navio, Guindastes, Pátio, Portaria, Ferrovia e Sobre. Clique no alfinete ou na maquete, ou use as setas; Esc volta. Cada lugar tem um botão de ação: seguir um contêiner do navio até a pilha, ver da cabine do guindaste, ver a ocupação por bloco, seguir uma carreta, acompanhar o trem.
- **Tempo real (pelo servidor)**: hora e sol de Montréal agora; clima, nuvens e vento de `/api/weather`; nível do rio de `/api/river` (IWLS, Pêches et Océans Canada); trânsito em volta da portaria de `/api/traffic`; o navio atracado de verdade de `/api/vessels` (AIS: nome, comprimento, boca, calado, lado da proa e posição no cais); aviões passando por cima de `/api/aircraft` (ADS-B). Sem o servidor (na versão publicada), o navio é de exemplo e a página avisa.
- **Operação simulada**: guindastes de cais, tratores de pátio, pórticos sobre pneus (RTG), carretas na portaria (cancelas, semáforos, OCR) e o trem seguem rotinas passo a passo; os números marcados "simulado" saem dessa simulação.
- **Técnica**: Three.js r187 com WebGPU (volta sozinho para WebGL 2), materiais em TSL, nada de modelo 3D baixado: tudo é gerado por código, com quatro níveis de qualidade que descem sozinhos se o aparelho for lento.
- **Para editar**: os arquivos ficam em `public/viau/` (`index.html` e `src/`). Os textos estão em `src/content.js` (a página mostra francês e inglês).
- Estudo independente, sem ligação com nenhuma empresa.

## Le pré face à la croix du mont Royal (experimento encerrado, só no README)

Cena separada que foi estudada aqui e **não fica publicada nem no repositório** — o arquivo foi removido a pedido e este registro é o que resta dela:

- **O lugar**: um gramado do Parc Jeanne-Mance, ao pé do Mont Royal, olhando para a encosta leste e a cruz, na luz real de uma manhã de junho (sol calculado pela posição real para 21 de junho, pouco mais de uma hora após o nascer do sol; relevo do maciço com o cume de 233 m e a cruz de 31,4 m no ponto real). Tudo gerado em código, sem modelos nem texturas baixados.
- **A interação** (referência: [Woolgathering](https://woolgathering.charlsyang.com)): puxar um pedaço de uma nuvem, arrastar e soltar — o pedaço **caía com gravidade, arrasto e vento, condensando durante a queda**, amassava ao pousar e **virava uma ovelha**, que pastava, olhava em volta e andava pelo gramado.
- **Brincar com a ovelha**: segurar o dedo/mouse sobre ela a inflava em 1,3 s até virar nuvem e **estourar** (soltar antes, ela murchava); passar por cima atritando fazia **carinho** — ela parava, olhava para a câmera, soltava corações e um balido.
- **Câmera e vento iguais aos do site de referência**: parallax de posição com olhar fixo (sem girar a vista), frentes de rajada atravessando a grama e as flores e balançando as folhas das copas, vento real de Montréal (Open-Meteo) com reserva estimada.
- **Som sintetizado**: balido ao nascer e no carinho, sopro do inflar, estouro, atrito e rasgo da nuvem, com botão de mudo; botão de inclinação (giroscópio) para olhar em volta no celular.

## Modo apresentação e versão pública

- **Modo apresentação**: o diorama abre numa tela limpa, com a maquete girando devagar, o relógio, um número de destaque e a linha do tempo. Com o horário do transporte disponível, o dia toca sozinho (2 min por dia) com o transporte em movimento e o número mostra quantos ônibus, metrôs e trens estão em serviço; sem ele, mostra o que está no mapa agora. **Explorar o mapa** abre os painéis de sempre; em **Camadas**, **Modo apresentação** volta para a abertura. Abrir com `#explorar` no fim do endereço pula a apresentação.
- **Gravar vídeo**: grava só o desenho 3D (sem os painéis), com a câmera girando e o dia inteiro em 24 s, e baixa o arquivo (MP4 quando o navegador grava MP4, senão WebM). Use no computador, no Chrome ou Edge.
- **Versão pública, sem servidor**: `npm run exportar` monta a pasta `site/` com `index.html` e `horario.json.gz` (o horário planejado do dia; `npm run exportar -- AAAAMMDD` escolhe outro dia). Publique a pasta em qualquer hospedagem de arquivos (GitHub Pages, Netlify, Cloudflare Pages). Nela, o transporte em movimento, o clima (Open-Meteo), o sol e as estações funcionam para qualquer visitante; navios, aviões, ônibus com GPS, trânsito, câmeras e obras aparecem como dados de exemplo, porque dependem do servidor e das suas chaves. Nenhuma chave vai para a pasta `site/`. O horário é o do dia exportado: rode de novo para atualizar.

## Impacto do clima e das obras no trânsito

O servidor grava um histórico e o diorama mostra o efeito, em **Clima e hora → Impacto no trânsito** e num selo no painel do título quando chove, neva ou há verglas.

- **Gravação**: a cada 5 min (`IMPACT_LOG_S`), se há leitura nova do trânsito, o servidor acrescenta uma linha em `data/historico/AAAA-MM.jsonl` com a hora, o clima de agora (Open-Meteo), a condição (seco, chuva, neve, verglas, neblina), a velocidade média das vias em relação ao fluxo livre e a dos trechos com obra. O trânsito só é consultado com o diorama aberto; para um histórico contínuo, deixe uma aba aberta ou use `IMPACT_ALWAYS=1` (gasta mais do limite mensal do provedor de trânsito).
- **Comparação** (`/api/impact`): o agora contra o histórico da mesma faixa de hora (±1 h) e do mesmo tipo de dia (útil ou fim de semana): quanto as vias andam com chuva, neve ou verglas em relação ao tempo seco. Uma condição só ganha número com amostras suficientes (6 na faixa de hora, ou 12 entre 6 h e 22 h); antes disso o painel diz "sem amostras ainda".
- **Verglas**: é a chuva ou garoa congelante da Open-Meteo (códigos 56, 57, 66, 67), ou chuva com temperatura até 0,5 °C. Dá alerta no selo e brilho de gelo nas vias. **Simular verglas** está em **Clima e hora**.
- **Na maquete**: com trânsito simulado ou clima simulado, os carros andam mais devagar pelo fator da condição: o medido, quando existe; senão uma estimativa (chuva 88%, neve 72%, verglas 55%, neblina 92%), marcada como estimativa. Com trânsito real ao vivo nada é aplicado, porque a velocidade medida já inclui o clima.
- **Obras**: a velocidade dos trechos a até uns 70 m de uma obra, comparada com a da rede, agora e no histórico.

## Transporte em movimento (replay do horário)

Em **Camadas**, a caixa **Transporte em movimento** toca sobre a maquete o **horário planejado do dia**: cada ponto com rastro é uma viagem prevista de metrô, ônibus ou trem, andando no traçado e nos horários do GTFS aberto das redes (STM, exo, STL e RTL por padrão). O painel mostra o total de viagens do dia, quantas estão em serviço na hora, a contagem por rede (Metrô, Ônibus STM, Ônibus noturno STM, Ônibus exo, Trem exo, STL, RTL, REM), a linha do tempo de 00 a 24 h, o replay em **2 min, 1 min ou 30 s por dia** e a distância prevista percorrida desde a meia-noite. A linha do tempo é a hora do mapa: o sol, as luzes e as sombras acompanham. É o horário previsto, não a posição ao vivo; os ônibus 3D com GPS continuam à parte.

- **Como funciona**: na primeira vez do dia o servidor baixa os GTFS (o da STM é o maior), lê o calendário do dia, junta as viagens que repetem o mesmo padrão e guarda um resumo compacto em `data/gtfs/dia-AAAAMMDD.json.gz`. Leva um ou dois minutos na primeira vez; depois é imediato. Os zips são baixados de novo a cada 7 dias (`GTFS_MAX_AGE_D`). No terminal: `[horário] stm: … viagens`.
- **Redes**: a lista padrão está em `lib/gtfs.js`. Se um endereço mudar ou não responder, as outras redes continuam, e o painel diz qual faltou. Para trocar ou acrescentar (por exemplo o REM, quando tiver o endereço do GTFS): `GTFS_EXTRA=rem|rem|https://…/gtfs.zip` no `.env` (formato `id|classe|url`, separados por vírgula; classes: `stm`, `exobus`, `exotrain`, `stl`, `rtl`, `rem`). `GTFS_FEEDS` substitui a lista inteira; `GTFS_DISABLED=1` desliga.
- A maquete mostra só as viagens que passam por ela; a contagem "em serviço" é da região toda.

## Navios (AIS)

- Assina a área `AIS_BBOX` (padrão: do Pont Victoria até Montréal-Est) com os tipos `PositionReport`, `StandardClassBPositionReport`, `ExtendedClassBPositionReport`, `ShipStaticData` e `StaticDataReport`.
- Junta posição com dados estáticos por MMSI: nome, IMO, indicativo, tipo, comprimento, calado, destino e ETA. Os dados estáticos chegam só a cada ~6 minutos, por isso ficam guardados em `data/vessels.json` entre reinícios.
- Envia as mudanças em lote a cada segundo e remove navios sem posição há `AIS_TTL_MIN` minutos.
- Reconecta sozinho, com espera crescente, e usa compressão `permessage-deflate`, que o aisstream recomenda.

No diorama, cada posição vai direto do lat/lon para o mapa. Um ponto que cai em terra (erro de GPS ou margem aproximada) é puxado para a água mais próxima. Navios fora da maquete entram na lista como **Fora do mapa**. Navios parados a menos de 1,5 km de um terminal encostam no cais dele.

Situação: **Chegando** (destino contém MONTREAL, MTR ou MTL), **Saindo** (rio abaixo com outro destino), **Em trânsito** (rumo à Seaway), **Atracado**, **Fundeado**, **Fora do mapa**.

## Aviões (ADS-B)

- **Várias fontes ao mesmo tempo**, juntadas pelo código ICAO de cada avião: airplanes.live, adsb.lol e adsb.fi (formato readsb, sem chave, a cada `ADSB_POLL_S` segundos, padrão 6, raio de 25 milhas náuticas em volta de 45.49, -73.64) e, se `OPENSKY_CLIENT_ID` e `OPENSKY_CLIENT_SECRET` estiverem no `.env`, a OpenSky Network (OAuth2, a cada `OPENSKY_POLL_S`, padrão 30 s, que gasta 1 crédito por consulta: 2.880 dos 4.000 por dia da conta grátis). Cada rede tem receptores diferentes; juntando, aparecem mais aviões, principalmente no solo. Fica a posição mais recente de cada um. Uma fonte que falha espera mais a cada falha seguida, e as outras continuam. `/api/status` mostra quantos aviões cada fonte mandou.
- **Quanto tempo cada avião fica no mapa sem posição nova**: no ar, `ADSB_AIR_TTL_S` (padrão 60 s); parado no solo, `ADSB_GROUND_TTL_MIN` (padrão 20 min), porque avião estacionado transmite pouco e costuma ser ouvido só de vez em quando. O cartão do avião mostra a fonte e há quanto tempo veio a posição.
- **Por que o Flightradar24 mostra mais aviões no solo**: ele tem receptores próprios dentro dos aeroportos, multilateração (MLAT) para aviões sem ADS-B e posições estimadas. As redes abertas dependem de voluntários com antena por perto; no pátio de YUL, prédios e hangares bloqueiam o sinal, e muitos aviões estacionados desligam o transponder. Mesmo juntando as fontes, o diorama pode mostrar menos aviões parados que o FR24. Ter uma antena ADS-B perto do aeroporto (e alimentar a OpenSky ou o adsb.fi) é o que mais ajuda.
- No navegador, cada avião é desenhado na altitude real (com exagero vertical) e segue o rumo e a velocidade entre uma consulta e outra, com rastro, luzes de navegação e farol de pouso à noite.

Situação, calculada pelo rumo, pela razão vertical e pela distância a YUL (Trudeau) e YHU (Saint-Hubert):
- **Chegando**: descendo e apontando para um dos aeroportos.
- **Saindo**: subindo e se afastando de um aeroporto próximo.
- **Sobrevoo**: em cruzeiro ou sem relação com os aeroportos (helicópteros incluídos).
- **No solo**.

**Painel do aeroporto** (aba **Aviões**): filtros **Chegando** (na aproximação, na final ou acabando de pousar, com o tempo até o pouso), **Em movimento** (taxiando ou na corrida de decolagem), **Parados** (no solo sem se mover) e **Decolando** (subindo depois da decolagem), cada um com a contagem de agora. A fase vem do ADS-B: altitude, velocidade no solo e se o avião está no ar ou no chão.

**Rádio do YUL ao vivo** (na aba **Aviões**, com o servidor rodando): o áudio real das frequências do aeroporto, pela LiveATC.net, do mesmo jeito do projeto FlightRadar / SENTINEL 643. Na primeira vez, o servidor descobre os canais de YUL e de Saint-Hubert pelos links `.pls` oficiais da LiveATC (cerca de 1 min; fica guardado em `data/liveatc.json` por 7 dias) e depois repassa o stream para o navegador.
- **Tocar num avião** perto do aeroporto sintoniza a frequência da fase dele: **Solo** (parado ou taxiando), **Torre** (na final, pousando ou decolando), **Aproximação** (chegando) ou **Saída** (subindo). O cartão do avião mostra o canal e tem o botão **Ouvir / Parar o rádio**. Com **Seguir o avião tocado** ligado, o canal muda sozinho quando a fase muda (pousou → solo).
- A onda e o aviso **TRANSMISSÃO** (e o selo do rádio em vermelho no painel do título) aparecem enquanto alguém fala; o chiado de fundo é medido e se adapta. Silêncio é normal: a frequência só tem som quando um piloto ou o controlador fala.
- O canal é a frequência inteira: a torre fala com todos os aviões nela, não só com o escolhido, e o diorama não sabe qual avião está falando.
- **Uso pessoal**: os termos da LiveATC não permitem usar os streams em produtos de terceiros nem retransmitir. Por isso o servidor só repassa o áudio para o próprio computador e a rede de casa (`ATC_RELAY=local`, o padrão); num servidor aberto na internet, os visitantes não recebem o áudio. Nada é gravado, e a gravação de vídeo do diorama não leva o som. Não poste o áudio da torre (no LinkedIn, por exemplo) sem autorização da LiveATC. No Canadá, divulgar o conteúdo de comunicações de rádio também pode ser proibido (Loi sur la radiocommunication, art. 9).
- `ATC_AIRPORTS=CYUL,CYHU` escolhe os aeroportos; `ATC_RELAY=off` desliga o rádio.

Com vento de oeste, as chegadas em YUL pousam na 24R vindo do nordeste (cruzam o leste da ilha) e as decolagens saem da 24L para sudoeste.

No aeroporto aparecem os aviões no solo que estão com o transponder ligado: taxiando, entrando ou saindo dos portões. Muitos aviões estacionados desligam o transponder e não aparecem nos dados ADS-B. Perto do chão os aviões são desenhados menores e a altitude fica quase em escala, para caber nas pistas e nos portões; lá em cima a altura é comprimida.

O terminal, os píeres, o pátio e as pistas de táxi foram desenhados de forma aproximada (as pistas seguem as cabeceiras reais do OurAirports). Os voos de exemplo andam só sobre essa rede de táxi. Um avião real no solo que caia fora do pavimento desenhado (até 160 m) é encostado na pista, táxi ou pátio mais próximo, para não aparecer na grama; o cartão continua mostrando os dados reais. Se os aviões reais estacionarem fora dos portões desenhados, ajuste `TERMINAL`, `PIERS` e `APRON` em `GEODATA.YUL` dentro de `public/diorama.html`.

## Trânsito e ônibus

Não existe dado público com a posição de cada carro. O que existe, em tempo real, é a **velocidade atual e a velocidade de fluxo livre de cada trecho de via**, medidas por GPS de celulares e de frotas. O diorama usa isso assim:

- Cada avenida do mapa é dividida em amostras a cada ~60 m, nos dois sentidos, e cada amostra pega o trecho real mais próximo e no mesmo sentido.
- **Os carros obedecem ao dado.** Cada carro anda na sua faixa (mão única usa todas as faixas; mão dupla divide ao meio, pela direita) e tenta ir na velocidade que o trecho permite agora, olhando um pouco à frente. Atrás de um carro mais lento ele freia com folga, como no modelo de seguimento de veículos IDM (Intelligent Driver Model, usado em simulação de tráfego): acelera e freia aos poucos, mantém uma distância que cresce com a velocidade e, num trecho parado, encosta e para.
- **Velocidade da via em km/h e sentido do mapa.** Com trânsito ao vivo, cada carro tenta andar na velocidade medida agora no trecho onde está (TomTom, em km/h, no mesmo sentido do carro), com ±8% de variação entre motoristas; sem medição no trecho, usa a velocidade típica da classe da via (100 km/h nas autoestradas, 50 a 60 nas avenidas, 40 nas ruas) vezes a lentidão do modelo. Nas vias de mão única, os carros só andam no sentido do OpenStreetMap (`oneway`, incluindo `oneway=-1`). Na maquete o tempo dos carros corre 16 vezes mais rápido (a cidade é pequena), mas a proporção entre as vias é a real: um trecho medido a 15 km/h anda a um terço de um a 45. A detecção (tecla **D**) mostra, em cada carro, a velocidade dele e a da via, com **MEDIDA** ou **EST.**
- **As filas se formam onde o dado diz que está lento.** Os carros andam devagar no trecho lento e rápido no resto, então se acumulam ali e a fila cresce para trás; depois do gargalo eles saem espaçados. Uma via fechada (`cl` no dado) vira um trecho quase parado, e a fila para antes dela. As obras e interdições da Ville de Montréal entram no mesmo cálculo: a barreira de uma via fechada funciona como um carro parado à frente, e a faixa fechada reduz a velocidade do trecho.
- **Luz de freio**: carros freando ou parados na fila acendem a luz de freio, de dia e de noite.
- **Velocidade medida**: na **Detecção**, a caixa de cada carro mostra a velocidade que a fonte mediu no trecho onde ele está (por exemplo `42 KM/H · LIVRE 70`, a velocidade atual e a de fluxo livre da TomTom), não a do carro simulado; `FILA` marca quem está parado. Com o **HUD** ligado, a linha **VIA** mostra a via sob a mira, a velocidade medida em cada sentido e a idade do dado (`TOMTOM · HÁ 3 MIN`). Sem dado aparece `SEM DADO NESTE TRECHO` ou `SEM DADO (RUA LOCAL)`; sem servidor, `SIMULADO ~38 KM/H`. É a velocidade média dos veículos naquele trecho (GPS de celulares e frotas), com alguns minutos de atraso; não existe dado público da velocidade de cada carro.
- Os carros entram e saem pelas pontas da via, nunca no meio de uma fila. A quantidade em cada via segue o volume da hora (menos de madrugada) e a lentidão (mais carros onde está carregado).
- A camada **Trânsito** pinta as faixas de verde (livre), laranja (lento), vermelho (parado) e vinho (quase parado); trechos sem dado ficam cinza.
- Sem servidor ou sem chave, um modelo de horário de pico simula a lentidão: às 8 h no sentido do centro, às 17 h no sentido dos bairros.

Fontes:

- **TomTom Traffic, Vector Flow Tiles** (`TOMTOM_API_KEY`, escolhida sozinha quando a chave existe): o servidor pede os tiles de trânsito que cobrem a maquete (6 no zoom 12; se o zoom 12 vier só com vias rápidas, passa para o zoom 13, com 20 tiles), lê o protobuf (Mapbox Vector Tile) sem dependências e guarda só vias expressas, arteriais e coletoras, com velocidade atual e relativa ao fluxo livre. A conta grátis da TomTom não pede cartão.
  - **Cota**: cada tile conta como uma consulta. O servidor anota o total do mês em `data/tomtom-usage.json` e espaça as consultas para gastar no máximo `TOMTOM_MONTHLY_BUDGET` (padrão 150 mil) até o fim do mês, como se alguém olhasse o tempo todo. No zoom 13 isso dá uma consulta a cada 2 a 6 min, conforme o dia do mês. Se o limite chegar, o trânsito volta ao modelo simulado até o dia 1.
  - **Só com alguém olhando**: sem navegador conectado (e sem chamadas a `/api/traffic` nos últimos 10 min), as consultas param; voltam quando alguém abre o diorama. `TRAFFIC_ALWAYS=1` desliga isso.
  - Se a chave não tiver o produto Orbis (HTTP 403/404), o servidor passa sozinho para a Traffic API clássica (v4, `traffic/map/4/tile/flow/relative`). Quando a TomTom atinge o limite, responde 429 e nada é cobrado.
  - O diorama mostra "© TomTom" ao lado da legenda quando os dados são reais.
- **HERE Traffic API v7** (`HERE_API_KEY`, ou `TRAFFIC_PROVIDER=here`): uma única consulta por caixa delimitadora cobre o mapa inteiro. Funciona, mas a HERE pede forma de pagamento no cadastro.
- **GeoJSON próprio** (`TRAFFIC_PROVIDER=geojson`, `TRAFFIC_URL`): LineStrings com `speed` e `freeFlow` (ou `jamFactor` de 0 a 10). Serve para outra fonte, convertida por você.
- **Metrô da STM** (`STM_API_KEY`): a STM não publica a posição dos trens do metrô, então os trens seguem o intervalo oficial de cada linha. O que vem ao vivo é o **estado do serviço** (API i3 "État du service", a cada 60 s): linha normal, lenta ou interrompida, com o texto do aviso. Uma linha interrompida para os trens na maquete; uma lenta deixa-os mais devagar. Os avisos de ônibus aparecem na aba **Metrô**. As consultas também param quando ninguém está olhando.
- **Ônibus da STM** (`STM_API_KEY`): posições GPS dos ônibus no formato GTFS-realtime (protobuf, lido no próprio servidor, sem dependências), a cada 20 s. Cada ônibus é encaixado na avenida desenhada mais próxima ou na rua da malha, e aparece na aba **Ônibus** com linha, velocidade e lotação. A chave sai no portal de desenvolvedores da STM; os dados são abertos (CC BY 4.0) e o diorama dá o crédito à STM no selo e no cartão do ônibus. As consultas também param quando ninguém está olhando.

## Baixar dados do OpenStreetMap

Os dados do mapa saem do OpenStreetMap pela Overpass API (sem chave). Rode na pasta do projeto, onde está o `server.js`:

| Comando | Arquivo | Para quê |
|---|---|---|
| `npm run baixar-osm` | `cemiterio-e-metro.json` | traçado real dos túneis, estações e entradas do metrô; caminhos, prédios e marcos dos cemitérios |

O comando tenta quatro servidores Overpass e mostra um resumo do que veio. Mande o arquivo para o Claude, que gera a versão do diorama com esses dados. Dados © colaboradores do OpenStreetMap (ODbL).

Sem rodar comandos: abra no navegador as páginas `baixar-cemiterio-e-metro.html`, `baixar-saint-constant.html` e `baixar-foto-aerea-saint-constant.html` (na pasta `tools/`), clique no botão e anexe o arquivo baixado na conversa.

## Endpoints

| Rota | Uso |
|---|---|
| `GET /` | o diorama, já em modo ao vivo |
| `GET /api/vessels` | navios com posição: `{ upstream, vessels: [...] }` |
| `GET /api/aircraft` | aviões: `{ state, source, updatedAt, aircraft: [...] }` |
| `GET /api/health` | estado das fontes (200 tudo bem, 503 caso contrário) |
| `GET /api/traffic` | trechos com velocidade: `{ state, source, segments: [{ fc, sp, ff, jf, cl, pts }] }` (km/h); com TomTom, também `quota` (tiles usados no mês, limite, intervalo atual) |
| `GET /api/buses` | ônibus: `{ state, buses: [{ id, route, lat, lon, brg, spd (m/s), ts, occ }] }` |
| `GET /api/la-ronde` | tempos de espera: `{ state, source, at, rides: [{ name, status, wait (min), updated }] }`; `state` é `closed` quando o parque não publica nada |
| `GET /api/stm-status` | estado do serviço da STM: `{ state, at, metro: [{ line, name, color, state, text }], busAlertCount, busAlerts: [{ routes, text }] }` (`state` da linha: `normal`, `slow` ou `stopped`) |
| `GET /api/weather` | clima de agora em Montréal (Open-Meteo, cache de 5 min): `{ source, at, current: { temperature_2m, weather_code, wind_speed_10m, wind_direction_10m, wind_gusts_10m, … } }` |
| `GET /api/cameras` | câmeras de trânsito da região: `{ state, sources: [{ label, count, error }], cameras: [{ id, src, name, lat, lon, dir (graus), dirText, road, views: [rótulos], page }] }` |
| `GET /api/impact` | impacto do clima e das obras: `{ recording, samples, days, now: { cond, ratio, rw, wx }, slot: { byCond }, daytime: { byCond }, factors: { rain, snow, ice, fog: { f, n, days } }, roadworks }` |
| `GET /api/schedule?date=AAAAMMDD` | horário planejado do dia (GTFS), em gzip: `{ date, classes, shapes, shapeLen, patterns: [[shape, frações×1000, segundos]], trips: [[pattern, partida em s, classe]], feeds }`; sem `date`, hoje em Montréal |
| `GET /api/roadworks` | obras e interdições valendo agora na área: `{ state, error, at, total, source, events: [{ id, kind (closed, lane, work, accident, hazard, event), type, subtype, street, desc, dir (one, both), lanes, start, end (ms), updated, url, pts: [[lat, lon], …] }] }` |
| `GET /api/camera-image?id=…&v=0` | imagem atual da câmera `id`, na vista `v` (cache de 30 s); erro em JSON quando a fonte não manda |
| `WS /live` | mensagens `status`, `snapshot`, `update`, `remove` (navios), `aircraft` (aviões), `traffic`, `buses`, `stmStatus` e `parkWaits` |

Campos de cada navio: `mmsi, name, callsign, imo, type, category, typeText, cls, lat, lon, sog, cog, heading, navStatus, navStatusText, length, width, draught, destination, eta, posAt`.

Campos de cada avião: `hex, callsign, reg, type, desc, category, lat, lon, alt (pés), ground, gs (nós), track, vrate (pés/min), squawk, emergency`.

## Integrar no seu app

- **Web**: use `/live` (WebSocket) ou os endpoints REST. Se o diorama for servido de outro domínio, defina `window.AIS_LIVE_URL = "wss://seu-servidor/live"` antes do script da página.
- **Trânsito e ônibus de outra fonte**: `window.ingestTraffic([{ pts: [[lat, lon], …], sp, ff, jf, fc }])` e `window.ingestBuses([{ id, route, lat, lon, brg, spd }])`.
- **Outra fonte AIS**: chame `window.ingestAis({ mmsi, name, lat, lon, sog, cog, heading, navStatus, length, destination, typeText, category })`.
- **Coordenadas**: `window.geoToScene(lat, lon)` devolve a posição na maquete.

## Publicar

**Montreal Live (no ar):** https://montreal-live.web.app — diorama completo (v2, com o Terminal Viau real); a maquete do Viau sozinha fica em https://montreal-live.web.app/viau/

- **Página:** Firebase Hosting, projeto `montreal-live` (plano grátis). `python3 tools/migrar-webgpu.py && node tools/build-hosting.js` monta `hosting/public/`: o diorama v2 na raiz (navios e aviões do Worker por consulta periódica, `window.LIVE_API`; horário do transporte do dia em `horario.json.gz`) e `public/viau/` em `/viau/` (`window.VIAU_API`); depois `npx firebase-tools deploy --only hosting`. No site, trânsito, ônibus com GPS, câmeras e obras continuam simulados (o Worker não tem essas rotas no formato do diorama). Nenhuma chave vai para a página.
- **Dados ao vivo:** Cloudflare Worker `montreal-live-api` em `worker/` (https://montreal-live-api.maikonrenner.workers.dev), com as mesmas rotas que a página usa do servidor local: `/api/vessels`, `/api/weather`, `/api/river`, `/api/traffic`, `/api/aircraft` e `/api/dock-camera-video`. Um Durable Object guarda a conexão do AIS (Open Waters, ligada só enquanto alguém olha a maquete; navios em SQLite) e o cache curto das outras fontes. Só os sites em `ALLOWED_ORIGINS` (`wrangler.toml`) leem os dados.
- **Publicar o Worker:** em `worker/`, `npx wrangler deploy`. Chaves (uma vez, nunca no código): `npx wrangler secret put TOMTOM_API_KEY`, `OPENSKY_CLIENT_ID` e `OPENSKY_CLIENT_SECRET`. Para testar local: `npx wrangler dev` com as chaves em `worker/.dev.vars` (fora do Git).
- **Trânsito no Worker:** em vez dos blocos de mapa, a consulta por ponto da TomTom em três pontos da rue Notre-Dame em volta da portaria.
- **Aviões no Worker:** adsb.lol; adsb.fi e OpenSky como reserva (a adsb.fi recusa pedidos vindos do Cloudflare).

O servidor completo (`server.js`, com a cidade inteira) também roda em qualquer serviço com Node 20.12+ e WebSocket (Render, Railway, Fly.io, uma VPS); há um `Dockerfile`. Chaves sempre nas variáveis do serviço, nunca no código.

## Limites e termos das fontes

**aisstream.io**: a assinatura precisa chegar em até 3 s após conectar; no máximo 3 conexões por conta e por IP; mensagens são descartadas se o cliente lê devagar; conexões sem compressão têm limite de banda. A cobertura vem de receptores terrestres e pode ter lacunas. Documentação: https://aisstream.io/documentation

**airplanes.live**: 1 consulta por segundo, sem garantia de disponibilidade e **somente uso não comercial**. Para um app comercial, troque `ADSB_URL` por uma fonte licenciada com o mesmo formato (readsb / "v2"). Guia: https://airplanes.live/api-guide/

**adsb.lol**: mesmo formato, dados abertos (ODbL). https://api.adsb.lol/docs

**TomTom Traffic (Vector Flow Tiles, Orbis v2)**: https://docs.tomtom.com/traffic-api/documentation/tomtom-orbis-maps/v2/traffic-flow/vector-flow-tiles. Cotas grátis em https://docs.tomtom.com/pricing (em outubro de 2026: 200 mil tiles de trânsito por mês, sem cartão). Se a TomTom mudar o endereço, ajuste `TRAFFIC_URL` (modelo com `{z}`, `{x}` e `{y}`); se recusar o filtro de atributos, o servidor segue sem ele.

**HERE Traffic v7**: https://docs.here.com/traffic-api/docs (velocidades em m/s; o servidor converte para km/h). Pede forma de pagamento no cadastro.

**La Ronde**: ThemeParks.wiki (`api.themeparks.wiki/v1/entity/{id}/live`, os mesmos dados do aplicativo do parque) e Queue-Times.com de reserva (pede o crédito "Powered by Queue-Times.com" com link, que o diorama mostra no cartão quando os dados vêm de lá). As duas atualizam a cada ~5 min; o servidor consulta a cada `PARK_POLL_S` (300 s), só com alguém olhando. Sem dado ao vivo, o diorama estima a espera pela hora, pelo dia da semana e pelo calendário da temporada 2026 (o horário de cada dia é aproximado); o botão **Sábado de julho** simula um dia cheio.


**Câmeras de trânsito**: Québec 511 / MTMD, conjunto "Caméra de circulation" no Données Québec (CC BY 4.0), lido pelo WFS do MTMD; e a lista da Ville de Montréal. Se um endereço mudar, ajuste `CAM_MTMD_URL` ou `CAM_VDM_URL`; `CAM_DISABLED=1` desliga. Os nomes dos campos variam entre as fontes, então o servidor procura pelo conteúdo (coordenadas, endereço da imagem, direção).

**Obras e interdições**: feed de entraves da Ville de Montréal, nos dados abertos (CC BY 4.0), lido no formato CIFS em JSON (`ROADWORK_URL`; padrão `api.montreal.ca/api/transportation/traffic-events-api/v1/export-cifs?type=json`). O crédito "Obras: Ville de Montréal" aparece no rodapé quando há obras no mapa. Se o endereço mudar, ajuste `ROADWORK_URL`; `ROADWORK_DISABLED=1` desliga.

**STM GTFS-realtime**: dados abertos CC BY 4.0, chave no portal de desenvolvedores da STM (https://www.stm.info/fr/a-propos/developpeurs). Se a STM mudar o endereço ou o nome do cabeçalho da chave, ajuste `STM_GTFSRT_URL` e `STM_API_HEADER`. O estado do serviço usa a API i3 v2 (`STM_STATUS_URL`, a cada `STM_STATUS_POLL_S` segundos; `STM_STATUS_DISABLED=1` desliga). O "shared secret" do portal não é usado.

## Fontes

- Porto: números de 2024 (2.028 chegadas, 1,5 milhão de TEU, 35,4 Mt) e extensão de 26 km em [Port of Montreal — Wikipedia](https://en.wikipedia.org/wiki/Port_of_Montreal); Termont (Viau, seção 52; Maisonneuve, seção 68) em [termont.com](https://termont.com/about/).
- La Ronde: posição de cada brinquedo na ThemeParks.wiki; lista, fabricantes e anos em [La Ronde (amusement park) — Wikipedia](https://en.wikipedia.org/wiki/La_Ronde_(amusement_park)); contornos do parque, do lago e da marina traçados sobre a vista de satélite. Pont Jacques-Cartier: comprimento, vão, altura livre, largura e pináculos em [Jacques Cartier Bridge — Wikipedia](https://en.wikipedia.org/wiki/Jacques_Cartier_Bridge) e [Pont Jacques-Cartier — Wikipédia](https://fr.wikipedia.org/wiki/Pont_Jacques-Cartier).
- Metrô: profundidade de cada plataforma na infobox da estação na Wikipédia em inglês (estações com dois níveis empilhados, como Lionel-Groulx, Snowdon e Charlevoix, usam um nível por linha); intervalos dos trens da STM. Cimetière Mont-Royal: [Mount Royal Cemetery — Wikipedia](https://en.wikipedia.org/wiki/Mount_Royal_Cemetery) e o site do cemitério.
- Mont Royal, Oratoire, Île Sainte-Hélène, Île Notre-Dame e Pont Jacques-Cartier: artigos da Wikipédia de cada lugar (altitudes, datas e coordenadas).
- Cimetière Notre-Dame-des-Neiges: [Notre Dame des Neiges Cemetery — Wikipedia](https://en.wikipedia.org/wiki/Notre_Dame_des_Neiges_Cemetery) e [Parcs Canada](https://pc.gc.ca/apps/dfhd/page_nhs_eng.aspx?id=1864).
- Traçado do Circuit Gilles-Villeneuve: [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) (licença MIT).
- Aeroporto YUL: cabeceiras das pistas em [OurAirports](https://ourairports.com/airports/CYUL/) (domínio público); comprimentos, elevação (37 m) e a desativação da 10/28 em 2023 em [Montréal–Trudeau International Airport — Wikipedia](https://en.wikipedia.org/wiki/Montr%C3%A9al%E2%80%93Trudeau_International_Airport).

### Site publicado com os dados ao vivo (10/12/2026)

O site https://montreal-live.web.app usa o Worker `montreal-live-api` no lugar do servidor local, com as mesmas rotas e
formatos: navios, aviões, trânsito da cidade (`/api/city-traffic`, blocos da TomTom), ônibus da STM com GPS (`/api/buses`),
estado do metrô e avisos (`/api/stm-status`), obras da Ville de Montréal + alertas da TomTom na cidade, inclusive gelo
(`/api/roadworks`), câmeras (`/api/cameras`, `/api/camera-image`) e La Ronde (`/api/la-ronde`). O diorama chama o Worker
quando a página não vem do servidor do pacote (`window.LIVE_API`, sem `AIS_LIVE_URL`). Ficam só no computador: o rádio da
torre (a LiveATC não permite retransmitir; o site mostra um link para ouvir lá) e o impacto do clima no trânsito (histórico).

Segredos do Worker: `TOMTOM_API_KEY`, `STM_API_KEY`, `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET`, `ADMIN_KEY`
(`npx wrangler secret put NOME`).

Publicar: `cd worker && npx wrangler deploy`, depois `python3 tools/migrar-webgpu.py && node tools/build-hosting.js &&
npx firebase-tools deploy --only hosting`. **Mudou o código usado dentro do Durable Object (rotas, leitura dos dados)?**
Troque o nome em `env.HUB.idFromName('montreal-N')` antes do deploy: a conexão do AIS mantém o objeto antigo vivo com o
código antigo, e a rota nova responderia "não encontrado".

Em 10/12/2026 o endereço oficial das obras da Ville de Montréal (`api.montreal.ca/.../export-cifs`) respondia 404 ("no Route
matched"); os alertas do mapa vêm da TomTom até a cidade restabelecê-lo, sem mudança no código.

**Alertas no mapa (10/12/2026):** três fontes, no site e no servidor local: Ville de Montréal (CIFS, fora do ar desde
dez/2026), **Québec 511** (WFS do MTMD, sem chave: `ms:evenements`, `ms:chantiers_mtmdet` e `ms:conditions_routieres`,
esta só quando a pista não está seca ou a visibilidade não é boa: neve, gelo, chuva) e, no site, os incidentes da TomTom.
`Q511_DISABLED=1` desliga o Québec 511 no servidor local. As câmeras da Ville passaram para o Québec 511 (a lista antiga
redireciona para lá); `CAM_VDM_URL` religa uma lista própria da cidade se ela voltar.
