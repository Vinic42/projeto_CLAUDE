"""Detecção de cenas + estimativa de movimento de câmera + frames e folhas de contato.

Uso: python scenes.py <video> <saida.json> --frames <pasta> [--threshold 3.0] [--min-scene 0.5]
Imprime uma linha JSON final em stdout ({"ok": true, ...}).

Estratégia econômica: PySceneDetect (AdaptiveDetector) acha os cortes; para cada cena amostramos poucos pares de
frames (até 6) em baixa resolução e estimamos translação/zoom globais com fluxo óptico esparso (LK + affine parcial).
Um frame representativo por cena (meio) + folhas de contato numeradas para leitura visual pelo Claude.
"""

import argparse
import json
import math
import os
import sys

import cv2
import numpy as np
from scenedetect import AdaptiveDetector, ContentDetector, HashDetector, detect


def log(msg):
    print(f"[xt] {msg}", file=sys.stderr, flush=True)


def read_at(cap, t, fps):
    cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(round(t * fps))))
    ok, fr = cap.read()
    return fr if ok else None


def small(fr, w=320):
    h = int(fr.shape[0] * w / fr.shape[1])
    return cv2.resize(fr, (w, h), interpolation=cv2.INTER_AREA)


def motion_between(a, b):
    """Translação (px relativos à largura), escala e magnitude residual entre dois frames pequenos em cinza."""
    ga = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
    gb = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY)
    pts = cv2.goodFeaturesToTrack(ga, maxCorners=200, qualityLevel=0.01, minDistance=7)
    diff = float(np.mean(cv2.absdiff(ga, gb))) / 255.0
    if pts is None or len(pts) < 8:
        return None, diff
    nxt, st, _ = cv2.calcOpticalFlowPyrLK(ga, gb, pts, None)
    good = st.reshape(-1) == 1
    if good.sum() < 8:
        return None, diff
    M, inl = cv2.estimateAffinePartial2D(pts[good], nxt[good], method=cv2.RANSAC, ransacReprojThreshold=2.0)
    if M is None:
        return None, diff
    scale = math.sqrt(M[0, 0] ** 2 + M[1, 0] ** 2)
    w = ga.shape[1]
    return {"dx": M[0, 2] / w, "dy": M[1, 2] / w, "scale": scale, "inliers": float(inl.mean()) if inl is not None else 0}, diff


def classify(moves, span):
    """Rótulo de câmera a partir dos movimentos médios por segundo."""
    if not moves:
        return "indefinido", 0.0
    dx = np.array([m["dx"] for m in moves])
    dy = np.array([m["dy"] for m in moves])
    sc = np.array([math.log(m["scale"]) for m in moves])
    per = max(span, 1e-3)
    mdx, mdy, msc = dx.sum() / per, dy.sum() / per, sc.sum() / per
    jitter = float(np.std(dx) + np.std(dy))
    labels = []
    if msc > 0.02:
        labels.append("zoom in / aproximação")
    elif msc < -0.02:
        labels.append("zoom out / afastamento")
    if abs(mdx) > 0.03:
        labels.append("pan p/ esquerda" if mdx > 0 else "pan p/ direita")  # conteúdo vai p/ direita => câmera p/ esquerda
    if abs(mdy) > 0.03:
        labels.append("tilt p/ cima" if mdy > 0 else "tilt p/ baixo")
    if not labels:
        labels.append("tremida / câmera na mão" if jitter > 0.02 else "estática")
    elif jitter > 0.03:
        labels.append("com tremor")
    return ", ".join(labels), round(math.sqrt(mdx**2 + mdy**2) + abs(msc), 4)


