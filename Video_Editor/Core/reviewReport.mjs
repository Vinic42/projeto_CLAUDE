// Tipos/status de problemas de revisão e geração do relatório para a IA.
// Isomórfico: usado pela interface (copiar relatório) e pela CLI (vw report).

export const ISSUE_TYPES = [
  { id: "visual_error", pt: "Erro visual", en: "Visual error" },
  { id: "character_inconsistency", pt: "Inconsistência de personagem", en: "Character inconsistency" },
  { id: "environment_inconsistency", pt: "Inconsistência de cenário", en: "Environment inconsistency" },
  { id: "animation", pt: "Problema de animação", en: "Animation problem" },
  { id: "camera", pt: "Problema de câmera", en: "Camera problem" },
  { id: "audio_error", pt: "Erro de áudio", en: "Audio error" },
  { id: "sync", pt: "Problema de sincronização", en: "Audio/video synchronization" },
  { id: "bad_cut", pt: "Corte inadequado", en: "Bad cut" },
  { id: "transition", pt: "Problema de transição", en: "Transition problem" },
  { id: "narrative", pt: "Problema de narrativa", en: "Narrative problem" },
  { id: "other", pt: "Outro", en: "Other" },
];

export const ISSUE_STATUSES = [
  { id: "pending", pt: "Pendente", en: "Pending" },
  { id: "in_progress", pt: "Em andamento", en: "In Progress" },
  { id: "fixed", pt: "Corrigido (verificar)", en: "Fixed" },
  { id: "verified", pt: "Verificado", en: "Verified" },
  { id: "rejected", pt: "Rejeitado", en: "Rejected" },
];

export const typeLabel = (id, lang = "pt") => (ISSUE_TYPES.find((t) => t.id === id) ?? ISSUE_TYPES.at(-1))[lang];
export const statusLabel = (id, lang = "pt") => (ISSUE_STATUSES.find((t) => t.id === id) ?? ISSUE_STATUSES[0])[lang];

/** Problemas que a IA ainda precisa resolver. */
export const isOpen = (i) => i.status === "pending" || i.status === "in_progress";

const pad = (n, w = 2) => String(n).padStart(w, "0");

/** 14.28 -> "00:14.280"; 3725.5 -> "01:02:05.500" */
export function formatTimestamp(sec) {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return "--:--.---";
  const ms = Math.round(Math.max(0, sec) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const base = `${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
  return h > 0 ? `${pad(h)}:${base}` : base;
}

/** Timecode HH:MM:SS:FF */
export function formatTimecode(sec, fps) {
  const total = Math.round(Math.max(0, sec) * fps);
  const f = total % Math.round(fps);
  const s = Math.floor(total / fps);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}:${pad(f)}`;
}

/** Aceita "SS", "SS.mmm", "MM:SS.mmm", "HH:MM:SS.mmm" (vírgula ou ponto). */
export function parseTimestamp(str) {
  if (typeof str === "number") return Number.isFinite(str) && str >= 0 ? str : null;
  const parts = String(str).trim().replace(",", ".").split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

/**
 * Relatório em texto para colar na conversa com a IA.
 * @param include "open" (pendentes/em andamento) | "unverified" (+ corrigidos) | "all"
 */
export function buildReviewReport(ctx, include = "open") {
  const { seriesId, episodeId, title, issues = [], segments = [], editorVersion, generatedAt = new Date() } = ctx;
  const filter = include === "all" ? () => true : include === "unverified" ? (i) => isOpen(i) || i.status === "fixed" : isOpen;
  const list = issues.filter(filter).sort((a, b) => a.timestamp - b.timestamp);
  const segVersion = new Map(segments.map((s) => [s.segment_id, s.version ?? 1]));
  const d = generatedAt;
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const scope = include === "all" ? "all issues" : include === "unverified" ? "open + fixed (awaiting verification)" : "open issues";

  const L = [];
  L.push(`EPISODE REVIEW — ${String(episodeId).toUpperCase()}`);
  L.push(`Series: ${seriesId} · Episode: ${episodeId}${title ? ` — "${title}"` : ""}`);
  L.push(`Generated: ${when}${editorVersion ? ` · Video_Editor ${editorVersion}` : ""}`);
  L.push(`Scope: ${scope} — ${list.length} of ${issues.length} registered`);
  L.push(`Episode folder: Series/${seriesId}/Episodes/${episodeId}/`);
  L.push(`Series references: Series/${seriesId}/Series_References/`);
  if (!list.length) {
    L.push("", "No issues in this scope.");
    return L.join("\n") + "\n";
  }
  for (const i of list) {
    const num = String(i.id ?? "").replace(/^ISS-/, "");
    L.push("", "────────────────────────────────────────");
    L.push(`Issue ${num}  [${statusLabel(i.status, "en")}]`);
    L.push(`Timestamp: ${formatTimestamp(i.timestamp)}`);
    if (i.segment_id) {
      const cur = segVersion.get(i.segment_id);
      const v = i.segment_version ?? cur;
      L.push(`Segment: ${i.segment_id}${v ? ` (version ${v}${cur && cur !== v ? `; current version is ${cur}` : ""})` : ""}`);
    } else L.push("Segment: (none at this timestamp)");
    if (i.clip_id) L.push(`Clip: ${i.clip_id}${i.track_id ? ` on track ${i.track_id}` : ""}`);
    if (i.file) L.push(`File: ${i.file}`);
    if (typeof i.source_time === "number") L.push(`Time inside file: ${formatTimestamp(i.source_time)}`);
    L.push(`Type: ${typeLabel(i.type, "en")}`);
    L.push(`Problem: ${i.description || "(not described)"}`);
    L.push(`Suggested correction: ${i.suggestion || "(none)"}`);
    if (i.notes) L.push(`Notes: ${i.notes}`);
  }
  L.push("", "────────────────────────────────────────");
  L.push("Instructions: fix or regenerate ONLY the segments listed above, keeping the series references");
  L.push("(characters, voices, environments, visual style) consistent. Never overwrite the original files:");
  L.push("save the new version as a new file (e.g. scene_003_v002.mp4) and register it with");
  L.push(`node Video_Editor/CLI/vw.mjs replace-segment ${seriesId} ${episodeId} <segment_id> Generated_Clips/<new_file> --reason "<what was fixed>"`);
  return L.join("\n") + "\n";
}
