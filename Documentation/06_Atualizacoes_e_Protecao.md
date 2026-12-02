# Atualizar o sistema e proteger os projetos

## Separação que garante a proteção

- **Código** fica em `Video_Editor/` (e `Workspace_Configuration/Templates`). **Conteúdo** fica em `Series/`.
  Atualizar o editor = alterar arquivos em `Video_Editor/`; nenhum episódio precisa ser tocado.
- O editor nunca escreve em mídia original, `manifest.json` ou `Series_References/`.
  Escreve apenas: `Project_Data/edit.json` (+ `History/`), `Project_Data/episode.json`, `Review/`, `Renders/`.
- Todo salvamento de edição guarda a versão anterior em `Project_Data/History/edit_<data>.json`.
- `build-manifest`, `replace-segment` e `migrate` guardam o manifesto anterior em `History/manifest_<data>.json`.
- Renders nunca sobrescrevem (nome com data/hora) e são gravados como `.part.mp4` até terminar.
- Escritas de JSON são atômicas (arquivo temporário + renomear): uma queda no meio não corrompe o arquivo.
- O servidor só aceita conexões locais (127.0.0.1) e só serve arquivos de dentro do workspace.

## Versões

| O quê | Onde | Atual |
|---|---|---|
| Editor | `Video_Editor/Core/version.mjs` (`EDITOR_VERSION`) e `package.json` | 1.0.0 |
| Manifesto | `MANIFEST_VERSION` | 1 |
| Edição | `EDIT_FORMAT_VERSION` | 1 |
| Revisão | `REVIEW_FORMAT_VERSION` | 1 |
| Workspace | `WORKSPACE_FORMAT_VERSION` | 1 |

## Como adicionar uma funcionalidade

1. Ache o módulo (mapa em `Video_Editor/Documentation/ARCHITECTURE.md`): operações de timeline em
   `Core/timelineOps.mjs`, validação em `Core/manifest.mjs`, FFmpeg em `Media_Engine/`, interface em `Components/`.
2. Campos novos nos arquivos de dados devem ser **opcionais** (com valor padrão) → nenhum projeto antigo quebra e
   a versão do formato não muda.
3. Rode os testes: `cd Video_Editor && npm test` (usam um workspace temporário; nunca tocam suas séries).
4. Aumente `EDITOR_VERSION` (e `package.json`) e anote a mudança em `Video_Editor/CHANGELOG.md`.

## Mudança incompatível de formato

1. Incremente a versão do formato (ex.: `MANIFEST_VERSION = 2`).
2. Escreva a migração `MIGRATIONS[1] = (m) => ({ ...m, manifest_version: 2, ... })` em `Core/manifest.mjs`
   (ou `EDIT_MIGRATIONS` em `Core/editModel.mjs`).
3. O editor passa a ler projetos v1 migrando **em memória** (aviso na aba Validação); o arquivo só é regravado por
   `vw migrate`, sempre com backup.
4. Adicione um teste com um arquivo da versão antiga.

## Backups

- Automáticos: `Project_Data/History/`, `Review/review.json.bak`.
- Recomendado: copiar periodicamente a pasta `Series/` para outro disco/nuvem. Para o código, considere versionar
  `Video_Editor/` com git.
- Restaurar uma edição: editor → **Histórico** → Restaurar → Salvar.
- Restaurar um manifesto: copie o `History/manifest_<data>.json` desejado sobre `Project_Data/manifest.json`
  (faça antes um backup do atual).

## Cache e temporários

`Video_Editor/Cache/` (miniaturas, waveforms, filtergraphs de render) é descartável: pode ser apagado com o editor fechado.
