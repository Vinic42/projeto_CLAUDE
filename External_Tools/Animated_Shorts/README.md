# Animated_Shorts — motor de shorts "personagens 2D num mundo 3D"

Base: [mromidev/claude-animated-shorts](https://github.com/mromidev/claude-animated-shorts) (MIT, ver
`LICENSE-claude-animated-shorts.txt`). O original, só para leitura, fica em `External_Tools/Third_Party/claude-animated-shorts/`
(SKILL.md, style bible, relatórios). O style bible do workspace fica em
`Shared_Resources/Style_Bibles/cartoon_3d_shorts/STYLE_BIBLE.md`.

- Stack: Remotion 4.0.290 · three 0.175 · @react-three/fiber 9 · postprocessing 6 (`npm install` nesta pasta).
- `src/videos/bridge/`: o short de exemplo do autor, sem alterações. Serve de prova de vida e de fonte dos valores de
  visual (luz, nanquim, desfoque, cor, personagens).
- `public/bridge/kenney/`: 26 modelos Kenney CC0 (Nature Kit + Fantasy Town Kit). Os kits completos ficam em
  `Shared_Resources/3D_Assets/Kenney/`.
- **Look aprovado (luz, cor, filtro): `src/look/`.** É a fonte única dos valores aprovados pelo diretor (dia
  alaranjado, noite azul com lâmpadas quentes, interiores em sombra azul). Leia `src/look/LOOK.md`. Todo short novo
  usa esses valores; mudar exige pedido do diretor e uma versão nova (v2).
- **Short novo:** copie **`src/videos/correio/`** (já ligado ao look aprovado) para `src/videos/<nome>/` e registre a
  composição em `src/Root.tsx`. O `bridge/` é só a referência original do autor.
  Reescreva `story.ts` (planos, câmera, tempo das palavras), `build.ts` (cenário) e `cast.ts` (elenco). O visual fica
  em `lights/shade/paint/world/ink/lensblur/grade/toon/cardshade`. O projeto do episódio fica registrado no manifesto;
  o vídeo vai para `Generated_Clips/` com `vw add-segment`.

## Shorts feitos
- `src/videos/correio/` (`CorreioShort`, Testes/Episode_001, 35 s): ganhou a luz **"night"** (`lights.ts`/`grade.ts`)
  para a explicação, desenhos 2D próprios em `props2d.ts`, cartões de objeto iluminados (`Place.card`), um vagão 3D
  móvel e casas "forçadas" (`house(..., force=true)`) que o filtro de linha de visão não remove. É um bom ponto de
  partida para histórias numa cidadezinha.
- `audio/`: `dsp.py`, `sfx_gen.py` e `instruments.py` do autor (MIT), para efeitos e trilha sintetizados. Exemplo de
  uso: `Series/Testes/Episodes/Episode_001/Production/audio/sound_correio.py`.

## Armadilhas desta máquina
- **Eixo x:** olhando para +z, o +x fica à ESQUERDA da tela. Calcule o enquadramento antes de posicionar câmeras.
- **Sol baixo de trás da câmera:** as casas do outro lado da rua jogam sombra na fachada inteira. Use sol lateral
  (az 70–90) e elevação de 20° ou mais.
- **Planos (PlaneGeometry):** são de uma face só. Paredes vistas por dentro precisam de `rotateY(PI)`, e o uv deve
  correr para a direita de quem olha, senão o texto fica espelhado.
- **Sequências longas de frames parados:** às vezes travam carregando os modelos. Por isso cada modelo tem limite de
  40 s (`world.ts`).

## Instalação numa máquina nova
1. Node 20+ e Google Chrome instalados. Nesta pasta, rode `npm install`. O `node_modules/` não vai para o git.
2. Ambiente Python `core` com `scipy` (som): `External_Tools/Configuration/install.ps1 -Only core`.
3. Confira a GPU: `npx remotion gpu --gl=angle --browser-executable="C:/Program Files/Google/Chrome/Application/chrome.exe"`.
   O ideal é "WebGL: Hardware accelerated".
4. **Opcional, só para consulta:** clone o repositório original, que traz o SKILL.md do autor, os 7 relatórios de
   estilo e frames de referência (estudo privado, nunca publicar). Ele não vai para o git deste projeto:
   ```powershell
   git clone --depth 1 https://github.com/mromidev/claude-animated-shorts.git External_Tools/Third_Party/claude-animated-shorts
   ```
5. Os modelos Kenney que o motor usa já vêm em `public/bridge/kenney/` (CC0, ver `License-Kenney-CC0.txt`). Os kits
   completos podem ser baixados grátis em kenney.nl (Nature Kit e Fantasy Town Kit).
6. **Prova de vida:** `node scripts/stills.mjs CorreioShort ../../Video_Editor/Cache/teste_ 60,700 0.5` deve gerar 2
   frames (rua de dia e balcão à noite).

## Comandos
```powershell
node scripts/stills.mjs BridgeShort <prefixo> 100,700,1500 0.5
npx remotion render src/index.ts <Composição> <saida.mp4> --frames=A-B --gl=angle --browser-executable="C:/Program Files/Google/Chrome/Application/chrome.exe" --codec=h264 --crf=16 --concurrency=1
```
O primeiro comando gera frames parados (prévia de visual). O segundo renderiza um trecho ou o vídeo. Antes do render,
aponte `TEMP`/`TMP` para `Video_Editor/Cache/remotion-tmp`: cada bundle copia `public/` e não apaga. Limpe essa
pasta ao fim do projeto.

## Medido nesta máquina (2026-12-03, Ryzen 7 5700U, GPU integrada AMD)
- WebGL acelerado pela GPU no Chrome (`npx remotion gpu --gl=angle`).
- Frame parado a 0,5 de escala: ~9 s. Vídeo 1080×1920: ~1,3 s por frame (30 frames em 48 s, contando o bundle).
- `tsc` mostra avisos de tipo do EffectComposer (versões dos @types); o render não é afetado.
