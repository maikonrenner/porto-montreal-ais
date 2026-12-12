# Diorama da cidade no motor do Viau (v2): estado e próximos passos

Documento de trabalho da migração iniciada em 09/12/2026. Objetivo: o diorama de Montréal com o **mesmo visual,
os mesmos elementos e o Terminal Viau completo** (contêineres com textura, guindastes, navio, trens, gaivotas, operação
animada) montado no cais Viau da cidade.

## Como abrir

```bash
npm start                          # servidor na porta 8080 (chaves no .env)
```

| Endereço | O que é |
|---|---|
| http://localhost:8080 | diorama da cidade, versão atual (three 0.147, WebGL), já com o visual do Viau (fase 1) |
| **http://localhost:8080/v2** | diorama no motor novo (three 0.187, WebGPU com reserva em WebGL 2) com o Terminal Viau real |
| http://localhost:8080/viau/ | a maquete do Terminal Viau sozinha |

`/v2?webgl` força o WebGL 2 (o que o navegador automático usa nos testes). No console: `window.diorama` (cena, câmera,
`flyTo`, e `viau` com o grupo, a operação, o navio e as gaivotas do terminal).

## Como a v2 é gerada

**`public/diorama.html` continua sendo o arquivo de trabalho.** A v2 é gerada por script:

```bash
python3 tools/migrar-webgpu.py     # escreve public/diorama-v2.html
```

O script aplica trocas exatas (falha e avisa se o trecho original mudou). Seções do script:

1. three 0.187 por import map (mesmo do Viau); o script vira `type="module"`; `THREE` é um objeto com os materiais
   clássicos trocados pelos materiais em nós (`MeshStandardMaterial` → `MeshStandardNodeMaterial` etc.).
2. Renderizador `WebGPURenderer` (`await renderer.init()`), `outputColorSpace`, `colorSpace` nas texturas, anisotropia.
3. Luzes × π (o motor novo não tem o modo de luz antigo): sol, lua e céu.
4. Neve (`addSnow`) em TSL: `colorNode` mistura branco nas faces para cima acima de `minY`.
5. Coluna d'água das laterais em TSL (degradê de profundidade + cáusticas).
6. Água em TSL: ondas no vértice, normal por pixel (ondas + ruído), margem clara, espuma em fiapos, aspereza pela distância.
7. Atlas da cidade (um material para todos os prédios) em TSL: tile e tom por vértice, amostra com gradiente.
8. Esteira dos barcos: material de pontos simples (o tamanho vem da seção 14).
9. Modos de sensor (térmico etc.): **desligados**, a cena sai normal.
10. Guarda de carga e gerência de cor.
11. Atributo `aTile` em float (WebGL 2 exige o tipo do shader) e `LineLoop` → `Line` fechada.
12. **Terminal Viau real** (`mountViau`): importa os módulos de `/viau/src/` e monta num grupo no cais Viau.
13. Navios da cidade atracados no Viau ficam escondidos (continuam nos dados e na lista).
14. Pontos compatíveis (`PointsCompat`): o motor novo desenha `THREE.Points` com 1 px; a classe guarda a mesma geometria e o
    mesmo material que a cidade já usa e desenha cada ponto como sprite instanciado, sincronizado a cada quadro.

Notas de implementação:
- Os nomes do TSL são sempre chamados como `TSL.xxx(...)` no código injetado: a cidade tem funções próprias com os mesmos
  nomes (`clamp`, `mix`…).
- `waterU` foi declarado antes das laterais (antes o shader só lia o valor na compilação).

## Terminal Viau dentro da cidade (`mountViau`)

- Módulos usados: `layout`, `containers`, `world/base`, `world/buildings`, `world/props`, `world/ship`, `world/cranes`,
  `world/vehicles`, `sim/yard`, `sim/ops`, `sim/shipsim`, `world/sky` (gaivotas), `materials`, `util`.
