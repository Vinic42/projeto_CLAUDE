// Controlador principal da interface do Video_Editor.

import { S, on, emit, commit, undo, redo, resetHistory, select, setTime, duration, fps, findClipById } from "/components/store.js";
import * as ops from "/core/timelineOps.mjs";
import { formatTimestamp, formatTimecode } from "/core/reviewReport.mjs";
import { EDITOR_VERSION } from "/core/version.mjs";
import { api } from "/components/api.js";
import { h, $, toast, modal, confirmModal, debounce, isTyping, fmtBytes, fmtDate, mediaUrl } from "/components/util.js";
import { Preview, editPoints } from "/components/preview.js";
import { Timeline } from "/components/timeline.js";
import { MediaPanel, SegmentsPanel, PropertiesPanel, ValidationPanel, openViewer } from "/components/panels.js";
import { ReviewPanel } from "/components/reviewPanel.js";
import { renderHome } from "/components/home.js";

const els = {
  home: $("#home"),
  editor: $("#editor"),
  crumb: $("#crumb"),
  status: $("#ep-status"),
  saveState: $("#save-state"),
  editActions: $("#edit-actions"),
  badge: $("#manifest-badge"),
};

let preview, timeline, review;

// ---------------------------------------------------------------------------------------------
// Ações de edição (usadas pela timeline, painéis e atalhos)

function tryCommit(fn, label) {
  try {
    const r = fn();
    commit(r.timeline, label);
    return r;
  } catch (e) {
    toast(e.message, "warn");
    return null;
  }
}

function targetClipForSplit() {
  if (S.sel.kind === "clip") {
    const f = findClipById(S.sel.id);
    if (f && f.clip.timeline_start < S.time && ops.clipEnd(f.clip) > S.time) return f.clip.clip_id;
  }
  const act = ops.activeClipsAt(S.timeline, S.time).filter((a) => a.clip.timeline_start < S.time - 1e-4);
  const top = act.filter((a) => a.track.track_type === "video").sort((a, b) => b.ti - a.ti)[0] ?? act[0];
  return top?.clip.clip_id ?? null;
}

function segmentFromName(name) {
  const stem = name.replace(/\.[^.]+$/, "");
  const m = /^(.*?)[_-]v(\d{1,4})$/i.exec(stem);
  const id = m ? m[1] : stem;
  return S.segments.some((s) => s.segment_id === id) ? id : null;
}

async function clipFromMedia(it, time) {
  const p = await api.get("/api/probe", { p: it.rel });
  if (!p.ok) throw new Error(`Não foi possível ler ${it.ref}: ${p.error}`);
  const dur = it.kind === "image" ? 3 : p.duration;
  if (!dur) throw new Error(`Duração desconhecida para ${it.ref}.`);
  const base = it.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 60) || "clip";
  const ids = ops.allClipIds(S.timeline);
  let id = base;
  for (let i = 2; ids.has(id); i++) id = `${base}_${i}`;
  return {
    clip_id: id,
    segment_id: segmentFromName(it.name),
    name: it.name.replace(/\.[^.]+$/, ""),
    source: it.ref,
    media_type: it.kind,
    timeline_start: ops.snapToFrame(time, fps()),
    source_in: 0,
    source_out: Math.round(dur * 1e6) / 1e6,
    volume: 1,
    muted: false,
    notes: "",
    inferred: [],
    media_rel: it.rel,
    missing: false,
    source_duration: it.kind === "image" ? null : p.duration,
    probe: { duration: p.duration, format: p.format, size: p.size, video: p.video, audio: p.audio },
  };
}

