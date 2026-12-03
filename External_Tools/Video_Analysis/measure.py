"""Medição objetiva de estilo de vídeo: câmera, cortes, cor, linhas, profundidade, ritmo de fala.

"Não pergunte o que acha de um vídeo: meça. Não dá para recriar uma opinião; dá para recriar um número."

Uso:
  python measure.py measure <video> <pasta_saida> [--width 480] [--window 10] [--move-thr 0.02]
                    [--sheet-seconds 2] [--no-sheets] [--transcript transcript.json]
  python measure.py compare --a a.json[,a2.json...] --b b.json --out <pasta> [--label-a Referencia] [--label-b Nosso]

measure analisa TODOS os frames (sem amostragem), em resolução reduzida (--width):
  * cortes secos: diferença de luma + correlação de histograma HSV contra a mediana local;
  * câmera: fluxo óptico LK + afim parcial (translação, zoom, rotação) frame a frame, com fallback por correlação de
    fase. Também mede numa janela de N frames (--window), o que capta movimentos lentos (push-in lento) que somem
    no ruído de um par de frames: a ferramenta do vídeo de referência errou justamente aí;
  * suavização (ease): para cada movimento, quantos frames leva de 10% a 90% da velocidade de pico (entrada/saída),
    e o perfil médio de velocidade alinhado no pico;
  * cor por frame: luma média e desvio (contraste), ponto de preto/branco (p2/p98), fração de preto puro,
    saturação, temperatura (Lab a*/b*) das sombras e dos realces;
  * "nanquim": fração das bordas com traço escuro; nitidez centro × bordas (proxy de profundidade de campo);
  * fala (opcional, com transcrição WhisperX): palavras/s e fração de silêncio.
Saídas: measure.json (resumo + planos + movimentos), frames.csv (uma linha por frame), measure.md (relatório),
camera.png e color.png (gráficos) e sheets/ (folhas de contato com TODOS os frames de cada N segundos,
cortes marcados em vermelho).

compare junta uma ou mais medições (A, ex.: 20 referências) e compara com B (ex.: nosso render), métrica por
métrica, com tolerâncias e veredito; desenha o perfil de velocidade da câmera sobreposto (profile.png).
Imprime uma linha JSON final em stdout ({"ok": true, ...}).
"""

import argparse
import csv
import json
import math
import os
import sys
from collections import deque

import cv2
import numpy as np


def log(msg):
    print(f"[xt] {msg}", file=sys.stderr, flush=True)


# ----------------------------------------------------------------------------------------------------------------
# Câmera

def motion(ga, gb, hann):
    """Movimento global de ga -> gb. Retorna (tx, ty, log_escala, rot, confiança, método).
    tx/ty = deslocamento do centro da imagem em px (na largura de análise)."""
    pts = cv2.goodFeaturesToTrack(ga, maxCorners=300, qualityLevel=0.01, minDistance=6)
    if pts is not None and len(pts) >= 12:
        nxt, st, _ = cv2.calcOpticalFlowPyrLK(ga, gb, pts, None, winSize=(31, 31), maxLevel=5)
        good = st.reshape(-1) == 1
        if good.sum() >= 12:
            M, inl = cv2.estimateAffinePartial2D(pts[good], nxt[good], method=cv2.RANSAC, ransacReprojThreshold=1.5)
            if M is not None and inl is not None and float(inl.mean()) > 0.3:
                h, w = ga.shape
                cx, cy = w / 2, h / 2
                tx = M[0, 0] * cx + M[0, 1] * cy + M[0, 2] - cx
                ty = M[1, 0] * cx + M[1, 1] * cy + M[1, 2] - cy
                s = math.hypot(M[0, 0], M[1, 0])
                return tx, ty, math.log(max(s, 1e-6)), math.atan2(M[1, 0], M[0, 0]), float(inl.mean()), "lk"
    (tx, ty), resp = cv2.phaseCorrelate(ga.astype(np.float32), gb.astype(np.float32), hann)
    return tx, ty, 0.0, 0.0, float(resp), "phase"


def speed_of(tx, ty, ls, w):
    """Velocidade equivalente em % da largura: translação + deslocamento das bordas causado pelo zoom."""
    return math.hypot(tx, ty) / w * 100 + 50 * abs(ls)


# ----------------------------------------------------------------------------------------------------------------
# Cor / traço / nitidez

KER3 = np.ones((3, 3), np.uint8)


