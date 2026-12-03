# Changelog

## Medição de estilo — 2026-12-03 (sem mudança de versão do editor; formatos inalterados)
- `vw ref measure <ref_id|vídeo>` (`External_Tools/Video_Analysis/measure.py`) mede todos os frames: câmera (inclui
  push-in lento) e suavização, cortes secos × crossfades, cor e luz, traço de nanquim, profundidade e palavras/s.
  Gera relatório, CSV por frame, gráficos e folhas de contato.
- `vw ref compare <A,...> <B,...>` compara as métricas com tolerâncias (✔/✖) e sobrepõe o perfil de câmera.
- Referência de método: repositório MIT `mromidev/claude-animated-shorts`, clonado em
  `External_Tools/Third_Party/claude-animated-shorts/` (só leitura; nada dele é executado sem revisão).

## Arsenal externo — 2026-12-02 (sem mudança de versão do editor; formatos inalterados)
- `vw` carrega `External_Tools/Integrations/cli.mjs` se existir: comandos `tools`, `ref`, `voice`, `3d`
  (ver `Documentation/08_Arsenal_Externo.md`). Sem a pasta, o `vw` funciona como antes.
- Modelos: `Scripts/dialogue.json` (falas com direção vocal) no episódio; ficha de voz ganhou `preferred_engine`,
  `engines`, `fallback_order`, `default_direction` (campo `tool` antigo continua aceito).
- Séries novas já vêm com `Voices/narrador` (voz padrão escolhida pelo diretor); amostras `@shared/...` nas fichas;
  `vw context` mostra o motor preferido da ficha.

## 1.1.0 — 2026-12-01
Produção autônoma supervisionada (o Claude opera; o usuário dirige e aprova).
- Estados do episódio (`Core/episodeState.mjs`): produção → pronto para revisão → em revisão → correção →
  preview atualizado → aprovado → render final → finalizado, com histórico. `episode.json` v2; status antigos são
  convertidos em memória (antigo "approved" vira "in_review", pois não tinha registro de aprovação).
- Aprovação explícita com citação/clique, vinculada à fingerprint da montagem; qualquer mudança a cancela.
- Bloqueio do render final no núcleo, CLI, API e editor; durante revisão só prévias de trecho (< 90%) em `Review/Previews/`.
- Render final verificado (duração, resolução, áudio, decodificação completa, sha256) antes de marcar Finalizado.
- Montagem ativa (`Core/assembly.mjs`) editável pela CLI (`vw edit`), sincronização automática de edit.json com o manifesto.
- Player de revisão (`/review`): versão/rodada visível, atualização automática, A–B, cópia de referência, botão Aprovar.
- CLI: state, preview, approve, render-final, render-preview, server, timeline, locate, frame, edit, issue, next-file,
  add-segment, tts; `replace-segment` com metadados de produção.
- Metadados de produção por segmento (método, ferramenta, projeto de origem, comando) e pasta `Production/` no modelo.
- TTS local (`Media_Engine/tts.mjs`, vozes do Windows). Rota `/ws/` para servir projetos HTML com assets relativos.

## 1.0.0 — 2026-12-01
Primeira versão.
- Formatos: manifesto v1, edit.json v1, review.json v1, workspace v1.
- Preview multi-segmento/multi-trilha, timeline com miniaturas e waveforms, edição não destrutiva (mover, aparar,
  dividir, excluir/ripple, remover trecho I–O, trocar vizinhos, fechar espaços, volume/mudo), undo/redo, salvar com
  histórico, restaurar versões, detecção/aplicação de segmentos substituídos no manifesto.
- Revisão: problemas por timestamp/segmento/arquivo, status, relatório copiável e exportável.
- Render FFmpeg em segundo plano (H.264/AAC), sequência inteira ou intervalo, versão final.
- CLI `vw`: list, new-series, new-episode, add-ref, context, episode-info, validate, build-manifest,
  replace-segment, migrate, probe, report.
