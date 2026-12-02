# Manifesto de vídeo (formato v1)

Arquivo: `Series/<série>/Episodes/<episódio>/Project_Data/manifest.json`

O manifesto é a **ponte entre a produção e o editor**. A produção (IA, scripts, Remotion, qualquer
ferramenta) escreve o manifesto; o Video_Editor só o **lê** e monta a timeline automaticamente.
O editor não depende de nenhuma ferramenta de geração — só deste formato e de arquivos de mídia comuns.

## Fonte da verdade: manifesto × edição

| Arquivo | Quem escreve | Conteúdo |
|---|---|---|
| `Project_Data/manifest.json` | Produção (IA / `vw build-manifest` / `vw replace-segment`) | Sequência de produção: segmentos, arquivos, ordem, durações reais |
| `Project_Data/edit.json` | Video_Editor (botão Salvar) | Sua edição não destrutiva: cópia da timeline + cortes, movimentos, volumes, marcas |
| `Project_Data/History/` | Ambos | Backups automáticos (`manifest_<data>.json`, `edit_<data>.json`) |

- Ao abrir um episódio sem `edit.json`, o editor mostra a sequência do manifesto.
- Ao salvar, o editor cria/atualiza `edit.json` guardando em `base_manifest` o hash e a revisão do manifesto usado.
- Se a produção mudar o manifesto depois (ex.: regenerou um segmento), o editor avisa ao abrir e oferece:
  **Aplicar atualizações** (troca os arquivos dos segmentos substituídos na sua edição, mantendo seus cortes),
  **Manter minha edição** ou **Recomeçar do manifesto**.

## Estrutura

```json
{
  "manifest_version": 1,
  "project_id": "Demo_Series__Episode_001",
  "series_id": "Demo_Series",
  "episode_id": "Episode_001",
  "project_name": "Série Demo",
  "episode_name": "Episode_001",
  "title": "O começo",
  "revision": 3,
  "created_at": "2026-12-01T20:26:52.000Z",
  "updated_at": "2026-12-01T20:34:47.000Z",
  "generator": { "name": "vw build-manifest", "notes": "" },
  "settings": {
    "resolution": { "width": 1080, "height": 1920 },
    "frame_rate": 30,
    "aspect_ratio": "9:16",
    "audio_sample_rate": 48000,
    "background_color": "#000000"
  },
  "segments": [
    {
      "segment_id": "scene_003",
      "name": "Luna encontra o mapa",
      "order": 3,
      "version": 2,
      "current_source": "Generated_Clips/scene_003_v002.mp4",
      "scene_description": "Luna abre o baú na sala",
      "characters": ["luna"],
      "environment": "sala_da_casa",
      "script_ref": "Scripts/script.md#scene_003",
      "generation_status": "generated",
      "review_status": "not_reviewed",
      "notes": "",
      "history": [
        { "version": 1, "source": "Generated_Clips/scene_003.mp4", "replaced_at": "2026-12-01T20:34:47Z", "reason": "ISS-001: cachecol" }
      ]
    }
  ],
  "timeline": {
    "tracks": [
      {
        "track_id": "video_01", "track_type": "video", "name": "V1", "role": "video",
        "clips": [
          {
            "clip_id": "scene_003",
            "segment_id": "scene_003",
            "name": "Luna encontra o mapa",
            "source": "Generated_Clips/scene_003_v002.mp4",
            "media_type": "video",
            "timeline_start": 9.0,
            "source_in": 0,
            "source_out": 3.5,
            "duration": 3.5,
            "volume": 1,
            "muted": false
          }
        ]
      },
      { "track_id": "voice_01", "track_type": "audio", "name": "Voz", "role": "voice", "clips": [] },
      { "track_id": "music_01", "track_type": "audio", "name": "Música", "role": "music", "volume": 0.6, "clips": [] }
    ]
  }
}
```

### Campos gerais

| Campo | Obrigatório | Descrição |
|---|---|---|
| `manifest_version` | sim | Inteiro. Versão do **formato** (hoje: 1). |
| `project_id`, `series_id`, `episode_id` | recomendado | IDs; o editor avisa se não baterem com as pastas. |
| `revision` | recomendado | Inteiro incrementado a cada alteração da produção (as ferramentas `vw` fazem isso). |
| `settings.resolution` | sim | `width`/`height` inteiros. |
| `settings.frame_rate` | sim | FPS da sequência (1–240; 23.976/29.97 aceitos). |
| `settings.aspect_ratio` | não | `"9:16"`, `"16:9"`, `"1:1"`… (avisa se não bater com a resolução). |
| `settings.audio_sample_rate` | não | Padrão 48000. |
| `settings.background_color` | não | `#RRGGBB` usado em espaços vazios no render (padrão preto). |
| `segments[]` | não | Metadados de cada segmento gerado (descrição, personagens, cenário, versão, histórico, status). |
| `render` | não | Livre, para preferências de render da produção. |

### Trilhas (`timeline.tracks[]`)