const actions = {
  pauseIfPlaying: () => S.playing && preview.pause(),
  split() {
    const id = targetClipForSplit();
    if (!id) return toast("Nenhum clipe sob o playhead para dividir.", "warn");
    const r = tryCommit(() => ops.splitClip(S.timeline, id, S.time), "Dividir clipe");
    if (r) select("clip", r.newId);
  },
  deleteSel(ripple) {
    if (S.sel.kind !== "clip") return toast("Selecione um clipe na timeline.", "warn");
    const id = S.sel.id;
    if (tryCommit(() => ops.deleteClip(S.timeline, id, { ripple }), ripple ? "Excluir e fechar espaço" : "Excluir clipe")) select(null, null);
  },
  swap(dir) {
    if (S.sel.kind !== "clip") return toast("Selecione um clipe na timeline.", "warn");
    tryCommit(() => ops.swapWithNeighbor(S.timeline, S.sel.id, dir), "Reorganizar clipes");
  },
  mark(which) {
    S.undo.push({ timeline: S.timeline, markers: { ...S.markers }, label: "Marcas" });
    S.markers = { ...S.markers, [which]: ops.snapToFrame(S.time, fps()) };
    if (S.markers.in != null && S.markers.out != null && S.markers.out < S.markers.in) S.markers = { in: S.markers.out, out: S.markers.in };
    S.dirty = true;
    emit("markers");
    emit("dirty");
  },
  clearMarks() {
    S.markers = { in: null, out: null };
    S.dirty = true;
    emit("markers");
    emit("dirty");
  },
  removeRange() {
    const { in: a, out: b } = S.markers;
    if (a == null || b == null) return toast("Marque a entrada (I) e a saída (O) do trecho a remover.", "warn");
    if (tryCommit(() => ops.removeRange(S.timeline, a, b), `Remover trecho ${formatTimestamp(a)}–${formatTimestamp(b)}`)) {
      S.markers = { in: null, out: null };
      setTime(a);
      emit("markers");
    }
  },
  closeGaps() {
    let tid = S.sel.kind === "track" ? S.sel.id : S.sel.kind === "clip" ? findClipById(S.sel.id)?.track.track_id : null;
    if (!tid) return toast("Selecione uma trilha (clique no nome) ou um clipe dela.", "warn");
    tryCommit(() => ops.closeGaps(S.timeline, tid), "Fechar espaços");
  },
  addTrack(type) {
    const r = tryCommit(() => ops.addTrack(S.timeline, type), type === "video" ? "Nova trilha de vídeo" : "Nova trilha de áudio");
    if (r) select("track", r.newId);
  },
  async dropMedia(it, trackId, time) {
    try {
      const clip = await clipFromMedia(it, time);
      const r = tryCommit(() => ops.addClip(S.timeline, trackId, clip), `Adicionar ${it.name}`);
      if (r) select("clip", r.newId);
    } catch (e) {
      toast(e.message, "error");
    }
  },
  async insertMedia(it) {
    const folder = it.ref.toLowerCase();
    const role = folder.includes("/voice") || folder.includes("voices/") ? "voice" : folder.includes("/music") ? "music" : folder.includes("/sfx") ? "sfx" : null;
    const type = it.kind === "audio" ? "audio" : "video";
    const tracks = S.timeline.tracks.filter((t) => t.track_type === type);
    const track = (role && tracks.find((t) => t.role === role)) ?? tracks[0];
    if (!track) return toast(`Não há trilha de ${type === "video" ? "vídeo" : "áudio"}. Crie uma com “+ ${type === "video" ? "Vídeo" : "Áudio"}”.`, "warn");
    try {
      let clip = await clipFromMedia(it, S.time);
      if (ops.findOverlap(track, clip.timeline_start, clip.timeline_start + ops.clipDur(clip))) {
        clip = { ...clip, timeline_start: ops.trackEnd(track) };
        toast(`O playhead estava sobre outro clipe: inserido no fim da trilha ${track.name}.`, "info");
      }
      const r = tryCommit(() => ops.addClip(S.timeline, track.track_id, clip), `Adicionar ${it.name}`);
      if (r) select("clip", r.newId);
    } catch (e) {
      toast(e.message, "error");
    }
  },
  markIssue(clipId) {
    preview.pause();
    document.querySelector('[data-tabs="right"] [data-tab="review"]').click();
    review.create(clipId);
  },
  focusIssue: (id) => review.focus(id),
  async refreshMedia() {
    try {
      const r = await api.get("/api/episode/media", { s: S.seriesId, e: S.episodeId });
      S.ep.media = r.media;
      emit("media");
    } catch (e) {
      toast(e.message, "error");
    }
  },
};

// ---------------------------------------------------------------------------------------------
// Validação contínua da timeline editada

const revalidate = debounce(async () => {
  if (!S.ep) return;
  const sent = S.timeline;
  try {
    const r = await api.post("/api/episode/validate", { s: S.seriesId, e: S.episodeId, settings: S.settings, tracks: sent.tracks });
    S.validation = r.validation;
    // Atualiza somente dados derivados (arquivo ausente, duração real, metadados).
    const byId = new Map(r.timeline.tracks.flatMap((t) => t.clips.map((c) => [c.clip_id, c])));
    for (const t of S.timeline.tracks)
      for (const c of t.clips) {
        const n = byId.get(c.clip_id);
        if (n) Object.assign(c, { media_rel: n.media_rel, missing: n.missing, source_duration: n.source_duration, probe: n.probe, media_type: n.media_type ?? c.media_type });
      }
    emit("validation");
  } catch (e) {
    console.warn(e);
  }
}, 700);

