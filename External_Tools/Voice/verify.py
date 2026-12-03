"""Verificação de falas geradas: transcrição + palavras com tempo (WhisperX) e pico de amplitude.

Uso: python verify.py <lista.json com caminhos> [--language pt] [--model small]
Saída: {"ok": true, "results": [{"file","text","words":[{word,start,end}],"peak_db"}]}
Os modelos são carregados uma vez para toda a lista.
"""

import argparse
import json
import math
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("list")
    ap.add_argument("--language", default="pt")
    ap.add_argument("--model", default="small")
    a = ap.parse_args()
    files = json.load(open(a.list, encoding="utf-8"))
    import numpy as np
    import whisperx

    model = whisperx.load_model(a.model, "cpu", compute_type="int8", language=a.language)
    try:
        ma, meta = whisperx.load_align_model(language_code=a.language, device="cpu")
    except Exception:  # noqa: BLE001
        ma = None
    out = []
    for f in files:
        audio = whisperx.load_audio(f)
        peak = float(np.max(np.abs(audio))) if len(audio) else 0.0
        res = model.transcribe(audio, batch_size=4, language=a.language)
        segs = res["segments"]
        if ma is not None and segs:
            segs = whisperx.align(segs, ma, meta, audio, "cpu", return_char_alignments=False)["segments"]
        words = []
        for s in segs:
            for w in s.get("words", []):
                if w.get("start") is None:
                    continue
                words.append({"word": w["word"].strip(), "start": round(w["start"], 3), "end": round(w["end"], 3)})
        # emendas: trechos de silêncio digital (≥ 80 ms) inseridos pela montagem; mede o som logo antes/depois
        z = (np.abs(audio) < 2e-4).astype(np.int8)
        d = np.diff(np.concatenate([[0], z, [0]]))
        joins = []
        for a0, b0 in zip(np.where(d == 1)[0], np.where(d == -1)[0]):
            if (b0 - a0) / 16000 >= 0.08 and a0 > 3200 and b0 < len(audio) - 3200:
                bef = float(np.max(np.abs(audio[max(0, a0 - 480):a0])))  # 30 ms: passa da rampa de saída
                aft = float(np.max(np.abs(audio[b0:b0 + 48])))
                joins.append({"at": round(a0 / 16000, 3), "before_db": round(20 * math.log10(bef + 1e-9)), "after_db": round(20 * math.log10(aft + 1e-9))})
        out.append({"file": f, "text": " ".join(s.get("text", "").strip() for s in segs), "words": words, "peak_db": round(20 * math.log10(peak), 2) if peak > 0 else None, "joins": joins})
    print(json.dumps({"ok": True, "results": out}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(ex).__name__}: {ex}"}))
        sys.exit(1)