def label(img, text):
    cv2.rectangle(img, (0, 0), (img.shape[1], 26), (0, 0, 0), -1)
    cv2.putText(img, text, (6, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out")
    ap.add_argument("--frames", required=True)
    ap.add_argument("--threshold", type=float, default=3.0)
    ap.add_argument("--min-scene", type=float, default=0.5)
    ap.add_argument("--sheet-cols", type=int, default=4)
    ap.add_argument("--sheet-rows", type=int, default=3)
    a = ap.parse_args()
    os.makedirs(a.frames, exist_ok=True)

    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    nfr = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration = nfr / fps if nfr else 0
    log(f"detectando cortes ({duration:.1f} s, {fps:.2f} fps)…")
    min_len = max(1, int(a.min_scene * fps))
    # Três detectores com pontos fortes diferentes; os cortes são unidos (cortes a < min_scene s são fundidos):
    # Adaptive (robusto a movimento de câmera), Content (mudança de cor/brilho) e Hash (mudança de estrutura com o
    # mesmo fundo/paleta — comum em motion graphics).
    cuts = set()
    for det in (AdaptiveDetector(adaptive_threshold=a.threshold, min_scene_len=min_len), ContentDetector(threshold=27.0, min_scene_len=min_len), HashDetector(threshold=0.395, min_scene_len=min_len)):
        for s_, _e in detect(a.video, det, show_progress=False)[1:]:
            cuts.add(round(s_.get_seconds(), 3))
    merged = []
    for c in sorted(cuts):
        if c >= a.min_scene and c <= duration - a.min_scene and (not merged or c - merged[-1] >= a.min_scene):
            merged.append(c)
    bounds = [0.0] + merged + [duration]
    scenes_t = list(zip(bounds[:-1], bounds[1:]))
    out = []
    thumbs = []
    for i, (s, e) in enumerate(scenes_t, start=1):
        span = e - s
        n = int(min(6, max(2, span / 0.75)))
        ts = [s + (k + 0.5) * span / n for k in range(n)]
        frs = [read_at(cap, t, fps) for t in ts]
        frs = [small(f) for f in frs if f is not None]
        moves, diffs = [], []
        for x, y in zip(frs, frs[1:]):
            m, d = motion_between(x, y)
            diffs.append(d)
            if m and m["inliers"] > 0.3:
                moves.append(m)
        cam, mag = classify(moves, len(moves) * span / n)  # tempo coberto pelos pares válidos
        mid = read_at(cap, s + span / 2, fps)
        rec = {"index": i, "start": round(s, 3), "end": round(e, 3), "duration": round(span, 3), "camera": cam, "camera_motion": mag, "motion": round(float(np.mean(diffs)) if diffs else 0.0, 4)}
        if mid is not None:
            h = 360
            w = int(mid.shape[1] * h / mid.shape[0])
            im = cv2.resize(mid, (w, h), interpolation=cv2.INTER_AREA)
            name = f"scene_{i:03d}.jpg"
            cv2.imwrite(os.path.join(a.frames, name), im, [cv2.IMWRITE_JPEG_QUALITY, 85])
            rec["frame"] = f"frames/{name}"
            hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
            rec["brightness"] = round(float(hsv[..., 2].mean()) / 255, 3)
            rec["saturation"] = round(float(hsv[..., 1].mean()) / 255, 3)
            thumbs.append((i, s, e, im))
        out.append(rec)
    cap.release()

    # Folhas de contato (12 cenas por folha) para leitura visual barata.
    sheets = []
    per = a.sheet_cols * a.sheet_rows
    if thumbs:
        th_h = 220
        for k in range(0, len(thumbs), per):
            chunk = thumbs[k : k + per]
            cells = []
            for i, s, e, im in chunk:
                w = int(im.shape[1] * th_h / im.shape[0])
                c = cv2.resize(im, (w, th_h))
                cells.append(label(c, f"#{i} {s:.1f}-{e:.1f}s"))
            cw = max(c.shape[1] for c in cells)
            cells = [cv2.copyMakeBorder(c, 2, 2, 2, 2 + cw - c.shape[1], cv2.BORDER_CONSTANT, value=(40, 40, 40)) for c in cells]
            while len(cells) % a.sheet_cols:
                cells.append(np.full_like(cells[0], 40))
            rows = [np.hstack(cells[r : r + a.sheet_cols]) for r in range(0, len(cells), a.sheet_cols)]
            sheet = np.vstack(rows)
            name = f"sheet_{k // per + 1:02d}.jpg"
            cv2.imwrite(os.path.join(a.frames, name), sheet, [cv2.IMWRITE_JPEG_QUALITY, 80])
            sheets.append(f"frames/{name}")

    res = {"engine": "pyscenedetect adaptive+content+hash / opencv-lk", "threshold": a.threshold, "fps": fps, "duration": round(duration, 3), "scenes": out, "contact_sheets": sheets}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    print(json.dumps({"ok": True, "scenes": len(out), "contact_sheets": sheets}))


if __name__ == "__main__":
    try:
        main()
    except Exception as ex:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"{type(ex).__name__}: {ex}"}))
        sys.exit(1)
