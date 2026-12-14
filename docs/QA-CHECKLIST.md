# Checklist de QA do diorama

Adaptado dos defeitos reais encontrados no living-dc (`FEEDBACK.md` deles, 23 itens).
Rodar antes de cada deploy: servidor local + Chrome headless (`?webgl`), desktop e 390 px.
Marcar `[x]` só com evidência (screenshot, contagem de erros ou medição no DOM).

## Carga e console
- [x] Zero erros de JS não tratados no carregamento (`Runtime.exceptionThrown` vazio) e zero 404 de arquivos opcionais. (verificado 2026-12-13, desktop + 390 px)
- [ ] WebGPU indisponível mostra a tela de erro existente (`#glLost`), nunca tela preta muda.
- [x] Título e créditos aparecem em 320–390 px sem corte horizontal (`scrollWidth <= innerWidth` em 390 px: 390).

## Camadas e fontes (o painel "Fontes ao vivo" é a testemunha)
- [ ] Toda camada ligada mostra dado ou explica por quê não (servidor desligado = chip simulado, nunca item marcado e vazio em silêncio).
- [ ] Status "ao vivo" cai para simulado/reconectando quando o WebSocket fecha (backoff 2 s → 30 s) — nunca verde preso.
- [x] Painel "Fontes ao vivo" lista as 10 fontes com idade e contagem, verde dentro do ritmo e cinza "sem sinal" quando nunca chegou (obras/câmeras até a primeira carga).
- [x] Contagens plausíveis: navios > 0 com AIS ligado, ônibus STM > 0 com chave, horário GTFS com viagens > 0.

## Transporte em movimento (overlay de rede)
- [x] Rede completa desenhada com a cor de cada classe dentro da maquete (1.214 km de rede na medição de 2026-12-13).
- [x] Desligar "Rede completa" some só com as fitas, mantendo pontos + rastro do replay.
- [x] Estatísticas do painel batem com o GTFS: 16.440 viagens e 214.463 km previstos no dia (STM+STL+exo; RTL fora do período de serviço na data).
- [ ] Replay em 00:00, 08:00 e 20:00 mostra veículos em serviço coerentes com a hora.

## Navegação e toque
- [x] Alvos de toque principais ≥ 40 px nas duas larguras (barra: 46 px em 390 px; desktop ajustado para ≥ 40 px em 2026-12-13).
- [ ] Botão "Terminal Viau" abre `/viau/`; botão "← Montréal" na página do Viau volta ao diorama.
- [ ] Voos (Ir para) terminam com a câmera enquadrando o alvo, sem atravessar prédio.
- [ ] Roda/pinça não invertem nem disparam zoom absurdo; toque arrasta sem selecionar texto.

## Visual
- [ ] Sem clarão branco sobre a água ao redor da Île Sainte-Hélène em nenhuma hora (sol alto/baixo, noite).
- [ ] Luzes, espuma da esteira e strobes dos aviões continuam ligadas à noite após qualquer mudança de material.
- [ ] Navio atracado no Viau sob os 3 pórticos, na identidade AIS real quando houver navio no berço.
- [ ] Painéis não se sobrepõem: bottom bar, player music e créditos em camadas distintas.

## Hospedado
- [ ] Após deploy: `/` e `/viau/` retornam 200 com os marcadores novos; `/api/vessels`, `/api/cameras`, `/api/roadworks` respondem no Worker.
- [ ] Sem servidor local, o site degrada para simulado com chips laranja (nunca tela vazia).
