// Revisão: registrar problemas no instante atual, editar status, relatório copiável/exportável.
// Os dados vão para Review/review.json (salvamento automático, independente da edição).

import { S, on, emit, setTime, findClipById } from "./store.js";
import { activeClipsAt } from "/core/timelineOps.mjs";
import { ISSUE_STATUSES, ISSUE_TYPES, buildReviewReport, formatTimestamp, isOpen, parseTimestamp, statusLabel, typeLabel } from "/core/reviewReport.mjs";
import { EDITOR_VERSION } from "/core/version.mjs";
import { api } from "./api.js";
import { h, toast, debounce, copyText, modal, confirmModal } from "./util.js";

export class ReviewPanel {
  constructor(root) {
    this.root = root;
    this.filter = "open";
    this.editing = null; // id do problema em edição
    this.focused = null;
    this.saveState = "";
    this.saveSoon = debounce(() => this.save(), 400);
    on("review", () => this.render());
  }

  get issues() {
    return S.review.issues;
  }

  nextId() {
    const max = Math.max(0, ...this.issues.map((i) => Number(/(\d+)$/.exec(i.id)?.[1] ?? 0)));
    return `ISS-${String(max + 1).padStart(3, "0")}`;
  }

  /** Cria um problema no instante atual (ou no clipe indicado). */
  create(clipId) {
    const t = S.time;
    let pick = null;
    if (clipId) pick = findClipById(clipId);
    if (!pick) {
      const act = activeClipsAt(S.timeline, t);
      pick = act.filter((a) => a.track.track_type === "video").sort((a, b) => b.ti - a.ti)[0] ?? act[0] ?? null;
    }
    const c = pick?.clip;
    const seg = c?.segment_id ? S.segments.find((s) => s.segment_id === c.segment_id) : null;
    const now = new Date().toISOString();
    const issue = {
      id: this.nextId(),
      timestamp: Math.round(t * 1000) / 1000,
      clip_id: c?.clip_id ?? null,
      track_id: pick?.track.track_id ?? null,
      segment_id: c?.segment_id ?? null,
      segment_version: seg ? seg.version ?? 1 : null,
      file: c?.source ?? null,
      source_time: c ? Math.round((c.source_in + Math.max(0, t - c.timeline_start)) * 1000) / 1000 : null,
      type: "visual_error",
      status: "pending",
      description: "",
      suggestion: "",
      notes: "",
      created_at: now,
      updated_at: now,
    };
    S.review.issues.push(issue);
    this.editing = issue.id;
    this.focused = issue.id;
    this.filter = this.filter === "closed" ? "all" : this.filter;
    emit("review");
    this.saveSoon();
    setTimeout(() => this.root.querySelector("textarea")?.focus(), 30);
  }

  update(id, patch) {
    const i = this.issues.find((x) => x.id === id);
    if (!i) return;
    Object.assign(i, patch, { updated_at: new Date().toISOString() });
    this.saveSoon();
    emit("review");
  }

  async remove(id) {
    if (!(await confirmModal("Excluir problema", `Excluir ${id}? (A versão anterior do arquivo de revisão fica em Review/review.json.bak.)`, "Excluir", "danger"))) return;
    S.review.issues = this.issues.filter((i) => i.id !== id);
    this.saveSoon();
    emit("review");
  }

  async save() {
    try {
      this.saveState = "salvando…";
      this.renderStatus();
      const doc = await api.post("/api/episode/review", { s: S.seriesId, e: S.episodeId, issues: this.issues });
      S.review.updated_at = doc.updated_at;
      this.saveState = "salvo em Review/review.json";
    } catch (e) {
      this.saveState = "ERRO ao salvar";
      toast(`Revisão não foi salva: ${e.message}`, "error");
    }
    this.renderStatus();
  }

  renderStatus() {
    const el = this.root.querySelector(".rv-status");
    if (el) el.textContent = this.saveState;
  }

