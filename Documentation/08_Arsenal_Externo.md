# Arsenal externo: referências, transcrição, vozes, 3D e cotas

Ferramentas que o Claude opera pelo `vw` para analisar vídeos de referência, narrar com vozes melhores que as do
Windows, criar cenas 3D e controlar o uso de serviços com cota. Você só conversa no chat; código e detalhes técnicos em
`External_Tools/README.md`.

## Como pedir pelo chat
| Você diz | O que acontece |
|---|---|
| "Analise este vídeo como referência: <link>" (vários links = fila) | metadados → verificação de permissão → download (≤ 720p) → áudio → transcrição com tempos por palavra → cenas e frames → o Claude olha as folhas de contato e descreve cada cena → relatório |
| "Analise este arquivo como referência" (arquivo na pasta do projeto) | mesmo fluxo, sem download |
| "Use a referência X na série Y" | a referência é ligada a `Series_References/Reference_Videos/index.json` |
| "Produza o episódio…" | as falas saem de `Scripts/dialogue.json` com direção vocal, na voz registrada de cada personagem |
| "Compare as vozes para o narrador" | amostras do mesmo texto em cada motor, para você ouvir e escolher |
| "Quanto já gastei?" / "Qual a cota do ElevenLabs?" | `vw tools usage` / `vw tools quota elevenlabs` |
| "Pode usar o ElevenLabs pago até N créditos" | só com essa frase sua o uso pago é liberado (`vw tools authorize`) |

## Referências (`vw ref`)
- Biblioteca única: `Shared_Resources/References/<ref_id>/` (fora do git) com `source/original.mp4`, `audio.wav`,
  `metadata.json` (URL, autor, licença declarada, duração…), `transcript.json`, `scene_analysis.json`,
  `timestamps.json` (linha do tempo fala × cena + estatísticas de ritmo), `frames/` e `reference_report.md`.
- **Permissão**: só conteúdo público/não listado; sem login, cookies, contas ou contorno de DRM/paywall/restrição.
  Privado, exige login, DRM, ao vivo, > 3 h ou > 2 GB → não baixa e explica (arquivos grandes/longos: pergunta antes).
  Se não for possível, envie o arquivo e o mesmo fluxo roda a partir dele.
- **Duplicados**: o mesmo vídeo (plataforma + id) ou o mesmo arquivo (sha256) não é baixado/processado de novo.
- **Relatório**: cenas (tempo, duração, movimento de câmera estimado, % com fala, descrição visual feita pelo
  Claude), ritmo (cortes/min, duração média, cortes em pausas da fala, palavras/min), linha do tempo e transcrição.
  Serve de inspiração estrutural: o relatório marca o que não copiar (personagens, textos, marcas, músicas, imagens).
- Falantes: identificados só com `HF_TOKEN` (gratuito) em `External_Tools/Configuration/secrets.env`; sem ele a
  transcrição sai sem rótulos de falante.

Comandos: `vw ref analyze <links|arquivos> [--series S] [--section 0:00-1:30] [--language pt] [--model small|medium]`
· `ref inspect <link>` · `ref list` · `ref show <id>` · `ref note <id> <cena> --desc ...` · `ref link <id> <série>`.

### Medição objetiva (`vw ref measure` / `vw ref compare`)
Princípio: não opinar sobre um estilo, **medir**, porque um número dá para reproduzir. A ferramenta analisa **todos os
frames** (sem amostragem) e grava em `<ref>/measure/` (ou `Video_Editor/Cache/measure/<nome>/` para um vídeo solto, como um render nosso):
- **Câmera**: rastreio LK + afim (translação, zoom, rotação) por par de frames **e** numa janela de 10 frames. A janela
  pega push-ins lentos, que se perdem no ruído de um par. Também mede a suavização (frames de 10% a 90% do pico, na
  entrada e na saída) e o perfil médio da velocidade alinhado no pico. Movimento rápido demais para rastrear (whip,
  borrão) conta como movimento.
