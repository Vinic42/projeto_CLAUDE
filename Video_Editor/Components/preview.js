// Motor de preview: reproduz a timeline (vários clipes, trilhas de vídeo sobrepostas e trilhas de áudio)
// sincronizada com um relógio mestre. Um <video>/<audio>/<img> por clipe ativo ou próximo (pool).
// Quando há vídeo ativo, ele é o relógio mestre (evita drift); nos espaços vazios, usa performance.now().

import { S, emit, on, duration, fps, setTime } from "./store.js";
import { activeClipsAt, clipEnd, snapToFrame } from "/core/timelineOps.mjs";
import { mediaUrl } from "./util.js";

const PRELOAD_AHEAD = 1.5; // s
const KEEP_INACTIVE = 8;

export class Preview {
  constructor() {
    this.stage = document.getElementById("stage");
    this.box = document.getElementById("frame-box");
    this.layers = document.getElementById("layers");
    this.msg = document.getElementById("stage-msg");
    this.pool = new Map(); // clip_id -> {el, kind, src, lastUsed, error}
    this.clock = { t0: 0, p0: 0 };
    this.master = null;
    this.raf = null;
    new ResizeObserver(() => this.layout()).observe(this.stage);
    on("timeline", () => this.sync(S.time));
    on("time", ({ fromPlayback } = {}) => {
      if (!fromPlayback) {
        if (S.playing) this.clock = { t0: S.time, p0: performance.now() };
        this.sync(S.time);
      }
    });
  }

  layout() {
    const W = S.settings?.resolution.width ?? 16;
    const H = S.settings?.resolution.height ?? 9;
    const r = this.stage.getBoundingClientRect();
    const pad = document.fullscreenElement === this.stage ? 0 : 16;
    const scale = Math.max(0.01, Math.min((r.width - pad) / W, (r.height - pad) / H));
    this.box.style.width = `${Math.floor(W * scale)}px`;
    this.box.style.height = `${Math.floor(H * scale)}px`;
  }

  reset() {
    this.pause();
    for (const [, e] of this.pool) this.dispose(e);
    this.pool.clear();
    this.layout();
  }

  toggle() {
    S.playing ? this.pause() : this.play();
  }

  play() {
    if (S.playing) return;
    const d = duration();
    if (d <= 0) return;
    if (S.time >= d - 1e-3) setTime(0);
    S.playing = true;
    this.clock = { t0: S.time, p0: performance.now() };
    this.sync(S.time);
    emit("playstate");
    this.raf = requestAnimationFrame(this.loop);
  }

  pause() {
    if (!S.playing) return;
    S.playing = false;
    cancelAnimationFrame(this.raf);
    for (const [, e] of this.pool) if (e.el.pause) e.el.pause();
    setTime(snapToFrame(S.time, fps()));
    emit("playstate");
  }

  loop = () => {
    if (!S.playing) return;
    const now = performance.now();
    let t = this.clock.t0 + (now - this.clock.p0) / 1000;
    const m = this.master;
    let holding = false;
    if (m && m.entry.el.tagName === "VIDEO" && !m.entry.error) {
      const el = m.entry.el;
      if (!el.paused && !el.seeking) {
        // O vídeo ativo de cima é o relógio mestre (se ele travar para carregar, tudo espera junto).
        const implied = m.clip.timeline_start + (el.currentTime - m.clip.source_in);
        if (Math.abs(implied - t) < 1) {
          t = implied;
          this.clock = { t0: t, p0: now };
        }
      } else if (!el.ended) {
        // Clipe começando ou buscando posição: segura o relógio (no máx. 2 s).
        this.holdSince ??= now;
        if (now - this.holdSince < 2000) {
          holding = true;
          t = S.time;
          this.clock = { t0: t, p0: now };
        }
      }
    }
    if (holding) this.needResync = true;
    else this.holdSince = null;
    const d = duration();
    if (t >= d) {
      S.playing = false;
      for (const [, e] of this.pool) if (e.el.pause) e.el.pause();
      setTime(d);
      emit("playstate");
      return;
    }
    S.time = t;
    this.sync(t);
    emit("time", { fromPlayback: true });
    this.raf = requestAnimationFrame(this.loop);
  };

  step(frames) {
    this.pause();
    setTime(snapToFrame(S.time + frames / fps(), fps()));
  }

  entryFor(clip, track) {
    let e = this.pool.get(clip.clip_id);
    const src = clip.media_rel ? mediaUrl(clip.media_rel) : null;
    const kind = track.track_type === "audio" ? "audio" : clip.media_type === "image" ? "image" : "video";
    if (e && (e.src !== src || e.kind !== kind)) {
      this.dispose(e);
      this.pool.delete(clip.clip_id);
      e = null;
    }
    if (!e) {
      const el = document.createElement(kind === "audio" ? "audio" : kind === "image" ? "img" : "video");
      e = { el, kind, src, error: null, lastUsed: 0, clipId: clip.clip_id };
      if (kind !== "image") {
        el.preload = "auto";
        el.playsInline = true;
        el.addEventListener("error", () => {
          const err = el.error;
          e.error = err ? (err.code === 4 ? "formato/codec não suportado pelo navegador" : err.message || `erro ${err.code}`) : "erro desconhecido";
          this.sync(S.time);
        });
      } else {
        el.addEventListener("error", () => {
          e.error = "imagem não pôde ser carregada";
          this.sync(S.time);
        });
      }
      el.style.display = "none";
      if (src && !clip.missing) el.src = src;
      if (kind !== "audio") this.layers.append(el);
      this.pool.set(clip.clip_id, e);
    }
    e.lastUsed = performance.now();
    return e;
  }