| Campo | Descrição |
|---|---|
| `track_id` | Único (ex.: `video_01`, `voice_01`). |
| `track_type` | `video` ou `audio`. Trilhas de vídeo posteriores ficam **por cima** das anteriores. |
| `role` | `video`, `overlay`, `voice`, `narration`, `dialogue`, `music`, `sfx`, `ambience`, `other`. |
| `name`, `volume` (0–4), `muted` | Opcionais. |

### Clipes (`clips[]`)

| Campo | Descrição |
|---|---|
| `clip_id` | Único em todo o manifesto. Letras, números, `_`, `-`, `.` (máx. 80). |
| `segment_id` | Liga o clipe a um segmento de `segments[]` (usado na revisão e nas substituições). |
| `source` | Caminho **relativo** do arquivo (ver abaixo). |
| `timeline_start` | Segundos: onde o clipe começa na sequência. |
| `source_in` / `source_out` | Segundos dentro do arquivo: trecho usado. `source_in` padrão 0. |
| `duration` | Opcional; se presente deve ser igual a `source_out − source_in` (senão é erro). |
| `volume`, `muted`, `notes` | Opcionais. `characters`, `environment`, `scene_description`, `script_ref`, `generation_status`, `review_status` são preservados como metadados. |

Simultaneidade (voz + vídeo + música) = clipes em trilhas diferentes com tempos que se cruzam.
Espaços vazios = intervalos sem clipe (no render ficam com `background_color`).
Sobreposição **na mesma trilha** gera aviso (use outra trilha).

## Caminhos

Sempre relativos — o projeto continua funcionando se a pasta do workspace for movida.

| Forma | Resolve para |
|---|---|
| `Generated_Clips/scene_001.mp4` | pasta do episódio |
| `@series/Series_References/Voices/voz_luna/samples/a.wav` | pasta da série |
| `@shared/Music/tema.mp3` | `Shared_Resources/` |
| `@workspace/qualquer/caminho` | raiz do workspace |

Proibido: caminhos absolutos (`C:\...`), URLs e caminhos que saiam do workspace (`../../..`).

Formatos: vídeo `.mp4 .mov .webm .mkv .m4v`; áudio `.wav .mp3 .m4a .aac .ogg .opus .flac`; imagem `.png .jpg .jpeg .webp`
(imagens precisam de `duration`). Para o preview no navegador prefira **H.264 + AAC em MP4** (o editor avisa sobre codecs que o
navegador pode não tocar, como ProRes/HEVC; o render com FFmpeg funciona com eles).

## Validação

Feita ao abrir o episódio, após cada edição e pelo comando:

```
node Video_Editor/CLI/vw.mjs validate <série> <episódio>
```

Verifica: estrutura e versão, IDs únicos, caminhos válidos, **arquivos existentes**, formato suportado,
compatibilidade trilha × mídia, leitura real com FFprobe (arquivo corrompido), `source_out` dentro da duração real do
arquivo, `duration` coerente, sobreposições, espaços, ordem × `segments[].order`.

- **Erros** impedem uma montagem confiável: o editor mostra a lista e só abre se você escolher "Abrir mesmo assim"
  (clipes com problema ficam vermelhos). Nada é substituído silenciosamente.
- **Inferência**: se `source_out` e `duration` faltarem, o editor usa a duração real do arquivo e marca o valor
  como *inferido* (campo `inferred`), diferenciando-o do que foi declarado.

## Criar e atualizar o manifesto (lado da produção)

```
node Video_Editor/CLI/vw.mjs build-manifest <série> <episódio>        # a partir dos arquivos reais
node Video_Editor/CLI/vw.mjs replace-segment <série> <episódio> scene_003 Generated_Clips/scene_003_v002.mp4 --reason "..."
```

- `build-manifest`: lê `Generated_Clips/` (ordem pelo `order` existente ou pelo nome), usa durações reais (FFprobe),
  alinha `Audio/Voice` e `Audio/SFX` ao segmento cujo id prefixa o nome (`scene_002_fala.wav` → início de `scene_002`),
  coloca a primeira música em 0 s. O que não dá para posicionar com segurança é **listado, não inventado**.
  Preserva metadados de segmentos já existentes e faz backup do manifesto anterior.
- `replace-segment`: registra nova versão (o arquivo antigo fica), incrementa `version`, guarda `history`,
  atualiza os clipes e desloca os seguintes da trilha se a duração mudou (`--no-ripple` para não deslocar).

Uma IA também pode escrever o manifesto diretamente seguindo este documento — e deve rodar `vw validate` depois.

## Versionamento e compatibilidade

- `manifest_version` muda só em alterações **incompatíveis**; campos novos opcionais não mudam a versão.
- O editor lê versões antigas com migração **em memória** (o arquivo não é alterado).
  `vw migrate <série> <episódio>` regrava no formato atual, com backup em `Project_Data/History/`.
- Um manifesto com versão maior que a suportada é recusado com mensagem pedindo atualização do editor.
- `edit.json` tem versão própria (`edit_format_version`) e o mesmo mecanismo de migração.
