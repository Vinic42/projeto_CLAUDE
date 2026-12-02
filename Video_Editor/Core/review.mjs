// Dados de revisão do episódio: Review/review.json (+ review.json.bak com a versão anterior)
// e relatórios exportados em Review/Reports/.

import fs from "node:fs";
import path from "node:path";
import { REVIEW_FORMAT_VERSION } from "./version.mjs";
import { UserError } from "./paths.mjs";
import { readJson, timestamp, uniquePath, writeJsonAtomic, writeTextAtomic } from "./jsonStore.mjs";
import { ISSUE_STATUSES, ISSUE_TYPES } from "./reviewReport.mjs";

export function reviewFiles(epDir) {
  const dir = path.join(epDir, "Review");
  return { dir, file: path.join(dir, "review.json"), bak: path.join(dir, "review.json.bak"), reports: path.join(dir, "Reports") };
}

export function loadReview(epDir, seriesId, episodeId) {
  const f = reviewFiles(epDir);
  if (!fs.existsSync(f.file)) {
    return { review_format_version: REVIEW_FORMAT_VERSION, series_id: seriesId, episode_id: episodeId, updated_at: null, issues: [] };
  }
  const doc = readJson(f.file);
  if (!Number.isInteger(doc.review_format_version) || doc.review_format_version > REVIEW_FORMAT_VERSION) {
    throw new UserError(`Review/review.json usa um formato não suportado (${doc.review_format_version}).`);
  }
  if (!Array.isArray(doc.issues)) doc.issues = [];
  return doc;
}

const str = (v, max = 5000) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function sanitizeIssue(i) {
  if (!i || typeof i !== "object") throw new UserError("Problema de revisão inválido.");
  if (typeof i.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(i.id)) throw new UserError("ID de problema inválido.");
  const ts = num(i.timestamp);
  if (ts === null || ts < 0) throw new UserError(`Problema ${i.id}: timestamp inválido.`);
  return {
    id: i.id,
    timestamp: ts,
    clip_id: str(i.clip_id, 100) || null,
    track_id: str(i.track_id, 100) || null,
    segment_id: str(i.segment_id, 100) || null,
    segment_version: Number.isInteger(i.segment_version) ? i.segment_version : null,
    file: str(i.file, 1000) || null,
    source_time: num(i.source_time),
    type: ISSUE_TYPES.some((t) => t.id === i.type) ? i.type : "other",
    status: ISSUE_STATUSES.some((s) => s.id === i.status) ? i.status : "pending",
    description: str(i.description),
    suggestion: str(i.suggestion),
    notes: str(i.notes),
    created_at: str(i.created_at, 40) || new Date().toISOString(),
    updated_at: str(i.updated_at, 40) || new Date().toISOString(),
  };
}

export function saveReview(epDir, seriesId, episodeId, issues) {
  if (!Array.isArray(issues)) throw new UserError('"issues" deve ser uma lista.');
  const clean = issues.map(sanitizeIssue);
  const ids = new Set();
  for (const i of clean) {
    if (ids.has(i.id)) throw new UserError(`ID de problema duplicado: ${i.id}`);
    ids.add(i.id);
  }
  const f = reviewFiles(epDir);
  fs.mkdirSync(f.dir, { recursive: true });
  if (fs.existsSync(f.file)) fs.copyFileSync(f.file, f.bak);
  const doc = { review_format_version: REVIEW_FORMAT_VERSION, series_id: seriesId, episode_id: episodeId, updated_at: new Date().toISOString(), issues: clean };
  writeJsonAtomic(f.file, doc);
  return doc;
}

export function exportReport(epDir, text) {
  if (typeof text !== "string" || !text.trim() || text.length > 2_000_000) throw new UserError("Relatório vazio ou grande demais.");
  const f = reviewFiles(epDir);
  const dest = uniquePath(path.join(f.reports, `review_report_${timestamp()}.md`));
  writeTextAtomic(dest, text);
  return dest;
}