// ---------------------------------------------------------------------------------------------
// Carregamento do episódio

function applyLoaded(data, { timeline, settings, baseManifest, markers }) {
  S.ep = data;
  S.settings = settings;
  S.segments = data.segments ?? [];
  S.timeline = timeline;
  S.baseManifest = baseManifest;
  S.markers = markers ?? { in: null, out: null };
  S.review = data.review ?? { issues: [] };
  S.validation = data.validation;
  S.sel = { kind: null, id: null };
  S.time = 0;
  resetHistory();
}

async function openEpisode(seriesId, episodeId) {
  preview?.reset();
  let data;
  try {
    data = await api.get("/api/episode", { s: seriesId, e: episodeId });
  } catch (e) {
    toast(e.message, "error");
    location.hash = "#/";
    return;
  }
  S.seriesId = seriesId;
  S.episodeId = episodeId;
  const back = () => (location.hash = "#/");

  if (!data.manifest.exists && !data.edit.exists) {
    const v = await modal({
      title: "Episódio sem manifesto",
      body: h("div", {}, h("p", {}, `${episodeId} não tem Project_Data/manifest.json.`), h("p", { class: "muted" }, "O manifesto pode ser gerado a partir dos arquivos reais em Generated_Clips/ e Audio/ (durações lidas com FFprobe). Isso cria o manifesto de produção — nenhum arquivo de mídia é alterado.")),
      buttons: [{ label: "Voltar", value: null }, { label: "Gerar manifesto a partir dos arquivos", value: "build", kind: "primary" }],
    });
    if (v !== "build") return back();
    try {
      const r = await api.post("/api/episode/build-manifest", { s: seriesId, e: episodeId });
      toast(`Manifesto gerado: ${r.report.placed.length} item(ns) posicionados${r.report.unplaced.length ? `, ${r.report.unplaced.length} não posicionado(s) automaticamente` : ""}.`, "ok");
    } catch (e) {
      toast(e.message, "error");
      return back();
    }
    return openEpisode(seriesId, episodeId);
  }

  let timeline = data.timeline;
  let settings = data.settings;
  let baseManifest = data.source === "edit" ? data.edit.base_manifest : data.base_manifest;
  let markers = data.markers;

  if (data.edit.exists && data.edit.error) {
    const v = await modal({
      title: "Dados de edição inválidos",
      body: h("div", {}, h("p", {}, "Project_Data/edit.json não pôde ser lido:"), h("pre", { class: "report" }, data.edit.error), h("p", { class: "muted" }, "Você pode abrir a sequência do manifesto de produção. O edit.json atual só será substituído quando você salvar, e a versão anterior vai para Project_Data/History.")),
      buttons: [{ label: "Voltar", value: null }, { label: "Abrir manifesto de produção", value: "manifest", kind: "primary" }],
    });
    if (v !== "manifest") return back();
    const r = await api.get("/api/episode/manifest-timeline", { s: seriesId, e: episodeId });
    timeline = r.timeline;
    settings = r.settings;
    baseManifest = r.base_manifest;
    data.validation = r.validation;
    data.source = "manifest";
  }

  if (data.manifest.parse_error && data.source !== "edit") {
    await modal({ title: "Manifesto ilegível", body: h("pre", { class: "report" }, data.manifest.parse_error), buttons: [{ label: "Voltar", value: null }] });
    return back();
  }

  const val = data.validation;
  if (val && val.errors.length) {
    const v = await modal({
      title: `O projeto tem ${val.errors.length} erro(s)`,
      body: h("div", {}, h("p", {}, `Validação de ${data.source === "edit" ? "Project_Data/edit.json" : "Project_Data/manifest.json"}:`), h("ul", {}, ...val.errors.slice(0, 30).map((e) => h("li", {}, e.message))), val.errors.length > 30 ? h("p", { class: "muted" }, `… e mais ${val.errors.length - 30}.`) : null, h("p", { class: "muted" }, "Se abrir mesmo assim, os clipes com problema ficam marcados em vermelho e aparecem na aba Validação. Nada é substituído automaticamente.")),
      buttons: [{ label: "Voltar", value: null }, { label: "Abrir mesmo assim", value: "open", kind: "primary" }],
    });
    if (v !== "open") return back();
  }

  applyLoaded(data, { timeline, settings, baseManifest, markers });

  if (data.edit.exists && data.edit.manifest_changed && data.manifest.exists) {
    await handleManifestChange(data);
  }
  showEditor();
}

