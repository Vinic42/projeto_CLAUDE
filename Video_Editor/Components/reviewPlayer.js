// Player de revisão: interface de SUPERVISÃO do usuário (assistir, navegar, inspecionar, aprovar).
// Reproduz a montagem atual direto dos segmentos (nada é renderizado), mostra qual revisão está na tela
// e se atualiza sozinho quando o Claude publica uma nova versão.

import { S, on, emit, setTime, duration, fps } from "./store.js";
import { Preview, editPoints } from "./preview.js";
import { activeClipsAt, clipEnd, snapToFrame } from "/core/timelineOps.mjs";
import { formatTimestamp, formatTimecode, isOpen } from "/core/reviewReport.mjs";
import { api } from "./api.js";
import { h, $, toast, modal, copyText, isTyping } from "./util.js";

const m = /^#\/([^/]+)\/([^/]+)$/.exec(location.hash);
const seriesId = m && decodeURIComponent(m[1]);
const episodeId = m && decodeURIComponent(m[2]);
let preview;
let loaded = { fingerprint: null, round: null };
let rs = null; // último review-state
let loop = { a: null, b: null, on: false };
let pendingReload = false;

function banner(text, kind, action) {
  const b = $("#rv-banner");
  if (!text) return (b.hidden = true);
  b.hidden = false;
  b.className = kind;
  b.replaceChildren(...[h("span", {}, text), action ? h("button", { onclick: action.fn }, action.label) : null].filter(Boolean));
}

async function load() {
  const before = await api.get("/api/episode/review-state", { s: seriesId, e: episodeId });
  const data = await api.get("/api/episode", { s: seriesId, e: episodeId });
  const after = await api.get("/api/episode/review-state", { s: seriesId, e: episodeId });
  if (before.fingerprint !== after.fingerprint) return load(); // mudou durante a leitura
  const keepTime = S.time;
  S.ep = data;
  S.seriesId = seriesId;
  S.episodeId = episodeId;
  S.settings = data.settings;
  S.segments = data.segments ?? [];
  S.timeline = data.timeline;
  S.review = data.review;
  loaded = { fingerprint: after.fingerprint, round: after.preview.round };
  rs = after;
  document.title = `Revisão · ${episodeId} · ${data.series.name}`;
  $("#rv-title").replaceChildren(...[h("span", {}, `${data.series.name} › `), h("b", {}, episodeId), data.episode.meta?.title ? h("span", {}, ` — ${data.episode.meta.title}`) : null].filter(Boolean));
  $("#rv-editor").href = `/#/ep/${encodeURIComponent(seriesId)}/${encodeURIComponent(episodeId)}`;
  preview.reset();
  preview.layout();
  emit("timeline", {});
  setTime(Math.min(keepTime, duration()));
  renderStrip();
  renderSide();
  renderHeader();
  if (data.validation?.errors?.length) banner(`Atenção: a montagem tem ${data.validation.errors.length} erro(s) (${data.validation.errors[0].message}).`, "warn");
}

function renderHeader() {
  if (!rs) return;
  const st = $("#rv-state");
  st.textContent = rs.state_label;
  st.className = `badge state-${rs.state}`;
  const published = rs.preview.fingerprint && loaded.fingerprint === rs.preview.fingerprint;
  $("#rv-version").textContent = published
    ? `Revisão nº ${rs.preview.round} · montagem ${loaded.fingerprint.slice(0, 7)} · publicada ${new Date(rs.preview.published_at).toLocaleString("pt-BR")}`
    : `Versão em trabalho (não publicada) · montagem ${String(loaded.fingerprint).slice(0, 7)}`;
  $("#rv-approve").hidden = !(rs.approvable && published);
  if (rs.state === "approved") banner(`Aprovado em ${new Date(rs.approval.at).toLocaleString("pt-BR")}: “${rs.approval.quote}”. O Claude já pode gerar o render final.`, "ok");
  else if (rs.state === "final_rendering") banner("Render final em andamento…", "info");
  else if (rs.state === "final") {
    const f = rs.final_renders.at(-1);
    banner(`Episódio finalizado. Vídeo final: ${f?.file ?? "—"}`, "ok", f ? { label: "Assistir vídeo final", fn: () => window.open(`/media?p=${encodeURIComponent(f.file)}`, "_blank") } : null);
  } else if (!published && rs.preview.round > 0) banner("O Claude está alterando o episódio; esta tela atualiza quando a nova revisão for publicada.", "warn");
  else if (!pendingReload) banner(null);
}

async function poll() {
  try {
    const now = await api.get("/api/episode/review-state", { s: seriesId, e: episodeId });
    const newPublished = now.preview.fingerprint && now.preview.fingerprint === now.fingerprint && now.fingerprint !== loaded.fingerprint;
    rs = now;
    if (newPublished) {
      if (S.playing) {
        pendingReload = true;
        banner(`Revisão nº ${now.preview.round} publicada.`, "info", { label: "Carregar agora", fn: () => reload() });
      } else await reload();
    } else renderHeader();
  } catch (e) {
    banner(`Sem conexão com o editor: ${e.message}`, "warn");
  }
  setTimeout(poll, 2500);
}

