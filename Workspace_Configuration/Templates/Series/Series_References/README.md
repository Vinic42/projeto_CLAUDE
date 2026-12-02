# Series_References — base permanente da série {{SERIES_NAME}}

Tudo aqui vale para **todos** os episódios da série. Os episódios consultam esta pasta; não copie
estes arquivos para dentro dos episódios.

| Pasta | Conteúdo |
|---|---|
| `Characters/` | Uma pasta por personagem (`<character_id>/character.json` + `images/`). |
| `Voices/` | Uma pasta por voz (`<voice_id>/voice.json` + `samples/`). |
| `Environments/` | Uma pasta por cenário (`<environment_id>/environment.json` + `images/`). |
| `Visual_Style/` | `visual_style.md` — identidade visual da série + `examples/`. |
| `Reference_Videos/` | Vídeos de referência + `index.json` (para que serve cada um). |
| `Reference_Images/` | Imagens de referência por assunto + `index.json`. |
| `Story_Information/` | Bíblia da história, linha do tempo e fatos estabelecidos. |
| `Continuity_Notes/` | Estado atual, registro de continuidade e sugestões pendentes. |

Pastas que começam com `_TEMPLATE_` são modelos: copie e renomeie para criar um item novo
(ou use `node Video_Editor/CLI/vw.mjs add-ref <série> character <id>`).
Use IDs sem espaços (ex.: `maria_silva`, `casa_da_vovo`).

Regra de alteração: mudanças permanentes são registradas com o episódio de origem
(campos `intentional_changes` / `permanent_changes` e `Continuity_Notes/continuity_log.md`).
Em caso de dúvida, registre em `Continuity_Notes/pending_suggestions.md` e deixe o usuário decidir.
