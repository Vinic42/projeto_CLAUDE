"""Transcrição com timestamps por segmento e por palavra (WhisperX; alternativa faster-whisper).

Uso: python transcribe.py <audio> <saida.json> [--model small] [--language pt] [--engine whisperx|faster-whisper]
                          [--diarize 1|0]  (padrão: diariza só se HF_TOKEN estiver definido)
Formato de saída (padrão interno do projeto):
  {engine, model, language, duration, diarization, segments:[{id,start,end,speaker,text,words:[{word,start,end,score}]}],
   pauses:[{start,end,duration,after_segment}]}
"""

import argparse
import json
import os
import sys
import time


def log(msg):
    print(f"[xt] {msg}", file=sys.stderr, flush=True)


def r3(x):
    return None if x is None else round(float(x), 3)


def run_whisperx(a):
    import whisperx

    dev = "cpu"
    t0 = time.time()
    log(f"WhisperX: carregando modelo {a.model} (CPU int8)…")
    model = whisperx.load_model(a.model, dev, compute_type="int8", language=a.language)
    audio = whisperx.load_audio(a.audio)
    duration = len(audio) / 16000
    log(f"transcrevendo {duration:.1f} s de áudio…")
    res = model.transcribe(audio, batch_size=8, language=a.language)
    lang = res.get("language") or a.language
    aligned = False
    try:
        log(f"alinhando palavras ({lang})…")
        ma, meta = whisperx.load_align_model(language_code=lang, device=dev)
        res2 = whisperx.align(res["segments"], ma, meta, audio, dev, return_char_alignments=False)
        res2["language"] = lang
        res = res2
        aligned = True
    except Exception as ex:  # noqa: BLE001
        log(f"alinhamento indisponível para '{lang}': {ex} — mantendo tempos do Whisper")
    diar = False
    token = os.environ.get("HF_TOKEN")
    want = a.diarize if a.diarize is not None else bool(token)
    if want:
        if not token:
            log("diarização pedida, mas HF_TOKEN não está definido — pulando")
        else:
            try:
                log("identificando falantes (pyannote)…")
                try:
                    from whisperx.diarize import DiarizationPipeline
                except ImportError:
                    DiarizationPipeline = whisperx.DiarizationPipeline
                dm = DiarizationPipeline(use_auth_token=token, device=dev)
                ds = dm(audio)
                res = whisperx.assign_word_speakers(ds, res)
                diar = True
            except Exception as ex:  # noqa: BLE001
                log(f"diarização falhou: {ex}")
    segs = []
    for i, s in enumerate(res["segments"], start=1):
        words = [{"word": w.get("word", "").strip(), "start": r3(w.get("start")), "end": r3(w.get("end")), "score": r3(w.get("score")), **({"speaker": w["speaker"]} if w.get("speaker") else {})} for w in s.get("words", [])]
        segs.append({"id": i, "start": r3(s["start"]), "end": r3(s["end"]), "speaker": s.get("speaker"), "text": s.get("text", "").strip(), "words": words})
    return {"engine": "whisperx", "word_alignment": "wav2vec2 (forçado)" if aligned else "whisper", "model": a.model, "language": lang, "duration": r3(duration), "diarization": diar, "segments": segs, "wall_seconds": round(time.time() - t0, 1)}


def run_faster(a):
    from faster_whisper import WhisperModel

    t0 = time.time()
    log(f"faster-whisper: modelo {a.model} (CPU int8)…")
    m = WhisperModel(a.model, device="cpu", compute_type="int8")
    it, info = m.transcribe(a.audio, language=a.language, word_timestamps=True, vad_filter=True)
    segs = []
    for i, s in enumerate(it, start=1):
        segs.append({"id": i, "start": r3(s.start), "end": r3(s.end), "speaker": None, "text": s.text.strip(), "words": [{"word": w.word.strip(), "start": r3(w.start), "end": r3(w.end), "score": r3(w.probability)} for w in (s.words or [])]})
    return {"engine": "faster-whisper", "word_alignment": "whisper", "model": a.model, "language": info.language, "duration": r3(info.duration), "diarization": False, "segments": segs, "wall_seconds": round(time.time() - t0, 1)}


def pauses(segs, min_gap=0.3):
    words = [(w["start"], w["end"], s["id"]) for s in segs for w in s["words"] if w["start"] is not None and w["end"] is not None]
    if not words:
        words = [(s["start"], s["end"], s["id"]) for s in segs]
    out = []
    for (a0, a1, sid), (b0, _b1, _) in zip(words, words[1:]):
        if b0 - a1 >= min_gap:
            out.append({"start": r3(a1), "end": r3(b0), "duration": r3(b0 - a1), "after_segment": sid})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("out")
    ap.add_argument("--model", default="small")
    ap.add_argument("--language", default=None)
    ap.add_argument("--engine", default="whisperx")
    ap.add_argument("--diarize", type=lambda v: v == "1", default=None)
    a = ap.parse_args()
    if a.engine == "whisperx":
        try:
            res = run_whisperx(a)
        except ImportError as ex:
            log(f"WhisperX indisponível ({ex}); usando faster-whisper")
            res = run_faster(a)
    else:
        res = run_faster(a)
    res["pauses"] = pauses(res["segments"])
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    print(json.dumps({"ok": True, "engine": res["engine"], "language": res["language"], "segments": len(res["segments"]), "duration": res["duration"], "wall_seconds": res["wall_seconds"], "diarization": res["diarization"]}))


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(ex).__name__}: {ex}"}))
        sys.exit(1)
