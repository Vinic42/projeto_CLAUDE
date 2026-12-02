# Workspace_Configuration

Configurações globais do workspace. Alterações aqui afetam apenas **novas** séries/episódios.

- `workspace.json` — versão do formato do workspace e configurações padrão de novos episódios
  (resolução, FPS, proporção). Cada série pode sobrescrever em `Series_Data/series.json` → `default_settings`.
- `Templates/Series/` — estrutura copiada ao criar uma série (`vw new-series`).
- `Templates/Episode/` — estrutura copiada ao criar um episódio (`vw new-episode`).

Placeholders aceitos nos modelos (.md/.json/.txt): `{{SERIES_ID}}`, `{{SERIES_NAME}}`, `{{EPISODE_ID}}`,
`{{EPISODE_NUMBER}}`, `{{EPISODE_TITLE}}`, `{{DATE}}`.

Mudar um modelo **não altera** séries e episódios já existentes.
