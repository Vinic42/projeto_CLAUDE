# {{EPISODE_ID}} — {{EPISODE_TITLE}}  (série {{SERIES_NAME}})

| Pasta | Conteúdo |
|---|---|
| `Scripts/` | Roteiro e textos do episódio. |
| `Generation/` | Prompts, parâmetros e registros das gerações (o que foi pedido a cada ferramenta). |
| `Generated_Clips/` | Segmentos de vídeo gerados: `scene_001.mp4`; nova versão = `scene_001_v002.mp4` (nunca sobrescreva). |
| `Audio/Voice`, `Audio/Music`, `Audio/SFX` | Áudios do episódio. Nomes começando com o id do segmento (ex.: `scene_001_fala.wav`) são alinhados a ele. |
| `Assets/` | Imagens/elementos exclusivos deste episódio. |
| `Episode_References/` | Referências exclusivas deste episódio (as da série ficam em Series_References). |
| `Project_Data/` | `manifest.json` (produção), `edit.json` (edição no editor), `episode.json` (status), `History/` (backups). |
| `Production/` | Projetos de origem (HyperFrames/GSAP, Remotion, prompts de IA, scripts, textos de TTS). |
| `Review/` | `review.json` (problemas), `Reports/` (relatórios) e `Previews/` (prévias técnicas de trechos — não são entrega). |
| `Renders/Final/` | Vídeo final — gerado só após a aprovação explícita do diretor. |
| `Notes/` | Observações do episódio, referências consultadas e candidatos a continuidade. |
