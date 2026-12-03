# Voices

Uma pasta por voz (personagem ou narrador):

```
Voices/
  voz_maria/
    voice.json      ← descrição, motor preferido e configurações por motor (copie de _TEMPLATE_voice)
    samples/        ← amostras de referência (.wav/.mp3) — só áudio que você tem direito de usar
```

Se um personagem já tem voz estabelecida, **use sempre a mesma** (mesmo motor, mesma voz/ID, mesmas configurações).
`vw voice` lê esta ficha: usa `preferred_engine` e `engines.<motor>`; se o motor estiver indisponível, **não troca
sozinho** — informa a alternativa e as diferenças e só troca com confirmação (`--allow-fallback`). Mudanças de voz
intencionais vão em `history` com o motivo e o episódio.

**Toda série nova já vem com `narrador/`**: voz padrão escolhida pelo diretor em 2026-12-02 (Chatterbox, masculina e
expressiva, amostra `@shared/Voice_Samples/narrador_masc_expressivo_ref.wav`; alternativa Kokoro `pm_alex`). Se a série
tiver outro narrador (ou narradora), ajuste ou remova essa ficha antes do 1º episódio. Caminhos `@shared/...` apontam para
`Shared_Resources/`.

Motores: `kokoro` (voz pronta: pf_dora, pm_alex, pm_santa em pt-BR) · `chatterbox` (voz a partir de um áudio de
referência em `samples/`) · `qwen3-tts` (timbres prontos: Ryan, Aiden, Vivian…) · `elevenlabs` (voice_id da conta) ·
`windows-sapi` (rascunho). Detalhes: `Documentation/08_Arsenal_Externo.md`.

Episódios podem usar as amostras direto na timeline com `@series/Series_References/Voices/<id>/samples/<arquivo>`.
