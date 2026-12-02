// Timeline: trilhas, clipes (miniaturas/waveforms), régua, playhead, marcas I/O, marcadores de problemas.
// Interações: clicar/arrastar na régua (scrub), selecionar, mover (com snap), aparar bordas,
// soltar mídia do painel, zoom (Ctrl+roda), rolagem automática durante a reprodução.

import { S, on, commit, select, setTime, duration, fps, findClipById } from "./store.js";
import * as ops from "/core/timelineOps.mjs";
import { formatTimestamp } from "/core/reviewReport.mjs";
import { h, toast } from "./util.js";

const HEADER_W = 150;
const SNAP_PX = 8;
const TICK_STEPS = [1 / 30, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];

export class Timeline {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions; // callbacks do app (split, delete, etc.)
    this.root.innerHTML = "";
    this.buildToolbar();
    this.scroll = h("div", { class: "tl-scroll" });
    this.content = h("div", { class: "tl-content" });
    this.scroll.append(this.content);
    this.root.append(this.scroll);
    this.scroll.addEventListener("scroll", () => this.renderRuler());
    this.scroll.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    on("timeline", () => this.render());
    on("selection", () => this.render());
    on("review", () => this.renderMarkers());
    on("markers", () => this.render());
    on("time", () => this.updatePlayhead());
    on("validation", () => this.render());
    new ResizeObserver(() => this.renderRuler()).observe(this.scroll);
  }

  buildToolbar() {
    const a = this.actions;
    const b = (label, title, fn, cls = "") => h("button", { title, class: cls, onclick: fn }, label);
    this.zoomInput = h("input", { type: "range", min: "0", max: "100", step: "1", title: "Zoom da timeline (Ctrl+roda do mouse)", oninput: (e) => this.setZoom(sliderToPps(Number(e.target.value))) });
    this.snapBtn = b("🧲 Snap", "Encaixar em bordas de clipes, playhead e marcas", () => {
      S.snap = !S.snap;
      this.snapBtn.classList.toggle("on", S.snap);
    }, "on");
    const bar = h(
      "div",
      { class: "tl-toolbar" },
      b("✂ Dividir", "Dividir o clipe selecionado (ou o do topo) no playhead (S)", a.split),
      b("Excluir", "Remover o clipe selecionado, deixando espaço (Delete)", () => a.deleteSel(false)),
      b("Excluir e fechar", "Remover o clipe e puxar os seguintes da mesma trilha (Shift+Delete)", () => a.deleteSel(true)),
      b("◂ Trocar", "Trocar de lugar com o clipe anterior (Alt+←)", () => a.swap(-1)),
      b("Trocar ▸", "Trocar de lugar com o próximo clipe (Alt+→)", () => a.swap(1)),
      h("span", { class: "sep" }),
      b("[ Entrada", "Marcar entrada no playhead (I)", () => a.mark("in")),
      b("Saída ]", "Marcar saída no playhead (O)", () => a.mark("out")),
      b("Remover trecho", "Remover o intervalo entre entrada e saída de todas as trilhas e fechar o espaço", a.removeRange),
      b("Limpar marcas", "Limpar entrada/saída", a.clearMarks),
      h("span", { class: "sep" }),
      b("Fechar espaços", "Encostar os clipes da trilha selecionada (ou do clipe selecionado)", a.closeGaps),
      b("+ Vídeo", "Adicionar trilha de vídeo (fica por cima)", () => a.addTrack("video")),
      b("+ Áudio", "Adicionar trilha de áudio", () => a.addTrack("audio")),
      h("span", { class: "sep" }),
      this.snapBtn,
      b("−", "Diminuir zoom (-)", () => this.setZoom(S.pps / 1.4)),
      this.zoomInput,
      b("+", "Aumentar zoom (+)", () => this.setZoom(S.pps * 1.4)),
      b("Ajustar", "Ajustar a sequência inteira na largura (\\)", () => this.fit()),
    );
    this.root.append(bar);
  }

  get lanesWidth() {
    return Math.max(duration() + 10, 30) * S.pps;
  }

  xToTime(clientX) {
    const r = this.content.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - HEADER_W) / S.pps);
  }

  setZoom(pps, anchorClientX) {
    const old = S.pps;
    S.pps = Math.max(4, Math.min(600, pps));
    this.zoomInput.value = String(ppsToSlider(S.pps));
    const anchorT = anchorClientX != null ? this.xToTime(anchorClientX) : S.time;
    const anchorScreen = anchorClientX != null ? anchorClientX - this.scroll.getBoundingClientRect().left : HEADER_W + S.time * old - this.scroll.scrollLeft;
    this.render();
    this.scroll.scrollLeft = Math.max(0, HEADER_W + anchorT * S.pps - anchorScreen);
  }

  fit() {
    const w = this.scroll.clientWidth - HEADER_W - 30;
    this.setZoom(w / Math.max(duration(), 1));
    this.scroll.scrollLeft = 0;
  }

  onWheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.setZoom(S.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX);
    }
  }

  displayTracks() {
    const vids = S.timeline.tracks.filter((t) => t.track_type === "video").reverse();
    const auds = S.timeline.tracks.filter((t) => t.track_type === "audio");
    return [...vids, ...auds];
  }

  render() {
    const width = this.lanesWidth;
    this.content.style.width = `${HEADER_W + width}px`;
    this.content.innerHTML = "";
    const issuesRow = h("div", { class: "tl-row ruler-row" }, h("div", { class: "tl-header" }, h("span", { class: "muted" }, "Trilhas")));
    this.ruler = h("div", { class: "tl-ruler", style: { width: `${width}px` } });
    issuesRow.append(this.ruler);
    this.content.append(issuesRow);
    this.ruler.addEventListener("pointerdown", (e) => this.startScrub(e));

    const warnIds = new Set((S.validation?.warnings ?? []).filter((w) => w.code === "overlap").map((w) => w.clip_id));
    const vNames = new Map();
    for (const track of this.displayTracks()) {
      const selected = S.sel.kind === "track" && S.sel.id === track.track_id;
      const header = h(
        "div",
        { class: `tl-header${selected ? " selected" : ""}`, onclick: () => select("track", track.track_id) },
        h(
          "div",
          { class: "name" },
          h("span", {}, track.name),
          h("button", {
            class: `tbtn${track.muted ? " on" : ""}`,
            title: track.muted ? "Trilha muda — clique para ativar" : "Silenciar trilha",
            onclick: (e) => {
              e.stopPropagation();
              commit(ops.setTrackProps(S.timeline, track.track_id, { muted: !track.muted }).timeline, track.muted ? "Ativar trilha" : "Silenciar trilha");
            },
          }, "M"),
        ),
        h("div", { class: "meta" }, `${track.track_type === "video" ? "vídeo" : "áudio"} · ${track.role}${track.volume !== 1 ? ` · ${Math.round(track.volume * 100)}%` : ""}`),
      );
      const lane = h("div", { class: `tl-lane ${track.track_type}`, style: { width: `${width}px` }, "data-track": track.track_id });
      lane.addEventListener("pointerdown", (e) => {
        if (e.target === lane || e.target.classList.contains("gap-mark")) {
          select(null, null);
          this.startScrub(e);
        }
      });
      lane.addEventListener("dragover", (e) => {
        if (e.dataTransfer.types.includes("application/x-vw-media")) {
          e.preventDefault();
          lane.classList.add("drop");
        }
      });
      lane.addEventListener("dragleave", () => lane.classList.remove("drop"));
      lane.addEventListener("drop", (e) => {
        lane.classList.remove("drop");
        const raw = e.dataTransfer.getData("application/x-vw-media");
        if (!raw) return;
        e.preventDefault();
        this.actions.dropMedia(JSON.parse(raw), track.track_id, this.snapTime(this.xToTime(e.clientX), null));
      });
      // Espaços vazios na primeira trilha de vídeo
      if (track === S.timeline.tracks.find((t) => t.track_type === "video")) {
        let prev = 0;
        for (const c of [...track.clips].sort((a, b) => a.timeline_start - b.timeline_start)) {
          if (c.timeline_start - prev > 0.01) lane.append(h("div", { class: "gap-mark", title: `Espaço vazio: ${(c.timeline_start - prev).toFixed(3)} s`, style: { left: `${prev * S.pps}px`, width: `${(c.timeline_start - prev) * S.pps}px` } }));
          prev = Math.max(prev, ops.clipEnd(c));
        }
      }
      for (const c of track.clips) lane.append(this.clipEl(c, track, warnIds.has(c.clip_id)));
      this.content.append(h("div", { class: "tl-row" }, header, lane));
      vNames.set(track.track_id, track.name);
    }
    if (!S.timeline.tracks.length) this.content.append(h("div", { class: "empty" }, "Sem trilhas."));

    // Marcas I/O e playhead
    this.inout = h("div", { class: "tl-inout" });
    this.playhead = h("div", { class: "tl-playhead" });
    this.content.append(this.inout, this.playhead);
    this.renderRuler();
    this.renderMarkers();
    this.updatePlayhead();
  }

  clipEl(c, track, overlapping) {
    const left = c.timeline_start * S.pps;
    const w = Math.max(2, ops.clipDur(c) * S.pps);
    const selected = S.sel.kind === "clip" && S.sel.id === c.clip_id;
    const classes = ["clip", `role-${track.role}`];
    if (track.track_type === "audio") classes.push("audio-clip");
    if (c.media_type === "image") classes.push("image");
    if (selected) classes.push("selected");
    if (c.missing) classes.push("missing");
    if (c.muted || track.muted) classes.push("muted");
    if (overlapping) classes.push("overlap");
    const seg = c.segment_id ? S.segments.find((s) => s.segment_id === c.segment_id) : null;
    const el = h(
      "div",
      { class: classes.join(" "), "data-clip": c.clip_id, title: `${c.name}\n${c.source}\n${formatTimestamp(c.timeline_start)} → ${formatTimestamp(ops.clipEnd(c))} (${ops.clipDur(c).toFixed(3)} s)${c.missing ? "\nARQUIVO AUSENTE" : ""}`, style: { left: `${left}px`, width: `${w}px` } },
      h("div", { class: "label" }, c.missing ? "⚠ " : "", c.name, track.track_type === "video" && seg && (seg.version ?? 1) > 1 ? h("span", { class: "v" }, `v${seg.version}`) : null, c.inferred?.length ? h("span", { class: "v", title: "Valores inferidos do arquivo" }, "*") : null),
      h("div", { class: "h l", "data-edge": "start" }),
      h("div", { class: "h r", "data-edge": "end" }),
    );
    this.applyClipBackground(el, c, track);
    el.addEventListener("pointerdown", (e) => this.onClipDown(e, c.clip_id));
    el.addEventListener("dblclick", () => setTime(c.timeline_start));
    return el;
  }

  applyClipBackground(el, c, track) {
    if (c.missing || !c.media_rel) return;
    const isAudioLane = track.track_type === "audio";
    const url = isAudioLane ? `/waveform?p=${encodeURIComponent(c.media_rel)}` : `/thumbs?p=${encodeURIComponent(c.media_rel)}`;
    el.style.backgroundImage = `url("${url}")`;
    if (c.source_duration && c.media_type !== "image") {
      el.style.backgroundSize = `${c.source_duration * S.pps}px ${isAudioLane ? "70%" : "100%"}`;
      el.style.backgroundPosition = `${-c.source_in * S.pps}px ${isAudioLane ? "85%" : "0"}`;
    } else {
      el.style.backgroundSize = "auto 100%";
      el.style.backgroundRepeat = "repeat-x";
    }
  }

  renderRuler() {
    if (!this.ruler) return;
    const pps = S.pps;
    const minPx = 80;
    const step = TICK_STEPS.find((s) => s * pps >= minPx) ?? 1200;
    const sub = step / 5;
    const viewL = Math.max(0, (this.scroll.scrollLeft - HEADER_W) / pps);
    const viewR = (this.scroll.scrollLeft + this.scroll.clientWidth) / pps;
    const frag = document.createDocumentFragment();
    for (const el of [...this.ruler.querySelectorAll(".tick, .tick-label")]) el.remove();
    const start = Math.floor(viewL / sub) * sub;
    for (let t = start; t <= viewR + sub; t += sub) {
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      frag.append(h("div", { class: `tick${major ? " major" : ""}`, style: { left: `${t * pps}px` } }));
      if (major) frag.append(h("div", { class: "tick-label", style: { left: `${t * pps}px` } }, labelFor(t, step)));
    }
    this.ruler.append(frag);
    // marcas I/O na régua
    this.ruler.querySelector(".inout-ruler")?.remove();
    const { in: mi, out: mo } = S.markers;
    if (mi != null || mo != null) {
      const a = mi ?? 0;
      const b = mo ?? duration();
      this.ruler.append(h("div", { class: "inout-ruler", style: { left: `${Math.min(a, b) * pps}px`, width: `${Math.abs(b - a) * pps}px` } }));
    }
    if (this.inout) {
      if (mi != null && mo != null && mo > mi) {
        this.inout.style.display = "";
        this.inout.style.left = `${HEADER_W + mi * pps}px`;
        this.inout.style.width = `${(mo - mi) * pps}px`;
      } else this.inout.style.display = "none";
    }
  }

  renderMarkers() {
    if (!this.ruler) return;
    for (const m of [...this.ruler.querySelectorAll(".issue-marker")]) m.remove();
    for (const i of S.review.issues) {
      const m = h("div", { class: `issue-marker ${i.status}`, title: `${i.id} · ${formatTimestamp(i.timestamp)}\n${i.description || ""}`, style: { left: `${i.timestamp * S.pps}px` } });
      m.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        setTime(i.timestamp);
        this.actions.focusIssue(i.id);
      });
      this.ruler.append(m);
    }
  }

  updatePlayhead() {
    if (!this.playhead) return;
    const x = HEADER_W + S.time * S.pps;
    this.playhead.style.left = `${x}px`;
    if (S.playing) {
      const l = this.scroll.scrollLeft;
      const w = this.scroll.clientWidth;
      if (x > l + w - 40 || x < l + HEADER_W) this.scroll.scrollLeft = Math.max(0, x - HEADER_W - 60);
    }
  }

  startScrub(e) {
    e.preventDefault();
    this.actions.pauseIfPlaying();
    const move = (ev) => setTime(ops.snapToFrame(this.xToTime(ev.clientX), fps()));
    move(e);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  snapTargets(exceptId) {
    const pts = [0, S.time];
    if (S.markers.in != null) pts.push(S.markers.in);
    if (S.markers.out != null) pts.push(S.markers.out);
    for (const t of S.timeline.tracks) for (const c of t.clips) if (c.clip_id !== exceptId) pts.push(c.timeline_start, ops.clipEnd(c));
    return pts;
  }

  snapTime(t, exceptId, extraLen = null) {
    let best = t;
    if (S.snap) {
      let bestD = SNAP_PX / S.pps;
      for (const p of this.snapTargets(exceptId)) {
        if (Math.abs(p - t) < bestD) {
          bestD = Math.abs(p - t);
          best = p;
        }
        if (extraLen != null && Math.abs(p - (t + extraLen)) < bestD) {
          bestD = Math.abs(p - (t + extraLen));
          best = p - extraLen;
        }
      }
    }
    return ops.snapToFrame(Math.max(0, best), fps());
  }

  onClipDown(e, clipId) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    this.actions.pauseIfPlaying();
    const found = findClipById(clipId);
    if (!found) return;
    if (!(S.sel.kind === "clip" && S.sel.id === clipId)) select("clip", clipId);
    const el = this.content.querySelector(`[data-clip="${CSS.escape(clipId)}"]`);
    const edge = e.target.dataset?.edge;
    const startX = e.clientX;
    const { clip, track } = found;
    const pps = S.pps;
    let moved = false;
    let result = null;

    if (edge) {
      const bounds = ops.trimBounds(S.timeline, clipId, edge, fps());
      const onMove = (ev) => {
        moved = true;
        const t0 = edge === "start" ? clip.timeline_start : ops.clipEnd(clip);
        let t = this.snapTime(t0 + (ev.clientX - startX) / pps, clipId);
        t = Math.min(bounds.max, Math.max(bounds.min, t));
        result = t;
        const s = edge === "start" ? t : clip.timeline_start;
        const en = edge === "start" ? ops.clipEnd(clip) : t;
        el.style.left = `${s * pps}px`;
        el.style.width = `${Math.max(2, (en - s) * pps)}px`;
        if (clip.source_duration && edge === "start") el.style.backgroundPosition = `${-(clip.source_in + (t - clip.timeline_start)) * pps}px ${track.track_type === "audio" ? "85%" : "0"}`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (moved && result != null) commit(ops.trimClip(S.timeline, clipId, edge, result, fps()).timeline, edge === "start" ? "Aparar início" : "Aparar fim");
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    const len = ops.clipDur(clip);
    let targetTrack = track.track_id;
    const onMove = (ev) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3 && Math.abs(ev.movementY) < 3) return;
      moved = true;
      el.classList.add("dragging");
      const t = this.snapTime(clip.timeline_start + (ev.clientX - startX) / pps, clipId, len);
      result = t;
      el.style.left = `${t * pps}px`;
      const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".tl-lane");
      const tid = under?.dataset.track;
      const tr = tid && S.timeline.tracks.find((x) => x.track_id === tid);
      if (tr && tr.track_type === track.track_type && under !== el.parentElement) {
        under.append(el);
        targetTrack = tid;
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (!moved || result == null) return;
      try {
        if (Math.abs(result - clip.timeline_start) < 1e-6 && targetTrack === track.track_id) return this.render();
        commit(ops.moveClip(S.timeline, clipId, result, targetTrack).timeline, "Mover clipe");
      } catch (err) {
        toast(err.message, "warn");
        this.render();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }
}

function labelFor(t, step) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  if (step < 1) return `${String(m).padStart(2, "0")}:${s.toFixed(step < 0.1 ? 2 : 1).padStart(step < 0.1 ? 5 : 4, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(Math.round(s)).padStart(2, "0")}`;
}

// Slider logarítmico 0..100 ↔ 4..600 px/s
const ppsToSlider = (p) => Math.round((Math.log(p / 4) / Math.log(150)) * 100);
const sliderToPps = (v) => 4 * Math.pow(150, v / 100);
