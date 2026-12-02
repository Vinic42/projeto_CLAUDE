# Workspace

```
projeto CLAUDE/                      ← raiz do workspace (VIDEO_WORKSPACE)
├── Abrir_Video_Editor.cmd           ← atalho: inicia o editor
├── CLAUDE.md                        ← regras de trabalho para a IA neste workspace
├── Video_Editor/                    ← aplicativo permanente (código; não contém conteúdo de episódios)
├── Series/                          ← séries (conteúdo)
│   └── <Série>/
│       ├── Series_References/       ← base permanente: personagens, vozes, cenários, estilo, referências, história, continuidade
│       ├── Episodes/Episode_NNN/    ← cada episódio é independente
│       └── Series_Data/series.json  ← identidade da série + formato padrão dos episódios
├── Shared_Resources/                ← recursos usados por mais de uma série (só quando necessário)
├── Workspace_Configuration/         ← workspace.json + modelos de série/episódio
└── Documentation/                   ← esta documentação
```

## Onde fica cada coisa

| Preciso de… | Vá em |
|---|---|
| Abrir o editor | `Abrir_Video_Editor.cmd` (ou `Video_Editor/Iniciar_Editor.cmd`) |
| Personagens/vozes/cenários de uma série | `Series/<Série>/Series_References/` |
| Arquivos de um episódio | `Series/<Série>/Episodes/Episode_NNN/` |
| Sequência de produção (manifesto) | `…/Episode_NNN/Project_Data/manifest.json` |
| Minha edição | `…/Episode_NNN/Project_Data/edit.json` (+ `History/`) |
| Problemas registrados | `…/Episode_NNN/Review/review.json` e `Review/Reports/` |
| Vídeos exportados | `…/Episode_NNN/Renders/` (finais em `Renders/Final/`) |
| Ferramentas de linha de comando | `node Video_Editor/CLI/vw.mjs` |

## Regras de isolamento

- O **Video_Editor** é um só, compartilhado por todas as séries. Nenhuma série/episódio tem cópia dele.
- Cada **série** tem suas próprias referências; nada é misturado entre séries.
  Compartilhamento só de forma explícita: arquivo em `Shared_Resources/` referenciado como `@shared/...`.
- Cada **episódio** guarda só os seus arquivos; referências da série são **consultadas**, não copiadas.
- O editor nunca altera mídia original nem o manifesto. Ele grava apenas `edit.json`, `History/`, `episode.json`
  (status), `Review/` e `Renders/`.
- Cache descartável (miniaturas, waveforms): `Video_Editor/Cache/` — pode ser apagado a qualquer momento.

## Ferramentas de produção instaladas

- **HyperFrames** (comando `hyperframes`, global): animação HTML/CSS/GSAP → MP4. Um projeto por episódio em
  `Production/<nome>_hf/`.
- **FFmpeg/FFprobe**: cortes, composições, metadados e render final.
- **TTS do Windows**: narração via `vw tts`.
- **Remotion**: não instalado. As pastas antigas `meu-video/` (projeto de exemplo) e `previa-video/` (prévia dele)
  foram removidas em 2026-12-02 porque nenhum episódio as usava. Se um dia for útil, cria-se um projeto novo com
  `npx create-video@latest` (precisa de internet) e renderiza-se com `--browser-executable` do Chrome local.

## Requisitos

- Windows 10+ (também roda em macOS/Linux), **Node.js 20+** (instalado: 26), **FFmpeg/FFprobe** no PATH (instalado: 9.1).
- Navegador Edge ou Chrome (o editor abre como janela de aplicativo).
- Nenhuma dependência npm — não é preciso `npm install`.