async function handleManifestChange(data) {
  const cmp = data.edit.comparison ?? { replaced: [], added: [] };
  const body = h(
    "div",
    {},
    h("p", {}, `O manifesto de produção foi atualizado (agora na revisão ${data.manifest.meta?.revision ?? "?"}) depois que esta edição foi salva.`),
    cmp.replaced.length ? h("div", {}, h("b", {}, "Segmentos substituídos:"), h("ul", {}, ...cmp.replaced.map((r) => h("li", {}, `clipe ${r.clip_id}${r.segment_id ? ` (segmento ${r.segment_id})` : ""}: ${r.from} → ${r.to}`)))) : null,
    cmp.added.length ? h("div", {}, h("b", {}, "Clipes novos no manifesto (não estão na sua edição):"), h("ul", {}, ...cmp.added.map((r) => h("li", {}, `${r.clip_id} (${r.source})`)))) : null,
    !cmp.replaced.length && !cmp.added.length ? h("p", { class: "muted" }, "Nenhuma substituição de segmento detectada (pode ter mudado metadados, ordem ou durações).") : null,
    h("ul", { class: "muted" },
      h("li", {}, "Aplicar atualizações: troca os arquivos dos segmentos substituídos na sua edição, mantendo seus cortes."),
      h("li", {}, "Manter minha edição: abre como está (este aviso continua aparecendo)."),
      h("li", {}, "Recomeçar do manifesto: carrega a sequência de produção; sua edição atual vai para o histórico quando você salvar."),
    ),
  );
  const v = await modal({ title: "Manifesto de produção atualizado", body, buttons: [{ label: "Manter minha edição", value: "keep" }, { label: "Recomeçar do manifesto", value: "restart" }, { label: "Aplicar atualizações", value: "merge", kind: "primary" }] });
  if (v === "merge") {
    try {
      const r = await api.post("/api/episode/merge", { s: S.seriesId, e: S.episodeId, tracks: S.timeline.tracks, settings: S.settings });
      commit(r.timeline, "Aplicar atualizações do manifesto");
      S.baseManifest = r.base_manifest;
      S.validation = r.validation;
      toast(`${r.applied.length} clipe(s) atualizado(s) para as novas versões. Revise e salve.`, "ok");
    } catch (e) {
      toast(e.message, "error");
    }
  } else if (v === "restart") {
    const r = await api.get("/api/episode/manifest-timeline", { s: S.seriesId, e: S.episodeId });
    commit(r.timeline, "Recomeçar do manifesto");
    S.settings = r.settings;
    S.baseManifest = r.base_manifest;
    S.validation = r.validation;
    toast("Sequência do manifesto carregada. Salve para substituir a edição (a anterior vai para o histórico).", "info");
  }
}

function showEditor() {
  els.home.hidden = true;
  els.editor.hidden = false;
  els.editActions.hidden = false;
  els.status.hidden = false;
  renderStateSelect();
  els.crumb.replaceChildren(...[h("span", {}, `${S.ep.series.name} › `), h("b", {}, S.episodeId), S.ep.episode.meta?.title ? h("span", {}, ` — ${S.ep.episode.meta.title}`) : null].filter(Boolean));
  document.title = `${S.episodeId} · ${S.ep.series.name} — Video Editor`;
  const st = S.settings;
  $("#fmt-info").textContent = st ? `${st.resolution.width}×${st.resolution.height}${st.aspect_ratio ? ` · ${st.aspect_ratio}` : ""} · ${st.frame_rate} fps` : "";
  preview.reset();
  preview.layout();
  emit("timeline", { label: "load" });
  emit("selection");
  emit("review");
  emit("validation");
  emit("media");
  emit("markers");
  setTime(0);
  updateTopbar();
  requestAnimationFrame(() => timeline.fit());
}

function updateTopbar() {
  if (!S.ep) return;
  els.saveState.textContent = S.dirty ? "● alterações não salvas" : S.ep.edit?.saved_at ? `salvo ${fmtDate(S.ep.edit.saved_at)}` : S.ep.source === "manifest" ? "sequência do manifesto (sem edição salva)" : "";
  els.saveState.className = S.dirty ? "dirty" : "muted";
  $("#btn-undo").disabled = !S.undo.length;
  $("#btn-redo").disabled = !S.redo.length;
  $("#btn-undo").title = S.undo.length ? `Desfazer: ${S.undo.at(-1).label} (Ctrl+Z)` : "Nada para desfazer";
  $("#btn-redo").title = S.redo.length ? `Refazer: ${S.redo.at(-1).label} (Ctrl+Y)` : "Nada para refazer";
  const changed = S.ep.manifest?.exists && S.baseManifest?.hash && S.ep.manifest.hash && S.baseManifest.hash !== S.ep.manifest.hash;
  els.badge.hidden = !changed;
}

