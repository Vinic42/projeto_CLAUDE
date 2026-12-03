# External_Tools — arsenal de integrações

Adaptadores e automações para ferramentas externas: download e análise de referências, transcrição, vozes, 3D,
cadastro central de ferramentas e cotas. Tudo é operado pelo `vw` (`node Video_Editor/CLI/vw.mjs tools|ref|voice|3d`).
O projeto funciona sem esta pasta (o `vw` só perde esses comandos). Guia de uso: `Documentation/08_Arsenal_Externo.md`.

```
External_Tools/
├── Configuration/  tools.json (cadastro: categoria, licença, cota, controles, alternativas) · install.ps1 ·
│                   secrets.env.example (copie para secrets.env — ignorado pelo git)
├── Integrations/   registry.mjs (disponibilidade, segredos, consumo, bloqueio por cota, autorização de uso pago,
│                   escolha com alternativas, execução de Python) · cli.mjs (comandos do vw)
├── Download/       references.mjs (yt-dlp/arquivo → biblioteca de referências, deduplicação, relatório)
├── Transcription/  transcribe.py (WhisperX; alternativa faster-whisper)
├── Video_Analysis/ scenes.py (PySceneDetect + OpenCV: cortes, movimento de câmera, frames, folhas de contato)
├── Voice/          voice_manager.mjs (fichas de voz, direção vocal → controles reais, pausas, loudness, verificação)
│                   engines/local_tts.py (kokoro, chatterbox, qwen3-tts) · engines/elevenlabs.mjs · verify.py
├── 3D/             three_d.mjs · templates/blender (scene.py + project.json) · templates/three (index.html) ·
│                   vendor/three (three.js r187, MIT)
├── Audio/          (reservado: processamento de áudio além da voz; hoje feito pelo FFmpeg dentro dos módulos)
├── Tests/          arsenal.test.mjs (node --test External_Tools/Tests/ ; XT_SLOW=1 inclui IA e Blender)
├── Logs/           status.json · usage.jsonl · authorizations.json (não versionados)
└── Runtime/        venvs/<motor>/ e models/ (Hugging Face, torch) — NÃO versionado, recriável com install.ps1
```

## Onde ficam os dados
- Referências: `Shared_Resources/References/<ref_id>/` + `index.json` (fora do git). Ligação a uma série:
  `Series/<s>/Series_References/Reference_Videos/index.json` aponta para `@shared/References/...` (sem copiar o vídeo).
- Falas: `Episodes/<ep>/Audio/Voice/<line_id>.wav` · tempos por palavra `Production/audio/<line_id>.words.json` ·
  registro `Production/audio/voice_lines.json` (motor, voz, direção aplicada/não aplicada, verificação, histórico).
- 3D: `Episodes/<ep>/Production/<cena>_3d/` → `Generated_Clips/<cena>[_vNNN].mp4`.
- Temporários: `Video_Editor/Cache/voice|3d/`.

## Um ambiente Python por motor
Cada motor pesado tem seu venv (`core`, `whisperx`, `kokoro`, `chatterbox`, `qwen3tts`) porque exigem versões
diferentes do torch (ex.: Chatterbox fixa torch 2.6). Os scripts Python recebem argumentos/arquivo JSON e imprimem
**uma linha JSON** final (`{"ok": true, ...}`); o Node chama com `runPy(venv, script, args)`. Python roda com `-I -X utf8`.

## Cadastrar uma ferramenta nova
1. Item em `Configuration/tools.json`: `id`, `category`, `kind` (local|api|hosted), `priority` (menor = preferida),
   `check` (`venv`+`module` · `command` · `env` · `blender` · `platform` · `always`), `license`, `quota`
   (`null` se local; senão `free_amount`, `unit`, `paid_requires_authorization`), `controls`, `alternatives`.
2. Adaptador com entrada/saída padronizadas na pasta da categoria.
3. Teste em `Tests/arsenal.test.mjs`.

### Novo motor de voz
- Local em Python: uma função `run_<motor>(job)` em `Voice/engines/local_tts.py` (recebe `chunks[{text,out}]`,
  `voice`, `language`, `params`; grava WAVs) + venv em `ENGINE_VENV` (voice_manager.mjs).
- API: módulo em `Voice/engines/<motor>.mjs` com `synthesizeChunks(chunks, {voice, params})`; consulte cota antes,
  registre consumo com `logUsage`, chame `markLimited` em erro de limite, e recuse plano pago sem `paidAuthorization`.
- Em `compileDirection` (voice_manager.mjs), traduza a direção só para controles que o motor realmente tem e liste o
  resto em `unsupported`.

### Trocar a ferramenta principal de transcrição
`priority` em tools.json (categoria `transcription`) e/ou `--engine` em `vw ref transcribe`. Saída sempre no formato
de `transcribe.py` (segments/words/pauses).
