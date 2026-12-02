# Voices

Uma pasta por voz (personagem ou narrador):

```
Voices/
  voz_maria/
    voice.json      ← descrição, ferramenta e configurações de geração (copie de _TEMPLATE_voice)
    samples/        ← amostras de referência (.wav/.mp3)
```

Se um personagem já tem voz estabelecida, **use sempre a mesma** (mesma ferramenta, mesma voz/ID,
mesmas configurações). Mudanças de voz intencionais vão em `history` com o motivo e o episódio.
Episódios podem usar as amostras direto na timeline com `@series/Series_References/Voices/<id>/samples/<arquivo>`.
