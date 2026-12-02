// Painéis laterais: Mídia, Segmentos, Propriedades e Validação.

import { S, on, commit, select, setTime, findClipById, fps } from "./store.js";
import * as ops from "/core/timelineOps.mjs";
import { formatTimestamp, formatTimecode, isOpen } from "/core/reviewReport.mjs";
import { api } from "./api.js";
import { h, toast, fmtBytes, fmtSec, mediaUrl, modal } from "./util.js";

const ICON = { video: "🎞", audio: "🎵", image: "🖼", text: "📄", other: "·" };
const SCOPE = { episode: "Episódio", series: "Série (referências permanentes)", shared: "Recursos compartilhados" };

// ---------------------------------------------------------------------------------------------
// Mídia

export class MediaPanel {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    this.filter = "";
    this.open = new Set(["episode:Generated_Clips", "episode:Audio/Voice", "episode:Audio/Music", "episode:Audio/SFX", "episode:Audio"]);
    on("timeline", () => this.render());
    on("selection", () => this.render());
    on("media", () => this.render());
  }

  render() {
    const groups = S.ep?.media ?? [];
    const used = new Map();
    for (const t of S.timeline.tracks) for (const c of t.clips) if (c.media_rel) used.set(c.media_rel, (used.get(c.media_rel) ?? 0) + 1);
    const search = h("input", { type: "text", placeholder: "Filtrar arquivos…", value: this.filter });
    search.addEventListener("input", (e) => {
      this.filter = e.target.value.toLowerCase();
      this.render();
      this.root.querySelector("input")?.focus();
      const inp = this.root.querySelector("input");
      inp.setSelectionRange(inp.value.length, inp.value.length);
    });
    const body = [h("div", { class: "row", style: { marginBottom: "8px" } }, search, h("button", { title: "Atualizar lista de arquivos", onclick: () => this.actions.refreshMedia() }, "⟳"))];
    for (const scope of ["episode", "series", "shared"]) {
      const gs = groups.filter((g) => g.scope === scope);
      body.push(h("div", { class: "scope-title" }, SCOPE[scope]));
      if (!gs.length) body.push(h("div", { class: "muted", style: { fontSize: "12px", padding: "2px 6px" } }, "(vazio)"));
      for (const g of gs) {
        const items = g.items.filter((i) => !this.filter || i.name.toLowerCase().includes(this.filter) || i.ref.toLowerCase().includes(this.filter));
        if (!items.length) continue;
        const key = `${scope}:${g.folder}`;
        const det = h("details", { class: "media-group", open: this.open.has(key) || !!this.filter });
        det.addEventListener("toggle", () => (det.open ? this.open.add(key) : this.open.delete(key)));
        det.append(h("summary", {}, h("b", {}, g.folder), ` (${items.length})`));
        for (const it of items) {
          const sel = S.sel.kind === "media" && S.sel.id === it.rel;
          const row = h(
            "div",
            { class: `media-item${sel ? " selected" : ""}`, draggable: ["video", "audio", "image"].includes(it.kind) ? "true" : null, title: `${it.ref}\n${fmtBytes(it.size)}` },
            h("span", { class: "ic" }, ICON[it.kind] ?? "·"),
            h("span", { class: "nm" }, it.name),
            used.get(it.rel) ? h("span", { class: "used", title: "Usado na timeline" }, `●${used.get(it.rel) > 1 ? used.get(it.rel) : ""}`) : null,
          );
          row.addEventListener("click", () => {
            S.selMedia = it;
            select("media", it.rel);
          });
          row.addEventListener("dblclick", () => openViewer(it));
          row.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/x-vw-media", JSON.stringify(it));
            e.dataTransfer.effectAllowed = "copy";
          });
          det.append(row);
        }
        body.push(det);
      }
    }
    this.root.replaceChildren(...body);
  }
}

/** Visualizador de arquivo (vídeo de referência, imagem, texto) — somente leitura. */
export async function openViewer(it) {
  let body;
  if (it.kind === "video") body = h("video", { class: "viewer-media", src: mediaUrl(it.rel), controls: true, autoplay: true });
  else if (it.kind === "audio") body = h("audio", { src: mediaUrl(it.rel), controls: true, autoplay: true, style: { width: "100%" } });
  else if (it.kind === "image") body = h("img", { class: "viewer-media", src: mediaUrl(it.rel), style: { objectFit: "contain" } });
  else if (it.kind === "text") {
    try {
      const { text } = await api.get("/api/text", { p: it.rel });
      body = h("pre", { class: "report" }, text);
    } catch (e) {
      return toast(e.message, "error");
    }
  } else return toast("Este tipo de arquivo não pode ser visualizado aqui.", "warn");
  await modal({ title: `${it.ref}  (somente leitura)`, body, wide: true, buttons: [{ label: "Mostrar na pasta", value: "reveal" }, { label: "Fechar", value: null, kind: "primary" }] }).then((v) => {
    if (v === "reveal") api.post("/api/reveal", { p: it.rel }).catch((e) => toast(e.message, "error"));
  });
}

