# Documentação completa — Montréal ao vivo (porto-montreal-ais)

> Diorama 3D de Montreal em geografia real, com os navios do rio São Lourenço (AIS),
> os aviões de YUL/Saint-Hubert (ADS-B), trânsito, ônibus/metrô da STM, horário GTFS,
> câmeras, obras, clima — e a maquete clicável do **Terminal Viau** montada no cais.
>
> Site publicado: <https://montreal-live.web.app> · Maquete do Viau: <https://montreal-live.web.app/viau/>
> API publicada: `https://montreal-live-api.maikonrenner.workers.dev`

- **Escopo desta análise:** o projeto é a pasta `porto-montreal-ais/` dentro de `Terminal Viau/`.
  A pasta-pai também guarda projetos/arquivos avulsos (ver [§19](#19-a-pasta-terminal-viau-fora-do-projeto)).
- **Método:** leitura do código-fonte (`server.js`, `lib/`, `worker/`, `public/`, `tools/`),
  `node --check` em todos os módulos JS e um smoke test real do servidor local
  (subiu na porta de teste e respondeu em `/api/health` com AIS conectado e ADS-B de
  múltiplas fontes). Onde o `README.md` antigo diverge do código atual, esta documentação
  segue o **código** e lista a divergência em [§17](#17-divergências-conhecidas-readme-x-código).
- **Data:** 14/12/2026.

---

## Índice

1. [Visão geral](#1-visão-geral)
2. [Mapa do repositório](#2-mapa-do-repositório)
3. [Arquitetura — os três modos de execução](#3-arquitetura--os-três-modos-de-execução)
4. [Backend local — `server.js`](#4-backend-local--serverjs)
5. [Módulos do backend — `lib/`](#5-módulos-do-backend--lib)
6. [Worker Cloudflare + Firebase (produção)](#6-worker-cloudflare--firebase-produção)
7. [Frontend — diorama da cidade (`public/diorama-v2.html`)](#7-frontend--diorama-da-cidade-publicdiorama-v2html)
8. [Frontend — maquete do Terminal Viau (`public/viau/`)](#8-frontend--maquete-do-terminal-viau-publicviau)
9. [Fluxos de dados ponta a ponta](#9-fluxos-de-dados-ponta-a-ponta)
10. [Endpoints REST](#10-endpoints-rest)
11. [Mensagens WebSocket (`/live`)](#11-mensagens-websocket-live)
12. [Variáveis de ambiente](#12-variáveis-de-ambiente)
13. [Persistência (`data/`)](#13-persistência-data)
14. [Como rodar, testar e publicar](#14-como-rodar-testar-e-publicar)
15. [Ferramentas (`tools/`) e scripts npm](#15-ferramentas-tools-e-scripts-npm)
16. [Decisões de design](#16-decisões-de-design)
17. [Divergências conhecidas (README × código)](#17-divergências-conhecidas-readme-x-código)
18. [Limites, termos e licenças das fontes](#18-limites-termos-e-licenças-das-fontes)
19. [A pasta `Terminal Viau/` fora do projeto](#19-a-pasta-terminal-viau-fora-do-projeto)

---

## 1. Visão geral

O projeto é um **site-maquete vivo de Montreal**: uma maquete 3D (Three.js, WebGPU com
fallback WebGL 2) de ~13,9 × 9,4 km — do Pont Victoria a Montréal-Est, incluindo o
Mont Royal, o Vieux-Port, o Parque Olímpico, as ilhas Sainte-Hélène/Notre-Dame (La Ronde,
Circuit Gilles-Villeneuve), os quatro cemitérios/marcos, o aeroporto YUL (segunda maquete,
15 km a oeste, na mesma escala) e o metrô em camada subterrânea — sobre a qual dados
**reais e ao vivo** se movem:

| Camada | Fonte real | Alternativa simulada |
|---|---|---|
| Navios (rio São Lourenço) | AIS via Open Waters (padrão, sem chave) ou aisstream.io | Navios de exemplo no navegador |
| Aviões (YUL/CYHU) | ADS-B: airplanes.live + adsb.lol + adsb.fi (+ OpenSky opcional) | Voos de exemplo |
| Trânsito por trecho | TomTom Vector Flow Tiles (ou HERE/GeoJSON próprio) | Modelo de horário de pico |
| Ônibus STM (GPS) | GTFS-realtime da STM (protobuf) | Ônibus de exemplo |
| Estado do metrô/avisos | API i3 da STM | Intervalos oficiais simulados |
| Horário planejado do dia | GTFS aberto STM/exo/STL/RTL (replay "Transporte em movimento") | Desligado (`horario.json.gz` antigo) |
| Clima | Open-Meteo (sem chave) | Média climática do mês |
| Nível do rio | IWLS/DFO Canadá (sem chave) | Média/estimado |
| Câmeras de trânsito | Québec 511 (MTMD) + Ville de Montréal | Aba vazia/explica no site |
| Obras/interdições | Ville (CIFS) + Québec 511 + incidentes TomTom | — |
| Filas da La Ronde | ThemeParks.wiki / Queue-Times | Estimativa por hora/dia |
| Rádio da torre (YUL) | LiveATC (só servidor local, relay p/ rede local) | Silêncio no site publicado |

Princípio central: **o navegador nunca vê chave nenhuma**. Um único processo/servidor
(fornecedor) busca cada fonte uma só vez e distribui para todos os visitantes — porque o
limite do AIS é de poucas conexões por conta, o ADS-B pede no máximo ~1 consulta/s e a
cota gratuita da TomTom é mensal.

Stack: **Node ≥ 20.12**, uma única dependência (`ws@8.18.0`), `fetch` global, sem
framework e sem SDKs — os decodificadores de protobuf (GTFS-RT), MVT (tiles da TomTom) e
ZIP (GTFS) são escritos à mão no próprio projeto. Frontends em Three.js **0.187**
(WebGPURenderer + materiais em TSL/nós), servidos de CDN via import map.

## 2. Mapa do repositório

```
porto-montreal-ais/
├── server.js               # Backend local completo (753 linhas): AIS + ADS-B + HTTP/WS + clima/incidentes/câmera do cais
├── lib/                    # Módulos do backend local (ver §5)
│   ├── city.js             # Trânsito TomTom/HERE/GeoJSON + ônibus STM + estado do metrô
│   ├── gtfs.js             # Horário planejado do dia (download/processa GTFS) → dia-AAAAMMDD.json.gz
│   ├── cameras.js          # Catálogo + proxy de imagens das câmeras 511/Ville
│   ├── roadworks.js        # Obras Ville (CIFS) + Québec 511, filtradas p/ área do mapa
│   ├── park.js             # Filas da La Ronde (ThemeParks.wiki → Queue-Times)
│   ├── impact.js           # Histórico clima×trânsito/obras (data/historico/*.jsonl)
│   ├── river.js            # Nível do rio (IWLS/DFO)
│   └── atc.js              # Rádio LiveATC: descoberta de canais + relay local
├── worker/
│   ├── src/index.js        # API publicada (1086 linhas): Hub (AIS+caches) e Stats (visitas/mensagens)
│   └── wrangler.toml       # Bindings Durable Objects HUB/STATS, ALLOWED_ORIGINS, AIS_BBOX/TTL
├── public/                 # ★ FONTES do site (servido pelo server.js local e copiado no build)
│   ├── diorama-v2.html     # Diorama da cidade — monolito de 10.527 linhas (WebGPU/TSL, Terminal Viau real no cais)
│   ├── viau/               # Maquete do Terminal Viau (modular: index.html + src/**)
│   │   ├── index.html, src/main.js, src/{layout,containers,materials,atmosphere,content,ui,intro,
│   │   │   rig,camera,live,audio,sfx,textmorph,wire,quality,chat,visits,util}.js
│   │   ├── src/sim/{ops,shipsim,yard}.js       # Operação simulada do terminal
│   │   ├── src/world/{base,buildings,props,ship,cranes,vehicles,boats,aircraft,sky,herogull,alerts}.js
│   │   ├── painel/index.html                   # Painel admin de acessos/mensagens (Leaflet+OSM)
│   │   ├── voice/{fr,en}/*.m4a                 # Narração pré-gravada da intro (334 arquivos)
│   │   └── media/intro-mobile.{mp4,jpg}        # Intro em vídeo p/ celular
│   └── modelos/viau-terminal.glb               # ⚠ Exportação antiga (14 MB) — hoje NÃO usada (ver §7.7)
├── hosting/public/         # GERADO por tools/build-hosting.js (gitignored) → Firebase Hosting
├── site/                   # GERADO por tools/exportar-site.js — exportação estática ANTIGA (V1, three 0.147)
├── data/                   # Estado local (gitignored): vessels.json, tomtom-usage.json, gtfs/, historico/, liveatc.json
├── tools/                  # Mocks offline, build de hosting, exportação, download OSM, migração WebGPU (ver §15)
├── docs/QA-CHECKLIST.md    # Checklist pré-deploy
├── MIGRACAO-WEBGPU.md      # Diário da migração V1→V2 (contém pendências já resolvidas e outras abertas)
├── FIX_SUMMARY.md          # Correções históricas (nuvens/barcos) — arquivo V1
├── .env.example            # Modelo de configuração do servidor local
├── Dockerfile              # node:22-alpine → server.js
├── firebase.json           # Hosting: public=hosting/public, no-cache p/ html/js/css
└── package.json            # scripts: start, dev, mock*, baixar-osm, exportar
```

**Fonte × gerado (crítico):** `hosting/public/` é artefato de build (`build-hosting.js`)
e `site/` é exportação antiga da V1. A fonte autoral é `public/`. Exceção importante:
`public/diorama-v2.html` **deveria** ser gerado por `tools/migrar-webgpu.py` a partir de
`public/diorama.html`, mas esse arquivo-fonte **não existe mais na árvore** — hoje a v2 é
editada/servida diretamente e o gerador só roda se você recuperar o `diorama.html`
(ver [§17](#17-divergências-conhecidas-readme-x-código)).

## 3. Arquitetura — os três modos de execução

O mesmo frontend roda de três jeitos, escolhidos pelas variáveis globais injetadas no HTML:

| Modo | Quem serve a página | Como os dados chegam | Variável injetada |
|---|---|---|---|
| **A. Servidor local** (`npm start`, porta 8080) | `server.js` serve `public/` | WebSocket `/live` (push) + REST `/api/*` local | `window.AIS_LIVE_URL` (diorama), `window.VIAU_API=""` (Viau) |
| **B. Publicado** (Firebase + Worker) | Firebase Hosting serve `hosting/public/` | Polling REST ao Worker (o diorama faz poll; não há WS do Worker p/ navegador) | `window.LIVE_API` / `window.VIAU_API` = URL do Worker; `window.SCHEDULE_URL="horario.json.gz"` |
| **C. Estático puro** (`site/`, V1 antiga) | Qualquer hospedagem de arquivos | Só clima (direto do navegador) + horário GTFS embutido; resto cai p/ simulação | `window.SCHEDULE_URL` |

```
                         ┌─────────────────────────────── MODO A (local) ───────────────────────────────┐
Open Waters/aisstream ──WS──┐                                                                             │
airplanes.live/adsb.lol/… ──HTTP──┤                                                                       │
TomTom/STM/511/Ville/… ──HTTP──┼──▶ server.js ──WS /live (push)──▶ navegador (diorama + Viau)           │
Open-Meteo/IWLS/LiveATC ──HTTP──┘        └── REST /api/* ────────▶   (1 conexão c/ cada fonte p/ todos) │
                         └───────────────────────────────────────────────────────────────────────────────┘

Firebase Hosting (páginas) ──HTTPS REST──▶ Cloudflare Worker ──WS──▶ Open Waters (só enquanto alguém olha)
                                          Hub (SQLite+caches)        Stats (SQLite: visitas/mensagens)
```

Limitações por modo (detalhe nas seções seguintes): no **B**, o rádio ATC e o impacto
clima×trânsito **não existem** (só no servidor local); o horário GTFS vem de arquivo
gerado no build (congelado no dia da publicação); no **C** (V1), praticamente tudo ao
vivo vira simulação.

## 4. Backend local — `server.js`

Arquivo único (`http` nativo + `ws`), sem framework. No `server.listen` ele instancia
`lib/city`, `lib/park`, `lib/cameras`, `lib/roadworks`, `lib/gtfs`, `lib/impact`,
`lib/atc`, `lib/river` e sobe os timers de tudo. Lê `.env` via
`process.loadEnvFile()` (Node 20.12+) com fallback manual; variável já presente no
ambiente real tem prioridade.

### 4.1 Navios (AIS)

- **Provedores:** padrão **Open Waters** (`wss://ais.openwaters.io/v1/stream`, sem chave;
  assinatura `{type:'subscribe', bbox:[[latMin,lonMin,latMax,lonMax]]}`; eventos
  `welcome/ack/error/event` são convertidos para o envelope tipo aisstream) ou
  **aisstream.io** (`AIS_PROVIDER=aisstream` + `AISSTREAM_API_KEY`; a assinatura precisa
  chegar em ≤3 s senão a conexão fecha). `AIS_PROVIDER=off` (ou aisstream sem chave) →
  navios simulados no navegador.
- **Tipos assinados:** `PositionReport`, `StandardClassBPositionReport`,
  `ExtendedClassBPositionReport`, `ShipStaticData`, `StaticDataReport`.
- **Fusão por MMSI:** posição (lat/lon, SOG, COG, rumo, classe A/B, navStatus) junta com
  dados estáticos (nome, callsign, IMO, tipo→categoria em PT, dimensões A/B/C/D, calado,
  destino, ETA) num registro só — os estáticos chegam a cada ~6 min, por isso persistem
  em `data/vessels.json` (salvo a cada 60 s e em `SIGINT`/`SIGTERM`; na subida, só
  navios dentro do TTL).
- **Envio:** mudanças em lote a cada **1 s** (`update`); poda de quem está sem posição há
  `AIS_TTL_MIN` (padrão 30 min) a cada 60 s (`remove`).
- **Reconexão:** ping a cada 30 s; sem pong ou silêncio >10 min → encerra e reconecta
  com backoff 1 s dobrando até 60 s. Compressão `permessage-deflate`.

### 4.2 Aviões (ADS-B)

- **Fontes em paralelo** (timers dessincronizados de 700 ms): readsb v2 —
  `api.airplanes.live/v2/point/{lat}/{lon}/{r}`, `api.adsb.lol/v2/point/...`,
  `opendata.adsb.fi/api/v3/lat/.../lon/.../dist/...` — e, se houver
  `OPENSKY_CLIENT_ID/SECRET`, a **OpenSky** (OAuth2 `client_credentials`, token cacheado,
  ~1 crédito/consulta; 30 s ≈ 2.880 dos 4.000 créditos/dia do plano grátis).
  Centro padrão `45.49,-73.64`, raio 25 nm, poll readsb a cada `ADSB_POLL_S` (6 s, mín. 2).
- **Fusão por ICAO (hex):** fica a posição mais recente; campos que faltam são completados
  do registro anterior; o campo `src` lista as fontes que viram aquele avião. Falha de
  fonte → backoff até 5 min sem afetar as outras.
- **TTL:** no ar 60 s (`ADSB_AIR_TTL_S`); taxiando 3× isso; **parado no solo 20 min**
  (`ADSB_GROUND_TTL_MIN`) — avião estacionado transmite pouco. Publicação a cada poll;
  sem persistência em disco.
- No smoke test de 14/12/2026, `api.airplanes.live` respondeu **403** e adsb.lol +
  adsb.fi + OpenSky sustentaram a lista — é exatamente para isso que a fusão multi-fonte
  existe (cada fonte tem receptores diferentes; no solo aparecem menos aviões que no
  Flightradar24, que tem receptores próprios em aeroportos e MLAT).

### 4.3 Clima, incidentes e câmera do cais (inline no `server.js`)

- `weatherNow()` — Open-Meteo de Montreal (cache 5 min, promise deduplicada, timeout
  10 s). Base de `/api/weather` e do módulo de impacto.
- `incidentsNow()` — incidentes da **TomTom** na caixa do Terminal Viau
  (45.535,−73.560 → 45.568,−73.505) **+** obras da Ville filtradas à mesma caixa;
  cache 4 min; só REST.
- `dockCamera()` — câmera fixa/vídeo da Garde côtière (CCCG) em Longueuil e Île Charron
  (allowlist de 2 — o servidor **não** é um proxy aberto). Cache 5 min; expõe
  `Last-Modified` como `X-Captured-At`. Alimenta o modal de câmera do cais na maquete do Viau.

### 4.4 HTTP/WebSocket e servindo as páginas

- WS `/live`: ao conectar, o cliente recebe `status`, `snapshot` (navios), `aircraft`,
  `parkWaits`, `stmStatus`, `traffic`, `buses` — depois só mudanças. Heartbeat 30 s.
- `/` e `/v2` → `diorama-v2.html` envolto em documento completo com
  `window.AIS_LIVE_URL=ws(s)://host/live`; `/viau/` → fragmento do Viau envolto com
  `window.VIAU_API=""` (mesma origem). `public/diorama.html`/`three.min.js` da V1 não
  são mais servidos.
- Estáticos de `public/` com guarda anti-traversal (403 fora da pasta), MIME fixo,
  HTML `no-cache`, demais `max-age=3600`. JSON sai com `CORS: *` e `no-store` (local).
- Validação fatal no boot: `AIS_BBOX`/`ADSB_CENTER` malformados → `exit(1)`.

## 5. Módulos do backend — `lib/`

Convenções: cada módulo exporta `createX(env, …)` chamado no boot; `status()` de cada um
é embutido no payload agregado `status` (WS) e no `/api/health`. Quase nenhum emite WS
direto — avisam o `server.js` por callback, ou são só-REST sob demanda. Booleanos aceitam
`1|true|yes|sim`.

| Módulo | Fontes | Ritmo / cache | Persiste | Como chega ao navegador |
|---|---|---|---|---|
| `city.js` — trânsito, ônibus, estado STM | TomTom Orbis v2 (fallback v4) / HERE v7 / GeoJSON próprio; STM GTFS-RT protobuf (decodificado à mão); STM i3 `etatservice` | Trânsito: mín. `TRAFFIC_POLL_S` (120 s) **ritmado pela cota** (reparte os tiles restantes do mês); ônibus 20 s; estado STM 60 s. Só consulta com alguém olhando (`touch()`/clientes WS <10 min), senão `idle` | `data/tomtom-usage.json` (contador mensal) | WS `traffic`/`buses`/`stmStatus` + REST |
| `gtfs.js` — horário do dia | Zips GTFS: STM, exo (trens + 11 cidades), STL, RTL (configurável via `GTFS_FEEDS/EXTRA`) | Sob demanda por dia; zip rebaixado após `GTFS_MAX_AGE_D` (7 d); 1 construção/dia por vez | `data/gtfs/{id}.zip` (~88 MB) + `dia-AAAAMMDD.json.gz` compactado | REST `/api/schedule` (gzip) ou arquivo no build |
| `cameras.js` | Québec 511/MTMD WFS (`ms:infos_cameras`); lista da Ville **desligada por padrão** (`CAM_VDM_URL` vazio) | **Sem timer**: lazy — lista recarrega após `CAM_LIST_H` (12 h); imagem cache 30 s, máx. 6 buscas simultâneas, 400 entradas, valida magic bytes, só URL do próprio catálogo | Nada (memória) | REST `/api/cameras`, `/api/camera-image` |
| `roadworks.js` | Ville CIFS (`export-cifs?type=json`) + Québec 511 WFS (3 camadas: eventos, canteiros, condições) | Lazy: reusa por `ROADWORK_POLL_S` (300 s); erro → retry 120 s | Nada (memória) | REST `/api/roadworks` (+ reuso interno em incidentes/impacto) |
| `park.js` — La Ronde | ThemeParks.wiki (`…/entity/{id}/live`) → reserva Queue-Times (parque 48) | `PARK_POLL_S` 300 s, só com audiência; backoff até 30 min. Fonte vazia = parque fechado (`closed`, sem erro) | Nada | WS `parkWaits` (só quando os tempos mudam) + REST |
| `impact.js` | Injetados: tráfego (`city`), clima (`weatherNow`), obras (lista em memória do `roadworks`) | Grava a cada `IMPACT_LOG_S` (300 s) se há leitura de trânsito nova (<12 min, ≥20 trechos); `summary()` cache 120 s | `data/historico/AAAA-MM.jsonl` (append) | REST `/api/impact` |
| `river.js` | IWLS/DFO Canadá (sem chave), estação `RIVER_STATION` (15520 = Montréal, Jetée nº 1) | Sob demanda: cache 10 min; últimas 3 h (5 min) + média 30 dias (horária) | Nada | REST `/api/river` |
| `atc.js` — rádio YUL | LiveATC: descoberta via `.pls` oficial; se não vier playlist, sonda o stream (`d.liveatc.net/{mount}`) | Descoberta no boot e preguiçosa (TTL 7 dias); vazia → retenta em 15 min | `data/liveatc.json` | REST `/api/atc/feeds`, `/api/atc/stream/<mount>` (MP3) |

Detalhes que importam:

- **Trânsito (`city.js`)**: zoom 12 → 13 automático se o 12 não trouxer avenidas
  (<30 trechos urbanos); ETag por tile; se a chave não tiver o produto Orbis (403/404),
  cai sozinho para a Traffic API v4 **uma vez** e não tenta o Orbis de novo; cota
  esgotada → espera até o dia 1º. Decodificador MVT/protobuf manual; HERE converte
  m/s→km/h; GeoJSON próprio aceita `speed/freeFlow` ou `jamFactor` 0–10.
- **GTFS (`gtfs.js`)**: leitor ZIP próprio em streaming (com ZIP64), CSV linha a linha,
  `calendar+calendar_dates` do dia, shapes simplificados (Douglas-Peucker ~12 m),
  paradas projetadas no traçado (fração ×1000), padrões deduplicados → resumo de poucas
  centenas de KB: `{date, classes, shapes, shapeLen, patterns, trips, feeds}`.
  Classes: `metro, stmnight, stm, exotrain, exobus, stl, rtl, rem`.
- **Impacto (`impact.js`)**: condição pelo código WMO (56/57/66/67 → verglas; neve;
  chuva; neblina 45/48; senão seco) e razão velocidade atual/fluxo-livre, inclusive nos
  trechos a ≤~70 m de obra. Comparação: mesma faixa ±1 h e mesmo tipo de dia, até
  `IMPACT_DAYS` (120) dias; mínimo 6 amostras (faixa) ou 12 (6h–22h) — antes disso o
  painel diz "sem amostras ainda". **Pegadinha:** a medição de obras lê a lista em
  memória do `roadworks`, que só carrega após um `/api/roadworks` ou `/api/incidents`.
- **ATC (`atc.js`)**: o relay só atende endereço **local/privado** (loopback/RFC1918/
  link-local), máx. `ATC_MAX_LISTENERS` (3) simultâneos, mount validado e restrito aos
  descobertos, nada é gravado — exigência dos termos da LiveATC (uso pessoal; proibido
  retransmitir). `ATC_RELAY=off` desliga tudo.

## 6. Worker Cloudflare + Firebase (produção)

### 6.1 Divisão de papéis

- **Firebase Hosting** (projeto `montreal-live`, plano grátis) serve só arquivos
  estáticos de `hosting/public/` (`firebase.json`), com `no-cache` para html/js/css.
- **Worker** `montreal-live-api` (`worker/src/index.js`, 1086 linhas, arquivo único com
  parsers reimplementados inline) é só a **API de dados**. Ele **não** serve páginas e
  **não** tem WebSocket para o navegador — o único WS é o de **saída** para o AIS.
- As páginas recebem a URL da API injetada no HTML: `window.LIVE_API` (diorama) e
  `window.VIAU_API` (Viau); o `horario.json.gz` vai como `window.SCHEDULE_URL`.

### 6.2 Durable Objects

Singleton lógico `Hub` = `env.HUB.idFromName('montreal-7')` (se mudar código de estado,
**trocar esse nome** antes do deploy — senão o objeto antigo continua com o código antigo
e a rota nova responde "não encontrado"):

- **AIS sob demanda:** conecta no Open Waters só quando alguém pede navios; `alarm()`
  de 1 min grava sujos no **SQLite** (`vessels(mmsi, data, seen)`, apaga >3 dias) e
  **desliga a conexão 15 min após o último pedido**; silêncio >10 min → fecha.
- **Caches por fonte** em memória via `cached(chave, ttl, fn)`: deduplica promise em
  andamento, serve o último dado bom em caso de erro, erro sem histórico → 502. É esse
  cache compartilhado (não CDN) que faz 1 consulta alimentar todos os visitantes.
- Contador mensal de tiles TomTom da cidade em storage do DO (`ttUse`), contra
  `TOMTOM_CITY_BUDGET` (padrão 100.000).

`Stats` (`idFromName('visitas')`, separado para não reiniciar o AIS), SQLite:

- `hits`: uma linha por abertura (geo de `req.cf` — país/cidade/lat-lon aprox., rede;
  **sem IP**; `vid` aleatório no navegador p/ contar pessoas; evento `end` atualiza
  duração, clamp 0–6 h; limpeza probabilística de >400 dias).
- `msgs`: mensagens do balão de conversa do app (hamper/isca anti-spam `hp`; 2–2000
  caracteres; rate-limit 5 msgs/10 min/IP em memória do Worker).

### 6.3 Segurança/limites do Worker

- **CORS por allowlist exata** (`ALLOWED_ORIGINS` no `wrangler.toml`:
  `montreal-live.web.app`, `montreal-live.firebaseapp.com`, `http://localhost:8080`).
  Preflight respondido antes das rotas; origem fora → 403. Única exceção:
  `/api/health` (monitoramento). Localmente o `server.js` usa `CORS: *` — a
  rigidez é só do publicado.
- Segredos via `wrangler secret put`: `TOMTOM_API_KEY`, `STM_API_KEY`,
  `OPENSKY_CLIENT_ID/SECRET`, `ADMIN_KEY` (valor no `.env` local; usada só pelo
  `/painel/`). Sem chave: trânsito/ônibus/STM retornam `state:"sem-chave"` com listas
  vazias; `ADMIN_KEY` ausente → rotas admin 401. URLs com chave nunca entram em
  mensagens de erro (embora vazem nos logs, evite logar a URL completa).
- Rotas admin (`/api/stats`, `/api/messages`) exigem `Authorization: Bearer ADMIN_KEY`.
  Bodies limitados (hit 2000 chars, mensagem 6000 → 413).

### 6.4 O que o Worker NÃO tem (vs. servidor local)

`/live` (WS), `/api/schedule` (substituído pelo `horario.json.gz` do build),
`/api/impact`, `/api/atc/*` (rádio — termos LiveATC) e os estáticos. Em compensação tem
exclusivos: `/api/city-traffic` (tiles da cidade p/ o diorama publicado), `/api/hit`,
`/api/message(s)`, `/api/stats`. URLs/centros são fixos no código (ADS-B:
adsb.lol+adsb.fi+OpenSky, sem airplanes.live; AIS sempre Open Waters) — quase nada é
configurável além de origens, bbox/TTL do AIS, chaves e o orçamento TomTom.

## 7. Frontend — diorama da cidade (`public/diorama-v2.html`)

Monolito único de **10.527 linhas** (HTML+CSS+JS num fragmento; o servidor/hosting
envolve com o documento completo). Three **0.187** via import map de CDN
(`three.webgpu.js`/`three.tsl.js`), `WebGPURenderer` com fallback para WebGL 2
(`?webgl` força), materiais em nós/TSL. Como o motor novo desenha `THREE.Points` com
1 px, há uma classe `PointsCompat` que transforma cada ponto em sprite instanciado
(usada por faróis, LEDs de câmeras, neve, replay GTFS etc.). Janela de inspeção:
`window.diorama = {scene, camera, controls, renderer, flyTo, …}`.

### 7.1 Projeção geográfica e escala

`ll(lat,lon)`: origem `45.53,-73.555`, km por grau corrigido por `cos(lat)`, **rotação de
−10,5°** (o eixo x acompanha o rio São Lourenço), escala **13,8 unidades/km**, translação.
Placa de 192×130 unidades ≈ 13,9×9,4 km; vertical exagerada (`VS=0,06` un/m, ~2,5× a
horizontal — a cruz do Mont Royal fica na altura das torres). `geoToScene(lat,lon)` é a
projeção de **todos** os dados vivos: marca `outside` fora da placa e, se o ponto cair em
terra, puxa para a água mais próxima. A inversa `toLL` e rumos `bearingToYaw` completam.

Os dados geográficos (margens do rio/ilhas, marcos, torres nomeadas, rede viária
codificada `ROADNET_DATA`, cemitérios, metrô OSM, geometria completa do YUL) estão
**embutidos como JSON inline** no próprio HTML — foram gerados de OSM/coordenadas
públicas e editados à mão sobre o arquivo.

### 7.2 A cidade construída

Terreno com máscara terra/água rasterizada, relevo (`heightAt`), textura de solo, água
em TSL com ondas/espuma e impactos de chuva, neve em TSL, laterais/base de madeira.
Sobre isso, por blocos comentados: Mont Royal (três cumes, Croix, Lac aux Castors,
Escadaria Peel, cemitérios com ~15 mil + ~22 mil túmulos ilustrativos), Oratoire
Saint-Joseph, Vieux-Montréal/Vieux-Port (Grande Roue 60 m/42 gôndolas, Tour de l'Horloge,
Grand Quai…), centro (torres reais nas posições reais + genéricas), bairros com
arquitetura por estilo (plex do Plateau com escadas externas, pedra do Vieux-Montréal,
mansões do Golden Square Mile… — uma malha única com atlas de fachadas, janelas acendem à
noite), Parque Olímpico ampliado 1,7× (estádio com 38 consoles, Torre inclinada, Biodôme,
Planetário; Jardim Botânico incluso), Pont Jacques-Cartier em detalhe (vão 334 m, 47 m
livres), Île Sainte-Hélène (Biosphère, Forte, Tour de Lévis) e Île Notre-Dame (Circuito
Gilles-Villeneuve), ruas reais do OSM com calçadas/faixas/viadutos, igrejas com flechas,
e o **Porto** (Viau e Maisonneuve em azul, Racine, Cast, terminal de grãos).

**Terminal Viau real dentro da cidade (`mountViau`)**: a v2 importa os módulos da
maquete do Viau (`layout, containers, base, buildings, props, ship, cranes, vehicles,
sim/yard, sim/ops, sim/shipsim, sky, materials, util`) e monta o terminal no cais,
respeitando o rumo real (30°) e a escala da cidade (guindastes esticados em Y×2,9 porque
o vertical da cidade é exagerado). Navio AIS real atracado no Viau é desenhado **sobre**
o navio da maquete (e o navio simplificado da cidade some). Atualiza a cada quadro via
`VIAU_LIVE.update(dt)` alimentado pelo mesmo feed `/live`|`LIVE_API`.

### 7.3 Subsistemas do diorama

| Subsistema | Como funciona |
|---|---|
| **Navios** | Posição direta do AIS, casco orientado por rumo/dimensões; situação calculada: Chegando (destino MONTREAL/MTR/MTL), Saindo, Em trânsito, Atracado, Fundeado, Fora do mapa. Parado a <1,5 km de terminal → encosta no cais |
| **Aviões + aeroportos** | Desenhados na altitude real comprimida perto do solo (caber em pistas/portões); seguem rumo/velocidade entre polls (dead-reckoning), rastro e luzes. Situação: Chegando/Saindo/Sobrevoo/No solo. Painel YUL com filtros Chegando/Em movimento/Parados/Decolando. YUL é segunda base na posição real; avião real fora do pavimento é encostado na pista/táxi mais próxima (≤160 m) |
| **Trânsito (carros)** | Não há posição real de carro: usa-se **velocidade por trecho** (TomTom). Cada avenida é amostrada a cada ~60 m nos 2 sentidos ligando ao trecho real no mesmo sentido (mão única respeitada). Carros seguem modelo **IDM** (aceleração/frenagem suaves, distância ∝ velocidade, fila se forma no trecho lento; luz de freio). Sem dado: velocidade típica da via × modelo de pico (8h centro / 17h bairros). Camada Trânsito pinta verde→vinho. Obras interagem: via fechada = parede de carros, faixa fechada ≈35% da velocidade |
| **Ônibus STM** | GPS GTFS-RT encaixado na rua mais próxima; aba Ônibus com linha/velocidade/lotação |
| **Metrô / subsolo** | 4 linhas, 45 estações em túneis no traçado OSM, plataforma na profundidade real (4,3 m…29,6 m; Berri-UQAM 3 níveis). Botão Subsolo apaga a superfície (XRAY); tocar numa estação faz o corte detalhado (plataforma, mezanino, catracas, escadas rolantes). Trens no headway oficial por hora; linha interrompida (estado STM real) para os trens |
| **La Ronde** | Parque sobre vista de satélite: brinquedos nas posições do app, montanhas-russas animadas, visitantes em fila, estacionamento que enche com a lotação. Rótulos com tempo de espera real (verde ≤10, laranja ≤30, vermelho acima) ou estimado quando fechado |
| **Câmeras** | Postes 3D com LED vermelho e cone de visão; cartão com imagem atual (30 s), vistas por direção quando há, link da fonte. Precisa de servidor/Worker (proxy de imagem) |
| **Obras/alertas** | Barreiras/cones/placas no trecho real; selo **⚠ N obras** deixa prédios translúcidos e lista por gravidade. Toque leva ao cartão com fonte Ville |
| **Clima, sol, estações** | Sol pela fórmula NOAA simplificada p/ Montreal (erro ~1 min) com horário de verão; clima Open-Meteo ao vivo (10 min) ou média climática do mês; simulação manual em *Clima e hora* (incl. verglas). Folhagem por árvore conforme a estação (brotam abr–mai, corem set–out, caem out–nov; pinheiros ~12% sempre verdes), folhas levadas pelo vento real, rajadas >25 km/h aceleram a queda |
| **Transporte em movimento (replay GTFS)** | Toca o **horário planejado** do dia (não é GPS): cada ponto com rastro é uma viagem STM/exo/STL/RTL/REM; painel com total/contagem por rede, linha do tempo 0–24h reusando a hora do mapa (sol acompanha), velocidade 2 min/1 min/30 s por dia |
| **God's Eye ("Modo deus")** | Sensores (teclas 1–6: Normal/CRT/NVG/FLIR/Ironbow/Noir), HUD (H), detecção com caixas de identificação (D), cabine dentro do avião (C/N/Esc). ⚠ Na v2 os **shaders de sensor estão desligados de propósito** (`if (true) { … return }`, "etapa 2") — HUD/detecção/cabine continuam funcionando |
| **Rádio YUL (ATC)** | Só servidor local (Worker não tem): tocar num avião sintoniza a frequência da fase (Solo/Torre/Aproximação/Saída); onda + selo TRANSMISSÃO enquanto alguém fala. É o canal inteiro — o sistema não sabe qual avião está falando |
| **Modo apresentação** | Tela-limpa girando devagar com relógio/número-destaque; com GTFS, o dia toca sozinho em 2 min. `#explorar` pula. ⚠ **Não há gravação de vídeo no diorama v2** (sem `MediaRecorder`/`captureStream`) — o README antigo descreve a V1 |
| **Idioma** | ⚠ A UI atual abre em **francês** (botões FR/EN; escolha em `localStorage.lang`). O seletor PT·FR·EN do README era da V1 — o texto-fonte continua em português no código (`tr3`), mas PT não é oferecido na v2 |

### 7.4 Como o diorama consome dados (três modos em `connectLive()`)

1. **Local** (`AIS_LIVE_URL`): WebSocket `/live` — `status/snapshot/update/remove/
   aircraft/traffic/buses/stmStatus/parkWaits`; reconexão backoff 2→30 s.
2. **Publicado** (`LIVE_API`): polling REST nos mesmos formatos — vessels 20 s,
   aircraft 8 s, city-traffic 3 min, buses 20 s, stm-status 60 s, la-ronde 5 min;
   câmeras/rodworks/schedule sob demanda.
3. **Simulado**: sem nenhum dos dois, dados de exemplo (e o painel *Fontes ao vivo*
   mostra a idade de cada feed — ais/aviões/trânsito/ônibus/STM/La Ronde/clima/obras/
   câmeras/GTFS — para saber o que está real, atrasado ou simulado).

API pública injetável (p/ integrar outro app): `window.ingestAis(v)`,
`window.ingestTraffic([...])`, `window.ingestBuses([...])`, `window.geoToScene(lat,lon)`.

### 7.5 Viau dentro do diorama × GLB antigo

`public/modelos/viau-terminal.glb` (14 MB) é uma exportação antiga: na v2 o bloco que o
carregava começa com `return;` (morto, e a v2 nem importa `GLTFLoader`); nem `hosting/`
nem `site/` incluem a pasta `modelos/`. O terminal atual é a maquete real via
`mountViau()`. O GLB pode ser apagado ou arquivado fora do `public/` sem efeito no site.

## 8. Frontend — maquete do Terminal Viau (`public/viau/`)

Maquete separada e clicável do cais Viau (trecho de 464 m), mesmo motor (three 0.187
WebGPU/TSL, pós cinematográfico MSAA+bloom+vinheta nos níveis alto/máximo, 4 níveis de
qualidade que descem sozinhos; falha de GPU nos primeiros 15 s → grava
`sessionStorage.viau-webgl=1` e recarrega em WebGL 2). Tudo é **gerado por código**
(nada de modelo 3D baixado). Serve em `/viau/` (local e publicado) e é a **fonte visual**
que o diorama importa.

Lugares clicáveis (pinos ou clique na maquete; setas navegam, Esc volta): **Navio,
Guindastes, Pátio, Portaria, Ferrovia, Sobre** — cada um com botão de ação (seguir um
contêiner do spreader à pilha, cabine do guindaste STS, ocupação por bloco, seguir
carreta, acompanhar o trem) e passeio automático de ~11 s/lugar.

### 8.1 Módulos

| Arquivo | Responsabilidade |
|---|---|
| `src/layout.js` | Planta em metros: berço `VIAU_BERTH`, rumo do cais 30°, `toLocal(lat,lon)`, blocos/baias/trilhos/portaria |
| `src/main.js` | Boot com progresso; monta base→contêineres→prédios→navio→guindastes→pátio→trem→atmosfera; qualidade; expõe `window.diorama`. Modo `?capture`: quadro só avança quando o gravador externo pede (intro) |
| `src/live.js` | Polling REST ao vivo (tabela abaixo) |
| `src/sim/shipsim.js` | **Simulação local (padrão)**: dia acelerado (1 h = 25 s), 2 escalas/dia (05h, 17h), navio de demonstração sem nome, fases arrive/discharge/load/depart |
| `src/sim/ops.js` | Operação como geradores: navio→STS→trator→RTG→pilha (e inverso), fila de carretas na portaria (05h–22h seg–sex), trem; fator de tráfego `ops.trafficF` |
| `src/sim/yard.js` | Ocupação dos blocos (baias×fileiras×níveis), começa a 60% |
| `src/world/ship.js` | Porta-contêineres por medidas/livery (nome AIS → companhia), cabos, manobras arrive/depart, corte na borda da base |
| `src/world/cranes.js` / `vehicles.js` / `base.js` / `buildings.js` / `props.js` / `boats.js` / `aircraft.js` / `sky.js` / `herogull.js` / `alerts.js` / `containers.js` | STS Liebherr + RTGs; tratores/carretas/trem/carroços `Traffic` da Notre-Dame; chão pintado em canvas 4,4 px/m + rio em corte + base de madeira; stack de objetos instanciados; embarcações AIS no rio; aviões ADS-B até ~7 km; nuvens/gaivotas; gaivota hero da intro; incidentes 3D (acidente/obra/fechamento) |
| `src/atmosphere.js` | Sol real de Montreal (fuso America/Toronto), presets de céu/luz/água, chuva/neve/neblina, poças de luz |
| `src/{content,ui,intro,rig,camera,audio,sfx,textmorph,wire,quality,chat,visits,util}.js` | Textos FR/EN (`tr(pt,fr,en)` ignora PT); pins/painéis/barra; intro cinematográfica ~15 s com narração gravada e navios reais do AIS no loader; câmera OrbitControls/seguir; **câmera real do cais** (CCCG Longueuil/Île Charron, imagem melhorada em canvas, zoom/pan); ambiente WebAudio; "MONTRÉAL LIVE" em traços de luz; 4 níveis auto; balão→`/api/message`; beacon→`/api/hit`; RNG/Kit/texturas |
| `painel/` | Painel administrativo (sem link no app): Leaflet+tiles OSM escurecidos, login `ADMIN_KEY` em `localStorage`, lê `/api/stats` e `/api/messages` do **Worker (URL hardcoded)**; marca o próprio navegador como dono p/ excluir as visitas. Publicado em `/painel/` e `/viau/painel/` |
| `voice/{fr,en}/` | Narração Kokoro (Apache 2.0) pré-gravada: 167 `.m4a`/idioma (`l*` fixas, `s0–s80` "N navires…", `t-40…t40` "Il fait N degrés…") + `texts.json`. Sem áudio, ficam as legendas |
| `media/intro-mobile.*` | Abertura em vídeo vertical p/ celular (troca a intro 3D em telas coarse <820 px) |

Idioma do Viau: **só FR/EN** (padrão FR; EN se o navegador começar com `en`).
Estudo independente, sem ligação com nenhuma empresa.

### 8.2 Ao vivo × simulado (`window.VIAU_API`)

Base = `(window.VIAU_API||'')` — vazio é mesma origem (local); no publicado, a URL do
Worker. **O padrão é simulado** (`shipsim` rodando, sol na hora simulada, tempo limpo
forçado) até ligar **ao vivo** (`?live`/`?ao-vivo`, botão *En direct* ou
`localStorage.viau-ship-mode=live`): para a simulação, o cais **abre vazio** e só ganha
navio se o AIS mostrar um atracado com nome a <160 m do berço (`sog<1,5`, >90 m); quando
sai, `depart()`; navio que só passa vai para `Boats`.

`live.js` (polling, `cache:'no-store'`):

| Endpoint | Ritmo | Uso |
|---|---|---|
| `/api/weather` | 10 min | Clima. Fallback: Open-Meteo direto; falhando, desliga os demais polls |
| `/api/vessels` | 60 s (15 s c/ navio passando) | Navio atracado/passando (`passingShips`: 0,5–30 nós na faixa) |
| `/api/traffic` | 2 min | Razão vel./fluxo-livre a <1,3 km da portaria → `trafficF` |
| `/api/incidents` | 3 min | Alertas a <2,2 km → `Alerts` 3D + zonas que seguram o tráfego |
| `/api/river` | 10 min | Nível IWLS; `delta` clamp ±2,5 m aplicado a rio/navio/barcos |
| `/api/aircraft` | 10 s | Aviões sobre o terminal (dead-reckoning) |

Extras: `/api/dock-camera-video?cam=` (modal da câmera real), `/api/hit`, `/api/message`.

## 9. Fluxos de dados ponta a ponta

**Navios:** Open Waters/aisstream → (servidor local mantém `Map<MMSI>` + `vessels.json`;
Worker mantém SQLite do Hub e só conecta enquanto há pedidos) → WS `snapshot/update/
remove` (local) ou `GET /api/vessels` (publicado) → `geoToScene` (com correção p/ água)
→ casco orientado por COG/dimensões; no Viau, atracado <160 m do berço troca o navio
simulado pelo real.

**Aviões:** N fontes HTTP em paralelo → fusão por ICAO (posição mais recente vence) →
TTL por estado (ar/taxiando/still no solo) → WS `aircraft` ou poll 8 s → dead-reckoning
no navegador, classificação por rumo/razão vertical/distância a YUL/YHU
(Chegando/Saindo/Sobrevoo/No solo) → painel do aeroporto e, no local, sintonia do rádio
pela fase.

**Trânsito/ônibus:** TomTom tiles/HERE/GeoJSON → segmentos normalizados
`{fc,sp,ff,jf,cl,pts}` (km/h) ritmados pela cota mensal e só com audiência; STM
GTFS-RT protobuf decodificado à mão + estado i3 → WS/poll → carros IDM obedecem à
velocidade medida do trecho (filas se formam onde o dado diz), ônibus GPS encaixados na
via mais próxima, trens param/atrasam se a linha está interrompida/lenta.

**Horário planejado (GTFS):** zips das redes → `lib/gtfs` monta o resumo do dia
(`dia-*.json.gz`) → local: `GET /api/schedule` gzip sob demanda; publicado:
`horario.json.gz` gerado **no build** → replay no mapa (viagens previstas, não GPS).

**Câmeras/obras:** catálogos lazy (Québec 511/MTMD) e feeds CIFS/511/TomTom →
servidor/Worker filtra pela área e valida (magic bytes, URLs só do catálogo, allowlist
no proxy) → REST sob demanda → postes/cones 3D + cartões; obras retroalimentam a
velocidade dos carros e a camada de alertas.

**Clima/rio:** Open-Meteo (cache 5 min) e IWLS (cache 10 min) → REST → sol/luz/água/
neve/folhas no diorama, nível do rio e clima na maquete do Viau; o histórico dessa
relação é gravado pelo `impact.js` (só local).

## 10. Endpoints REST

### 10.1 Servidor local (`server.js`, porta 8080)

| Rota | Retorno |
|---|---|
| `GET /api/vessels` | `{…status, updatedAt, vessels:[{mmsi,name,callsign,imo,type,category,typeText,cls,lat,lon,sog,cog,heading,navStatus,navStatusText,length,width,draught,destination,eta,posAt,dimA..D}]}` |
| `GET /api/aircraft` | `{…adsb, updatedAt, aircraft:[{hex,callsign,reg,type,desc,category,lat,lon,alt,ground,gs,track,vrate,squawk,emergency,seen,src}]}` |
| `GET /api/health` | 200/503 + clientes WS e `messagesTotal` |
| `GET /api/traffic` | `{…traffic, segments:[{fc,sp,ff,jf,cl,pts}]}` (+ `quota` TomTom) |
| `GET /api/buses` | `{…buses, buses:[{id,route,lat,lon,brg,spd(m/s),ts,occ}]}` |
| `GET /api/stm-status` | `{…stm, metro:[{line,name,color,state,text}], busAlerts:[…]}` |
| `GET /api/la-ronde` | `{state,source,at,rides:[{name,status,wait,updated}]}` |
| `GET /api/weather` | Open-Meteo atual |
| `GET /api/river` | `{level,mean30,delta,trend,at,station}` |
| `GET /api/cameras` | `{state,sources,cameras:[{id,src,name,lat,lon,dir,dirText,road,views,page,stream?}]}` |
| `GET /api/camera-image?id=&v=` | Imagem (cache 15 s, `X-Captured-At`) ou JSON de erro |
| `GET /api/roadworks` | `{state,error,at,total,source,events:[{id,kind,type,street,desc,dir,lanes,start,end,updated,url,pts}]}` |
| `GET /api/incidents` | TomTom+Ville na caixa do Viau: `{state,at,sources,errors,incidents:[…]}` |
| `GET /api/impact` | `{recording,samples,days,now,slot,daytime,factors,roadworks}` |
| `GET /api/schedule?date=AAAAMMDD` | GTFS do dia em gzip (`max-age=600`); sem data = hoje em Montreal |
| `GET /api/dock-camera[-video]?cam=` | JPG/MP4 CCCG (`Longueuil`/`IleCharron`) |
| `GET /api/atc/feeds` · `/api/atc/stream/<mount>` | Canais LiveATC / áudio MP3 (só rede local) |
| `GET /live` (WS) | Ver §11 |

### 10.2 Worker publicado (20 rotas + OPTIONS)

GET de dados (16, via Hub): `/api/vessels`, `/api/weather`, `/api/river`,
`/api/traffic` (3 pontos na Notre-Dame p/ o Viau), **`/api/city-traffic`** (tiles da
cidade p/ o diorama), `/api/buses`, `/api/stm-status`, `/api/roadworks` (Ville+TomTom+511),
`/api/cameras` (só Québec 511), `/api/camera-image`, `/api/la-ronde`, `/api/incidents`,
`/api/aircraft` (adsb.lol/adsb.fi/OpenSky; sem fonte → lista residual `state:"sem-fonte"`),
`/api/dock-camera`, `/api/dock-camera-video`, `/api/health` (sempre 200, sem allowlist).

Fora do Hub: `POST /api/hit`, `POST /api/message`, `/api/messages` e `/api/stats`
(Bearer `ADMIN_KEY` → Stats). TTLs típicos no Hub: vessels (vivo), weather 5 min,
river 10 min, traffic 2 min, city-traffic 3 min, buses 20 s, stm-status 60 s,
roadworks 5 min, cameras 12 h, la-ronde 5 min, incidents 4 min, aircraft 8 s,
dock-camera 5 min.

## 11. Mensagens WebSocket (`/live`)

| Tipo | Quando | Conteúdo |
|---|---|---|
| `status` | Conexão e mudanças de estado/erro | `{upstream,lastMessageAt,error,vessels,bbox,adsb{…},traffic{…},buses{…},stm{…},park{…},cameras{…},roadworks{…},schedule{…},impact{…}}` |
| `snapshot` | Só na conexão | `{vessels, at}` |
| `update` | Lote de 1 s | `{vessels:[alterados], at}` |
| `remove` | TTL de navio | `{mmsi:[…]}` |
| `aircraft` | Cada publicação ADS-B | `{aircraft, at, sent}` |
| `traffic` / `buses` / `stmStatus` | Cada poll bem-sucedido | Segmentos / ônibus / estado STM |
| `parkWaits` | Só se os tempos mudarem | `{state,source,at,rides}` |

Rio, clima, câmeras (catálogo), obras, incidentes, impacto, GTFS e áudio ATC **não**
têm push — são REST sob demanda.

## 12. Variáveis de ambiente

Fonte autoral: `.env.example` (copiar p/ `.env`; no Worker, `wrangler secret put`).
Nenhuma é obrigatória — camada sem chave roda simulada. Booleanos: `1|true|yes|sim`.

### 12.1 Principais (ativas no `.env.example`)

| Variável | Padrão | Efeito |
|---|---|---|
| `AIS_PROVIDER` | `openwaters` | `openwaters` (sem chave) · `aisstream` (requer chave; encerra 31/12/2026) · `off` |
| `AISSTREAM_API_KEY` | — | Só p/ `aisstream` |
| `AIS_USER_AGENT` | `terminal-viau-diorama/1.0 (local)` | Identificação exigida pela Open Waters |
| `PORT` | `8080` | Porta HTTP/WS |
| `AIS_BBOX` | `45.44,-73.66,45.70,-73.40` | Área AIS (inválida → erro fatal no boot) |
| `AIS_TTL_MIN` | `30` | Min sem posição até remover o navio |
| `ADSB_CENTER` / `ADSB_RADIUS_NM` / `ADSB_POLL_S` | `45.49,-73.64` / `25` / `6` | Centro, raio (nm, máx. 250) e intervalo (mín. 2 s) |
| `ADSB_DISABLED` | `0` | `1` desliga os aviões |
| `TOMTOM_API_KEY` | — | Trânsito real; sem ela, modelo de pico simulado |
| `TOMTOM_MONTHLY_BUDGET` | `150000` | Teto de tiles/mês; o intervalo se ajusta sozinho |
| `TRAFFIC_POLL_S` | `120` | Intervalo mínimo de trânsito (mín. 30 s) |
| `STM_API_KEY` | — | Ônibus GTFS-RT + estado do metrô (sem ela, exemplos) |
| `BUS_POLL_S` | `20` | Intervalo dos ônibus (mín. 10 s) |
| `RIVER_STATION` | `15520` | Estação IWLS (Montréal, Jetée nº 1) |

### 12.2 Opcionais/comentadas no exemplo (comportamento = código)

`ADSB_URL` (templates `{lat}{lon}{r}` separados por vírgula), `ADSB_USER_AGENT`,
`ADSB_AIR_TTL_S=60`, `ADSB_GROUND_TTL_MIN=20`,
`OPENSKY_CLIENT_ID/SECRET` + `OPENSKY_POLL_S=30`, `TOMTOM_ZOOM` (auto 12→13),
`TRAFFIC_ALWAYS` (consultar sem ninguém olhando), `TRAFFIC_PROVIDER=auto|tomtom|here|geojson`
+ `HERE_API_KEY`/`TRAFFIC_URL`, `STM_GTFSRT_URL`, `STM_API_HEADER` ⚠ (exemplo diz
`apiKey`, **o código usa `apikey`** — vale o código), `PARK_POLL_S=300`/`PARK_DISABLED`,
`CAM_DISABLED`/`CAM_MTMD_URL`/`CAM_VDM_URL` (vazio desliga a fonte Ville)/
`CAM_LIST_H=12`/`CAM_IMG_S=30`, `ROADWORK_DISABLED`/`ROADWORK_URL`/`ROADWORK_POLL_S=300`/
`ROADWORK_BBOX`, `GTFS_DISABLED`/`GTFS_FEEDS`/`GTFS_EXTRA=id|classe|url`/`GTFS_MAX_AGE_D=7`,
`IMPACT_DISABLED`/`IMPACT_LOG_S=300`/`IMPACT_ALWAYS`, `ATC_AIRPORTS=CYUL,CYHU`/
`ATC_RELAY=local|off`.

### 12.3 Só no código (não estão no `.env.example`)

`AIS_UPSTREAM_URL`, `OPENSKY_DISABLED/TOKEN_URL/URL`, `WEATHER_URL`, `TRAFFIC_BBOX`,
`TRAFFIC_DISABLED`, `STM_STATUS_URL/POLL_S/DISABLED`, `CAM_BBOX`, `Q511_DISABLED`,
`PARK_THEMEPARKS_URL/_ID`, `PARK_QUEUETIMES_URL/_ID`, `GTFS_DIR`, `IMPACT_DAYS=120`,
`ATC_MAX_LISTENERS=3`, `ATC_PLS_URL`, `ATC_CACHE_FILE`, `TOMTOM_USAGE_FILE`.
Úteis sobretudo p/ testes com mocks (§14).

### 12.4 Worker

`[vars]` públicas: `ALLOWED_ORIGINS`, `AIS_BBOX`, `AIS_TTL_MIN`. Secrets:
`TOMTOM_API_KEY`, `STM_API_KEY`, `OPENSKY_CLIENT_ID/SECRET`, `ADMIN_KEY`.
Opcional: `TOMTOM_CITY_BUDGET` (padrão 100.000). Dev local do Worker:
`worker/.dev.vars` (gitignored; mesmo formato de env).

> Observação: o `.env` local atual também contém `CESIUM_ION_TOKEN`,
> `STM_CLIENT_ID` e `STM_CLIENT_SECRET`, **não referenciados** por
> `server.js`/`lib/`/`worker/`/`tools/` — são restos de outra configuração e podem ser
> removidos (guarde-os só se outra ferramenta externa os usar).

## 13. Persistência (`data/`)

Gitignored (`data/` no `.gitignore` raiz). Apagar a pasta só perde caches/histórico —
o servidor rebaixa/reconstrói tudo.

| Arquivo/pasta | Quem escreve | Conteúdo |
|---|---|---|
| `data/vessels.json` | `server.js` (60 s + `SIGINT/SIGTERM`) | Navios completos (posições + estáticos) p/ sobreviver ao reinício |
| `data/tomtom-usage.json` | `city.js` (cada tile) | `{month:"AAAA-MM", used:N}` — base do ritmo da cota |
| `data/liveatc.json` | `atc.js` (cada descoberta) | Canais por aeroporto `{t, feeds:[{mount,url,title,role}]}` (TTL 7 d) |
| `data/gtfs/*.zip` | `gtfs.js` | Zips GTFS por rede (hoje ~88 MB; `stm.zip` ~66 MB) |
| `data/gtfs/dia-AAAAMMDD.json.gz` | `gtfs.js` | Resumo do dia p/ `/api/schedule` e p/ o build |
| `data/historico/AAAA-MM.jsonl` | `impact.js` (append) | Amostras clima×trânsito/obras do mês |

Sem disco (só memória): ADS-B, segmentos/lista de trânsito, ônibus, estado STM, lista e
imagens de câmeras, obras, filas do La Ronde, rio, clima, incidentes, câmera do cais.
No Worker, o equivalente é **SQLite dos Durable Objects** (navios no Hub; hits/mensagens
no Stats) + contador TomTom em storage do DO.

## 14. Como rodar, testar e publicar

### 14.1 Servidor local completo

```bash
cd porto-montreal-ais
npm install
cp .env.example .env        # opcional: sem nenhuma chave já roda (tudo simulado; ADS-B/clima/rio/filas são gratuitos sem chave)
npm start                   # http://localhost:8080  (diorama)  ·  http://localhost:8080/viau/ (maquete)
```

Docker (mesmo servidor): `docker build -t montreal-live . && docker run -p 8080:8080 --env-file .env montreal-live`
(`Dockerfile` usa `node:22-alpine`; qualquer Node ≥20.12 com WebSocket serve).

### 14.2 Offline, com mocks (`npm run dev`)

`tools/dev.js` faz fork dos três mocks + servidor, já com env fake injetado — sem
internet e sem chaves:

```bash
npm run dev   # mocks: AIS ws://localhost:9999 · ADS-B/OpenSky http://localhost:9998 · cidade http://localhost:9997
```

Os mocks exercitam só o servidor local (o Worker tem URLs fixas e não aponta para eles):
- `mock-aisstream.js` — protocolo aisstream antigo; 12 navios "TESTE" (atracados,
  entrando/saindo, rebocador em loop, veleiro classe B), canal fictício ×25 acelerado.
- `mock-adsb.js` — readsb-like (429 acima de 1 req/s) + OpenSky fake (`Bearer tok-teste`);
  voos `TST…` de `tools/yul-sim.json` (chegadas 24R, decolagem 24L, estacionados —
  ímpares `osOnly` só via OpenSky, p/ testar a fusão).
- `mock-city.js` — o mais amplo: tiles TomTom Orbis/v4 (com `MOCK_TT_NO_ORBIS` p/ forçar
  fallback e `/__count` p/ auditar tiles), HERE legado, ônibus `TST-…`, estado STM
  ciclando, La Ronde, câmeras MTMD/Ville + imagens PNG animadas, LiveATC (`.pls` + WAV
  com chiado), clima, obras CIFS (com evento já encerrado p/ testar o filtro) e um
  `gtfs-test.zip` gerado em memória. `npm run mock`, `mock:adsb`, `mock:city` sobem cada
  um separado.

### 14.3 Publicar (Firebase + Worker)

```bash
# 1) API (separado; uma vez, os segredos):
cd worker && npx wrangler secret put TOMTOM_API_KEY   # idem STM_API_KEY, OPENSKY_CLIENT_ID/SECRET, ADMIN_KEY
npx wrangler deploy

# 2) Site:
python3 tools/migrar-webgpu.py   # ⚠ hoje NÃO roda: falta public/diorama.html (ver §17) — pule esta etapa
node tools/build-hosting.js      # monta hosting/public/ (v2 na raiz + /viau/ + /painel/ + horario.json.gz)
npx firebase-tools deploy --only hosting
```

`build-hosting.js` apaga e recria `hosting/public/`, copia `public/viau/` inteiro
(injetando `window.VIAU_API`), copia o painel p/ `/painel/`, gera `horario.json.gz` do
dia (`node tools/build-hosting.js AAAAAMMDD` escolhe outro dia; falha não é fatal — lê
só `GTFS_*` do `.env`, **nenhuma chave vai para a pasta**) e envolve o
`diorama-v2.html` com `window.LIVE_API`/`SCHEDULE_URL`. URL da API pode ser trocada com
`VIAU_API=... node tools/build-hosting.js`.

Exportação estática antiga (V1, sem API ao vivo — hoje **obsoleta**):
`npm run exportar [-- AAAAMMDD]` → `site/` (só `index.html`+`horario.json.gz`).

### 14.4 Dados geográficos/auxiliares

```bash
npm run baixar-osm   # Overpass (sem chave): p/ cemiterio-e-metro.json (metrô+cemitérios) ou saint-constant
```

Alternativa em navegador: `tools/baixar-*.html`. O JSON baixado precisa ser
**incorporado à mão** ao `diorama-v2.html` (a integração era feita numa conversa com
Claude, segundo o README) — não há pipeline automático.

### 14.5 QA

`docs/QA-CHECKLIST.md` é o roteiro pré-deploy (servidor local + Chrome headless
`?webgl`, desktop e 390 px; marcar `[x]` só com evidência). Cobertos em 13/12/2026:
zero erros JS/404, painel de fontes com idade, contagens plausíveis, replay GTFS só com
pontos/rastro curto, alvos de toque ≥40 px. Abertos: tela quando WebGPU indisponível,
degradação camada-sem-dado, status ao vivo após queda do WS, replay em 00/08/20h,
clarão sobre a água à noite, pós-deploy das rotas do Worker. Saúde contínua:
`GET /api/health` local (200/503) e do Worker (sempre 200 — estado no corpo).

## 15. Ferramentas (`tools/`) e scripts npm

| Script npm | Comando | Para quê |
|---|---|---|
| `start` | `node server.js` | Servidor local completo |
| `dev` | `node tools/dev.js` | Mocks + servidor, offline |
| `mock` / `mock:adsb` / `mock:city` | mocks individuais | Testar uma fonte fake |
| `baixar-osm` | `node tools/baixar-osm.js` | Baixar OSM (metrô/cemitérios/Saint-Constant) |
| `exportar` | `node tools/exportar-site.js` | Exportação estática V1 (`site/`) — obsoleta |

| Arquivo | Papel |
|---|---|
| `tools/build-hosting.js` | Build de publicação (`hosting/public/`) — caminho atual |
| `tools/exportar-site.js` | Build da exportação V1 (`site/`) |
| `tools/dev.js` | Orquestrador dos mocks (fork + env fake + shutdown em cadeia) |
| `tools/mock-{aisstream,adsb,city}.js` | Servidores fake locais (9999/9998/9997) |
| `tools/yul-sim.json`, `tools/roads.json` | Rotas/estradas dos mocks |
| `tools/baixar-osm.js` + `baixar-*.html` | Coleta Overpass (Node ou navegador) |
| `tools/migrar-webgpu.py` (+ `.antes-navio.py`) | ⚠ Gerador V1→V2 por substituições exatas; **quebrado hoje** (falta `public/diorama.html`) |

## 16. Decisões de design

- **Um coletor por fonte, distribuído a todos.** AIS tem limite de conexões, ADS-B pede
  ≤1 req/s e a TomTom cobra por tile: o servidor busca uma vez e faz broadcast/poll com
  cache — o navegador nunca chama a fonte direto (exceto o fallback de clima do Viau).
- **Chave só no servidor/Worker.** A página publicada não contém nenhuma chave; as
  ferramentas de build leem no máximo `GTFS_*`.
- **Só consultar com alguém olhando** (trânsito, ônibus, estado STM, La Ronde, obras):
  economiza cota. `*_ALWAYS=1` desliga a economia (e o `impact` contínuo depende dela).
- **Fusão multi-fonte com "posição mais nova vence"** (ADS-B) e **TTL diferenciado**
  (solo parado fica 20 min) para maximizar cobertura com redes voluntárias.
- **Zero dependência de parsing:** protobuf/MVT/ZIP decodificados à mão evitam pacotes
  pesados — custo: parsers tolerantes a esquema, mas frágeis a formatos novos.
- **Degradação honesta:** sem fonte/servidor, cada camada cai para simulação/modelo e o
  painel *Fontes ao vivo* mostra idade/estado — o site nunca quebra por um feed morto.
- **Worker sob demanda:** o AIS do Hub só fica ligado com uso real (alarme de 1 min,
  desliga após 15 min) — custo zero em repouso no plano grátis; em troca, não há push
  (o publicado usa polling).
- **Allowlist em vez de proxy aberto:** câmera do cais (2 nomes), imagens de câmeras (só
  URLs do catálogo), ATC (só mounts descobertos e só rede local) e CORS do Worker
  (origens exatas) são deliberadamente fechados.
- **WebGPU com rede de segurança:** `?webgl` força WebGL 2; no Viau, falha de GPU nos
  primeiros 15 s recarrega em WebGL; no diorama, `?capture` exclui analytics (vídeo é
  montado fora — Remotion — a partir do modo captura do Viau).

## 17. Divergências conhecidas (README × código)

O `README.md` (51 KB) descreve em grande parte a **V1**; o código atual é a v2. Pontos em
que ele **não** corresponde mais ao comportamento:

1. **Gerador quebrado:** `tools/migrar-webgpu.py` e o fluxo de publicação do README
   pressupõem `public/diorama.html`; o arquivo sumiu e a v2 é editada diretamente.
   O documento `MIGRACAO-WEBGPU.md` ainda diz "não editar a v2 à mão / `/` é WebGL" —
   hoje `/` e `/v2` servem a v2.
2. **Idioma:** README promete seletor PT·FR·EN com padrão PT/francês-do-navegador;
   a v2 abre em **FR** (botões só FR/EN) e o Viau também é FR/EN.
3. **Vídeo:** a "gravação de vídeo" do README (botão no diorama) **não existe na v2**
   (zero `MediaRecorder`/`captureStream`). O modo `?capture` é do Viau (intro p/ Remotion).
4. **Sensores God's Eye:** os modos CRT/NVG/FLIR/etc. estão **desligados** na v2
   (`if (true) return` no laço de render) — pendência nº 3 da migração. HUD/detecção/cabine OK.
5. **GLB morto:** `modelos/viau-terminal.glb` não é usado por `hosting/` nem pelo Viau
   standalone; na v2 o carregador tem `return` imediato.
6. **Terceira base:** Saint-Constant foi removida (`const SC = null`).
7. **Exportação `site/`:** é a V1 (three 0.147, título antigo), sem `/viau/` nem Worker —
   o caminho de publicação vigente é `build-hosting.js` → Firebase.
8. **Detalhes menores:** `atc.status()`/`river.status()` existem mas não entram no
   `statusPayload`; a lista de câmeras da Ville está desligada por padrão no servidor
   local e inexistente no Worker (só Québec 511); no smoke test, `airplanes.live`
   respondeu 403 (a fusão sustentou); o endereço CIFS da Ville respondia 404 em
   dez/2026 (511/TomTom cobrem as obras); `STM_API_HEADER` no exemplo ≠ código;
   `.env` local tem vars não usadas (`CESIUM_ION_TOKEN`, `STM_CLIENT_*`).

## 18. Limites, termos e licenças das fontes

- **Open Waters / aisstream.io:** cobertura de receptores terrestres (lacunas possíveis);
  aisstream encerra em 31/12/2026 e não aceita contas novas (máx. 3 conexões/conta e IP;
  assinatura em ≤3 s). Open Waters pede User-Agent identificando o app.
- **airplanes.live:** 1 req/s, **uso não-comercial**. **adsb.lol:** dados abertos (ODbL).
  **OpenSky:** conta grátis ≈ 4.000 créditos/dia (1 consulta de área pequena = 1 crédito).
- **TomTom:** Vector Flow Tiles/Orbis — a cota grátis era 200 mil tiles/mês em out/2026
  (sem cartão); 429 ao atingir o limite (nada é cobrado). HERE v7 pede forma de
  pagamento no cadastro. Crédito "© TomTom" exibido quando o dado é real.
- **STM:** dados abertos CC BY 4.0 (GTFS-RT e estado do serviço). **Ville de Montréal:**
  CC BY 4.0 (obras CIFS; câmeras migraram p/ o Québec 511). **Québec 511/MTMD:** CC BY 4.0.
  **OSM:** ODbL (crédito no rodapé do diorama). **Open-Meteo** e **IWLS/DFO**: sem chave.
  **La Ronde:** ThemeParks.wiki (mesmos dados do app do parque); Queue-Times exige crédito
  com link (exibido no cartão quando é a fonte). Trilha de cada montanha-russa é aproximada.
- **LiveATC (uso pessoal!):** os termos **proíbem** uso em produto de terceiros e
  retransmissão. Por isso: relay só p/ a própria máquina/rede de casa, nada gravado,
  site publicado sem áudio. Não poste áudio da torre publicamente sem autorização; no
  Canadá, divulgar conteúdo de radiocomunicações pode ser proibido (Loi sur la
  radiocommunication, art. 9).
- **Privacidade:** o Worker registra visitas **sem IP** (geo de `req.cf`, `vid` aleatório,
  rede/empresa); o painel exclui o dono. Mensagens do balão são rate-limited e passam
  pelo painel admin.
- **Avisos de exatidão:** margens/cais traçados à mão sobre coordenadas públicas são
  aproximados; túmulos dos cemitérios são ilustrativos (não há dado aberto de posição);
  pista do YUL e terminal são aproximados (cabeceiras reais do OurAirports).

## 19. A pasta `Terminal Viau/` fora do projeto

A documentação acima cobre `porto-montreal-ais/`. Na pasta-pai convivem, sem fazer parte
do site:

- `intro-video/` — projeto **Remotion** (React 19 + Remotion 4.0.548) que produz os
  vídeos de divulgação: composições `IntroMontrealLive` (1920×1080, 980 frames@30),
  `LinkedIn45`/`AppIntro45` (1080×1350) e `LinkedIn169` (1920×1080), em
  `src/{IntroVideo,LinkedIn,Root}.tsx`. É dele o vídeo vertical
  `public/viau/media/intro-mobile.mp4` e os posts de LinkedIn do projeto.
- `CV_Maikon_Renner_*.docx/pdf`, `Claude outputs/` (inclui `viau-artefato.tgz`, versão
  empacotada da maquete do Viau), `montreal-cidade.json.gz`, `porto-montreal-ais.zip`
  (snapshot do projeto), `.playwright-mcp/` (screenshots/logs de testes com Playwright),
  `env` (arquivo de variáveis solto na raiz — não é lido pelo projeto; trate como segredo).
