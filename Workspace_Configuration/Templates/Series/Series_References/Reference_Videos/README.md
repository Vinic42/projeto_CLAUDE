# Reference_Videos

Vídeos escolhidos como referência (câmera, ritmo, atmosfera, transições, edição...).
Os arquivos originais **nunca** são alterados. Registre cada vídeo em `index.json`:

```json
{
  "file": "exemplo_travelling.mp4",
  "title": "Travelling lateral no corredor",
  "purpose": ["camera", "ritmo"],
  "what_to_adapt": "Movimento lateral lento acompanhando o personagem",
  "what_not_to_copy": "Personagens, cenário e cores do vídeo original",
  "timestamps": [{ "at": "00:12", "note": "início do movimento" }],
  "source": "arquivo próprio",
  "added_at": "AAAA-MM-DD"
}
```

Referências servem para **adaptar** elementos à série, não para copiar o vídeo.
Para análise pela IA, frames podem ser extraídos para uma pasta temporária (nunca dentro desta pasta).
