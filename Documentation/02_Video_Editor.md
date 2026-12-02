# Video Editor — guia de uso

## Iniciar

Dê dois cliques em **`Abrir_Video_Editor.cmd`** (raiz do workspace). Uma janela de terminal mantém o servidor
local rodando (feche-a para encerrar) e o editor abre numa janela própria do Edge/Chrome
(`http://127.0.0.1:3100`). Alternativa: `cd Video_Editor` e `npm start`.

Porta, caminho do FFmpeg e pasta de cache: `Video_Editor/Configuration/editor.config.json`.

## Abrir um episódio

A tela inicial lista séries e episódios (status, duração, problemas abertos, se há edição salva).
Clique no episódio. O editor lê `Project_Data/edit.json` (se existir) ou o manifesto, **valida** tudo e monta a
timeline automaticamente — não é preciso arrastar arquivos.

- Erros de validação (arquivo ausente, caminho inválido, duração incoerente…) aparecem numa lista antes de abrir.
- Episódio sem manifesto: o editor oferece gerá-lo a partir dos arquivos reais (`Generated_Clips/`, `Audio/`).
- Manifesto alterado pela produção depois da sua edição: o editor oferece aplicar as novas versões dos segmentos.

## Áreas da tela

| Área | Função |
|---|---|
| **Mídia** (esquerda) | Arquivos do episódio, das referências da série e compartilhados. Clique = propriedades/metadados; duplo clique = visualizar (vídeos de referência, imagens, textos como `character.json`); arraste para uma trilha = adicionar à timeline. `●` = usado na timeline. |
| **Segmentos** | Segmentos do manifesto com versão, status, descrição, personagens, cenário, versões anteriores e problemas abertos. Clique = vai ao segmento. |
| **Preview** (centro) | Mantém a proporção (vertical, horizontal, quadrado). Mostra resolução/proporção/FPS, tempo, timecode e avisos ("Arquivo ausente…", "Sem vídeo neste trecho"). |
| **Propriedades** | Projeto, clipe (nome, segmento, arquivo, início/entrada/saída/duração editáveis, volume, mudo, notas, metadados reais do arquivo), trilha (nome, papel, volume, mudo) ou arquivo. |
| **Revisão** | Problemas registrados, status, relatório. |
| **Validação** | Erros/avisos/informações da timeline atual (atualiza a cada edição). Clique leva ao clipe. |
| **Timeline** (baixo) | Trilhas de vídeo (em cima; a de cima cobre a de baixo) e de áudio, régua, playhead, marcas de entrada/saída, marcadores de problemas, miniaturas e formas de onda. Arraste a divisória para redimensionar. |

## Reprodução e navegação