// ---------------------------------------------------------------------------------------------
// Salvar, histórico, exportar

/** Estado atual + somente as transições manuais permitidas (aprovação e render final não aparecem aqui). */
function renderStateSelect() {
  const cur = S.ep.episode.meta?.state ?? "production";
  const allowed = new Set([cur, ...(S.ep.allowed_transitions ?? [])]);
  els.status.replaceChildren(...(S.ep.statuses ?? []).filter((s) => allowed.has(s.id)).map((s) => h("option", { value: s.id, selected: s.id === cur ? true : null }, s.pt)));
  els.status.title = "Estado do episódio. Aprovação: no player de revisão ou pelo Claude após sua aprovação explícita no chat. Finalizado: só após o render final.";
}

async function save() {
  if (!S.ep) return;
  if (S.ep.episode.meta?.state === "approved" && !(await confirmModal("Salvar cancela a aprovação", "Este episódio está aprovado. Salvar uma alteração cancela a aprovação e ele volta para correção (será preciso aprovar de novo).", "Salvar mesmo assim", "danger"))) return;
  try {
    const r = await api.post("/api/episode/save", { s: S.seriesId, e: S.episodeId, tracks: S.timeline.tracks, settings: S.settings, markers: S.markers, base_manifest: S.baseManifest });
    if (r.state && S.ep.episode.meta) {
      S.ep.episode.meta.state = r.state;
      S.ep.allowed_transitions = (await api.get("/api/episode", { s: S.seriesId, e: S.episodeId })).allowed_transitions;
      renderStateSelect();
    }
    S.dirty = false;
    S.ep.edit = { ...(S.ep.edit ?? {}), exists: true, saved_at: r.saved_at, base_manifest: S.baseManifest };
    S.ep.source = "edit";
    toast(`Edição salva em Project_Data/edit.json${r.backup ? ` (anterior: History/${r.backup})` : ""}.`, "ok");
    updateTopbar();
    emit("selection");
  } catch (e) {
    toast(e.message, "error");
  }
}

async function openHistory() {
  let items;
  try {
    items = (await api.get("/api/episode/history", { s: S.seriesId, e: S.episodeId })).items;
  } catch (e) {
    return toast(e.message, "error");
  }
  const v = await modal({
    title: "Histórico de versões",
    wide: true,
    body: (() => {
      const wrap = h("div", {}, h("p", { class: "muted" }, "Restaurar carrega a versão na timeline como uma ação desfazível. Nada é gravado até você salvar (e a versão atual também vai para o histórico)."));
      const tbl = h("table", { class: "eps" }, h("tr", {}, h("th", {}, "Arquivo"), h("th", {}, "Tipo"), h("th", {}, "Data"), h("th", {}, "Tamanho"), h("th", {}, "")));
      tbl.append(h("tr", {}, h("td", {}, h("b", {}, "Manifesto de produção (atual)")), h("td", {}, "manifesto"), h("td", {}, fmtDate(S.ep.manifest.meta?.updated_at)), h("td", {}, "—"), h("td", {}, h("button", { "data-restore": "__manifest__" }, "Restaurar"))));
      for (const it of items) tbl.append(h("tr", {}, h("td", { class: "mono" }, it.name), h("td", {}, it.kind === "edit" ? "edição" : "manifesto (backup)"), h("td", {}, fmtDate(it.modified)), h("td", {}, fmtBytes(it.size)), h("td", {}, h("button", { "data-restore": it.name }, "Restaurar"))));
      if (!items.length) tbl.append(h("tr", {}, h("td", { colspan: "5", class: "muted" }, "Nenhuma versão anterior salva ainda.")));
      wrap.append(tbl);
      return wrap;
    })(),
    onOpen: (body, finish) => body.querySelectorAll("[data-restore]").forEach((b) => b.addEventListener("click", () => finish(b.dataset.restore))),
    buttons: [{ label: "Fechar", value: null }],
  });
  if (!v) return;
  try {
    const r = v === "__manifest__" ? await api.get("/api/episode/manifest-timeline", { s: S.seriesId, e: S.episodeId }) : await api.get("/api/episode/history/item", { s: S.seriesId, e: S.episodeId, name: v });
    commit(r.timeline, `Restaurar ${v === "__manifest__" ? "manifesto" : v}`);
    if (r.markers) S.markers = r.markers;
    if (v === "__manifest__" && r.base_manifest) S.baseManifest = r.base_manifest;
    S.validation = r.validation;
    emit("validation");
    emit("markers");
    toast("Versão restaurada na timeline. Salve para confirmar (ou desfaça com Ctrl+Z).", "ok");
  } catch (e) {
    toast(e.message, "error");
  }
}

