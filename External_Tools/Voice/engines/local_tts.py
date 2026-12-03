"""Motores de TTS locais com entrada/saída padronizadas.

Uso: python local_tts.py <job.json>
job = {"engine": "kokoro|chatterbox|qwen3-tts", "language": "pt-BR", "voice": "...", "params": {...},
       "chunks": [{"text": "...", "out": "C:/.../chunk_01.wav", "params": {...opcional por trecho}}]}
Saída: uma linha JSON {"ok": true, "sample_rate": N, "chunks": [{"out", "seconds"}], "engine_version": "..."}
O modelo é carregado uma vez por job (todas as falas de uma voz num processo só).
"""

import json
import sys
import time


def log(msg):
    print(f"[xt] {msg}", file=sys.stderr, flush=True)


def lang2(code):
    return (code or "pt").split("-")[0].lower()


def run_kokoro(job):
    import numpy as np
    import soundfile as sf
    from kokoro import KPipeline

    lc = {"pt": "p", "en": "a", "es": "e", "fr": "f", "it": "i", "ja": "j", "zh": "z", "hi": "h"}[lang2(job.get("language"))]
    if lang2(job.get("language")) == "en" and (job.get("language") or "").lower() in ("en-gb", "en_gb"):
        lc = "b"
    pipe = KPipeline(lang_code=lc, repo_id="hexgrad/Kokoro-82M")
    voice = job.get("voice") or "pf_dora"
    res = []
    for ch in job["chunks"]:
        p = {**job.get("params", {}), **ch.get("params", {})}
        parts = [a for _, _, a in pipe(ch["text"], voice=voice, speed=float(p.get("speed", 1.0)), split_pattern=r"\n+")]
        audio = np.concatenate([np.asarray(a) for a in parts]) if parts else np.zeros(2400)
        sf.write(ch["out"], audio, 24000)
        res.append({"out": ch["out"], "seconds": round(len(audio) / 24000, 3)})
    return 24000, res


def run_chatterbox(job):
    import torch
    import torchaudio as ta
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    torch.set_num_threads(max(1, torch.get_num_threads()))
    model = ChatterboxMultilingualTTS.from_pretrained(device="cpu")
    ref = job.get("voice") or None  # caminho de áudio de referência (voz autorizada) ou None = voz padrão
    res = []
    for ch in job["chunks"]:
        p = {**job.get("params", {}), **ch.get("params", {})}
        kw = dict(language_id=lang2(job.get("language")), exaggeration=float(p.get("exaggeration", 0.5)), cfg_weight=float(p.get("cfg_weight", 0.5)), temperature=float(p.get("temperature", 0.8)))
        if ref:
            kw["audio_prompt_path"] = ref
        if "seed" in p:
            torch.manual_seed(int(p["seed"]))
        wav = model.generate(ch["text"], **kw)
        ta.save(ch["out"], wav, model.sr)
        res.append({"out": ch["out"], "seconds": round(wav.shape[-1] / model.sr, 3)})
    return model.sr, res


def run_qwen3(job):
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    import os

    voice = job.get("voice") or "Ryan"
    clone = os.path.isfile(voice)  # voz = arquivo de áudio → clonagem de timbre (modelo Base, sem instrução)
    dflt = "Qwen/Qwen3-TTS-12Hz-0.6B-Base" if clone else "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice"
    repo = job.get("params", {}).get("model", dflt)
    model = Qwen3TTSModel.from_pretrained(repo, device_map="cpu", dtype=torch.float32)
    names = {"pt": "Portuguese", "en": "English", "es": "Spanish", "fr": "French", "de": "German", "it": "Italian", "ru": "Russian", "zh": "Chinese", "ja": "Japanese", "ko": "Korean"}
    language = names.get(lang2(job.get("language")), "Auto")
    res = []
    sr_out = 24000
    for ch in job["chunks"]:
        p = {**job.get("params", {}), **ch.get("params", {})}
        if "seed" in p:
            torch.manual_seed(int(p["seed"]))
        if clone:
            ref_text = p.get("ref_text")
            wavs, sr = model.generate_voice_clone(text=ch["text"], language=language, ref_audio=voice, ref_text=ref_text, x_vector_only_mode=not ref_text)
        else:
            kw = dict(text=ch["text"], language=language, speaker=voice)
            if p.get("instruct"):
                kw["instruct"] = p["instruct"]
            wavs, sr = model.generate_custom_voice(**kw)
        sf.write(ch["out"], wavs[0], sr)
        sr_out = sr
        res.append({"out": ch["out"], "seconds": round(len(wavs[0]) / sr, 3)})
    return sr_out, res


def main():
    job = json.load(open(sys.argv[1], encoding="utf-8"))
    eng = job["engine"]
    t0 = time.time()
    log(f"{eng}: carregando modelo e gerando {len(job['chunks'])} trecho(s)…")
    fn = {"kokoro": run_kokoro, "chatterbox": run_chatterbox, "qwen3-tts": run_qwen3}[eng]
    sr, res = fn(job)
    print(json.dumps({"ok": True, "engine": eng, "sample_rate": sr, "chunks": res, "wall_seconds": round(time.time() - t0, 1)}))


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(ex).__name__}: {ex}"}))
        sys.exit(1)
