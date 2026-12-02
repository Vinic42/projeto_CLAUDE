// Tela inicial: séries e episódios do workspace, criação de série/episódio.

import { api } from "./api.js";
import { formatTimestamp } from "/core/reviewReport.mjs";
import { h, toast, modal, fmtDate } from "./util.js";

const PRESETS = [
  { label: "Vertical 9:16 — 1080×1920", w: 1080, h: 1920, a: "9:16" },
  { label: "Horizontal 16:9 — 1920×1080", w: 1920, h: 1080, a: "16:9" },
  { label: "Quadrado 1:1 — 1080×1080", w: 1080, h: 1080, a: "1:1" },
  { label: "Vertical 9:16 — 720×1280", w: 720, h: 1280, a: "9:16" },
  { label: "Horizontal 16:9 — 3840×2160 (4K)", w: 3840, h: 2160, a: "16:9" },
];

const slug = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

export async function renderHome(root, info) {
  root.innerHTML = "";
  root.append(h("div", { class: "muted" }, "Carregando workspace…"));
  let data;
  try {
    data = await api.get("/api/workspace");
  } catch (e) {
    root.replaceChildren(h("div", { class: "toast error" }, e.message));
    return;
  }
  const statusPt = Object.fromEntries((info.statuses ?? []).map((s) => [s.id, s.pt]));
  const refresh = () => renderHome(root, info);
  const header = [
    h("h1", {}, "Séries e episódios"),
    h("div", { class: "ws-path mono" }, info.workspace_root),
    !info.ffmpeg?.ffmpeg ? h("div", { class: "toast warn", style: { marginBottom: "14px" } }, info.ffmpeg?.error ?? "FFmpeg indisponível") : null,
    h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => newSeriesDialog().then((ok) => ok && refresh()) }, "+ Nova série"), h("button", { disabled: data.series.length ? null : true, onclick: () => newEpisodeDialog(data.series).then((r) => r && refresh()) }, "+ Novo episódio"), h("button", { onclick: refresh }, "⟳ Atualizar")),
  ];
  const cards = data.series.map((s) =>
    h(
      "div",
      { class: "series-card" },
      h("header", {}, h("h2", {}, s.name), h("span", { class: "muted mono" }, s.series_id), h("span", { class: "desc" }, s.description || ""), s.error ? h("span", { class: "badge err" }, s.error) : null, h("button", { onclick: () => newEpisodeDialog(data.series, s.series_id).then((r) => r && refresh()) }, "+ Episódio"), h("button", { onclick: () => api.post("/api/reveal", { p: `Series/${s.series_id}` }).catch((e) => toast(e.message, "error")) }, "Pasta")),
      s.episodes.length
        ? h(
            "table",
            { class: "eps" },
            h("tr", {}, ...["Episódio", "Título", "Estado", "Clipes", "Duração", "Problemas abertos", "Edição", "Atualizado", ""].map((t) => h("th", {}, t))),
            ...s.episodes.map((e) =>
              h(
                "tr",
                { class: "ep", onclick: () => (location.hash = `#/ep/${encodeURIComponent(s.series_id)}/${encodeURIComponent(e.episode_id)}`) },
                h("td", {}, h("b", {}, e.episode_id)),
                h("td", {}, e.title || h("span", { class: "muted" }, "—")),
                h("td", {}, statusPt[e.status] ?? e.status),
                h("td", {}, e.has_manifest ? String(e.clips) : h("span", { class: "badge warn" }, e.manifest_error ? "manifesto inválido" : "sem manifesto")),
                h("td", { class: "mono" }, formatTimestamp(e.duration)),
                h("td", {}, e.issues_open ? h("span", { class: "badge err" }, String(e.issues_open)) : h("span", { class: "muted" }, e.issues_total ? `0 / ${e.issues_total}` : "—")),
                h("td", {}, e.has_edit ? "salva" : h("span", { class: "muted" }, "—")),
                h("td", { class: "muted" }, fmtDate(e.updated_at)),
                h("td", {}, h("button", { title: "Abrir o player de revisão", onclick: (ev) => (ev.stopPropagation(), window.open(`/review#/${encodeURIComponent(s.series_id)}/${encodeURIComponent(e.episode_id)}`, "_blank")) }, "▶ Revisão")),
              ),
            ),
          )
        : h("div", { class: "empty" }, "Nenhum episódio ainda."),
    ),
  );
  root.replaceChildren(...header.filter(Boolean), ...(cards.length ? cards : [h("div", { class: "empty" }, "Nenhuma série ainda. Clique em “Nova série”.")]));
}