- Posição: x do modelo ao longo do cais Viau da cidade (`TERM_BY_ID.viau.frame`), z para o lado de terra (−n), y na altura
  do pátio. Escala = comprimento do cais na cidade ÷ 464 m do modelo ≈ **0,0215 unidade/m** (≈ 1,5× a escala real da cidade,
  como os outros equipamentos do porto).
- Fora: base de madeira, rio do modelo, rua Notre-Dame e triplex (tudo além da cerca, `FENCE_Z`), objetos abaixo do chão.
  O chão do terminal é recortado até a cerca com a mesma textura.
- Planos de corte das bordas (`clipGroup`) estão em coordenadas do mundo: recebem a matriz do grupo uma vez.
- Atmosfera mínima (`atm`) para o navio simulado e as gaivotas, alimentada pelo clima da cidade (`W`, `S.wind`, `daylight`).
  Uniformes do Viau (`U.night`, `U.snow`, `U.wet`) seguem a noite, a neve e a chuva da cidade; `U.cloudShade = 0`
  (as manchas de nuvem do Viau são em metros).
- A cada quadro: `ops`, `shipSim`, contêineres, navio e gaivotas (`VIAU_LIVE.update`).
- O terminal simplificado da cidade não monta equipamento no Viau; o alfinete e o cartão continuam.

## Pendências (em ordem sugerida)

1. **Testar no Chrome do Mac em WebGPU** (os testes até aqui foram em WebGL 2).
2. **Navio ao vivo no Viau**: ligar o navio da maquete ao AIS da cidade (como o modo « ao vivo » do Viau: `ship.configure`,
   `setName`, `arrive`/`depart`), em vez de só a simulação.
3. **Modos de sensor** (térmico, visão noturna…): refazer com o pipeline do motor novo (`RenderPipeline`, `pass`).
4. **Pontos**: conferir o tamanho de cada grupo (faróis, postes, ônibus/metrô do replay, neve, folhas, LEDs das câmeras,
   obras, anéis de alerta, esteiras) e a escala em telas retina (`screenDPR`).
5. **Nuvens** claras demais no motor novo.
6. **Encaixe do terminal**: a rua Notre-Dame da cidade passa um pouco por dentro do terminal (o modelo é ≈ 1,5× a escala
   real); ajustar a profundidade ou esconder o trecho da rua.
7. Do Viau ainda não trazidos: poças de luz dos postes à noite, brilho (bloom) e vinheta do pós-processamento, aviões e
   barcos do Viau (a cidade tem os seus).
8. Quando tudo estiver ok: trocar `/` para a v2 (ou gerar a v2 por cima do `diorama.html`) e publicar.

## Fase 1 (já no diorama atual, `/`)

- Água no padrão do Viau (margem clara, espuma na beira, reflexo do céu), coluna d'água com cáusticas, céu em degradê como
  fundo, base de madeira, vinheta.
- Paleta, fontes (Big Shoulders Display, IBM Plex Mono/Sans) e componentes do Viau: letreiro, rótulos com ponto laranja,
  botões e painéis em vidro escuro.
- Correção: a distância usada para a espuma é da água até a margem (a função `shoreDist` da cidade mede o contrário).

## Arquivos e backups

| Arquivo | O que é |
|---|---|
| `public/diorama.html` | diorama atual (fase 1 aplicada) |
| `public/diorama-v2.html` | gerado pelo script, não editar à mão |
| `public/diorama.antes-viau.html` | original, antes da fase 1 |
| `public/diorama.antes-migracao.html` | depois da fase 1, antes da migração |
| `public/modelos/viau-terminal.glb` | tentativa anterior (modelo estático exportado); não usado na v2 |
| `server.js` | ganhou a rota `/v2` |
| `server.antes-v2.js` | servidor antes da rota `/v2` |
| `tools/migrar-webgpu.py` | gera a v2 |

## Idioma (10/12/2026)