// ---------------------------------------------------------------------------------------------
// Segmentos

export class SegmentsPanel {
  constructor(root) {
    this.root = root;
    on("timeline", () => this.render());
    on("review", () => this.render());
    on("selection", () => this.render());
  }

  render() {
    const segs = [...S.segments].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (!segs.length) {
      this.root.replaceChildren(h("div", { class: "empty" }, "O manifesto não declara segmentos. (Clipes na timeline continuam funcionando normalmente.)"));
      return;
    }
    const issues = S.review.issues;
    const items = segs.map((s) => {
      const clips = S.timeline.tracks.flatMap((t) => t.clips.filter((c) => c.segment_id === s.segment_id));
      const open = issues.filter((i) => i.segment_id === s.segment_id && isOpen(i)).length;
      const selected = S.sel.kind === "clip" && clips.some((c) => c.clip_id === S.sel.id);
      return h(
        "div",
        {
          class: `seg-item${selected ? " selected" : ""}`,
          onclick: () => {
            const first = clips.sort((a, b) => a.timeline_start - b.timeline_start)[0];
            if (first) {
              setTime(first.timeline_start);
              select("clip", first.clip_id);
            } else toast("Este segmento não está na timeline atual.", "warn");
          },
        },
        h("div", { class: "row" }, h("b", {}, s.name ?? s.segment_id), h("span", { class: "badge" }, `v${s.version ?? 1}`), s.review_status ? h("span", { class: "muted", style: { fontSize: "11px" } }, s.review_status) : null, open ? h("span", { class: "badge err" }, `${open} problema(s)`) : null),
        h("div", { class: "muted", style: { fontSize: "12px", marginTop: "3px" } }, `${s.segment_id} · ${clips.length ? clips.map((c) => formatTimestamp(c.timeline_start)).join(", ") : "fora da timeline"}`),
        s.scene_description ? h("div", { style: { fontSize: "12px", marginTop: "3px" } }, s.scene_description) : null,
        s.characters?.length || s.environment ? h("div", { class: "muted", style: { fontSize: "11px", marginTop: "3px" } }, [s.characters?.length ? `Personagens: ${s.characters.join(", ")}` : "", s.environment ? `Cenário: ${s.environment}` : ""].filter(Boolean).join(" · ")) : null,
        s.history?.length ? h("div", { class: "muted", style: { fontSize: "11px", marginTop: "3px" } }, `Versões anteriores: ${s.history.map((x) => `v${x.version} ${x.source ?? ""}`).join("; ")}`) : null,
      );
    });
    this.root.replaceChildren(...items);
  }
}

// ---------------------------------------------------------------------------------------------
// Propriedades

const kv = (pairs) => h("div", { class: "kv" }, ...pairs.flatMap(([k, v]) => [h("div", { class: "k" }, k), h("div", { class: "v" }, v ?? "—")]));

function numField(label, value, onCommit, { step = 0.001, min = 0, hint } = {}) {
  const inp = h("input", { type: "number", step: String(step), min: String(min), value: String(Math.round(value * 1000) / 1000) });
  inp.addEventListener("change", () => onCommit(Number(inp.value)));
  inp.addEventListener("keydown", (e) => e.key === "Enter" && inp.blur());
  return h("div", { class: "field" }, h("label", {}, label, hint ? h("span", { class: "inferred" }, ` ${hint}`) : null), inp);
}

function textField(label, value, onCommit, { area = false } = {}) {
  const inp = h(area ? "textarea" : "input", { type: "text" });
  inp.value = value ?? "";
  inp.addEventListener("change", () => onCommit(inp.value));
  return h("div", { class: "field" }, h("label", {}, label), inp);
}

