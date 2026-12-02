// Utilitários de interface: criação de elementos, toasts, modais, formatação.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function toast(msg, kind = "info", ms = 4200) {
  const t = h("div", { class: `toast ${kind}` }, msg);
  document.getElementById("toasts").append(t);
  setTimeout(() => t.remove(), kind === "error" ? Math.max(ms, 7000) : ms);
}

export function debounce(fn, ms) {
  let id;
  return (...a) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...a), ms);
  };
}

export const fmtBytes = (n) => (n == null ? "—" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
export const fmtSec = (s) => (s == null || !Number.isFinite(s) ? "—" : `${(Math.round(s * 1000) / 1000).toFixed(3)} s`);
export const mediaUrl = (rel) => `/media?p=${encodeURIComponent(rel)}`;
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

/**
 * Modal genérico. buttons: [{label, value, kind}] → resolve(value). Esc/fechar → null.
 */
export function modal({ title, body, buttons = [{ label: "Fechar", value: null }], wide = false, onOpen }) {
  const dlg = document.getElementById("modal");
  dlg.className = wide ? "wide" : "";
  dlg.innerHTML = "";
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.innerHTML = "";
      resolve(v);
    };
    const foot = h("div", { class: "m-foot" });
    for (const b of buttons) {
      const btn = h("button", { class: b.kind ?? "" }, b.label);
      btn.addEventListener("click", async () => {
        if (b.validate) {
          const ok = await b.validate();
          if (!ok) return;
        }
        finish(typeof b.value === "function" ? b.value() : b.value);
      });
      foot.append(btn);
    }
    const bodyEl = h("div", { class: "m-body" });
    if (typeof body === "string") bodyEl.innerHTML = body;
    else if (body) bodyEl.append(body);
    dlg.append(h("div", { class: "m-head" }, title), bodyEl, foot);
    // Ignora o evento "close" atrasado de um modal anterior (o diálogo já está aberto de novo).
    dlg.onclose = () => !dlg.open && finish(null);
    dlg.showModal();
    onOpen?.(bodyEl, finish);
  });
}

export const confirmModal = (title, text, okLabel = "Confirmar", kind = "primary") =>
  modal({ title, body: h("p", {}, text), buttons: [{ label: "Cancelar", value: false }, { label: okLabel, value: true, kind }] });

export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h("textarea", { style: { position: "fixed", opacity: "0" } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export const isTyping = (e) => {
  const t = e.target;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
};