- **Cortes secos** = pico isolado de diferença sem movimento global que o explique. Glides rápidos, flashes e
  crossfades não contam como corte. Crossfades são contados à parte (estimativa).
- **Cor e luz** por frame: luma, contraste, ponto de preto e de branco, preto puro, saturação, a*/b* das sombras e dos
  realces (sombra azulada / realce quente). Há também a estimativa de **traço de nanquim** (bordas com linha escura) e a
  nitidez centro × bordas (profundidade de campo).
- **Fala**, se houver transcrição com palavras: palavras/s, silêncio, maior pausa, primeira palavra.
- **Saídas**: `measure.md` (relatório), `measure.json`, `frames.csv` (uma linha por frame), `camera.png`, `color.png`,
  `profile.png` e `sheets/` (folhas de contato com todos os frames a cada 2 s, cortes com borda vermelha).

`vw ref compare <A,...> <B,...>` compara as métricas de A (uma ou mais referências, usando a mediana entre elas) com as
de B (por exemplo, nosso render) e marca ✔/✖ conforme a tolerância. Também sobrepõe o perfil de câmera e grava tudo em
`compare.md` em `Video_Editor/Cache/compare/`. Use em todo ciclo de "deixar igual à referência": medir as referências,
renderizar trechos, comparar e corrigir o que estiver ✖.
Calibração (2026-12-03, vídeo sintético com movimentos conhecidos): push-in de 8% medido como 7,4%, pan de 20% medido
como 19,8%, corte detectado no frame exato. Em 3 shorts reais, 14 de 15 cortes conferidos visualmente estavam certos.
O erro foi a troca de uma tela dentro da cena, contada como corte. Velocidade: ~7 a 10 frames/s de vídeo.

## Vozes (`vw voice`)
### Fichas de voz
`Series_References/Voices/<id>/voice.json` ganhou `preferred_engine`, `engines.<motor>` (voz e ajustes em cada motor),
`fallback_order` e `default_direction` (o formato antigo `tool` continua aceito). Personagem recorrente usa sempre o
motor e a voz da ficha. **Se o motor estiver indisponível, nada é trocado em silêncio**: o Claude informa a alternativa,
o que muda (timbre, controles, licença) e só troca com sua confirmação, registrando em `history`.

### Voz padrão do narrador (séries novas)
Escolhida por você em 2026-12-02: **Chatterbox masculino expressivo** (amostra `9_chatterbox_masc_expressivo`). Toda série
criada com `vw new-series` já vem com a ficha `Voices/narrador/voice.json`, que usa a referência
`Shared_Resources/Voice_Samples/narrador_masc_expressivo_ref.wav` (sintética, uso livre). A alternativa, se o Chatterbox
cair, é o Kokoro `pm_alex`: mesmo timbre de origem, menos expressivo, e só com sua aprovação. A série **Como_Funciona
mantém a narradora** (Windows), sem alterações.
Amostras de referência ficam em `Shared_Resources/Voice_Samples/` (README com origem e licença de cada uma).

### Roteiro com direção vocal: `Scripts/dialogue.json`
```json
{ "format": "dialogue/1", "speakers": { "narrador": "narrador" },
  "lines": [ { "line_id": "scene_001_l01", "scene_id": "scene_001", "speaker": "narrador",
    "text": "Às vezes, as maiores mudanças começam quando menos esperamos.",
    "voice_direction": { "emotion": "serenidade", "intensity": 0.4, "pace": "lento", "intonation": "calorosa",
      "emphasis": ["maiores mudanças"], "pauses": [{ "after": "começam", "duration_ms": 500 }], "volume": "normal",
      "intent": "abrir com calma" } } ] }
```
Emoções: alegria, tristeza, surpresa, serenidade, curiosidade, medo, confianca, entusiasmo, irritacao, tensao, neutral
(nomes em inglês também valem). Pausas também no texto: `[pausa 500]`.

