# Look aprovado v1: luz, cor e filtro do motor

**Status:** aprovado pelo diretor em 2026-12-03 (Testes/Episode_001, "A menina enviada pelo correio", preview nº 2).
**Regra:** todo short novo usa estes valores por padrão (`src/look/`). Mudar o look é uma decisão do diretor: crie uma v2
e registre o motivo aqui, sem sobrescrever a v1 em silêncio.

## Como usar num short novo
1. Copie `src/videos/correio/` para `src/videos/<nome>/`. Os arquivos `lights.ts` e `grade.ts` dessa pasta já são
   re-exports de `src/look/`, então o look vem junto automaticamente.
2. Em cada plano, escolha `light: "day" | "golden" | "night"` em `SHOTS` (story.ts):
   - dia = sol quente;
   - golden = fim de tarde;
   - night = explicação, mistério ou noite.
3. **Lâmpadas na noite:** chame `makeLamps(root, [[x, y, z, força], ...])` no construtor e
   `lamps.update(light === "night", cam)` a cada frame. Ponha cada luz `LAMP.forward` (0,5 m) à frente do modelo da
   lanterna e dentro do enquadramento.
4. **Interior sem sol** (vagão, sala vista por uma porta): pinte as superfícies com `INTERIOR_SHADE.albedo`, use sol alto
   (`INTERIOR_SHADE.sunEl`) e chame `interiorShade(CHAR)` naquele plano.

## Valores (v1)

### Luz do mundo (`lights.ts`, multiplicadores lineares do shading em dois tons)
| Preset | lit (sol) | shade (sombra) | lift | personagens (charTint) | Leitura |
|---|---|---|---|---|---|
| **day** | 1.78 / 1.44 / 0.98 | 0.27 / 0.27 / 0.43 | 0.05 / 0.06 / 0.14 | 1.04 / 0.90 / 0.76 | sol alaranjado, sombras azul-violeta |
| **golden** | 1.50 / 0.68 / 0.24 | 0.15 / 0.15 / 0.30 | 0.04 / 0.06 / 0.17 | 1.00 / 0.78 / 0.56 | fim de tarde (do repositório base) |
| **night** | 0.34 / 0.60 / 1.50 | 0.10 / 0.15 / 0.44 | 0.05 / 0.08 / 0.26 | 0.66 / 0.80 / 1.18 | luar azul luminoso (não preto) |

O céu, a neblina e as nuvens de cada preset estão em `LOOK` (`lights.ts`). Na noite, o céu vai de #4a68a8 no
horizonte a #141f45 no alto, com neblina #33497f.

### Color grade (`grade.ts`: curva de 7 pontos, saturação sombras/médios/realces, tint (cb, cr), vinheta)
| Preset | curva ky | sat S/M/H | tint sombras | tint médios | tint realces | vinheta (k, r0) |
|---|---|---|---|---|---|---|
| **day** (`GRADE_DAY_WARM`) | 0, .10, .29, .62, .85, .955, 1 | 1.00 / 1.10 / 1.05 | +.018 / −.004 (azul leve) | −.030 / +.022 (laranja) | −.045 / +.028 (laranja) | .26 / .42 |
| **golden** (`GRADE_GOLDEN2`) | 0, .09, .245, .54, .80, .93, 1 | 1.00 / 1.12 / 1.15 | +.020 / +.002 | 0 / 0 | −.012 / +.006 | .20 / .40 |
| **night** (`GRADE_NIGHT`) | .03, .12, .30, .60, .82, .94, 1 | 1.05 / 1.12 / 1.00 | +.08 / −.03 | +.07 / −.028 | +.035 / −.012 | .32 / .40 |

O tint segue o sinal (cb, cr): +cb = mais azul; −cb com +cr = mais laranja.

### Lâmpadas (`lamps.ts`)
- **Núcleo HDR:** rgb 6.0 / 3.6 / 1.5, 0,32 m. Passa do limiar do bloom (1.0) e brilha.
- **Halo aditivo:** rgb 1.25 / 0.78 / 0.33, 1,9 m. A primeira versão (1.7 / 1.05 / 0.45, 2,2 m) lavava os tijolos.
- **Força por lâmpada:** 1.0 para lanterna de parede, 1.15 para a principal do enquadramento, 0.8 para poste de rua.

### Interior em sombra (`lamps.ts` → `INTERIOR_SHADE`)
- **Tint dos cartões:** 0.56 / 0.64 / 1.00 (lado 0.70 / 0.76 / 1.05).
- **Albedos:** parede #8a84bc, acabamento #5e5a86, piso #a29cd0.
- **Sol:** elevação 62°.

## Por que (pedidos do diretor no preview nº 1)
- "acredito que a maior falta que eu sinto é questão de filtro alaranjado no dia por causa do sol. e um filtro mais
  azulado durante a noite": daí o day/GRADE_DAY_WARM e a night/GRADE_NIGHT.
- "faltou um pouco mais de filtro e luminosidade azulada da lua": a noite ficou mais clara e mais azul, com lâmpadas
  quentes.
- "dentro do vagão era pra estar tudo com um filtro azulado de sombra": daí o `INTERIOR_SHADE`.
- Referência visual: o sheet de frames do canal enviado pelo diretor, com dia dourado e noite azul-profundo com
  lâmpadas quentes.

## Armadilhas encontradas
- **Noite escura demais vira dia:** a primeira noite (lit 0.62 / 0.74 / 1.18) ainda parecia dia depois do tone
  mapping. Para ler como noite, o vermelho e o verde do `lit` precisam cair bem abaixo do azul.
- **Sol baixo atrás da câmera:** as casas do outro lado da rua sombreiam a fachada inteira e o golden vira violeta. Use
  sol lateral (az 70–90) e elevação de 20° ou mais.
- **Sprites:** `THREE.Sprite` não apareceu nesta cadeia de pós-processamento. Use planos que encaram a câmera
  (`makeLamps` já faz isso).
- **Halo atrás da lanterna:** um halo posicionado dentro ou atrás do modelo da lanterna fica escondido. Use
  `LAMP.forward`.
