# Episódios e fluxo de produção

> **Quem executa estes passos é o Claude** (ver `07_Producao_Autonoma.md` e a skill `produzir-episodio`).
> Desde a 1.1.0: a revisão é feita no player (`vw preview`), os comentários vêm pelo chat, e o vídeo final só é
> gerado com `vw render-final` depois da aprovação explícita — os passos 5–8 abaixo seguem essa regra.

```
GERAÇÃO → arquivos (Generated_Clips/, Audio/) → MANIFESTO → VIDEO EDITOR (preview + timeline)
   ↑                                                              ↓
   └── nova versão do segmento + vw replace-segment ←── REVISÃO (problemas + relatório para a IA)
```

## 1. Criar o episódio

Editor: **+ Novo episódio** (ou "+ Episódio" no cartão da série). CLI:

```
node Video_Editor/CLI/vw.mjs new-episode <série> --title "A descoberta"      # número automático
node Video_Editor/CLI/vw.mjs new-episode <série> --number 7 --title "..."
```

Cria `Episodes/Episode_NNN/` com `Scripts/`, `Generation/`, `Generated_Clips/`, `Audio/{Voice,Music,SFX}/`, `Assets/`,
`Episode_References/`, `Renders/`, `Project_Data/` (manifesto inicial vazio + `episode.json`), `Review/` e `Notes/`.

## 2. Consultar referências antes de produzir

`vw context <série>` + leitura dos arquivos relevantes de `Series_References/` (personagens, vozes, cenários,
estilo, história, continuidade). Episódios anteriores **só quando pedido ou necessário** (ver `CLAUDE.md`).
Registre o que foi consultado em `Notes/episode_notes.md`.

## 3. Produzir os arquivos

- Segmentos: `Generated_Clips/scene_001.mp4`, `scene_002.mp4`… (H.264/AAC MP4 de preferência; resolução/FPS do episódio).
- Áudio: `Audio/Voice/scene_002_fala.wav` (prefixo = id do segmento → alinhado ao início dele), `Audio/Music/`, `Audio/SFX/`.
- Prompts/parâmetros de geração: `Generation/` (permite regenerar só um segmento).
- Nunca sobrescreva um arquivo gerado: nova versão = `scene_003_v002.mp4`.

## 4. Criar/atualizar o manifesto

```
node Video_Editor/CLI/vw.mjs build-manifest <série> <episódio>     # ou --dry-run para só ver
node Video_Editor/CLI/vw.mjs validate <série> <episódio>
```

Também pode ser escrito diretamente (formato em `05_Manifesto.md`) — sempre com durações reais (`vw probe <arquivo>`).
Preencha em `segments[]`: descrição da cena, personagens, cenário, `script_ref`.

## 5. Publicar o preview

`vw preview <série> <episódio>` publica a montagem como "revisão nº N" e abre o player de revisão. Nada é renderizado.

## 6. Feedback e correção

O diretor comenta no chat. O Claude localiza (`vw locate`, `vw frame`), registra (`vw issue add … --quote`), corrige só o
trecho afetado — `vw edit …` para montagem, ou nova versão do segmento:

```
node Video_Editor/CLI/vw.mjs replace-segment <série> <episódio> scene_003 Generated_Clips/scene_003_v002.mp4 --reason "ISS-001: cachecol restaurado"
```

O arquivo antigo permanece; a edição (se houver `edit.json`) é sincronizada mantendo os cortes. O problema vai para
"Corrigido" (`vw issue set … --status fixed`) e uma nova revisão é publicada com `vw preview`; o player recarrega sozinho.
Só o diretor marca "Verificado".

## 7. Aprovação

Somente com aprovação explícita ("Aprovado, pode renderizar") — `vw approve … --quote "…"` — ou pelo botão do player.

## 8. Finalizar

`vw render-final <série> <episódio>`: recusado sem aprovação; renderiza a versão aprovada, verifica o arquivo, grava em
`Renders/Final/` e marca Finalizado. Depois, a continuidade da série é atualizada (ver `03_Series_e_Referencias.md`).

## Consultar episódios anteriores

`vw episode-info <série> <episódio>` mostra segmentos (com descrição, personagens, cenário), arquivos, status e problemas.
Para análise visual, os renders ficam em `Renders/` e os segmentos em `Generated_Clips/`.