def color_stats(bgr, gray):
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    L = lab[..., 0][::2, ::2].astype(np.float32)
    A = lab[..., 1][::2, ::2].astype(np.float32) - 128
    B = lab[..., 2][::2, ::2].astype(np.float32) - 128
    p25, p75 = np.percentile(L, (25, 75))
    sh = L <= p25
    hi = L >= p75
    g = gray.astype(np.float32)
    p2, p98 = np.percentile(g[::2, ::2], (2, 98))
    edges = cv2.Canny(gray, 60, 160) > 0
    if edges.any():
        mn = cv2.erode(gray, KER3)
        ink = float((mn[edges] < 60).mean())
    else:
        ink = 0.0
    lap = cv2.Laplacian(gray, cv2.CV_32F)
    h, w = gray.shape
    y0, y1, x0, x1 = int(h * 0.3), int(h * 0.7), int(w * 0.3), int(w * 0.7)
    center = lap[y0:y1, x0:x1]
    ring = np.concatenate([lap[: int(h * 0.15)].ravel(), lap[int(h * 0.85):].ravel(), lap[:, : int(w * 0.12)].ravel(), lap[:, int(w * 0.88):].ravel()])
    vc, vr = float(center.var()), float(ring.var())
    return {
        "luma": float(g.mean()),
        "contrast": float(g.std()),
        "black_point": float(p2),
        "white_point": float(p98),
        "black_frac": float((gray < 16).mean()),
        "sat": float(hsv[..., 1].mean() / 255),
        "shadow_a": float(A[sh].mean()) if sh.any() else 0.0,
        "shadow_b": float(B[sh].mean()) if sh.any() else 0.0,
        "high_a": float(A[hi].mean()) if hi.any() else 0.0,
        "high_b": float(B[hi].mean()) if hi.any() else 0.0,
        "edge_density": float(edges.mean()),
        "ink_ratio": ink,
        "sharpness": float(lap.var()),
        "dof_ratio": vc / (vr + 1e-6),
    }


COLOR_KEYS = ["luma", "contrast", "black_point", "white_point", "black_frac", "sat", "shadow_a", "shadow_b", "high_a", "high_b", "edge_density", "ink_ratio", "sharpness", "dof_ratio"]


# ----------------------------------------------------------------------------------------------------------------
# Folhas de contato

