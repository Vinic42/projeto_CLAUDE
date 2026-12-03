# Style bible — shorts "personagens 2D num mundo 3D" (v1, 2026-12-03)

Fontes:
- **Medições nossas** (`vw ref measure`, todos os frames) dos 3 shorts enviados pelo diretor: `ref_005` (samurai),
  `ref_006` (astronautas), `ref_007` (óleo de tempestade).
- **Relatórios do autor** do repositório MIT `mromidev/claude-animated-shorts`, que estudou 20 shorts do mesmo canal:
  `External_Tools/Third_Party/claude-animated-shorts/references/` (STYLE_BIBLE.md e reports/*.md).
- **Motor:** `External_Tools/Animated_Shorts/` (three.js + Remotion). Os valores finais do visual estão em
  `src/videos/bridge/` (lights, ink, lensblur, grade, toon).

Regra de ouro: copiamos **números e estrutura**, nunca personagens, falas, planos ou histórias do canal.

## 1. Formato
- Vertical 1080×1920, 30 fps. Teste: ~30 s. Padrão: 55–70 s.
- A voz começa no frame 1–4. Sem intro, logo ou chamada para inscrição. O vídeo termina na última palavra.
- **Fala:** um narrador, constante e rápido. Medimos 3,35 / 3,61 / 3,83 palavras/s (autor: mediana 3,7), com silêncio
  ~0%. Para 30 s ≈ **105–115 palavras**.
- Loudness −14 LUFS. Trilha e efeitos sob a voz (preferência do diretor: música bem baixa, ≈ −43 LUFS).

## 2. Fórmula do roteiro (vale nos 3 shorts e nos 20 do autor)
1. **Gancho = paradoxo como fato**, frase 1, sem preparação, 10–16 palavras. Nos 3 shorts:
   "rolou a bomba no acampamento inimigo, mas garantiu que ela não explodisse" · "se der descarga numa nave, você nunca
   volta" · "despejou óleo de cozinha no mar".
2. **Cenário** em 1–2 frases, no presente, concreto (números, lugar, um "zé-ninguém" como herói).
3. **Escalada** em 3–6 batidas, com alguém que duvida ou zomba e fala curta de personagem ("Get out of my tent!",
   "What's it gonna do?", "you're making soup?").
4. **Pergunta-mistério** ("So what's in there?", "But how do you get lost from one flush?").
5. **Virada "You see," / "Well,"** → o mecanismo real, quase sempre com **analogia do dia a dia** ("Ever blown on a
   bowl of soup?").
6. **Final irônico** em 1–2 frases curtas: a reviravolta cai em quem duvidou.
- Frases de ~13 palavras, linguagem falada, contrações, nada de jargão sem explicação.
- **Cada frase é ilustrada literalmente.** Fatos sempre verificados, com fonte no topo do roteiro.

## 3. Montagem e câmera (medido)

| Métrica | ref_005 | ref_006 | ref_007 | Alvo |
|---|---|---|---|---|
| Câmera em movimento | 89% | 91% | 95% | **≥ 90%**: nenhum plano fica parado; todo hold tem push-in lento |
| Suavização (10→90% do pico) | 7/7 f | 8/7 f | 8/10 f | **7–10 frames** de entrada/saída |
| Cortes secos | 7 | 8 | 2 | **0–8 por minuto**, só em saltos grandes de lugar |
| Crossfades | 2 | 1 | 2 | 6–8 frames, ao trocar de lugar/tempo |

- Transições preferidas: a câmera **segue um objeto** (o óleo caindo, a bomba rolando), whip pan e atravessar janelas.
- Impactos: "kick" de câmera que troca de sinal a cada frame e some em ~7 frames. Roll de 4–5° em momentos de drama.
- Flash branco de 4 frames logo depois do gancho.

## 4. Cor, luz e traço (medido)

| Métrica | ref_005 | ref_006 | ref_007 | Leitura |
|---|---|---|---|---|
| Luma média (0–255) | 78 | 59 | 99 | muda com a história (noite × dia) |
| Contraste (desvio) | 43 | 59 | 64 | alto |
| Saturação (0–1) | 0,38 | 0,53 | 0,62 | **muito saturado** |
| b* das sombras | −4,7 | −10,8 | −11,6 | **sombras azuladas/violeta** (nunca marrons) |
| b* dos realces | +7,5 | −3,8 | +5,2 | realces quentes de dia |
| Bordas com traço escuro | 75% | 73% | 60% | **contorno de nanquim em ~3/4 das arestas** (autor: 74%) |
| Nitidez centro ÷ bordas | 6,9 | 3,2 | 5,3 | fundo desfocado (profundidade de campo) |

- **Luz segue a história:** clara e quente na apresentação, azul-noite quando começa a explicação.
- **Look aprovado pelo diretor (v1, 2026-12-03):**
  - **Dia:** filtro alaranjado de sol, com sombras azul-violeta.
  - **Noite:** azul luminosa (luar), com lâmpadas quentes brilhando.
  - **Interiores sem sol:** em sombra azulada.

  Os valores estão no código, em `External_Tools/Animated_Shorts/src/look/` (ver `LOOK.md`), e são o padrão de todo
  short novo.
- **Sem preto puro no mundo:** os pretos são coloridos e levantados. Só o nanquim é quase preto (#0b0a0c).
- **Desfoque** em ~1/3 do tempo (closes e planos médios). Planos abertos ficam nítidos.

## 5. Personagens (relatório do autor + motor)
- Cartões 2D chapados que **recebem a luz da cena** e projetam sombra (não são emissivos).
- Cabeça de feijão (altura/largura ~0,93), sem blush nem brilho nos olhos, contorno ameixa (#241726) mais grosso do
  lado da sombra.
- Adultos com ~3,5 cabeças de altura, braços e pernas de palito, mãos em ponto de tinta.
- Piscar a cada 0,5–2,3 s (4 frames), andar com quique de 3–7% e inclinação de 1–7°.

## 6. Legendas
As referências têm **uma palavra por vez**: branca, bold, contorno preto fino, centralizada a ~60–74% da altura, com
troca seca a cada palavra. O autor do repositório tirou as legendas. **Decisão do diretor pendente.**

## 7. Ciclo de qualidade
Frames parados (`node scripts/stills.mjs`) → `vw ref compare <refs> <nosso>` + folha lado a lado → corrigir o que
estiver ✖ → repetir. Só depois disso fazer o render do trecho e o preview.
Velocidade medida nesta máquina (2026-12-03): **frame parado ≈ 9 s; vídeo 1080×1920 ≈ 1,3 s por frame** (30 s de
vídeo ≈ 20 min).