| Ação | Como |
|---|---|
| Reproduzir/pausar | Espaço (K pausa) |
| Frame a frame | ← / → (Shift: 1 s) |
| Ponto de corte anterior/próximo | ↑ / ↓ |
| Início / fim | Home / End |
| Posicionar | clique ou arraste na régua, na barra abaixo do preview ou numa área vazia da trilha |
| Zoom da timeline | Ctrl + roda, `+` / `-`, controle deslizante; `\` ajusta tudo na tela |
| Tela cheia | F |
| Volume / mudo do preview | controles no transporte (não alteram o projeto) |

## Edição (não destrutiva)

| Ação | Como |
|---|---|
| Selecionar | clique no clipe (duplo clique = playhead no início dele) |
| Mover | arraste o clipe (pode mudar para outra trilha do mesmo tipo); encaixa em bordas, playhead e marcas com **Snap** |
| Aparar início/fim | arraste as bordas do clipe, ou edite Entrada/Saída/Duração em Propriedades |
| Dividir | S (divide o selecionado no playhead, ou o clipe de vídeo do topo) |
| Excluir | Delete (deixa espaço) · Shift+Delete (fecha o espaço na trilha) |
| Reorganizar | Alt+← / Alt+→ troca com o vizinho; "Fechar espaços" encosta os clipes da trilha |
| Remover um trecho de todas as trilhas | marque Entrada (I) e Saída (O) → "Remover trecho" |
| Adicionar mídia | arraste do painel Mídia, ou "Inserir no playhead" em Propriedades |
| Volume/mudo | por clipe e por trilha (botão M no cabeçalho) |
| Novas trilhas | "+ Vídeo" / "+ Áudio" |
| Desfazer/refazer | Ctrl+Z / Ctrl+Y (ou Ctrl+Shift+Z) |
| **Salvar** | Ctrl+S → `Project_Data/edit.json` (a versão anterior vai para `History/`) |
| Restaurar | **Histórico** → qualquer edição salva, backup do manifesto ou o manifesto atual (desfazível; confirme salvando) |
| Recarregar | relê arquivos e manifesto do disco |

Sobreposição na mesma trilha não é permitida pelo arrasto (use outra trilha). Nada disso altera os arquivos originais.

## Exportar

**Exportar** depende do estado do episódio (desde a 1.1.0):
- **Antes da aprovação**: só *prévia técnica de um trecho* (marque Entrada/Saída; até 90% da duração) em
  `Review/Previews/`. O episódio inteiro não pode ser renderizado.
- **Aprovado**: *render final* da versão aprovada e salva → `Renders/Final/`, com verificação do arquivo; o episódio
  passa a Finalizado.

Renders usam FFmpeg (H.264 + AAC, MP4, frame a frame exato), rodam em segundo plano com progresso e cancelamento,
nunca sobrescrevem e gravam um `.render.json` com a timeline usada. Um render interrompido não deixa arquivo final.
O botão **▶ Revisão** abre o player de supervisão (ver `07_Producao_Autonoma.md`).

## Revisão e relatório para a IA

1. Pause no erro e pressione **M** (ou "⚑ Problema"). O problema é criado com timestamp, clipe, segmento (e versão),
   arquivo e o **tempo dentro do arquivo**.
2. Escolha o tipo (erro visual, personagem, cenário, animação, câmera, áudio, sincronização, corte, transição,
   narrativa, outro), descreva o problema e a correção desejada.
3. Status: Pendente → Em andamento → Corrigido → Verificado (ou Rejeitado).
4. **Copiar relatório** copia os problemas abertos num texto pronto para colar na conversa com a IA.
   **Ver / salvar** permite escolher o escopo e salvar em `Review/Reports/review_report_<data>.md`.
5. Quando a IA registrar a nova versão (`vw replace-segment`), abra o episódio: o editor oferece aplicar a atualização e
   cada problema daquele segmento mostra "Segmento atualizado para vN — revise". Confira e marque **Verificado**.

A revisão é salva automaticamente em `Review/review.json` (a versão anterior fica em `review.json.bak`),
independentemente do botão Salvar da edição.

## Status do episódio

Seletor no topo: mostra o estado atual e só as mudanças manuais permitidas (ex.: Em revisão → Correção em andamento).
"Aprovado" vem do botão "Aprovar esta versão" no player (ou do Claude, após sua aprovação explícita no chat);
"Finalizado" só depois do render final verificado. Salvar uma alteração num episódio aprovado cancela a aprovação.
Estados completos em `07_Producao_Autonoma.md`.

## Limitações conhecidas

- O preview roda no navegador: codecs como ProRes/HEVC podem não tocar (o editor avisa; o render funciona).
  Prefira H.264/AAC em MP4. Não há geração automática de proxy.
- Sincronia do preview entre trilhas: tipicamente dentro de ±60 ms (o vídeo de cima é o relógio mestre);
  o **render é exato**. Volume acima de 100% só tem efeito no render.
- Não há transições/efeitos (crossfade, títulos, cor) nem keyframes de volume — são extensões futuras possíveis.
- Seleção de um clipe por vez.