- O diorama abre em **francês**, com botão **EN** para inglês (o botão PT saiu). O texto-fonte continua em português no
  `diorama.html`; a tradução acontece em tempo de execução por `I18N_DICT`, `I18N_SEG`, `I18N_PHR` e `I18N_FRAG`.
- Texto novo: escreva em português e acrescente a tradução nessas tabelas (ou use `tr3(pt, fr, en)` só em texto que o
  código remonta ao trocar de idioma; texto gravado uma vez em `title`/`textContent` fica preso no idioma da hora).
- Backup antes da mudança: `public/diorama.antes-frances.html`.

## Navio do Viau na escala da cidade (10/12/2026, `cityShip` em `tools/migrar-webgpu.py`)

- Linha d'água: o pátio do terminal fica ~0,74 unidade acima da água da cidade (exagero vertical do relevo); o navio
  agora flutua em `WATER_Y` da cidade (`ship.setRiver`), não mais no rio do modelo (-4 m), que o deixava no ar.
- Chegada: nasce na borda leste da maquete grande (rio abaixo) e sobe o rio pela rota `VIAU_ROUTE` até o cais; a proa
  aponta sempre rio acima. Saída: desencosta, afasta ~330 m, gira 180° e desce o rio até sumir na mesma borda.
- O corte do navio e das caixas do convés é nas bordas da maquete da cidade (`HW`, `HD`), não nas do terminal.
- As caixas do convés acompanham o giro do casco (`worldOf`/`replaceBoxes` com rotação).
- Backup do gerador antes disso: `tools/migrar-webgpu.antes-navio.py`.

## Topografia e ruas no Terminal Viau (10/12/2026)

- **Nível da água**: `WATER_Y` passou de -0,12 (≈ -2 m) para 0,30 (≈ 5 m de altitude, × `VS`), o nível real do rio em
  Montréal. Cais e margens (9–10 m) ficam 4–5 m acima da água em todo o mapa; o convés do navio do Viau fica na altura
  do cais. A v2 ganhou um muro de cais vertical no Viau, do pátio até a água.
- **Ruas no terminal**: `VIAU_DEPTH` é a área da maquete do Viau (do cais até a cerca, 249 m do modelo na escala do
  cais). Vias principais (classe ≤ 4 e acessos) contornam pela cerca (`VIAU_OUT`); vias menores são cortadas na
  cerca, nos nós (`clearViauRoads`) e nos pontos densos (`wayDense`). As correntes dos carros (`ROAD_CHAINS`) se
  dividem no corte, então nenhum carro atravessa o pátio, a portaria ou os trilhos.
- O pátio do Viau é achatado no relevo até a cerca (`yardWeight` usa `VIAU_DEPTH`).
- Backup antes disso: `public/diorama.antes-topografia.html`.

## Orla do porto com a margem real (10/12/2026)

- A margem de Montréal do Quai de l'Horloge à borda leste (`GEODATA.MTL_SHORE` a partir do ponto 38) foi traçada de
  novo sobre o mapa do OpenStreetMap (borda da água a cada ~20 m, filtrada e simplificada a 6 m). A antiga ficava
  100–280 m terra adentro; perto do Cast chegava a entrar 500 m no rio.
- As bordas dos cais dos terminais (`TERM_LL`) estão na margem real; a do Viau é a do OSM (way 842371036), com 2–4 m de
  diferença para o traçado.
- Cada pátio vai do cais até a primeira via real atrás dele (`TDEPTH`/`yardDepth`), para não cobrir a rua.
- Orla do porto (`PORT_SHORE`): relevo em degrau, muro de cais e avental de concreto (`portQuays`) e água sem espuma de
  praia junto aos muros. No Viau da v2, a maquete do terminal traz o próprio cais.
- O Overpass bloqueou o IP desta máquina; o traçado foi feito com os blocos do mapa padrão do OSM (cor da água).
- Backup: `public/diorama.antes-cais-reais.html`.
