# Arquitetura do Video_Editor

Aplicativo local: servidor Node.js (sem dependências npm) + interface web (ES modules, sem build) aberta como janela
de aplicativo do Edge/Chrome. FFmpeg/FFprobe para metadados, miniaturas, waveforms e render.

```
Video_Editor/
├── Application/   server.mjs (HTTP + API, só 127.0.0.1) · launcher.mjs (sobe o servidor e abre a janela)
├── Core/          lógica sem interface (testável):
│   ├── version.mjs        versões do editor e dos formatos            [isomórfico]
│   ├── paths.mjs          raiz do workspace, IDs seguros, resolução de caminhos (@series/@shared/@workspace)
│   ├── jsonStore.mjs      leitura/escrita atômica, backups, nomes únicos
│   ├── manifest.mjs       migração + validação do manifesto e da timeline; persistência de clipes
│   ├── editModel.mjs      edit.json: salvar com histórico, comparar/aplicar atualizações do manifesto
│   ├── timelineOps.mjs    operações puras de edição (split, move, trim, ripple, removeRange…) [isomórfico]
│   ├── review.mjs         review.json e exportação de relatórios
│   ├── reviewReport.mjs   tipos/status de problemas, formatação do relatório, timestamps [isomórfico]
│   ├── workspace.mjs      séries/episódios, listagem de mídia, build-manifest, add/replace-segment, next-file
│   ├── episodeState.mjs   estados do episódio, aprovação explícita, bloqueio do render final
│   └── assembly.mjs       montagem ativa (edit.json ou manifesto), fingerprint, salvar com backup, sincronizar edit.json
├── Application/pipeline.mjs  locate, frame sem render, prévia de trecho, publicar preview, RENDER FINAL verificado
├── Application/browser.mjs   sobe o servidor em segundo plano e abre janelas (usado por `vw preview`)
├── Media_Engine/tts.mjs      TTS local (System.Speech do Windows)
├── Interface/review.html + Components/reviewPlayer.js   player de revisão (supervisão do diretor)
├── CLI/production.mjs        comandos de produção autônoma (state, preview, approve, edit, issue, tts…)
├── Media_Engine/  ffmpeg.mjs (probe com cache, miniaturas, waveform, fila de processos) · render.mjs (filtergraph, jobs)
├── Interface/     index.html · app.js (controlador) · styles/app.css
├── Components/    store.js (estado + undo/redo) · preview.js (motor de reprodução) · timeline.js · panels.js
│                  (Mídia, Segmentos, Propriedades, Validação) · reviewPanel.js · home.js · api.js · util.js
├── CLI/           vw.mjs (comandos do workspace, usados pelo usuário e pela IA)
├── Configuration/ editor.config.json (host, porta, caminhos do ffmpeg, cache)
├── Tests/         node --test (workspace temporário) · demo_series.mjs (gera a série de demonstração)
└── Cache/         descartável (miniaturas, waveforms, filtergraphs)
```

Módulos marcados como *isomórficos* são servidos à interface em `/core/<arquivo>` (lista fixa em `server.mjs`);
os demais nunca são expostos.

## Motor de preview (`Components/preview.js`)
Um elemento `<video>/<audio>/<img>` por clipe ativo ou prestes a começar (pré-carregamento de 1,5 s, pool com
liberação dos inativos). O vídeo ativo mais alto é o relógio mestre; sem vídeo, usa `performance.now()`.
Trilhas de áudio são ressincronizadas quando desviam > 80 ms (20 ms logo após uma troca de clipe).

## Render (`Media_Engine/render.mjs`)
Uma entrada FFmpeg por clipe (`-ss/-t`), base de cor sólida com a duração total, overlays em ordem de trilha com
deslocamento inteiro em frames (`settb` + `setpts=PTS+N`), áudio `adelay` + `amix normalize=0`. Filtergraph via
arquivo (`-/filter_complex`). Saída `.part.mp4` → renomeada no sucesso, com `.render.json` ao lado.

## API (resumo)
| Rota | Função |
|---|---|
| `GET /api/info` · `GET /api/workspace` | versão/FFmpeg · séries e episódios |
| `POST /api/series` · `POST /api/episodes` | criar série / episódio |
| `GET /api/episode?s&e` | manifesto + edição validados, timeline, revisão, mídia |
| `POST /api/episode/validate` · `/save` · `/merge` | validar timeline · salvar edit.json · aplicar atualizações do manifesto |
| `GET /api/episode/history` · `/history/item` · `/manifest-timeline` | versões salvas / restaurar |
| `GET,POST /api/episode/review` · `POST /review/export` | problemas / relatório em Review/Reports |
| `POST /api/episode/meta` · `/build-manifest` | status do episódio · gerar manifesto dos arquivos |
| `POST /api/render` (`mode: final` só se aprovado; senão só trecho) · `GET /api/jobs` · `POST /api/jobs/cancel` | renders em segundo plano |
| `GET /api/episode/review-state` · `POST /api/episode/approve` · `GET /api/review-clients` | player de revisão: versão, aprovação pelo usuário, janela aberta |
| `GET /review` · `GET /ws/Series/...` · `POST /api/shutdown` | player · arquivos de produção com caminho real · encerrar servidor |
| `GET /media?p=` (Range) · `/thumbs?p=` · `/waveform?p=` · `GET /api/probe` · `GET /api/text` | arquivos e derivados |

## Testes
`npm test` → `Tests/core.test.mjs` (operações puras), `Tests/media.test.mjs` (validação, séries, build/replace,
merge, revisão, **precisão de frame do render** medida por luminância), `Tests/server.test.mjs` (API, proteção dos
originais, Range, bloqueio de caminhos). Todos usam um workspace temporário em `%TEMP%`.