async function exportDialog() {
  if (!S.info.ffmpeg?.ffmpeg) return toast(S.info.ffmpeg?.error ?? "FFmpeg indisponível.", "error");
  if (duration() <= 0) return toast("A timeline está vazia.", "warn");
  if (S.validation?.errors?.some((e) => ["file_missing", "probe_failed", "source_invalid"].includes(e.code))) return toast("Há arquivos ausentes ou ilegíveis na timeline (veja a aba Validação). Corrija antes de exportar.", "error");
  const st = S.settings;
  const state = S.ep.episode.meta?.state;
  let body;
  let request;
  if (state === "approved") {
    // Render final: usa a montagem SALVA e aprovada; o servidor confere a aprovação e a fingerprint.
    body = h(
      "div",
      {},
      h("p", {}, "O episódio está aprovado. O render final usa exatamente a versão aprovada (salva), verifica a integridade do arquivo e marca o episódio como Finalizado."),
      S.dirty ? h("p", { class: "badge err" }, "Há alterações não salvas na tela: elas NÃO entram no render final (salvá-las cancelaria a aprovação).") : null,
      h("p", { class: "muted", style: { fontSize: "12px" } }, `${st.resolution.width}×${st.resolution.height} · ${st.frame_rate} fps · H.264 + AAC (MP4) → Renders/Final/`),
    );
    request = () => ({ s: S.seriesId, e: S.episodeId, mode: "final" });
  } else {
    const hasRange = S.markers.in != null && S.markers.out != null && S.markers.out > S.markers.in;
    if (!hasRange) return toast(`Render final bloqueado: o episódio está em "${S.ep.statuses.find((x) => x.id === state)?.pt ?? state}". Ele só é renderizado inteiro depois da aprovação explícita. Para inspecionar um trecho, marque entrada (I) e saída (O).`, "warn", 9000);
    body = h(
      "div",
      {},
      h("p", {}, `Prévia técnica do trecho ${formatTimestamp(S.markers.in)} – ${formatTimestamp(S.markers.out)} (não é entrega).`),
      h("p", { class: "muted", style: { fontSize: "12px" } }, "Salva em Review/Previews/. O episódio inteiro só é renderizado no render final, depois da aprovação."),
    );
    request = () => ({ s: S.seriesId, e: S.episodeId, mode: "inspection", tracks: S.timeline.tracks, settings: S.settings, name: `${S.episodeId}`, range: { start: S.markers.in, end: S.markers.out } });
  }
  const v = await modal({ title: state === "approved" ? "Render final" : "Prévia de trecho", body, buttons: [{ label: "Cancelar", value: null }, { label: state === "approved" ? "Gerar vídeo final" : "Gerar prévia do trecho", value: "go", kind: "primary" }] });
  if (v !== "go") return;
  let job;
  try {
    job = await api.post("/api/render", request());
  } catch (e) {
    return toast(e.message, "error");
  }
  const bar = h("div");
  const label = h("div", { class: "muted", style: { marginTop: "6px" } }, "Iniciando…");
  const extra = h("div", { class: "btn-row" });
  let timer;
  const cancelBtn = h("button", { class: "danger-ghost", onclick: () => api.post("/api/jobs/cancel", { id: job.job_id }) }, "Cancelar render");
  extra.append(cancelBtn);
  await modal({
    title: `Renderizando → ${job.output}`,
    body: h("div", {}, h("div", { class: "progress" }, bar), label, extra),
    onOpen: () => {
      const poll = async () => {
        try {
          const j = await api.get("/api/jobs", { id: job.job_id });
          bar.style.width = `${Math.round(j.progress * 100)}%`;
          if (j.status === "running") {
            label.textContent = `${Math.round(j.progress * 100)}% de ${formatTimestamp(j.duration)}`;
            timer = setTimeout(poll, 500);
          } else if (j.status === "done") {
            label.textContent = `Concluído: ${j.output}`;
            cancelBtn.remove();
            extra.append(h("button", { class: "primary", onclick: () => openViewer({ rel: j.output, ref: j.output, kind: "video" }) }, "Assistir"), h("button", { onclick: () => api.post("/api/reveal", { p: j.output }) }, "Mostrar na pasta"));
            actions.refreshMedia();
          } else {
            label.textContent = j.status === "canceled" ? "Render cancelado (arquivo parcial removido)." : `Falhou: ${j.error}`;
            label.style.color = "var(--danger)";
            cancelBtn.remove();
          }
        } catch (e) {
          label.textContent = e.message;
        }
      };
      poll();
    },
    buttons: [{ label: "Fechar", value: null }],
  });
  clearTimeout(timer);
}