### O que cada motor faz de verdade com a direção
| Controle | Kokoro | Chatterbox | Qwen3-TTS | ElevenLabs | Windows |
|---|---|---|---|---|---|
| Pausas | silêncio real entre trechos (todos) | ✔ | ✔ | ✔ | ✔ |
| Velocidade | nativo | pós-processamento (atempo) | instrução | nativo (0,7–1,2) | nativo (rate) |
| Emoção | ✖ | só intensidade expressiva (exaggeration/cfg) | instrução em linguagem natural | stability/style; etiquetas reais no `eleven_v3` | ✖ |
| Ênfase / entonação | ✖ | ✖ | instrução | entonação só no v3 | ✖ |
| Volume | pós-processamento (todos) | ✔ | ✔ | ✔ | ✔ |

Nada é "fingido": o que o motor não suporta aparece como **não aplicado** no resultado e em `voice_lines.json`.
Todas as falas saem normalizadas (−18 LUFS, 48 kHz) para manter o volume igual entre motores e episódios.

### Verificação automática
Cada fala gerada é transcrita de volta (WhisperX) e comparada ao texto: palavras trocadas/faltando (pronúncia),
corte no final, silêncio no início/fim, clipping e pausas pedidas × medidas. Motores com variação (Chatterbox, Qwen)
tentam de novo até 3 vezes e ficam com a melhor. As palavras com tempo viram `Production/audio/<fala>.words.json`
(legendas sincronizadas). Correção: só a fala com problema é regenerada (`--only`), como nova versão.
`vw voice script` gera **em lote**: o modelo carrega uma vez para todas as falas do mesmo motor/voz, a verificação roda uma vez para todas, e só as reprovadas voltam para nova tentativa (ep. 1 do Efeito Cascata: 9 falas em 27 min no Chatterbox, CPU). Ruído depois da última palavra é cortado automaticamente; números por extenso × algarismos não contam como erro.
**A naturalidade não é medida automaticamente** — ela é julgada por você ouvindo (`vw voice compare`).

Comandos: `vw voice engines` · `voice script <s> <e> [--only l1,l2] [--engine E]` · `voice say ...` ·
`voice check <wav> --text ...` · `voice compare --text ... [--engines a,b]`.

## 3D (`vw 3d`)
- **Blender** (cenas, objetos, luz, câmera, render): `vw 3d new <s> <e> <cena> --kind blender` cria
  `Production/<cena>_3d/` com `project.json` (objetos, câmera com keyframes, luzes; importa .glb/.fbx/.obj/.blend) e
  `scene.py` (editável). `vw 3d render <s> <e> <cena> [--preview]` renderiza sem abrir o Blender.
- **Three.js** (3D leve integrado a HTML/CSS/GSAP): `--kind three` cria um projeto HyperFrames com three.js local.
- Saída sempre com nome novo em `Generated_Clips/`; o comando imprime o `vw add-segment/replace-segment` a registrar.
- Recursos 3D reutilizáveis: `Series_References/3D_Assets/` (da série) ou `Shared_Resources/3D_Assets/`.
- O Claude escolhe por cena entre Blender, Three.js, HyperFrames, FFmpeg etc.; 3D só quando melhora o resultado.

## Ferramentas, cotas e custos (`vw tools`)
- `vw tools` lista cada ferramenta: disponível ou não (e por quê), versão, tipo, licença, cota e alternativas.
- Consumo de cada chamada em `External_Tools/Logs/usage.jsonl`; créditos são **estimativas locais**, não oficiais.
  ElevenLabs tem consulta oficial (`vw tools quota elevenlabs`), feita automaticamente antes de cada geração.
- **Nenhum uso pago sem sua autorização**: se a conta não estiver no plano gratuito, ou a cota gratuita não bastar,
  a geração é recusada e o Claude apresenta a alternativa gratuita e as diferenças. Erro de limite bloqueia a ferramenta
  temporariamente e o gerenciador passa para a próxima. Nada de contas extras ou truques para contornar limites.