export async function newSeriesDialog() {
  const name = h("input", { type: "text", placeholder: "Ex.: As Aventuras de Luna" });
  const id = h("input", { type: "text", placeholder: "As_Aventuras_de_Luna", class: "mono" });
  let idTouched = false;
  name.addEventListener("input", () => !idTouched && (id.value = slug(name.value)));
  id.addEventListener("input", () => (idTouched = true));
  const desc = h("textarea", { placeholder: "Descrição curta (opcional)" });
  const preset = h("select", {}, ...PRESETS.map((p, i) => h("option", { value: String(i) }, p.label)));
  const fpsSel = h("select", {}, ...[24, 25, 30, 60].map((f) => h("option", { value: String(f), selected: f === 30 ? true : null }, `${f} fps`)));
  const body = h(
    "div",
    {},
    h("div", { class: "field" }, h("label", {}, "Nome da série"), name),
    h("div", { class: "field" }, h("label", {}, "ID (nome da pasta — letras, números, _ e -)"), id),
    h("div", { class: "field" }, h("label", {}, "Descrição"), desc),
    h("div", { class: "row", style: { flexWrap: "nowrap" } }, h("div", { class: "field", style: { flex: 2 } }, h("label", {}, "Formato padrão dos episódios"), preset), h("div", { class: "field", style: { flex: 1 } }, h("label", {}, "FPS"), fpsSel)),
    h("p", { class: "muted", style: { fontSize: "12px" } }, "Cria Series/<ID>/ com Series_References (personagens, vozes, cenários, estilo, referências, história, continuidade), Episodes/ e Series_Data/."),
  );
  let created = false;
  await modal({
    title: "Nova série",
    body,
    onOpen: () => name.focus(),
    buttons: [
      { label: "Cancelar", value: null },
      {
        label: "Criar série",
        kind: "primary",
        value: true,
        validate: async () => {
          const p = PRESETS[Number(preset.value)];
          try {
            await api.post("/api/series", { series_id: id.value.trim(), name: name.value.trim() || id.value.trim(), description: desc.value.trim(), settings: { resolution: { width: p.w, height: p.h }, aspect_ratio: p.a, frame_rate: Number(fpsSel.value), audio_sample_rate: 48000 } });
            toast(`Série criada: Series/${id.value.trim()}`, "ok");
            created = true;
            return true;
          } catch (e) {
            toast(e.message, "error");
            return false;
          }
        },
      },
    ],
  });
  return created;
}

export async function newEpisodeDialog(series, preselect) {
  const sel = h("select", {}, ...series.map((s) => h("option", { value: s.series_id, selected: s.series_id === preselect ? true : null }, `${s.name} (${s.series_id})`)));
  const num = h("input", { type: "number", min: "1", placeholder: "automático (próximo número)" });
  const title = h("input", { type: "text", placeholder: "Título do episódio" });
  let result = null;
  await modal({
    title: "Novo episódio",
    body: h("div", {}, h("div", { class: "field" }, h("label", {}, "Série"), sel), h("div", { class: "field" }, h("label", {}, "Número"), num), h("div", { class: "field" }, h("label", {}, "Título"), title), h("p", { class: "muted", style: { fontSize: "12px" } }, "Cria Episodes/Episode_NNN/ com Scripts, Generation, Generated_Clips, Audio, Assets, Renders, Project_Data (manifesto inicial vazio), Review e Notes.")),
    onOpen: () => title.focus(),
    buttons: [
      { label: "Cancelar", value: null },
      {
        label: "Criar episódio",
        kind: "primary",
        value: true,
        validate: async () => {
          try {
            result = await api.post("/api/episodes", { series_id: sel.value, number: num.value ? Number(num.value) : undefined, title: title.value.trim() });
            toast(`Episódio criado: ${result.folder}`, "ok");
            return true;
          } catch (e) {
            toast(e.message, "error");
            return false;
          }
        },
      },
    ],
  });
  return result;
}