// ---------------------------------------------------------------------------------------------
// Transporte e atalhos

function updateTransport() {
  const d = duration();
  $("#t-cur").textContent = formatTimestamp(S.time);
  $("#t-dur").textContent = formatTimestamp(d);
  $("#t-tc").textContent = S.settings ? formatTimecode(S.time, fps()) : "";
  const pct = d > 0 ? (S.time / d) * 100 : 0;
  $("#scrub-fill").style.width = `${pct}%`;
  $("#scrub-head").style.left = `${pct}%`;
}

function bindTransport() {
  $("#btn-play").onclick = () => preview.toggle();
  $("#btn-start").onclick = () => (preview.pause(), setTime(0));
  $("#btn-end").onclick = () => (preview.pause(), setTime(duration()));
  $("#btn-back").onclick = (e) => (e.shiftKey ? (preview.pause(), setTime(S.time - 1)) : preview.step(-1));
  $("#btn-fwd").onclick = (e) => (e.shiftKey ? (preview.pause(), setTime(S.time + 1)) : preview.step(1));
  $("#btn-full").onclick = () => preview.fullscreen();
  $("#btn-mark").onclick = () => actions.markIssue();
  $("#vol").oninput = (e) => {
    S.volume = Number(e.target.value);
    preview.sync(S.time);
  };
  $("#btn-mute").onclick = () => {
    S.mutedAll = !S.mutedAll;
    $("#btn-mute").textContent = S.mutedAll ? "🔇" : "🔊";
    preview.sync(S.time);
  };
  const scrub = $("#scrub");
  scrub.addEventListener("pointerdown", (e) => {
    actions.pauseIfPlaying();
    const go = (ev) => {
      const r = scrub.getBoundingClientRect();
      setTime(ops.snapToFrame(((ev.clientX - r.left) / r.width) * duration(), fps()));
    };
    go(e);
    const up = () => (window.removeEventListener("pointermove", go), window.removeEventListener("pointerup", up));
    window.addEventListener("pointermove", go);
    window.addEventListener("pointerup", up);
  });
  on("time", updateTransport);
  on("timeline", updateTransport);
  on("playstate", () => ($("#btn-play").textContent = S.playing ? "❚❚" : "▶"));
}

function bindKeys() {
  document.addEventListener("keydown", (e) => {
    if (els.editor.hidden || document.getElementById("modal").open) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "s") {
      e.preventDefault();
      return save();
    }
    if (isTyping(e)) return;
    const k = e.key;
    if (ctrl && k.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault();
      const l = undo();
      return l ? toast(`Desfeito: ${l}`) : null;
    }
    if (ctrl && (k.toLowerCase() === "y" || (k.toLowerCase() === "z" && e.shiftKey))) {
      e.preventDefault();
      const l = redo();
      return l ? toast(`Refeito: ${l}`) : null;
    }
    if (ctrl) return;
    const pts = () => editPoints();
    const map = {
      " ": () => preview.toggle(),
      k: () => preview.pause(),
      ArrowLeft: () => (e.altKey ? actions.swap(-1) : e.shiftKey ? (preview.pause(), setTime(S.time - 1)) : preview.step(-1)),
      ArrowRight: () => (e.altKey ? actions.swap(1) : e.shiftKey ? (preview.pause(), setTime(S.time + 1)) : preview.step(1)),
      ArrowUp: () => (preview.pause(), setTime([...pts()].reverse().find((p) => p < S.time - 1e-3) ?? 0)),
      ArrowDown: () => (preview.pause(), setTime(pts().find((p) => p > S.time + 1e-3) ?? duration())),
      Home: () => (preview.pause(), setTime(0)),
      End: () => (preview.pause(), setTime(duration())),
      i: () => actions.mark("in"),
      o: () => actions.mark("out"),
      s: () => actions.split(),
      m: () => actions.markIssue(),
      f: () => preview.fullscreen(),
      Delete: () => actions.deleteSel(e.shiftKey),
      Backspace: () => actions.deleteSel(e.shiftKey),
      "+": () => timeline.setZoom(S.pps * 1.4),
      "=": () => timeline.setZoom(S.pps * 1.4),
      "-": () => timeline.setZoom(S.pps / 1.4),
      "\\": () => timeline.fit(),
      Escape: () => select(null, null),
    };
    const fn = map[k] ?? map[k.toLowerCase()];
    if (fn) {
      e.preventDefault();
      fn();
    }
  });
}