- Segredos (`ELEVENLABS_API_KEY`, `HF_TOKEN`) em `External_Tools/Configuration/secrets.env` ou variáveis de ambiente,
  nunca no git.

## Hardware desta máquina e o que roda bem (medido em 2026-12-02)
Ryzen 7 5700U (8 núcleos) · 11,4 GB RAM · GPU integrada AMD sem CUDA · Windows 10 · 178 GB livres.
Ver a tabela de avaliação abaixo (atualizada a cada teste).

| Ferramenta | Classificação nesta máquina | Teste real (2026-12-02) |
|---|---|---|
| yt-dlp 2026.11.23 | local, fácil | metadados + licença lidos; 1 min de vídeo CC-BY baixado (480p); duplicado reconhecido; link inexistente/ftp recusados com motivo |
| WhisperX 3.8.6 (small, CPU int8) | local, fácil | 10 s de narração pt-BR: texto 100% correto, palavras alinhadas (wav2vec2) em ~1,5 min incl. carregar modelos. Diarização: precisa de HF_TOKEN (não testada) |
| PySceneDetect 0.7.3 + OpenCV | local, fácil | cortes exatos em vídeo sintético e em motion graphics com mesmo fundo (três detectores combinados); câmera estimada (estática, zoom, pan/tilt) — rótulo é estimativa |
| Kokoro-82M | **local, fácil — motor padrão recomendado** | frase de 5 s em ~30–60 s incl. carregar; WER 0%, pausas ±50 ms; sem controle de emoção |
| Chatterbox Multilingual 0.1.7 | local, com limitações (lento) | ~4 min por frase de 5 s; **precisa de amostra pt-BR**: com a voz padrão inventou palavras nas 3 tentativas (a verificação barrou); com referência pt-BR, WER 0% na 1ª; com exaggeration 0,7 continua correto e fica mais expressivo. **A expressividade vem da amostra** |
| Qwen3-TTS 0.6B CustomVoice | local, com limitações (lento) | ~2 min por frase de 5 s (~4 GB RAM); WER 0%, pausa 565/500 ms; **único local que aceita emoção/entonação/ênfase por instrução** (timbres prontos com sotaque estrangeiro em pt). **Modo clonagem** (amostra pt-BR): WER 0%, sem sotaque, mas sem instrução de emoção |
| Qwen3-TTS 1.7B / VoiceDesign | não recomendado (11 GB RAM, CPU) | não instalado |
| ElevenLabs | API (cota gratuita ~10 mil créditos/mês, sem uso comercial no plano free) | adaptador pronto e bloqueios testados sem chave; **geração real não testada: falta sua chave** |
| TTS do Windows | local, fácil (robótico) | WER 0%; só rascunho |
| Blender 5.3 | local, com limitações | **EEVEE não funciona nesta GPU** (driver AMD de 2021); Cycles em CPU: ok (~1,3 s/quadro a 25%; estimado ~20 s/quadro em 1080×1920) |
| Three.js r187 no HyperFrames | **local, fácil — 3D padrão recomendado** | 4 s em 1080×1920 renderizados em ~48 s, com sombras |

Espaço ocupado: ~17,5 GB no total (ambientes Python 8,2 GB · modelos 8,5 GB · Blender 0,9 GB · Python 0,1 GB).

## Instalação / reinstalação
`powershell -ExecutionPolicy Bypass -File External_Tools\Configuration\install.ps1` (Python 3.12 + ambientes; gratuito).
Blender: `winget install BlenderFoundation.Blender`. Modelos baixam no primeiro uso para `External_Tools/Runtime/models/`.
Testes: `node --test External_Tools/Tests/` (rápidos) · com `XT_SLOW=1` inclui IA e Blender.