  focus(id) {
    this.focused = id;
    document.querySelector('[data-tabs="right"] [data-tab="review"]')?.click();
    if (this.filter !== "all" && !isOpen(this.issues.find((i) => i.id === id) ?? {})) this.filter = "all";
    this.render();
    this.root.querySelector(`[data-issue="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }

  report(include) {
    return buildReviewReport({ seriesId: S.seriesId, episodeId: S.episodeId, title: S.ep?.episode.meta?.title || S.ep?.manifest.meta?.title, issues: this.issues, segments: S.segments, editorVersion: EDITOR_VERSION }, include);
  }

  async copyReport() {
    const text = this.report("open");
    if (await copyText(text)) toast(`Relatório copiado (${this.issues.filter(isOpen).length} problema(s) aberto(s)). Cole na conversa com a IA.`, "ok");
    else toast("Não foi possível copiar automaticamente. Use 'Ver relatório'.", "warn");
  }

  async showReport() {
    let include = "open";
    const pre = h("pre", { class: "report" }, this.report(include));
    const sel = h("select", { style: { width: "auto" } }, h("option", { value: "open" }, "Abertos (pendentes / em andamento)"), h("option", { value: "unverified" }, "Abertos + corrigidos aguardando verificação"), h("option", { value: "all" }, "Todos"));
    sel.addEventListener("change", () => {
      include = sel.value;
      pre.textContent = this.report(include);
    });
    const v = await modal({
      title: "Relatório de revisão",
      wide: true,
      body: h("div", {}, h("div", { class: "row", style: { marginBottom: "8px" } }, "Incluir:", sel), pre),
      buttons: [
        { label: "Fechar", value: null },
        { label: "Salvar em Review/Reports", value: "save" },
        { label: "Copiar", value: "copy", kind: "primary" },
      ],
    });
    const text = this.report(include);
    if (v === "copy") (await copyText(text)) ? toast("Relatório copiado.", "ok") : toast("Falha ao copiar.", "error");
    if (v === "save") {
      try {
        const r = await api.post("/api/episode/review/export", { s: S.seriesId, e: S.episodeId, text });
        toast(`Relatório salvo: ${r.file}`, "ok");
      } catch (e) {
        toast(e.message, "error");
      }
    }
  }

  render() {
    const issues = [...this.issues].sort((a, b) => a.timestamp - b.timestamp);
    const openN = issues.filter(isOpen).length;
    const cnt = document.getElementById("review-count");
    cnt.textContent = openN ? `● ${openN}` : issues.length ? `${issues.length}` : "";
    cnt.className = `count${openN ? " alert" : ""}`;
    const shown = issues.filter((i) => (this.filter === "all" ? true : this.filter === "open" ? isOpen(i) || i.status === "fixed" : !isOpen(i)));
    const filterSel = h("select", { style: { width: "auto" } }, h("option", { value: "open", selected: this.filter === "open" ? true : null }, "A resolver/verificar"), h("option", { value: "closed", selected: this.filter === "closed" ? true : null }, "Verificados/rejeitados"), h("option", { value: "all", selected: this.filter === "all" ? true : null }, "Todos"));
    filterSel.addEventListener("change", () => {
      this.filter = filterSel.value;
      this.render();
    });
    const head = h(
      "div",
      {},
      h("div", { class: "btn-row", style: { marginTop: 0 } },
        h("button", { class: "primary", title: "Registrar problema no instante atual (M)", onclick: () => this.create() }, "⚑ Registrar problema (M)"),
        h("button", { title: "Copiar relatório dos problemas abertos", onclick: () => this.copyReport() }, "Copiar relatório"),
        h("button", { onclick: () => this.showReport() }, "Ver / salvar"),
      ),
      h("div", { class: "row", style: { margin: "8px 0" } }, filterSel, h("span", { class: "muted rv-status", style: { fontSize: "11px" } }, this.saveState)),
    );
    const list = shown.map((i) => (this.editing === i.id ? this.formEl(i) : this.itemEl(i)));
    this.root.replaceChildren(head, ...(list.length ? list : [h("div", { class: "empty" }, issues.length ? "Nenhum problema neste filtro." : "Nenhum problema registrado. Pause no momento do erro e pressione M.")]));
  }

  segNewer(i) {
    if (!i.segment_id || i.segment_version == null) return null;
    const cur = S.segments.find((s) => s.segment_id === i.segment_id)?.version ?? 1;
    return cur > i.segment_version ? cur : null;
  }

  itemEl(i) {
    const newer = this.segNewer(i);
    return h(
      "div",
      {
        class: `issue-item${this.focused === i.id ? " selected" : ""}`,
        "data-issue": i.id,
        onclick: () => {
          this.focused = i.id;
          setTime(i.timestamp);
          this.render();
        },
        ondblclick: () => {
          this.editing = i.id;
          this.render();
        },
      },
      h("div", { class: "top" }, h("b", {}, i.id), h("span", { class: "ts" }, formatTimestamp(i.timestamp)), h("span", { class: `st ${i.status}` }, statusLabel(i.status)), h("span", { class: "muted", style: { fontSize: "11px", marginLeft: "auto" } }, typeLabel(i.type))),
      h("div", { class: "muted", style: { fontSize: "11px", marginTop: "3px" } }, `${i.segment_id ?? "sem segmento"}${i.segment_version ? ` v${i.segment_version}` : ""} · ${i.file ?? "—"}${i.source_time != null ? ` @ ${formatTimestamp(i.source_time)}` : ""}`),
      newer && ["fixed", "pending", "in_progress"].includes(i.status) ? h("div", { class: "newer" }, `Segmento atualizado para v${newer} — revise e marque como Verificado.`) : null,
      i.description ? h("div", { class: "desc" }, i.description) : h("div", { class: "desc muted" }, "(sem descrição — clique duas vezes para editar)"),
      h("div", { class: "btn-row" },
        h("button", { onclick: (e) => { e.stopPropagation(); this.editing = i.id; this.render(); } }, "Editar"),
        i.status !== "verified" ? h("button", { onclick: (e) => { e.stopPropagation(); this.update(i.id, { status: "verified" }); } }, "✓ Verificado") : null,
      ),
    );
  }

  formEl(i) {
    const tsInp = h("input", { type: "text", value: formatTimestamp(i.timestamp), class: "mono" });
    const typeSel = h("select", {}, ...ISSUE_TYPES.map((t) => h("option", { value: t.id, selected: t.id === i.type ? true : null }, t.pt)));
    const stSel = h("select", {}, ...ISSUE_STATUSES.map((s) => h("option", { value: s.id, selected: s.id === i.status ? true : null }, s.pt)));
    const desc = h("textarea", { placeholder: "O que está errado? (ex.: a personagem perde o cachecol azul entre 00:14 e 00:15)" });
    desc.value = i.description;
    const sug = h("textarea", { placeholder: "Correção desejada (ex.: regenerar a cena mantendo as referências do personagem)" });
    sug.value = i.suggestion;
    const notes = h("textarea", { placeholder: "Observações (opcional)", style: { minHeight: "34px" } });
    notes.value = i.notes;
    const save = () => {
      const ts = parseTimestamp(tsInp.value);
      if (ts == null) return toast("Timestamp inválido. Use MM:SS.mmm", "warn");
      this.editing = null;
      this.update(i.id, { timestamp: ts, type: typeSel.value, status: stSel.value, description: desc.value.trim(), suggestion: sug.value.trim(), notes: notes.value.trim() });
    };
    return h(
      "div",
      { class: "issue-item selected", "data-issue": i.id },
      h("div", { class: "top" }, h("b", {}, i.id), h("span", { class: "muted", style: { fontSize: "11px" } }, `${i.segment_id ?? "sem segmento"} · ${i.file ?? ""}`)),
      h("div", { class: "row", style: { marginTop: "6px", flexWrap: "nowrap" } },
        h("div", { class: "field", style: { flex: "1" } }, h("label", {}, "Timestamp"), tsInp),
        h("button", { title: "Usar o tempo atual do playhead", style: { marginTop: "12px" }, onclick: () => (tsInp.value = formatTimestamp(S.time)) }, "⌖"),
      ),
      h("div", { class: "field" }, h("label", {}, "Tipo"), typeSel),
      h("div", { class: "field" }, h("label", {}, "Problema"), desc),
      h("div", { class: "field" }, h("label", {}, "Sugestão de correção"), sug),
      h("div", { class: "field" }, h("label", {}, "Status"), stSel),
      h("div", { class: "field" }, h("label", {}, "Observações"), notes),
      h("div", { class: "btn-row" },
        h("button", { class: "primary", onclick: save }, "Salvar"),
        h("button", { onclick: () => { this.editing = null; this.render(); } }, "Fechar"),
        h("button", { class: "danger-ghost", style: { marginLeft: "auto" }, onclick: () => this.remove(i.id) }, "Excluir"),
      ),
    );
  }
}