  dispose(e) {
    try {
      if (e.el.pause) e.el.pause();
      e.el.removeAttribute("src");
      if (e.el.load) e.el.load();
    } catch {}
    e.el.remove();
  }

  applyAudio(e, clip, track) {
    if (e.kind === "image") return;
    const vol = (clip.volume ?? 1) * (track.volume ?? 1) * S.volume;
    e.el.volume = Math.max(0, Math.min(1, vol));
    e.el.muted = !!(clip.muted || track.muted || S.mutedAll);
  }

  driveMedia(e, clip, t) {
    if (e.kind === "image" || e.error || clip.missing) return;
    const el = e.el;
    const local = clip.source_in + (t - clip.timeline_start);
    if (S.playing) {
      if (el.paused) {
        if (Math.abs(el.currentTime - local) > 0.04) el.currentTime = local;
        el.play().catch(() => {});
      } else if (this.master?.entry !== e && Math.abs(el.currentTime - local) > (e.kind === "audio" ? (this.needResync ? 0.02 : 0.08) : 0.2)) {
        el.currentTime = local;
      }
    } else {
      if (!el.paused) el.pause();
      // +1 ms: buscar exatamente na borda do frame faz o navegador mostrar o frame anterior.
      const target = Math.min(local + 0.001, clip.source_out - 0.001);
      if (Math.abs(el.currentTime - target) > 0.25 / fps()) el.currentTime = target;
    }
  }

  sync(t) {
    const active = activeClipsAt(S.timeline, t);
    const used = new Set();
    let masterCandidate = null;
    let topVisual = null;
    for (const { track, clip, ti } of active) {
      if (track.track_type === "video") {
        const e = this.entryFor(clip, track);
        used.add(clip.clip_id);
        e.el.style.display = clip.missing || e.error ? "none" : "";
        e.el.style.zIndex = String(ti + 1);
        this.applyAudio(e, clip, track);
        if (!topVisual || ti > topVisual.ti) topVisual = { e, clip, ti };
        if (e.kind === "video" && !e.error && !clip.missing && (!masterCandidate || ti > masterCandidate.ti)) masterCandidate = { entry: e, clip, ti };
      } else {
        const e = this.entryFor(clip, track);
        used.add(clip.clip_id);
        this.applyAudio(e, clip, track);
        if (!masterCandidate && !e.error && !clip.missing) masterCandidate = { entry: e, clip, ti: -1 };
      }
    }
    this.master = masterCandidate;
    for (const { track, clip } of active) this.driveMedia(this.pool.get(clip.clip_id), clip, t);
    if (S.playing && !this.holdSince) this.needResync = false;

    // Pré-carrega os próximos clipes (pausados, já posicionados no ponto de entrada).
    for (const track of S.timeline.tracks) {
      for (const clip of track.clips) {
        if (used.has(clip.clip_id) || clip.missing) continue;
        if (clip.timeline_start > t && clip.timeline_start - t <= PRELOAD_AHEAD) {
          const e = this.entryFor(clip, track);
          used.add(clip.clip_id);
          e.el.style.display = "none";
          if (e.el.pause && !e.el.paused) e.el.pause();
          if (e.kind !== "image" && Math.abs(e.el.currentTime - clip.source_in) > 0.05) e.el.currentTime = clip.source_in;
        }
      }
    }
    // Esconde/pausa os inativos e libera os mais antigos.
    const inactive = [];
    for (const [id, e] of this.pool) {
      if (used.has(id)) continue;
      e.el.style.display = "none";
      if (e.el.pause && !e.el.paused) e.el.pause();
      inactive.push([id, e]);
    }
    inactive.sort((a, b) => b[1].lastUsed - a[1].lastUsed);
    const alive = new Set(S.timeline.tracks.flatMap((tr) => tr.clips.map((c) => c.clip_id)));
    inactive.forEach(([id, e], i) => {
      if (i >= KEEP_INACTIVE || !alive.has(id)) {
        this.dispose(e);
        this.pool.delete(id);
      }
    });

    // Mensagens no preview
    const problems = active.filter(({ clip }) => clip.missing || this.pool.get(clip.clip_id)?.error);
    if (problems.length) {
      const p = problems[0];
      const err = p.clip.missing ? `Arquivo ausente: ${p.clip.source}` : `Não foi possível reproduzir ${p.clip.source}: ${this.pool.get(p.clip.clip_id).error}`;
      this.showMsg(err + (problems.length > 1 ? ` (+${problems.length - 1})` : ""), "error");
    } else if (!active.some((a) => a.track.track_type === "video") && duration() > 0) {
      this.showMsg(t >= duration() - 1e-3 ? "Fim da sequência" : "Sem vídeo neste trecho", "gap");
    } else this.showMsg(null);
  }

  showMsg(text, kind) {
    if (!text) {
      this.msg.hidden = true;
      return;
    }
    this.msg.hidden = false;
    this.msg.className = kind;
    this.msg.textContent = text;
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.stage.requestFullscreen?.().then(() => this.layout());
  }
}

/** Próximo/anterior ponto de edição (bordas de clipes). */
export function editPoints() {
  const s = new Set([0]);
  for (const t of S.timeline.tracks) for (const c of t.clips) {
    s.add(Math.round(c.timeline_start * 1e6) / 1e6);
    s.add(Math.round(clipEnd(c) * 1e6) / 1e6);
  }
  return [...s].sort((a, b) => a - b);
}