def tc(sec):
    m = int(sec // 60)
    return f"{m:02d}:{sec - m * 60:05.2f}"


class Sheets:
    def __init__(self, out_dir, fps, seconds, tile_w=192, cols=10):
        self.dir = out_dir
        os.makedirs(out_dir, exist_ok=True)
        self.per = max(1, int(round(fps * seconds)))
        self.fps = fps
        self.tw = tile_w
        self.cols = cols
        self.buf = []
        self.count = 0

    def add(self, idx, bgr):
        h = int(bgr.shape[0] * self.tw / bgr.shape[1])
        t = cv2.resize(bgr, (self.tw, h), interpolation=cv2.INTER_AREA)
        label = f"{tc(idx / self.fps)} f{idx}" if idx % self.per == 0 else f"{idx}"
        cv2.putText(t, label, (4, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(t, label, (4, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 255, 255), 1, cv2.LINE_AA)
        self.buf.append((idx, t))
        if len(self.buf) > self.per:  # um frame de folga: o corte do último frame só se decide no seguinte
            self.flush()

    def mark(self, idx):
        for i, t in self.buf:
            if i == idx:
                cv2.rectangle(t, (0, 0), (t.shape[1] - 1, t.shape[0] - 1), (0, 0, 255), 4)

    def flush(self, final=False):
        while self.buf and (final or len(self.buf) > self.per):
            part, self.buf = self.buf[: self.per], self.buf[self.per:]
            h, w = part[0][1].shape[:2]
            rows = math.ceil(len(part) / self.cols)
            img = np.full((rows * h, self.cols * w, 3), 24, np.uint8)
            for i, (_, t) in enumerate(part):
                r, c = divmod(i, self.cols)
                img[r * h:(r + 1) * h, c * w:c * w + t.shape[1]] = t[:h]
            self.count += 1
            cv2.imwrite(os.path.join(self.dir, f"sheet_{self.count:04d}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 80])


# ----------------------------------------------------------------------------------------------------------------
# Gráficos (só OpenCV, sem matplotlib)

def chart(path, series, fps, n, cuts, title, hlines=(), shade=None, height=170):
    """series: lista de (rotulo, valores np.array, cor BGR, (min,max) ou None). Uma faixa por série."""
    W, pad = 1600, 60
    H = 40 + height * len(series)
    img = np.full((H, W, 3), 255, np.uint8)
    cv2.putText(img, title, (pad, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (30, 30, 30), 1, cv2.LINE_AA)
    xs = lambda i: int(pad + (W - 2 * pad) * i / max(1, n - 1))
    for k, (label, vals, col, rng) in enumerate(series):
        top = 40 + k * height
        bot = top + height - 25
        v = np.asarray(vals, np.float64)
        ok = np.isfinite(v)
        lo, hi = rng if rng else ((float(np.nanmin(v)), float(np.nanmax(v))) if ok.any() else (0, 1))
        if hi - lo < 1e-9:
            hi = lo + 1
        ys = lambda y: int(bot - (bot - top) * (min(max(y, lo), hi) - lo) / (hi - lo))
        if shade is not None and k == 0:
            for i in np.flatnonzero(shade):
                cv2.line(img, (xs(i), top), (xs(i), bot), (235, 245, 225), 1)
        cv2.rectangle(img, (pad, top), (W - pad, bot), (200, 200, 200), 1)
        for c in cuts:
            cv2.line(img, (xs(c), top), (xs(c), bot), (60, 60, 230), 1)
        if k == 0:
            for hv, hc in hlines:
                cv2.line(img, (pad, ys(hv)), (W - pad, ys(hv)), hc, 1)
        pts = [(xs(i), ys(v[i])) for i in range(n) if ok[i]]
        step = max(1, len(pts) // 3000)
        pts = pts[::step]
        if len(pts) > 1:
            cv2.polylines(img, [np.array(pts, np.int32)], False, col, 1, cv2.LINE_AA)
        cv2.putText(img, f"{label}  [{lo:.3g} .. {hi:.3g}]", (pad + 6, top + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.45, col, 1, cv2.LINE_AA)
    dur = n / fps
    for s in range(0, int(dur) + 1, max(1, int(dur // 20) or 1)):
        x = xs(int(s * fps))
        cv2.putText(img, tc(s)[:5], (x - 18, H - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (90, 90, 90), 1, cv2.LINE_AA)
    cv2.imwrite(path, img)


def profile_chart(path, profiles, title):
    """profiles: lista de (rotulo, perfil normalizado [-R..R], cor BGR)."""
    W, H, pad = 900, 420, 60
    img = np.full((H, W, 3), 255, np.uint8)
    cv2.putText(img, title, (pad, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (30, 30, 30), 1, cv2.LINE_AA)
    cv2.rectangle(img, (pad, 50), (W - pad, H - 50), (200, 200, 200), 1)
    for k, (label, prof, col) in enumerate(profiles):
        if prof is None:
            continue
        p = np.asarray(prof, np.float64)
        R = (len(p) - 1) // 2
        pts = [(int(pad + (W - 2 * pad) * i / (len(p) - 1)), int(H - 50 - (H - 100) * min(max(p[i], 0), 1.05) / 1.05)) for i in range(len(p)) if np.isfinite(p[i])]
        if len(pts) > 1:
            cv2.polylines(img, [np.array(pts, np.int32)], False, col, 2, cv2.LINE_AA)
        cv2.putText(img, label, (pad + 10, 70 + 20 * k), cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1, cv2.LINE_AA)
    xc = W // 2
    cv2.line(img, (xc, 50), (xc, H - 50), (180, 180, 180), 1)
    cv2.putText(img, "pico", (xc - 15, H - 32), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (90, 90, 90), 1, cv2.LINE_AA)
    cv2.putText(img, "frames em relacao ao pico de velocidade (-30 .. +30)", (pad, H - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (90, 90, 90), 1, cv2.LINE_AA)
    cv2.imwrite(path, img)


# ----------------------------------------------------------------------------------------------------------------
# Medição

def smooth(v, k=5):
    v = np.asarray(v, np.float64)
    if len(v) < k:
        return v.copy()
    ker = np.ones(k) / k
    pad = np.pad(v, (k // 2, k - 1 - k // 2), mode="edge")
    return np.convolve(pad, ker, mode="valid")


def speech_stats(path, duration):
    try:
        tr = json.load(open(path, encoding="utf-8"))
    except Exception:
        return None
    words = [w for s in tr.get("segments", []) for w in (s.get("words") or []) if w.get("start") is not None and w.get("end") is not None]
    if not words:
        segs = tr.get("segments", [])
        nw = sum(len((s.get("text") or "").split()) for s in segs)
        span = sum(max(0, s["end"] - s["start"]) for s in segs)
        return {"words": nw, "words_per_sec": round(nw / span, 2) if span else None, "silence_frac": None, "source": "segmentos"} if nw else None
    words.sort(key=lambda w: w["start"])
    first, last = words[0]["start"], words[-1]["end"]
    gaps = [b["start"] - a["end"] for a, b in zip(words, words[1:])]
    silence = sum(g for g in gaps if g > 0.3)
    span = max(last - first, 1e-6)
    return {
        "words": len(words),
        "words_per_sec": round(len(words) / span, 2),
        "silence_frac": round(silence / span, 3),
        "longest_pause_s": round(max(gaps), 2) if gaps else 0,
        "first_word_s": round(first, 2),
        "source": "palavras (WhisperX)",
    }


def measure(a):
    cap = cv2.VideoCapture(a.video)
    if not cap.isOpened():
        raise SystemExit(f"não abriu: {a.video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    src_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    src_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    W = min(a.width, src_w)
    Hh = int(round(src_h * W / src_w / 2) * 2)
    os.makedirs(a.out, exist_ok=True)
    sheets = None if a.no_sheets else Sheets(os.path.join(a.out, "sheets"), fps, a.sheet_seconds)
    hann = cv2.createHanningWindow((W, Hh), cv2.CV_32F)
    K = a.window
    log(f"medindo {os.path.basename(a.video)}: {src_w}x{src_h} @ {fps:.3f} fps, ~{total} frames, análise em {W}x{Hh}, janela {K}")

    rows = []
    grays = deque(maxlen=K)  # (idx, gray) dos K frames anteriores
    prev_small = prev_hist = None
    cuts = []
    win = {}  # idx central -> (tx, ty, zoom, speed, início, fim) por frame
    idx = 0

    def decide_cut(j):
        """Corte seco em j = pico ISOLADO de diferença (bem maior que j-1 e j+1) sem movimento global que o explique.
        Um glide rápido sobe a diferença aos poucos por vários frames (não é pico); um flash volta no frame seguinte
        (j+1 também alto); um crossfade espalha a mudança por vários frames."""
        if j < 1 or j + 1 >= len(rows) or (cuts and j - cuts[-1] < 5):
            return False
        d, hc = rows[j]["diff"], rows[j]["hist_corr"]
        dp, dn = rows[j - 1]["diff"] or 0.0, rows[j + 1]["diff"] or 0.0
        if d is None or d < 0.08 or d < 2.5 * max(dp, dn, 0.012):
            return False
        if hc < 0.85:
            return True
        conf, meth = rows[j].get("conf", 0), rows[j].get("method")
        return (meth == "lk" and conf < 0.5) or (meth == "phase" and conf < 0.15)

    while True:
        ok, fr = cap.read()
        if not ok:
            break
        bgr = cv2.resize(fr, (W, Hh), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        tiny = cv2.resize(gray, (96, max(8, int(96 * Hh / W))), interpolation=cv2.INTER_AREA)
        hsv = cv2.cvtColor(cv2.resize(bgr, (96, max(8, int(96 * Hh / W)))), cv2.COLOR_BGR2HSV)
        hist = cv2.calcHist([hsv], [0, 1], None, [30, 32], [0, 180, 0, 256])
        cv2.normalize(hist, hist)
        d = hc = None
        if prev_small is not None:
            d = float(np.mean(cv2.absdiff(tiny, prev_small))) / 255
            hc = float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_CORREL))
        row = {"frame": idx, "t": round(idx / fps, 4), "cut": 0, "diff": d, "hist_corr": hc}
        # câmera: par de frames
        if grays:
            tx, ty, ls, rot, conf, meth = motion(grays[-1][1], gray, hann)
            row.update(tx=tx / W * 100, ty=ty / W * 100, zoom=ls * 100, rot=math.degrees(rot), conf=conf, method=meth, speed=speed_of(tx, ty, ls, W))
        # câmera: janela de K frames (pega movimento lento)
        if len(grays) == K and grays[0][0] == idx - K:
            tx, ty, ls, rot, conf, meth = motion(grays[0][1], gray, hann)
            win[idx - K // 2] = (tx / W * 100 / K, ty / W * 100 / K, ls * 100 / K, speed_of(tx, ty, ls, W) / K, idx - K, idx)
        grays.append((idx, gray))
        row.update(color_stats(bgr, gray) if idx % a.color_step == 0 else {})
        rows.append(row)
        # o corte do frame anterior só se decide agora (precisa do frame seguinte)
        if decide_cut(idx - 1):
            cuts.append(idx - 1)
            rows[idx - 1]["cut"] = 1
            if sheets:
                sheets.mark(idx - 1)
        if sheets:
            sheets.add(idx, bgr)
        prev_small, prev_hist = tiny, hist
        idx += 1
        if idx % 1500 == 0:
            log(f"  {idx}/{total or '?'} frames")
    cap.release()
    if sheets:
        sheets.flush(final=True)
    n = len(rows)
    if n < 2:
        raise SystemExit("vídeo curto demais")
    # movimento medido através de um corte não vale
    for c in cuts:
        for k in ("tx", "ty", "zoom", "rot", "conf", "method", "speed"):
            rows[c].pop(k, None)
    win = {i: v for i, v in win.items() if not any(v[4] < c <= v[5] for c in cuts)}
    # transições suaves (crossfade/dissolve): ≥4 frames seguidos de mudança de cor sem movimento rastreável
    soft = []
    run = []
    for r in rows:
        f = r["frame"]
        fading = r["hist_corr"] is not None and r["hist_corr"] < 0.93 and (r["diff"] or 0) > 0.03 and not r["cut"] and (r.get("method") == "phase" or r.get("conf", 1) < 0.45)
        if fading:
            run.append(f)
        else:
            if len(run) >= 4:
                soft.append((run[0], run[-1]))
            run = []
    if len(run) >= 4:
        soft.append((run[0], run[-1]))

    inst = np.array([r.get("speed", np.nan) for r in rows], np.float64)
    wspd = np.full(n, np.nan)
    wtx, wty, wz = (np.full(n, np.nan) for _ in range(3))
    for i, (tx, ty, z, sp, _, _) in win.items():
        if 0 <= i < n:
            wtx[i], wty[i], wz[i], wspd[i] = tx, ty, z, sp
    spd = np.where(np.isfinite(wspd), wspd, inst)
    spd = np.where(np.isfinite(spd), spd, 0.0)
    sm = smooth(spd, 5)
    # movimento rápido demais para rastrear (borrão, whip pan): a imagem muda muito e o rastreio se perde
    lost = np.array([(r.get("method") == "phase" or r.get("conf", 1) < 0.3) and (r["diff"] or 0) > 0.06 and not r["cut"] for r in rows])
    moving = (sm > a.move_thr) | lost
    for i, r in enumerate(rows):
        r["speed_win"] = None if not np.isfinite(wspd[i]) else round(float(wspd[i]), 5)
        r["speed_smooth"] = round(float(sm[i]), 5)
        r["moving"] = int(moving[i])

    # planos (entre cortes)
    bounds = [0] + cuts + [n]
    shots = []
    for si, (s0, s1) in enumerate(zip(bounds, bounds[1:])):
        if s1 <= s0:
            continue
        seg = slice(s0, s1)
        tx_tot = float(np.nansum(wtx[seg]))
        ty_tot = float(np.nansum(wty[seg]))
        z_tot = float(np.nansum(wz[seg]))
        labels = []
        if z_tot > 2:
            labels.append("push-in/zoom in")
        elif z_tot < -2:
            labels.append("pull-out/zoom out")
        if abs(tx_tot) > 3:
            labels.append("pan p/ esquerda" if tx_tot > 0 else "pan p/ direita")
        if abs(ty_tot) > 3:
            labels.append("tilt p/ cima" if ty_tot > 0 else "tilt p/ baixo")
        mv = float(moving[seg].mean())
        if not labels:
            labels.append("parada" if mv < 0.2 else "deriva lenta")
        cvals = {k: [r[k] for r in rows[s0:s1] if k in r] for k in ("luma", "sat", "shadow_b", "high_b")}
        shots.append({
            "index": si + 1, "start": round(s0 / fps, 3), "end": round(s1 / fps, 3), "frames": s1 - s0,
            "duration": round((s1 - s0) / fps, 3), "camera": ", ".join(labels),
            "moving_frac": round(mv, 3), "zoom_total_pct": round(z_tot, 2), "pan_total_pct_w": round(tx_tot, 2), "tilt_total_pct_w": round(ty_tot, 2),
            **{f"{k}_mean": (round(float(np.mean(v)), 3) if v else None) for k, v in cvals.items()},
        })

    # movimentos: trechos contínuos acima do limiar, com rampas de entrada/saída (ease)
    moves = []
    R = 30
    profs = []
    cutset = set(cuts)
    i = 0
    while i < n:
        if not moving[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and moving[j + 1] and (j + 1) not in cutset:
            j += 1
        if j - i + 1 >= 6:
            seg = sm[i:j + 1]
            pk = i + int(np.argmax(seg))
            peak = float(sm[pk])
            # limites do plano que contém o movimento
            lo = max([b for b in bounds if b <= i] or [0])
            hi = min([b for b in bounds if b > j] or [n]) - 1
            def last_above(step, frac):
                """Último frame (andando a partir do pico) ainda acima de frac × pico, sem sair do plano."""
                k = pk
                while lo <= k + step <= hi and sm[k + step] > frac * peak:
                    k += step
                return k
            a90, a10 = last_above(-1, 0.9), last_above(-1, 0.1)
            b90, b10 = last_above(1, 0.9), last_above(1, 0.1)
            z = float(np.nansum(wz[i:j + 1]))
            tx = float(np.nansum(wtx[i:j + 1]))
            ty = float(np.nansum(wty[i:j + 1]))
            kind = "zoom/push" if abs(z) * 0.5 >= math.hypot(tx, ty) else ("pan" if abs(tx) >= abs(ty) else "tilt")
            moves.append({
                "start": round(i / fps, 3), "end": round((j + 1) / fps, 3), "frames": j - i + 1, "peak_frame": pk,
                "peak_speed_pct_w_per_s": round(peak * fps, 3), "ease_in_frames": a90 - a10, "ease_out_frames": b10 - b90,
                "kind": kind, "zoom_total_pct": round(z, 2), "pan_total_pct_w": round(tx, 2), "tilt_total_pct_w": round(ty, 2),
            })
            if peak > 2 * a.move_thr and pk - R >= lo and pk + R <= hi:
                profs.append(sm[pk - R:pk + R + 1] / peak)
        i = j + 1
    profile = np.mean(profs, axis=0).round(4).tolist() if profs else None

    # resumo
    def med(key):
        v = [r[key] for r in rows if key in r and r[key] is not None]
        return round(float(np.median(v)), 4) if v else None

    def pct(key, p):
        v = [r[key] for r in rows if key in r and r[key] is not None]
        return round(float(np.percentile(v, p)), 4) if v else None

    dur = n / fps
    mv_speeds = sm[moving] * fps
    shot_d = [s["duration"] for s in shots]
    summary = {
        "duration_s": round(dur, 3), "fps": round(fps, 3), "frames": n, "source_size": [src_w, src_h], "analysis_width": W,
        "cuts": len(cuts), "cuts_per_min": round(len(cuts) / dur * 60, 2), "shots": len(shots),
        "shot_median_s": round(float(np.median(shot_d)), 2), "shot_mean_s": round(float(np.mean(shot_d)), 2),
        "camera_moving_frac": round(float(moving.mean()), 3),
        "camera_speed_moving_median_pct_w_per_s": round(float(np.median(mv_speeds)), 3) if len(mv_speeds) else 0,
        "moves": len(moves),
        "untracked_fast_frac": round(float(lost.mean()), 3),
        "soft_transitions": len(soft),
        "soft_transitions_per_min": round(len(soft) / dur * 60, 2),
        "ease_in_median_frames": float(np.median([m["ease_in_frames"] for m in moves])) if moves else None,
        "ease_out_median_frames": float(np.median([m["ease_out_frames"] for m in moves])) if moves else None,
        "jitter_median_pct_w": round(float(np.nanmedian(np.abs(inst - sm))), 4) if np.isfinite(inst).any() else None,
        "lk_share": round(sum(1 for r in rows if r.get("method") == "lk") / max(1, sum(1 for r in rows if "method" in r)), 3),
    }
    for k in COLOR_KEYS:
        summary[f"{k}_median"] = med(k)
    summary["black_point_p05"] = pct("black_point", 5)
    summary["white_point_p95"] = pct("white_point", 95)
    if a.transcript and os.path.exists(a.transcript):
        sp = speech_stats(a.transcript, dur)
        if sp:
            summary["speech"] = sp

    res = {
        "tool": "measure.py", "version": 1, "video": os.path.abspath(a.video),
        "config": {"width": W, "window": K, "move_thr_pct_w_per_frame": a.move_thr, "color_step": a.color_step, "sheet_seconds": None if a.no_sheets else a.sheet_seconds},
        "summary": summary, "cut_times": [round(c / fps, 3) for c in cuts],
        "soft_transitions": [{"start": round(s0 / fps, 3), "end": round((s1 + 1) / fps, 3), "frames": s1 - s0 + 1} for s0, s1 in soft], "shots": shots, "moves": moves,
        "move_profile": profile, "move_profile_count": len(profs),
    }
    with open(os.path.join(a.out, "measure.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    keys = ["frame", "t", "cut", "diff", "hist_corr", "tx", "ty", "zoom", "rot", "conf", "method", "speed", "speed_win", "speed_smooth", "moving"] + COLOR_KEYS
    with open(os.path.join(a.out, "frames.csv"), "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore")
        wr.writeheader()
        for r in rows:
            wr.writerow({k: (round(v, 5) if isinstance(v, float) else v) for k, v in r.items()})

    arr = lambda k: np.array([r.get(k, np.nan) if r.get(k) is not None else np.nan for r in rows], np.float64)
    chart(os.path.join(a.out, "camera.png"), [
        ("velocidade da camera suavizada (% largura/s)", sm * fps, (200, 90, 30), (0, max(a.move_thr * fps * 6, float(np.percentile(sm * fps, 99)) if n else 1))),
        ("zoom por frame na janela (%/frame)", wz, (40, 140, 40), None),
        ("pan por frame na janela (% largura/frame)", wtx, (140, 40, 140), None),
    ], fps, n, cuts, "Camera  (vermelho = corte seco, faixa verde = em movimento)", hlines=[(a.move_thr * fps, (120, 120, 120))], shade=moving)
    chart(os.path.join(a.out, "color.png"), [
        ("luma media", arr("luma"), (60, 60, 60), (0, 255)),
        ("contraste (desvio da luma)", arr("contrast"), (30, 30, 160), None),
        ("saturacao", arr("sat"), (30, 160, 200), (0, 1)),
        ("b* das sombras (+ quente / - azul)", arr("shadow_b"), (200, 60, 30), None),
        ("tracos escuros nas bordas (nanquim)", arr("ink_ratio"), (20, 20, 20), (0, 1)),
    ], fps, n, cuts, "Cor, luz e traco por frame (vermelho = corte seco)")
    if profile:
        profile_chart(os.path.join(a.out, "profile.png"), [("perfil medio da camera", profile, (200, 90, 30))], "Velocidade da camera alinhada no pico (media dos movimentos)")
    write_report(a.out, res, os.path.basename(a.video), sheets.count if sheets else 0)
    return {"ok": True, "out": os.path.abspath(a.out), "frames": n, "cuts": len(cuts), "moves": len(moves), "sheets": sheets.count if sheets else 0, "summary": summary}


def fmt(v, nd=2):
    if v is None:
        return "—"
    if isinstance(v, float):
        return f"{v:.{nd}f}"
    return str(v)


def write_report(out, res, name, nsheets):
    s = res["summary"]
    L = [f"# Medição — {name}", "",
         f"Gerado por `measure.py` (todos os {s['frames']} frames, {s['fps']} fps, análise em {s['analysis_width']} px de largura).",
         "Números para reproduzir um estilo; as estimativas de \"nanquim\" e profundidade de campo são aproximadas.", "",
         "## Montagem e câmera", "",
         "| Métrica | Valor |", "|---|---|",
         f"| Duração | {s['duration_s']:.1f} s |",
         f"| Cortes secos | {s['cuts']} ({s['cuts_per_min']} por minuto) |",
         f"| Transições suaves (crossfade, estimativa) | {s['soft_transitions']} ({s['soft_transitions_per_min']} por minuto) |",
         f"| Planos | {s['shots']} · mediana {s['shot_median_s']} s · média {s['shot_mean_s']} s |",
         f"| Câmera em movimento | {s['camera_moving_frac'] * 100:.0f}% dos frames |",
         f"| Rápido demais para rastrear (whip/borrão) | {s['untracked_fast_frac'] * 100:.1f}% dos frames |",
         f"| Velocidade típica em movimento | {s['camera_speed_moving_median_pct_w_per_s']} % da largura por segundo |",
         f"| Movimentos detectados | {s['moves']} |",
         f"| Suavização (10%→90% do pico) | entrada {fmt(s['ease_in_median_frames'], 0)} frames · saída {fmt(s['ease_out_median_frames'], 0)} frames (mediana) |",
         f"| Tremor residual | {fmt(s['jitter_median_pct_w'], 4)} % largura/frame |", "",
         "## Cor, luz e traço (mediana dos frames)", "",
         "| Métrica | Valor | Leitura |", "|---|---|---|",
         f"| Luma média | {fmt(s['luma_median'], 1)} / 255 | brilho geral |",
         f"| Contraste (desvio) | {fmt(s['contrast_median'], 1)} | maior = mais contraste |",
         f"| Ponto de preto (p2) | {fmt(s['black_point_median'], 1)} · 5% mais escuros: {fmt(s['black_point_p05'], 1)} | > ~15 = pretos levantados (sem preto puro) |",
         f"| Ponto de branco (p98) | {fmt(s['white_point_median'], 1)} | |",
         f"| Preto puro (<16) | {fmt((s['black_frac_median'] or 0) * 100, 2)}% dos pixels | |",
         f"| Saturação | {fmt(s['sat_median'], 3)} | 0..1 |",
         f"| Sombras a*/b* | {fmt(s['shadow_a_median'], 1)} / {fmt(s['shadow_b_median'], 1)} | b* negativo = sombras azuladas |",
         f"| Realces a*/b* | {fmt(s['high_a_median'], 1)} / {fmt(s['high_b_median'], 1)} | b* positivo = realces quentes |",
         f"| Bordas com traço escuro | {fmt((s['ink_ratio_median'] or 0) * 100, 0)}% | proxy de contorno de nanquim |",
         f"| Densidade de bordas | {fmt(s['edge_density_median'], 3)} | |",
         f"| Nitidez centro ÷ bordas | {fmt(s['dof_ratio_median'], 2)} | > 1 = fundo/bordas mais desfocados |", ""]
    if "speech" in s:
        sp = s["speech"]
        L += ["## Fala", "", f"- {sp['words']} palavras · **{sp['words_per_sec']} palavras/s** · silêncio {fmt((sp.get('silence_frac') or 0) * 100, 1)}% · maior pausa {sp.get('longest_pause_s', '—')} s · primeira palavra em {sp.get('first_word_s', '—')} s ({sp['source']})", ""]
    L += ["## Planos", "", "| # | Início–fim | Duração | Câmera | Em mov. | Luma | Sat. | b* sombras |", "|---|---|---|---|---|---|---|---|"]
    for sh in res["shots"][:400]:
        L.append(f"| {sh['index']} | {tc(sh['start'])}–{tc(sh['end'])} | {sh['duration']:.2f} s | {sh['camera']} | {sh['moving_frac'] * 100:.0f}% | {fmt(sh['luma_mean'], 0)} | {fmt(sh['sat_mean'], 2)} | {fmt(sh['shadow_b_mean'], 1)} |")
    if len(res["shots"]) > 400:
        L.append(f"| … | ({len(res['shots']) - 400} planos a mais em measure.json) | | | | | | |")
    L += ["", "## Arquivos", "", "- `measure.json`: resumo, planos, movimentos e perfil médio da câmera",
          "- `frames.csv`: uma linha por frame (câmera, corte, cor, traço)",
          "- `camera.png` · `color.png` · `profile.png`: gráficos",
          f"- `sheets/`: {nsheets} folhas de contato com todos os frames (corte = borda vermelha)" if nsheets else "- folhas de contato desativadas"]
    with open(os.path.join(out, "measure.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L) + "\n")


# ----------------------------------------------------------------------------------------------------------------
# Comparação

METRICS = [
    # chave, rótulo, tolerância (relativa se rel=True, senão absoluta), rel
    ("cuts_per_min", "Cortes por minuto", 0.35, True),
    ("soft_transitions_per_min", "Transições suaves por minuto", 0.5, True),
    ("shot_median_s", "Duração mediana do plano (s)", 0.35, True),
    ("camera_moving_frac", "Câmera em movimento (fração)", 0.12, False),
    ("camera_speed_moving_median_pct_w_per_s", "Velocidade em movimento (% larg./s)", 0.4, True),
    ("ease_in_median_frames", "Ease de entrada (frames)", 0.4, True),
    ("ease_out_median_frames", "Ease de saída (frames)", 0.4, True),
    ("jitter_median_pct_w", "Tremor residual", 0.6, True),
    ("luma_median", "Luma média", 15, False),
    ("contrast_median", "Contraste", 0.2, True),
    ("black_point_median", "Ponto de preto (p2)", 8, False),
    ("white_point_median", "Ponto de branco (p98)", 10, False),
    ("black_frac_median", "Preto puro (fração)", 0.01, False),
    ("sat_median", "Saturação", 0.06, False),
    ("shadow_b_median", "b* das sombras", 4, False),
    ("high_b_median", "b* dos realces", 4, False),
    ("shadow_a_median", "a* das sombras", 4, False),
    ("ink_ratio_median", "Bordas com traço escuro", 0.1, False),
    ("edge_density_median", "Densidade de bordas", 0.35, True),
    ("dof_ratio_median", "Nitidez centro ÷ bordas", 0.4, True),
    ("speech.words_per_sec", "Palavras por segundo", 0.12, True),
    ("speech.silence_frac", "Silêncio (fração)", 0.05, False),
]


def get(s, key):
    cur = s
    for p in key.split("."):
        if not isinstance(cur, dict) or p not in cur:
            return None
        cur = cur[p]
    return cur


def agg(items):
    """Mediana de cada métrica entre vários vídeos + perfil médio ponderado."""
    out = {}
    for key, *_ in METRICS:
        v = [get(i["summary"], key) for i in items]
        v = [x for x in v if isinstance(x, (int, float))]
        out[key] = float(np.median(v)) if v else None
    profs = [(np.array(i["move_profile"]), i.get("move_profile_count", 1)) for i in items if i.get("move_profile")]
    prof = (sum(p * w for p, w in profs) / sum(w for _, w in profs)).round(4).tolist() if profs else None
    return out, prof


def compare(a):
    A = [json.load(open(p, encoding="utf-8")) for p in a.a.split(",") if p]
    B = [json.load(open(p, encoding="utf-8")) for p in a.b.split(",") if p]
    sa, pa = agg(A)
    sb, pb = agg(B)
    os.makedirs(a.out, exist_ok=True)
    rows = []
    for key, label, tol, rel in METRICS:
        va, vb = sa.get(key), sb.get(key)
        if va is None or vb is None:
            rows.append({"metric": key, "label": label, "a": va, "b": vb, "diff": None, "ok": None})
            continue
        diff = vb - va
        lim = tol * max(abs(va), 1e-9) if rel else tol
        rows.append({"metric": key, "label": label, "a": round(va, 4), "b": round(vb, 4), "diff": round(diff, 4), "ok": abs(diff) <= lim, "tolerance": round(lim, 4)})
    na, nb = len(A), len(B)
    la, lb = a.label_a, a.label_b
    L = [f"# Comparação — {lb} × {la}", "",
         f"A = {la} ({na} vídeo{'s' if na > 1 else ''}{', mediana entre eles' if na > 1 else ''}) · B = {lb} ({nb} vídeo{'s' if nb > 1 else ''}).",
         "Diferença = B − A. ✔ = dentro da tolerância · ✖ = corrigir · — = sem dado.", "",
         f"| Métrica | {la} | {lb} | Diferença | Tolerância | |", "|---|---|---|---|---|---|"]
    for r in rows:
        mark = "—" if r["ok"] is None else ("✔" if r["ok"] else "✖")
        L.append(f"| {r['label']} | {fmt(r['a'], 3)} | {fmt(r['b'], 3)} | {fmt(r['diff'], 3)} | {fmt(r.get('tolerance'), 3)} | {mark} |")
    bad = [r for r in rows if r["ok"] is False]
    L += ["", f"**{len(bad)} métrica(s) fora da tolerância.**" if bad else "**Todas as métricas medidas estão dentro da tolerância.**", ""]
    if pa or pb:
        profile_chart(os.path.join(a.out, "profile.png"), [(f"A: {la}", pa, (200, 90, 30)), (f"B: {lb}", pb, (40, 40, 220))], "Perfil de velocidade da camera alinhado no pico (A x B)")
        L += ["Perfil da câmera (ease) sobreposto: `profile.png`.", ""]
    L += ["Fontes:", *[f"- A: `{i['video']}`" for i in A], *[f"- B: `{i['video']}`" for i in B]]
    with open(os.path.join(a.out, "compare.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L) + "\n")
    with open(os.path.join(a.out, "compare.json"), "w", encoding="utf-8") as f:
        json.dump({"a": [i["video"] for i in A], "b": [i["video"] for i in B], "rows": rows, "profile_a": pa, "profile_b": pb}, f, ensure_ascii=False, indent=2)
    return {"ok": True, "out": os.path.abspath(a.out), "out_of_tolerance": [r["metric"] for r in bad], "rows": len(rows)}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("measure")
    m.add_argument("video")
    m.add_argument("out")
    m.add_argument("--width", type=int, default=480)
    m.add_argument("--window", type=int, default=10)
    m.add_argument("--move-thr", type=float, default=0.02, help="%% da largura por frame (suavizado) para contar como em movimento")
    m.add_argument("--color-step", type=int, default=1)
    m.add_argument("--sheet-seconds", type=float, default=2.0)
    m.add_argument("--no-sheets", action="store_true")
    m.add_argument("--transcript")
    c = sub.add_parser("compare")
    c.add_argument("--a", required=True)
    c.add_argument("--b", required=True)
    c.add_argument("--out", required=True)
    c.add_argument("--label-a", default="Referencia")
    c.add_argument("--label-b", default="Nosso")
    a = ap.parse_args()
    r = measure(a) if a.cmd == "measure" else compare(a)
    print(json.dumps(r, ensure_ascii=False))


if __name__ == "__main__":
    main()
