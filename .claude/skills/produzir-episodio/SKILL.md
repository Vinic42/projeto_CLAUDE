---
name: produzir-episodio
description: Produzir, revisar, corrigir e finalizar episódios de séries de vídeo neste workspace, de forma autônoma, com o usuário como diretor. Use quando o usuário pedir para produzir/criar o próximo episódio de uma série, comentar erros de um preview ("no segundo 18…", "o áudio está baixo"), pedir correções, aprovar ("aprovado, pode renderizar") ou finalizar um episódio.
---

# Produzir episódio (fluxo autônomo supervisionado)

Você opera tudo; o usuário assiste ao preview e comenta pelo chat. CLI: `node Video_Editor/CLI/vw.mjs` (abaixo `vw`),
executada a partir da raiz do workspace. Informe o progresso em frases curtas; não peça autorização para decisões
operacionais. Pergunte só em: ambiguidade narrativa importante, decisão artística relevante, custo/serviço externo,
limitação técnica real, ação irreversível, aprovação final.

## 1. Identificar
- `vw list` → série e próximo episódio. "Próximo episódio" = maior número + 1 (`vw new-episode <série> --title "..."`).
- Leia pedido: duração, tom, eventos obrigatórios. Se o pedido for vago demais para a narrativa, proponha uma premissa curta
  e siga (não trave o trabalho esperando detalhes menores).

## 2. Consultar
- `vw context <série>`; leia os arquivos relevantes de `Series_References/` (personagens com `consistency_rules`,
  vozes, cenários, `Visual_Style/visual_style.md`, `Story_Information/`, `Continuity_Notes/`).
- Episódios anteriores só quando necessário (`vw episode-info <série> <episódio>`; frames com ffmpeg em pasta temporária).
- Anote em `Episodes/<ep>/Notes/episode_notes.md` o que consultou.

## 3. Planejar e roteirizar
- `Scripts/script.md`: cenas (`scene_001`…), ação, falas, câmera, duração de cada cena.
- Para cada cena escolha o método (qualidade, controle, facilidade de correção):
  | Método | Quando | Como |
  |---|---|---|
  | HyperFrames (HTML/CSS/GSAP) | motion graphics, personagens/vetores animados por código, texto, câmera 2D | projeto em `Production/<cena>_hf/` (`hyperframes init <pasta> -e blank --non-interactive --skip-skills --resolution portrait|landscape|square`), `hyperframes render <pasta> -o Generated_Clips/<arquivo>.mp4`. Carregue a skill `hyperframes` antes de escrever a composição. |
  | Remotion (React) | só se o HyperFrames não atender (não instalado) | criar um projeto de ferramenta com `npx create-video@latest` (internet), renderizar com `npx remotion render src/index.ts <Comp> <saída absoluta> --browser-executable="C:/Program Files/Google/Chrome/Application/chrome.exe"` e registrar no `workspace.json` |
  | FFmpeg / scripts | cortes, colagens, efeitos simples, imagens paradas com movimento | script em `Production/scripts/` |
  | Geração por IA (vídeo/imagem) | só se houver ferramenta disponível e autorizada (custo!) | prompts/parâmetros em `Production/<cena>_ai/` |
  | TTS | narração/falas | `vw tts --series <s> --episode <e> --voice-id <id> --text-file ... --out Audio/Voice/<cena>_fala.wav` (voz registrada) ou `--voice "Microsoft Maria Desktop"` |
- Caminhos de saída de ferramentas externas (hyperframes, remotion, ffmpeg) são relativos ao diretório atual: use o caminho
  completo `Series/<s>/Episodes/<e>/Generated_Clips/<arquivo>` (ou absoluto, ao rodar de dentro de outra pasta).
- Qualidade das vozes do Windows é de "voz de sistema": serve para rascunho e narração simples. Se a série exigir voz
  natural, avise o usuário e proponha a ferramenta (pode haver custo) antes de usá-la.
- Resolução/FPS do episódio: `vw timeline` (settings) ou `Series_Data/series.json`.