function volumeField(label, value, onCommit) {
  const out = h("span", { class: "muted" }, `${Math.round(value * 100)}%`);
  const inp = h("input", { type: "range", min: "0", max: "1", step: "0.01", value: String(Math.min(1, value)), style: { flex: "1" } });
  inp.addEventListener("input", () => (out.textContent = `${Math.round(Number(inp.value) * 100)}%`));
  inp.addEventListener("change", () => onCommit(Number(inp.value)));
  return h("div", { class: "field" }, h("label", {}, label), h("div", { class: "row" }, inp, out));
}

function fileInfo(p) {
  if (!p) return null;
  const rows = [
    ["Duração do arquivo", fmtSec(p.duration)],
    ["Formato", p.format ?? "—"],
    ["Tamanho", fmtBytes(p.size)],
  ];
  if (p.video) rows.push(["Vídeo", `${p.video.codec} · ${p.video.width}×${p.video.height} · ${p.video.fps || "?"} fps`]);
  if (p.audio) rows.push(["Áudio", `${p.audio.codec} · ${p.audio.sample_rate ?? "?"} Hz · ${p.audio.channels ?? "?"} canal(is)`]);
  else rows.push(["Áudio", "sem áudio"]);
  return kv(rows);
}

export class PropertiesPanel {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    on("selection", () => this.render());
    on("timeline", () => this.render());
    on("validation", () => this.render());
  }

  apply(fn, label) {
    try {
      commit(fn().timeline, label);
    } catch (e) {
      toast(e.message, "warn");
      this.render();
    }
  }

  render() {
    const { kind, id } = S.sel;
    if (kind === "clip") return this.renderClip(id);
    if (kind === "track") return this.renderTrack(id);
    if (kind === "media") return this.renderMedia();
    this.renderProject();
  }

  renderProject() {
    if (!S.ep) return this.root.replaceChildren();
    const st = S.settings;
    const clips = S.timeline.tracks.reduce((n, t) => n + t.clips.length, 0);
    const m = S.ep.manifest;
    this.root.replaceChildren(
      h("div", { class: "section-title" }, "Episódio"),
      kv([
        ["Série", `${S.ep.series.name} (${S.seriesId})`],
        ["Episódio", S.episodeId],
        ["Título", S.ep.episode.meta?.title || m.meta?.title || "—"],
        ["Pasta", h("span", { class: "mono", style: { fontSize: "11px" } }, S.ep.episode.folder)],
      ]),
      h("div", { class: "section-title" }, "Sequência"),
      kv([
        ["Resolução", st ? `${st.resolution.width}×${st.resolution.height}` : "—"],
        ["Proporção", st?.aspect_ratio ?? "—"],
        ["FPS", st?.frame_rate ?? "—"],
        ["Áudio", st ? `${st.audio_sample_rate} Hz` : "—"],
        ["Duração", formatTimestamp(ops.totalDuration(S.timeline))],
        ["Trilhas / clipes", `${S.timeline.tracks.length} / ${clips}`],
      ]),
      h("div", { class: "section-title" }, "Fonte dos dados"),
      kv([
        ["Carregado de", S.ep.source === "edit" ? "edit.json (edição salva)" : "manifest.json (produção)"],
        ["Manifesto", m.exists ? `v${m.meta?.manifest_version ?? "?"} · revisão ${m.meta?.revision ?? "?"}` : "não existe"],
        ["Atualizado em", m.meta?.updated_at ? new Date(m.meta.updated_at).toLocaleString("pt-BR") : "—"],
        ["Edição salva em", S.ep.edit?.saved_at ? new Date(S.ep.edit.saved_at).toLocaleString("pt-BR") : "nunca"],
        ["Gerador", m.meta?.generator?.name ?? "—"],
      ]),
      h("p", { class: "muted", style: { fontSize: "12px" } }, "Selecione um clipe, trilha ou arquivo para ver detalhes. As edições ficam em Project_Data/edit.json; o manifesto e os arquivos originais nunca são alterados pelo editor."),
    );
  }

  renderClip(id) {
    const f = findClipById(id);
    if (!f) return this.renderProject();
    const { clip: c, track } = f;
    const F = fps();
    const seg = c.segment_id ? S.segments.find((s) => s.segment_id === c.segment_id) : null;
    const inferredIn = c.inferred?.includes("source_in");
    const inferredOut = c.inferred?.includes("source_out");
    const setTiming = (patch, label) => this.apply(() => ops.setClipTiming(S.timeline, id, patch, F), label);
    this.root.replaceChildren(
      h("div", { class: "section-title" }, "Clipe ", c.missing ? h("span", { class: "badge err" }, "ARQUIVO AUSENTE") : null),
      textField("Nome", c.name, (v) => this.apply(() => ops.setClipProps(S.timeline, id, { name: v || c.clip_id }), "Renomear clipe")),
      kv([
        ["ID", h("span", { class: "mono" }, c.clip_id)],
        ["Segmento", seg ? `${seg.segment_id} (v${seg.version ?? 1})` : c.segment_id ?? "—"],
        ["Trilha", `${track.name} (${track.track_type})`],
        ["Arquivo", h("span", { class: "mono", style: { fontSize: "11px" } }, c.source)],
        ["Tipo", c.media_type ?? "—"],
      ]),
      h("div", { class: "section-title" }, "Tempo (segundos)"),
      numField("Início na timeline", c.timeline_start, (v) => setTiming({ timeline_start: ops.snapToFrame(v, F) }, "Mover clipe")),
      h("div", { class: "row", style: { flexWrap: "nowrap" } },
        numField("Entrada no arquivo", c.source_in, (v) => setTiming({ source_in: v }, "Ajustar entrada"), { hint: inferredIn ? "(inferido)" : "" }),
        numField("Saída no arquivo", c.source_out, (v) => setTiming({ source_out: v }, "Ajustar saída"), { hint: inferredOut ? "(inferido do arquivo)" : "" }),
      ),
      numField("Duração", ops.clipDur(c), (v) => setTiming({ source_out: c.source_in + v }, "Ajustar duração")),
      kv([
        ["Fim na timeline", formatTimestamp(ops.clipEnd(c))],
        ["Timecode início", formatTimecode(c.timeline_start, F)],
      ]),
      h("div", { class: "section-title" }, "Áudio"),
      volumeField("Volume do clipe", c.volume ?? 1, (v) => this.apply(() => ops.setClipProps(S.timeline, id, { volume: v }), "Volume do clipe")),
      h("label", { class: "row" }, h("input", { type: "checkbox", checked: c.muted ? true : null, onchange: (e) => this.apply(() => ops.setClipProps(S.timeline, id, { muted: e.target.checked }), e.target.checked ? "Silenciar clipe" : "Ativar áudio do clipe") }), "Mudo"),
      textField("Notas", c.notes, (v) => this.apply(() => ops.setClipProps(S.timeline, id, { notes: v }), "Notas do clipe"), { area: true }),
      h(
        "div",
        { class: "btn-row" },
        h("button", { onclick: () => setTime(c.timeline_start) }, "Ir para início"),
        h("button", { onclick: () => this.actions.split() }, "✂ Dividir no playhead"),
        h("button", { onclick: () => this.actions.swap(-1) }, "◂ Trocar"),
        h("button", { onclick: () => this.actions.swap(1) }, "Trocar ▸"),
        h("button", { onclick: () => this.actions.deleteSel(false) }, "Excluir"),
        h("button", { class: "danger-ghost", onclick: () => this.actions.markIssue(c.clip_id) }, "⚑ Problema neste clipe"),
        c.media_rel ? h("button", { onclick: () => openViewer({ rel: c.media_rel, ref: c.source, kind: c.media_type === "image" ? "image" : track.track_type === "audio" && c.media_type !== "video" ? "audio" : c.media_type }) }, "Ver arquivo original") : null,
      ),
      h("div", { class: "section-title" }, "Arquivo"),
      c.probe ? fileInfo(c.probe) : h("div", { class: "muted" }, c.missing ? "Arquivo não encontrado no disco." : "Metadados indisponíveis."),
      c.characters?.length || c.environment || c.scene_description ? h("div", {}, h("div", { class: "section-title" }, "Produção"), kv([["Personagens", (c.characters ?? []).join(", ") || "—"], ["Cenário", c.environment ?? "—"], ["Cena", c.scene_description ?? "—"]])) : null,
    );
  }

  renderTrack(id) {
    const track = S.timeline.tracks.find((t) => t.track_id === id);
    if (!track) return this.renderProject();
    const set = (patch, label) => this.apply(() => ops.setTrackProps(S.timeline, id, patch), label);
    const roleSel = h("select", {}, ...["video", "overlay", "voice", "narration", "dialogue", "music", "sfx", "ambience", "other"].map((r) => h("option", { value: r, selected: r === track.role ? true : null }, r)));
    roleSel.addEventListener("change", () => set({ role: roleSel.value }, "Papel da trilha"));
    this.root.replaceChildren(
      h("div", { class: "section-title" }, "Trilha"),
      textField("Nome", track.name, (v) => set({ name: v || track.track_id }, "Renomear trilha")),
      kv([
        ["ID", h("span", { class: "mono" }, track.track_id)],
        ["Tipo", track.track_type],
        ["Clipes", String(track.clips.length)],
        ["Fim", formatTimestamp(ops.trackEnd(track))],
      ]),
      h("div", { class: "field", style: { marginTop: "8px" } }, h("label", {}, "Papel"), roleSel),
      volumeField("Volume da trilha", track.volume ?? 1, (v) => set({ volume: v }, "Volume da trilha")),
      h("label", { class: "row" }, h("input", { type: "checkbox", checked: track.muted ? true : null, onchange: (e) => set({ muted: e.target.checked }, "Mudo da trilha") }), "Trilha muda"),
      h(
        "div",
        { class: "btn-row" },
        h("button", { onclick: () => this.apply(() => ops.closeGaps(S.timeline, id), "Fechar espaços") }, "Fechar espaços"),
        h("button", { disabled: track.clips.length ? true : null, title: "Somente trilhas vazias", onclick: () => { this.apply(() => ops.removeTrack(S.timeline, id), "Remover trilha"); select(null, null); } }, "Remover trilha"),
      ),
    );
  }

  async renderMedia() {
    const it = S.selMedia;
    if (!it) return this.renderProject();
    const head = [
      h("div", { class: "section-title" }, "Arquivo"),
      kv([
        ["Nome", it.name],
        ["Referência", h("span", { class: "mono", style: { fontSize: "11px" } }, it.ref)],
        ["Caminho", h("span", { class: "mono", style: { fontSize: "11px" } }, it.rel)],
        ["Tamanho", fmtBytes(it.size)],
        ["Modificado", new Date(it.modified).toLocaleString("pt-BR")],
      ]),
      h(
        "div",
        { class: "btn-row" },
        h("button", { onclick: () => openViewer(it) }, "Visualizar"),
        ["video", "audio", "image"].includes(it.kind) ? h("button", { class: "primary", onclick: () => this.actions.insertMedia(it) }, "Inserir no playhead") : null,
        h("button", { onclick: () => api.post("/api/reveal", { p: it.rel }).catch((e) => toast(e.message, "error")) }, "Mostrar na pasta"),
      ),
    ];
    this.root.replaceChildren(...head, h("div", { class: "muted", style: { marginTop: "10px" } }, ["video", "audio", "image"].includes(it.kind) ? "Lendo metadados…" : ""));
    if (!["video", "audio", "image"].includes(it.kind)) return;
    try {
      const p = await api.get("/api/probe", { p: it.rel });
      if (S.sel.kind !== "media" || S.sel.id !== it.rel) return;
      this.root.replaceChildren(...head, h("div", { class: "section-title" }, "Metadados"), p.ok ? fileInfo(p) : h("div", { class: "badge err" }, p.error));
    } catch (e) {
      toast(e.message, "error");
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Validação

export class ValidationPanel {
  constructor(root) {
    this.root = root;
    on("validation", () => this.render());
  }

  render() {
    const v = S.validation;
    const cnt = document.getElementById("val-count");
    if (!v) {
      this.root.replaceChildren(h("div", { class: "empty" }, "Sem dados de validação."));
      cnt.textContent = "";
      return;
    }
    cnt.textContent = v.errors.length ? `● ${v.errors.length}` : v.warnings.length ? `${v.warnings.length}` : "";
    cnt.className = `count${v.errors.length ? " alert" : ""}`;
    const item = (m, cls) =>
      h(
        "div",
        {
          class: `val-item ${cls}`,
          onclick: () => {
            if (m.clip_id && findClipById(m.clip_id)) {
              select("clip", m.clip_id);
              setTime(findClipById(m.clip_id).clip.timeline_start);
            }
          },
        },
        h("div", {}, m.message),
        m.path ? h("div", { class: "p" }, m.path) : null,
      );
    const head = h("div", { class: "row", style: { marginBottom: "8px" } }, v.ok ? h("span", { class: "badge ok" }, "Sem erros") : h("span", { class: "badge err" }, `${v.errors.length} erro(s)`), h("span", { class: "muted" }, `${v.warnings.length} aviso(s) · ${v.infos.length} info`));
    this.root.replaceChildren(head, ...v.errors.map((m) => item(m, "err")), ...v.warnings.map((m) => item(m, "warn")), ...v.infos.map((m) => item(m, "info")));
  }
}