async function reload() {
  pendingReload = false;
  await load();
  toast(`Nova revisão carregada (nº ${rs.preview.round}).`, "ok");
}

function v1Clips() {
  const t = S.timeline.tracks.find((x) => x.track_type === "video");
  return t ? [...t.clips].sort((a, b) => a.timeline_start - b.timeline_start) : [];
}

function renderStrip() {
  const d = duration() || 1;
  const segs = v1Clips().map((c) => {
    const seg = S.segments.find((s) => s.segment_id === c.segment_id);
    return h("div", { class: "strip-seg", title: `${c.name} · ${formatTimestamp(c.timeline_start)}–${formatTimestamp(clipEnd(c))}`, style: { left: `${(c.timeline_start / d) * 100}%`, width: `${((clipEnd(c) - c.timeline_start) / d) * 100}%` } }, `${c.name}${seg && (seg.version ?? 1) > 1 ? ` v${seg.version}` : ""}`);
  });
  const issues = S.review.issues.filter((i) => isOpen(i) || i.status === "fixed").map((i) => h("div", { class: "strip-issue", title: `${i.id}: ${i.description}`, style: { left: `${(i.timestamp / d) * 100}%` } }));
  $("#rv-strip-segs").replaceChildren(...segs, ...issues);
  updateLoop();
}

function renderSide() {
  $("#rv-segs").replaceChildren(
    ...v1Clips().map((c) => h("div", { class: "rv-seg", "data-clip": c.clip_id, onclick: () => (preview.pause(), setTime(c.timeline_start)) }, h("span", { class: "ts" }, formatTimestamp(c.timeline_start)), h("span", {}, c.name))),
  );
  const open = S.review.issues.filter((i) => isOpen(i) || i.status === "fixed").sort((a, b) => a.timestamp - b.timestamp);
  $("#rv-issues").replaceChildren(
    ...(open.length
      ? open.map((i) => h("div", { class: `rv-issue ${i.status}`, onclick: () => (preview.pause(), setTime(i.timestamp)) }, h("b", {}, `${i.id} ${formatTimestamp(i.timestamp)} `), i.status === "fixed" ? "(corrigido — confira) " : "", i.description))
      : [h("div", { class: "muted small" }, "Nenhum.")]),
  );
  updateNow();
}

function currentRef() {
  const act = activeClipsAt(S.timeline, S.time);
  const vis = act.filter((a) => a.track.track_type === "video").sort((a, b) => b.ti - a.ti)[0];
  const seg = vis?.clip.segment_id ? S.segments.find((s) => s.segment_id === vis.clip.segment_id) : null;
  return { vis, seg, act };
}

function updateNow() {
  const { vis, seg } = currentRef();
  const parts = [
    h("div", {}, h("span", { class: "mono" }, formatTimestamp(S.time)), h("span", { class: "muted" }, `  ·  frame ${Math.round(S.time * fps())}`)),
    vis ? h("div", { class: "seg" }, `${vis.clip.name}${seg ? ` (v${seg.version ?? 1})` : ""}`) : h("div", { class: "muted" }, "sem vídeo neste trecho"),
  ];
  if (seg?.scene_description) parts.push(h("div", { class: "muted small" }, seg.scene_description));
  $("#rv-now").replaceChildren(...parts);
  for (const el of document.querySelectorAll(".rv-seg")) el.classList.toggle("current", el.dataset.clip === vis?.clip.clip_id);
}

function updateTransport() {
  const d = duration();
  $("#t-cur").textContent = formatTimestamp(S.time);
  $("#t-dur").textContent = formatTimestamp(d);
  $("#t-tc").textContent = S.settings ? formatTimecode(S.time, fps()) : "";
  $("#rv-head").style.left = `${d ? (S.time / d) * 100 : 0}%`;
  if (loop.on && loop.a != null && loop.b != null && S.playing && S.time >= loop.b) setTime(loop.a);
  updateNow();
}

function updateLoop() {
  const el = $("#rv-loop");
  const d = duration() || 1;
  if (loop.a == null || loop.b == null) return (el.style.display = "none");
  el.style.display = "block";
  el.style.left = `${(loop.a / d) * 100}%`;
  el.style.width = `${((loop.b - loop.a) / d) * 100}%`;
}

function mark(which) {
  loop[which] = snapToFrame(S.time, fps());
  if (loop.a != null && loop.b != null && loop.b < loop.a) [loop.a, loop.b] = [loop.b, loop.a];
  updateLoop();
}

async function copyRef() {
  const { vis, seg } = currentRef();
  const text = `${episodeId} @ ${formatTimestamp(S.time)}${vis ? ` (${vis.clip.name}${seg ? ` v${seg.version ?? 1}` : ""})` : ""}${rs?.preview.round ? ` · revisão nº ${rs.preview.round}` : ""} — `;
  (await copyText(text)) ? toast(`Copiado: ${text}`, "ok") : toast(text, "info", 10000);
}

