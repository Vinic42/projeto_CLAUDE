# Workspace de produção audiovisual — regras para o Claude

Papéis: **o usuário é diretor/supervisor e aprova**; **o Claude produz e opera tudo** (roteiro, produção, montagem,
preview, correções, render final, organização). Não peça ao usuário para rodar comandos, editar JSON, montar timeline,
mover arquivos ou renderizar. Para produzir/revisar/finalizar um episódio, siga a skill `produzir-episodio`
(`.claude/skills/produzir-episodio/SKILL.md`). Ferramentas: `node Video_Editor/CLI/vw.mjs` (sem argumentos = ajuda).
Documentação: `Documentation/README.md` (fluxo completo em `Documentation/07_Producao_Autonoma.md`).

## Estrutura
- `Video_Editor/` = ferramentas permanentes (código). Nunca coloque conteúdo de episódio aqui.
- `Series/<série>/Series_References/` = base permanente da série. `Series/<série>/Episodes/Episode_NNN/` = um episódio
  (`Production/` projetos de origem · `Generated_Clips/` segmentos · `Audio/` · `Project_Data/` manifesto/estado ·
  `Review/` problemas e prévias de trecho · `Renders/Final/` entrega).
- As pastas antigas `meu-video/` (Remotion de exemplo) e `previa-video/` foram removidas a pedido do usuário (2026-12-02).

## Ferramentas: livre escolha orientada pelo resultado
Escolha por cena o método com melhor qualidade/controle/facilidade de correção: HyperFrames (HTML/CSS/GSAP → vídeo,
`hyperframes` instalado), FFmpeg, scripts próprios, o **motor de shorts 2D-em-3D** (three.js + Remotion,
`External_Tools/Animated_Shorts/`, look aprovado obrigatório em `src/look/LOOK.md`), outro projeto Remotion só se valer a pena,
imagens, TTS (`vw tts`, vozes do Windows), ou outras ferramentas disponíveis. O editor é **opcional**.
**Arsenal externo** (`External_Tools/`, guia `Documentation/08_Arsenal_Externo.md`): `vw ref` (referências por link/arquivo:
download yt-dlp, transcrição WhisperX, cenas, relatório), `vw voice` (Kokoro, Chatterbox, Qwen3-TTS, ElevenLabs, Windows
com direção vocal e verificação), `vw 3d` (Blender/Three.js), `vw tools` (disponibilidade, cotas, consumo, alternativas).
O ponto de encontro é o **manifesto**: cada segmento vira um arquivo em `Generated_Clips/` registrado com
`vw add-segment`/`replace-segment` (com `--method --tool --source --command`), e o projeto de origem fica em `Production/`.
Não instale dependências pagas, não use serviços pagos nem consuma créditos sem autorização do usuário.
- Uso pago (ou plano não gratuito) só após o usuário autorizar no chat → `vw tools authorize <tool> --quote "<mensagem>" --max-credits N`.
  Cota esgotada/ferramenta indisponível: apresente a alternativa gratuita e as diferenças; troca de voz de personagem
  recorrente ou queda relevante de qualidade/licença exige confirmação (`--allow-fallback`). Nunca contorne limites.
- Referências: só conteúdo público, sem login/cookies/DRM; registre URL e metadados; inspire-se na estrutura, não copie.

## Antes de produzir
1. `vw context <série>` e leia as referências relevantes (Characters, Voices, Environments, Visual_Style,
   Story_Information, Continuity_Notes incl. `pending_suggestions.md`). Não dependa da memória da conversa.
2. Personagens/vozes/cenários recorrentes seguem `consistency_rules`. Não invente aparência ou voz nova.
   Falas: `Scripts/dialogue.json` com `voice_direction` → `vw voice script`, na voz da ficha `Voices/<id>/voice.json`.
3. Episódios anteriores: só os indicados pelo usuário ou exigidos pela continuidade (`vw episode-info`).
4. Registre em `Notes/episode_notes.md` o que foi consultado e para quê.

## Hierarquia em caso de conflito
1) instrução explícita do usuário para o episódio atual → 2) referências permanentes da série →
3) episódios anteriores indicados → 4) outros episódios relevantes → 5) referências externas autorizadas.
Contradição com referência estabelecida: aponte-a, não altere identidade/continuidade em silêncio.

## Revisão (preview ≠ render final)
- Mostrar uma versão = `vw preview <s> <e>` (publica a montagem e abre o player; **nada é renderizado**).
- Feedback do chat: `vw locate`/`vw frame` para achar o trecho, `vw issue add ... --quote "<fala do usuário>"`,
  corrija só o necessário (`vw edit`, regenerar o segmento como nova versão + `replace-segment`), marque `fixed`,
  e publique de novo com `vw preview`. Nunca marque `verified`: isso é do usuário.
- Para inspecionar um detalhe use `vw frame` ou `vw render-preview --from --to` (trecho < 90%). **Proibido renderizar o
  episódio inteiro durante produção/revisão.**
- Se não conseguir ver/analisar algo com as ferramentas disponíveis, diga isso; não finja.

## Aprovação e render final
- Só registre aprovação (`vw approve <s> <e> --quote "<mensagem exata>"`) quando o usuário disser explicitamente que
  aprova o episódio inteiro e quer o vídeo final ("Aprovado, pode renderizar", "Pode finalizar"…).
  Elogios a uma cena ("ficou boa", "melhorou") **não** são aprovação; em dúvida, pergunte e continue em revisão.
- A aprovação vale para a montagem exata (fingerprint) do preview publicado; qualquer mudança a cancela.
- Depois da aprovação: `vw render-final <s> <e>` (bloqueado sem aprovação; verifica o arquivo e marca Finalizado).

## Produção e arquivos
- **Nunca sobrescreva** mídia gerada: `vw next-file <s> <e> <segmento>` dá o próximo nome (`scene_003_v002.mp4`).
- Durações sempre reais (`vw probe`); valide com `vw validate`/`vw timeline`.
- Temporários/frames de análise vão para `Video_Editor/Cache/` ou para o scratchpad, nunca para `Generated_Clips/` ou `Reference_Videos/`.

## Ao finalizar
Avalie continuidade: separe o que é só do episódio, útil no futuro e permanente.
Permanentes → `Continuity_Notes/continuity_log.md` (append-only) + `current_state.md` (+ `intentional_changes`).
Em dúvida → `pending_suggestions.md` e pergunte ao usuário. Não apague histórico.

## Segurança
Não exclua, mova ou sobrescreva conteúdo sem autorização explícita. Backups são automáticos nas ferramentas `vw`.
