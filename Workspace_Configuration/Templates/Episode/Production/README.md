# Production — projetos de origem de {{EPISODE_ID}}

Fontes que geram os segmentos deste episódio, uma pasta por segmento ou por técnica, por exemplo:

```
Production/
  scene_001_hyperframes/   projeto HTML/CSS/GSAP (HyperFrames) → render → Generated_Clips/scene_001.mp4
  scene_002_remotion/      projeto Remotion da cena, se esse método for usado (Remotion precisa ser instalado)
  scene_003_ai/            prompts, seeds e parâmetros da geração por IA
  audio/                   textos de narração e configurações de TTS
  scripts/                 scripts de montagem/efeitos (ffmpeg etc.)
```

O que sai daqui para `Generated_Clips/` ou `Audio/` é o **resultado**; esta pasta guarda o **como foi feito**
(para corrigir só o trecho com problema depois). Registre o método no segmento:
`vw add-segment|replace-segment ... --method <hyperframes|remotion|ai_video|ffmpeg|image|...> --tool "..." --source Production/<pasta> --command "..."`.