## 4. Produzir e montar
- Nome de arquivo sempre por `vw next-file <s> <e> <cena>` (nunca sobrescrever).
- Registrar cada cena: `vw add-segment <s> <e> <cena> <arquivo> --name "..." --desc "..." --characters a,b --environment x --method <m> --tool "<ferramenta versão>" --source Production/<pasta> --command "<comando>"`.
- Áudios: `vw edit <s> <e> add voice_01|music_01|sfx_01 Audio/... <início|end>`; volumes `vw edit ... volume <clip|trilha> <v>`.
- Ajustes: `vw edit <s> <e> split|move|trim|delete|remove-range|swap|close-gaps|mute ...`. O editor gráfico é opcional.
- Confira: `vw timeline <s> <e>` (0 erros), `vw frame <s> <e> <t>` para olhar frames-chave (leia a imagem).
  Verifique sincronia fala/cena, duração das falas vs. cenas, volumes.

## 5. Preview para o diretor
- `vw preview <s> <e>` → publica a rodada nº N e abre o player de revisão (janela do navegador; se já estiver aberto, ele
  atualiza sozinho). Nada é renderizado. Se o comando não conseguir abrir janela, dê o link impresso.
- Diga ao usuário: o que foi feito, duração, rodada nº N, e que ele pode comentar por timestamp no chat.

## 6. Feedback → correção (repita até a aprovação)
1. Para cada comentário: `vw locate <s> <e> <t>` (clipe, segmento, versão, arquivo, tempo no arquivo, método de produção).
   Se precisar ver: `vw frame <s> <e> <t>` e leia a imagem.
2. Registre: `vw issue add <s> <e> --at <t> --type <tipo> --desc "<problema>" --suggestion "<correção>" --quote "<fala do usuário>"`.
3. Corrija com o método mais eficiente, só o trecho afetado:
   - montagem (corte cedo, duração, ordem, volume): `vw edit ...`
   - conteúdo da cena: corrija o projeto de origem e gere NOVA versão (`vw next-file`) → `vw replace-segment <s> <e> <cena> <novo> --reason "ISS-00X: ..." --method ...`
4. `vw issue set <s> <e> <ISS> --status fixed --note "<o que mudou>"` (nunca `verified`).
5. `vw preview <s> <e>` e resuma as correções com timestamps.
- Comentários gerais sem timestamp ("áudio baixo", "ritmo lento"): interprete, aplique e explique a decisão.
- **Nunca** renderize o episódio inteiro aqui. Trecho para inspeção técnica: `vw render-preview --from --to` (< 90%).

## 7. Aprovação (somente explícita)
- Aprovação = o usuário diz claramente que aprova o episódio e quer o final ("Aprovado, pode renderizar", "Pode finalizar").
  "Essa cena ficou boa", "melhorou", "gostei" NÃO são aprovação. Na dúvida, pergunte "Posso considerar aprovado e gerar o vídeo final?".
- Se a montagem mudou depois do último preview, publique (`vw preview`) e peça a aprovação dessa versão.
- Registre: `vw approve <s> <e> --quote "<mensagem exata do usuário>"`. (O usuário também pode aprovar no botão do player.)

## 8. Render final e finalização
1. `vw state <s> <e>` deve mostrar "Aprovado" com a fingerprint igual à montagem atual (`vw timeline`).
2. `vw render-final <s> <e>` — renderiza, verifica (duração, resolução, áudio, decodificação completa, sha256) e marca Finalizado.
   Se falhar, o episódio continua Aprovado: diagnostique e tente de novo; não marque nada como finalizado à mão.
3. Informe o caminho do vídeo final (`Renders/Final/`) e abra-o se útil.
4. Continuidade: liste o que mudou; permanentes → `Continuity_Notes/continuity_log.md` (append) + `current_state.md`
   + `intentional_changes` nos JSON; dúvidas → `pending_suggestions.md` e pergunte. Atualize `Notes/episode_notes.md`.

## Estados
`production → ready_for_review → in_review → fixing → preview_updated → … → approved → final_rendering → final`.
`vw state <s> <e>` mostra o estado e o histórico. Mudar a montagem cancela a aprovação (volta a `fixing`).
Episódio finalizado só é alterado com `--reopen` (exige nova aprovação).