async function approveDialog() {
  const fp = loaded.fingerprint;
  const v = await modal({
    title: "Aprovar esta versão",
    body: h("div", {}, h("p", {}, `Aprovar a revisão nº ${rs.preview.round} (montagem ${fp.slice(0, 7)}) de ${episodeId}?`), h("p", { class: "muted" }, "Com a aprovação, o Claude fica autorizado a gerar o vídeo final desta versão exata. Qualquer alteração posterior cancela a aprovação automaticamente.")),
    buttons: [{ label: "Cancelar", value: null }, { label: "Aprovar para render final", value: "ok", kind: "primary" }],
  });
  if (v !== "ok") return;
  try {
    await api.post("/api/episode/approve", { s: seriesId, e: episodeId, fingerprint: fp, confirm: "APROVAR" });
    toast("Aprovado. Avise o Claude no chat para finalizar o episódio.", "ok");
    rs = await api.get("/api/episode/review-state", { s: seriesId, e: episodeId });
    renderHeader();
  } catch (e) {
    toast(e.message, "error");
  }
}

function bind() {
  $("#b-play").onclick = () => preview.toggle();
  $("#b-start").onclick = () => (preview.pause(), setTime(0));
  $("#b-prev").onclick = () => preview.step(-1);
  $("#b-next").onclick = () => preview.step(1);
  $("#b-back5").onclick = () => setTime(S.time - 5);
  $("#b-fwd5").onclick = () => setTime(S.time + 5);
  $("#b-full").onclick = () => preview.fullscreen();
  $("#b-a").onclick = () => mark("a");
  $("#b-b").onclick = () => mark("b");
  $("#b-loop").onclick = () => {
    if (loop.a == null || loop.b == null) return toast("Marque A e B primeiro.", "warn");
    loop.on = !loop.on;
    $("#b-loop").classList.toggle("on", loop.on);
    if (loop.on) (setTime(loop.a), preview.play());
  };
  $("#b-mute").onclick = () => {
    S.mutedAll = !S.mutedAll;
    $("#b-mute").textContent = S.mutedAll ? "🔇" : "🔊";
    preview.sync(S.time);
  };
  $("#vol").oninput = (e) => ((S.volume = Number(e.target.value)), preview.sync(S.time));
  $("#rv-copy").onclick = copyRef;
  $("#rv-approve").onclick = approveDialog;
  const strip = $("#rv-strip");
  strip.addEventListener("pointerdown", (e) => {
    const go = (ev) => {
      const r = strip.getBoundingClientRect();
      setTime(snapToFrame(((ev.clientX - r.left) / r.width) * duration(), fps()));
    };
    const wasPlaying = S.playing;
    preview.pause();
    go(e);
    const up = () => {
      window.removeEventListener("pointermove", go);
      window.removeEventListener("pointerup", up);
      if (wasPlaying) preview.play();
    };
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", up);
  });
  document.addEventListener("keydown", (e) => {
    if (isTyping(e) || document.getElementById("modal").open || e.ctrlKey || e.metaKey) return;
    const pts = editPoints();
    const map = {
      " ": () => preview.toggle(),
      ArrowLeft: () => (e.shiftKey ? setTime(S.time - 1) : preview.step(-1)),
      ArrowRight: () => (e.shiftKey ? setTime(S.time + 1) : preview.step(1)),
      ArrowUp: () => (preview.pause(), setTime([...pts].reverse().find((p) => p < S.time - 1e-3) ?? 0)),
      ArrowDown: () => (preview.pause(), setTime(pts.find((p) => p > S.time + 1e-3) ?? duration())),
      j: () => setTime(S.time - 5),
      l: () => setTime(S.time + 5),
      k: () => preview.pause(),
      Home: () => (preview.pause(), setTime(0)),
      End: () => (preview.pause(), setTime(duration())),
      a: () => mark("a"),
      b: () => mark("b"),
      c: () => copyRef(),
      f: () => preview.fullscreen(),
    };
    const fn = map[e.key] ?? map[e.key.toLowerCase()];
    if (fn) {
      e.preventDefault();
      fn();
    }
  });
  on("time", updateTransport);
  on("timeline", updateTransport);
  on("playstate", () => {
    $("#b-play").textContent = S.playing ? "❚❚" : "▶";
    if (!S.playing && pendingReload) reload();
  });
}

async function boot() {
  if (!seriesId) {
    document.body.append(h("div", { class: "toast error", style: { margin: "40px" } }, "Endereço inválido. Use /review#/<série>/<episódio>."));
    return;
  }
  preview = new Preview();
  bind();
  try {
    await load();
  } catch (e) {
    banner(e.message, "warn");
  }
  window.__review = { S, preview, get loaded() { return loaded; }, get rs() { return rs; } };
  setTimeout(poll, 2500);
}

boot();