function bindLayout() {
  for (const tabs of document.querySelectorAll("[data-tabs]")) {
    const panel = tabs.parentElement;
    tabs.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (!b) return;
      tabs.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("active", x === b));
      panel.querySelectorAll("[data-tab-body]").forEach((x) => (x.hidden = x.dataset.tabBody !== b.dataset.tab));
    });
  }
  const split = $("#splitter");
  split.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const move = (ev) => {
      const r = els.editor.getBoundingClientRect();
      const tlH = Math.max(140, Math.min(r.height - 220, r.bottom - ev.clientY));
      els.editor.style.setProperty("--tl-h", `${tlH}px`);
    };
    const up = () => (window.removeEventListener("pointermove", move), window.removeEventListener("pointerup", up), localStorage.setItem("vw.tlh", els.editor.style.getPropertyValue("--tl-h")));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  const saved = localStorage.getItem("vw.tlh");
  if (saved) els.editor.style.setProperty("--tl-h", saved);
}

async function leaveIfAllowed() {
  if (!S.dirty) return true;
  return confirmModal("Alterações não salvas", "Há alterações não salvas na timeline. Sair sem salvar? (As marcações de revisão já estão salvas.)", "Sair sem salvar", "danger");
}

function bindTopbar() {
  $("#btn-home").onclick = async () => {
    if (await leaveIfAllowed()) {
      S.dirty = false;
      location.hash = "#/";
    }
  };
  $("#btn-save").onclick = save;
  $("#btn-undo").onclick = () => undo();
  $("#btn-redo").onclick = () => redo();
  $("#btn-history").onclick = openHistory;
  $("#btn-export").onclick = exportDialog;
  $("#btn-folder").onclick = () => api.post("/api/reveal", { p: S.ep.episode.folder }).catch((e) => toast(e.message, "error"));
  $("#btn-reload").onclick = async () => {
    if (S.dirty && !(await confirmModal("Recarregar do disco", "Recarregar descarta as alterações não salvas desta sessão. Salve antes para mantê-las.", "Recarregar", "danger"))) return;
    S.dirty = false;
    openEpisode(S.seriesId, S.episodeId);
  };
  els.badge.onclick = () => handleManifestChange({ ...S.ep, edit: { ...S.ep.edit, comparison: null } });
  els.status.onchange = async () => {
    try {
      const r = await api.post("/api/episode/meta", { s: S.seriesId, e: S.episodeId, status: els.status.value });
      S.ep.episode.meta = r.meta;
      S.ep.allowed_transitions = r.allowed_transitions;
      toast("Estado do episódio atualizado.", "ok");
    } catch (e) {
      toast(e.message, "error");
    }
    renderStateSelect();
  };
  $("#btn-review").onclick = () => window.open(`/review#/${encodeURIComponent(S.seriesId)}/${encodeURIComponent(S.episodeId)}`, "_blank");
  on("dirty", updateTopbar);
  on("timeline", () => {
    updateTopbar();
    revalidate();
  });
  window.addEventListener("beforeunload", (e) => {
    if (S.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

async function route() {
  const m = /^#\/ep\/([^/]+)\/([^/]+)$/.exec(location.hash);
  if (m) return openEpisode(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
  preview?.reset();
  S.ep = null;
  S.dirty = false;
  els.editor.hidden = true;
  els.editActions.hidden = true;
  els.status.hidden = true;
  els.badge.hidden = true;
  els.saveState.textContent = "";
  els.crumb.textContent = "";
  document.title = "Video Editor";
  els.home.hidden = false;
  renderHome(els.home, S.info);
}

async function boot() {
  try {
    S.info = await api.get("/api/info");
  } catch (e) {
    document.body.append(h("div", { class: "toast error", style: { margin: "60px" } }, e.message));
    return;
  }
  if (S.info.editor_version !== EDITOR_VERSION) toast("A interface e o servidor estão em versões diferentes. Recarregue a página.", "warn");
  $("#app-version").textContent = `v${S.info.editor_version}`;
  preview = new Preview();
  timeline = new Timeline($("#timeline"), actions);
  new MediaPanel($('[data-tab-body="media"]'), actions);
  new SegmentsPanel($('[data-tab-body="segments"]'));
  new PropertiesPanel($('[data-tab-body="props"]'), actions);
  new ValidationPanel($('[data-tab-body="validation"]'));
  review = new ReviewPanel($('[data-tab-body="review"]'));
  bindLayout();
  bindTransport();
  bindKeys();
  bindTopbar();
  window.addEventListener("hashchange", route);
  window.__vw = { S, actions, preview, timeline, review }; // inspeção/depuração
  route();
}

boot();
