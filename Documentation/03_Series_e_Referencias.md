# Séries e referências permanentes

## Criar uma série

No editor: tela inicial → **+ Nova série** (nome, ID da pasta, formato padrão e FPS).
Ou pela linha de comando:

```
node Video_Editor/CLI/vw.mjs new-series As_Aventuras_de_Luna --name "As Aventuras de Luna" --width 1080 --height 1920 --fps 30 --aspect 9:16
```

Cria `Series/<ID>/` a partir de `Workspace_Configuration/Templates/Series/`:

```
Series/<ID>/
├── Series_References/
│   ├── Characters/          (_TEMPLATE_character/ = modelo)
│   ├── Voices/              (_TEMPLATE_voice/)
│   ├── Environments/        (_TEMPLATE_environment/)
│   ├── Visual_Style/visual_style.md (+ examples/)
│   ├── Reference_Videos/    (index.json)
│   ├── Reference_Images/    (characters/ environments/ props/ style/ + index.json)
│   ├── Story_Information/   story_bible.md · established_facts.md · story_timeline.md
│   └── Continuity_Notes/    current_state.md · continuity_log.md · pending_suggestions.md
├── Episodes/
└── Series_Data/series.json  (nome, descrição, default_settings)
```

## Adicionar referências

| O quê | Como |
|---|---|
| Personagem | `node Video_Editor/CLI/vw.mjs add-ref <série> character <id>` → preencha `Characters/<id>/character.json` e coloque imagens em `images/` |
| Voz | `vw add-ref <série> voice <id>` → `Voices/<id>/voice.json` (ferramenta, voz/ID, configurações, tom, ritmo, pronúncia) + amostras em `samples/` |
| Cenário | `vw add-ref <série> environment <id>` → `Environments/<id>/environment.json` + imagens de vários ângulos |
| Estilo visual | edite `Visual_Style/visual_style.md` (estética, paleta, iluminação, câmera, trecho base de prompt) |
| Vídeo de referência | copie para `Reference_Videos/` e registre em `index.json` (finalidade, o que adaptar, o que **não** copiar, timestamps) |
| Imagem de referência | `Reference_Images/<assunto>/` + registro em `index.json` |
| História | `Story_Information/` — bíblia, fatos estabelecidos (não contradizer), linha do tempo |

Campos importantes:
- `consistency_rules` (personagem/cenário): o que **nunca** muda sem instrução.
- `intentional_changes` / `permanent_changes`: mudanças deliberadas, sempre com o episódio de origem.
- `voice_id` no personagem liga à voz estabelecida.

Para ver tudo de uma série num resumo (útil para a IA antes de produzir):

```
node Video_Editor/CLI/vw.mjs context <série>
```

## Continuidade

Ao **finalizar** um episódio:
1. Liste em `Episode_NNN/Notes/episode_notes.md` → "Candidatos a continuidade" o que mudou.
2. Para cada item, classifique: só deste episódio · útil no futuro · **permanente**.
3. Permanentes: acrescente em `Continuity_Notes/continuity_log.md` (nunca apague entradas antigas), atualize
   `current_state.md` e, se for o caso, o `character.json`/`environment.json`/`voice.json` (em `intentional_changes`).
4. Em dúvida: registre em `pending_suggestions.md` e decida depois. Nada é alterado silenciosamente.

## Independência entre séries

Cada série tem suas próprias referências. Para compartilhar algo de propósito (ex.: uma vinheta comum), coloque em
`Shared_Resources/` e referencie como `@shared/...` no manifesto.
