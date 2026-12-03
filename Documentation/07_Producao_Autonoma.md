# Produção autônoma supervisionada

**Você** dirige, assiste e aprova pelo chat. **O Claude** produz, monta, corrige e finaliza.
Procedimento detalhado que o Claude segue: `.claude/skills/produzir-episodio/SKILL.md`.

```
"Produza o próximo episódio de <série>"
  → Claude consulta referências/continuidade → roteiro → produz cada cena com a ferramenta mais adequada
  → registra os segmentos no manifesto → publica o preview (nada é renderizado) → abre o player de revisão
  → você assiste e comenta no chat ("00:18 o rosto deforma")
  → Claude localiza, corrige só o necessário, publica nova revisão (o player atualiza sozinho)
  → … repete …
  → você: "Aprovado, pode renderizar." (ou botão "Aprovar esta versão" no player)
  → Claude faz o render final, verifica o arquivo, organiza e atualiza a continuidade
```

## O que você faz
1. Pede o episódio no chat.
2. Assiste no **player de revisão** (abre sozinho; ou `http://127.0.0.1:3100/review#/<série>/<episódio>`).
   Controles: espaço, ←/→ frame a frame, J/L ±5 s, ↑/↓ cortes, A/B + "Repetir trecho", tela cheia (F).
   O topo mostra o **estado** e qual **revisão nº / montagem** está na tela; se o Claude publicar outra, a tela recarrega.
3. Comenta no chat. "Copiar referência do momento" (C) copia algo como `Episode_003 @ 00:18.400 (scene_004 v2) · revisão nº 3 —`.
4. Aprova explicitamente quando estiver tudo certo.

Você não precisa abrir terminal, editar JSON, usar o editor ou mover arquivos. O editor completo continua disponível
(botão "Editor" no player) se um dia quiser mexer você mesmo.

## Estados do episódio

| Estado | Significado |
|---|---|
| Em produção | Claude criando o episódio |
| Pronto para revisão | 1º preview publicado |
| Em revisão | você está avaliando |
| Correção em andamento | Claude alterando (qualquer mudança na montagem leva para cá e cancela uma aprovação) |
| Preview atualizado | nova revisão publicada |
| Aprovado | você aprovou explicitamente a revisão na tela |
| Render final em andamento | gerando o vídeo final |
| Finalizado | vídeo final gerado **e verificado** em `Renders/Final/` |

## Garantias (implementadas no código, não só nas instruções)
- **Sem render completo antes da aprovação**: `vw render-final`, o botão Exportar e a API recusam enquanto o episódio não
  estiver "Aprovado". Durante a revisão só existem prévias de **trechos** (< 90% da duração) em `Review/Previews/`.
- **A aprovação vale para uma versão exata**: guarda a *fingerprint* da montagem (timeline + configurações + tamanho/data
  de cada arquivo). Se qualquer coisa mudar — inclusive um arquivo trocado no disco — o render final é recusado.
- **Aprovar exige** a citação da sua mensagem (chat) ou o clique no botão do player, e só é possível na versão publicada.
- **Finalizado** só depois do render concluído e verificado (duração, resolução, áudio, decodificação completa, sha256).
  Episódio finalizado não é alterado sem reabertura explícita (que exige nova aprovação).
- O Claude não pode marcar um problema como "Verificado" — isso é seu.

## Métodos de produção (escolhidos pelo Claude por cena)
Disponíveis nesta máquina: **HyperFrames** (HTML/CSS/GSAP → MP4), **FFmpeg**, **vozes** Kokoro/Chatterbox/Qwen3-TTS
(locais, gratuitas), ElevenLabs (opcional, cota) e TTS do Windows (rascunho), **3D** com Blender ou Three.js — ver
[08_Arsenal_Externo.md](08_Arsenal_Externo.md). O Remotion foi testado em 2026-12-01, mas o projeto de exemplo foi removido em 2026-12-02;
pode ser reinstalado se necessário. Geração de vídeo/imagem por IA só com uma
ferramenta disponível e autorizada por você (pode ter custo). Todos convergem no manifesto: cada cena é um arquivo em
`Generated_Clips/` com o método, a ferramenta, o projeto de origem (`Production/`) e o comando registrados — por isso a
correção de uma cena volta direto à ferramenta certa.

## Comandos usados pelo Claude (referência)
`vw state` · `vw preview` · `vw locate` · `vw frame` · `vw issue add|set|list` · `vw edit` · `vw next-file` ·
`vw add-segment` · `vw replace-segment` · `vw tts` · `vw render-preview` · `vw approve` · `vw render-final` · `vw server`.
Ajuda completa: `node Video_Editor/CLI/vw.mjs`.
