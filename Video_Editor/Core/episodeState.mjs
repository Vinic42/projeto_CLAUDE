// Estado do episódio (Project_Data/episode.json): ciclo produção → revisão → aprovação → render final.
// Regras centrais:
//  - "approved" só é alcançado por approve() com a citação da aprovação explícita do usuário e a
//    impressão digital (fingerprint) da montagem aprovada.
//  - Qualquer mudança na montagem invalida a aprovação (volta para "fixing").
//  - "final_rendering" e "final" só são alcançados pelo pipeline de render final.

import path from "node:path";
import { UserError, episodeDir } from "./paths.mjs";
import { readJsonIfExists, writeJsonAtomic } from "./jsonStore.mjs";
import { episodeFiles } from "./editModel.mjs";

export const STATES = [
  { id: "production", pt: "Em produção" },
  { id: "ready_for_review", pt: "Pronto para revisão" },
  { id: "in_review", pt: "Em revisão" },
  { id: "fixing", pt: "Correção em andamento" },
  { id: "preview_updated", pt: "Preview atualizado" },
  { id: "approved", pt: "Aprovado" },
  { id: "final_rendering", pt: "Render final em andamento" },
  { id: "final", pt: "Finalizado" },
];
export const stateLabel = (id) => STATES.find((s) => s.id === id)?.pt ?? id;

// Status da versão 1.0.0 → estados novos (só em memória; o arquivo é regravado na próxima mudança).
// "approved" antigo não tinha registro de aprovação: vira "in_review" por segurança.
const LEGACY = { planning: "production", production: "production", review: "in_review", approved: "in_review", final: "final" };

/** Transições manuais permitidas (approve/render final têm funções próprias). */
export const MANUAL_TRANSITIONS = {
  production: ["ready_for_review"],
  ready_for_review: ["in_review", "fixing", "production"],
  in_review: ["fixing", "production"],
  fixing: ["preview_updated", "production"],
  preview_updated: ["in_review", "fixing"],
  approved: ["fixing", "in_review"],
  final_rendering: [],
  final: [],
};
export const APPROVABLE = ["ready_for_review", "in_review", "preview_updated"];

const now = () => new Date().toISOString();

export function readEpisodeMeta(root, seriesId, episodeId) {
  const f = episodeFiles(episodeDir(root, seriesId, episodeId));
  const raw = readJsonIfExists(f.episodeMeta) ?? { episode_format_version: 1, series_id: seriesId, episode_id: episodeId };
  const meta = structuredClone(raw);
  if (!meta.state) {
    meta.state = LEGACY[meta.status] ?? "production";
    meta.legacy_status = meta.status ?? null;
  }
  if (!STATES.some((s) => s.id === meta.state)) meta.state = "production";
  meta.state_history ??= [];
  meta.preview ??= { round: 0, published_at: null, fingerprint: null };
  meta.approval ??= null;
  meta.approval_history ??= [];
  meta.final_renders ??= [];
  return meta;
}

function writeMeta(root, seriesId, episodeId, meta) {
  meta.episode_format_version = 2;
  meta.status = meta.state; // compatibilidade com leitores antigos
  meta.updated_at = now();
  writeJsonAtomic(episodeFiles(episodeDir(root, seriesId, episodeId)).episodeMeta, meta);
  return meta;
}

function transition(meta, to, { by = "claude", note = "" } = {}) {
  meta.state_history.push({ at: now(), from: meta.state, to, by, note });
  meta.state = to;
}

export function setState(root, seriesId, episodeId, to, opts = {}) {
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  if (to === meta.state) return meta;
  if (["approved", "final_rendering", "final"].includes(to)) {
    throw new UserError(`O estado "${stateLabel(to)}" não pode ser definido manualmente: use a aprovação explícita (approve) ou o render final.`);
  }
  const allowed = MANUAL_TRANSITIONS[meta.state] ?? [];
  if (!allowed.includes(to) && !(opts.reopen && meta.state === "final" && to === "fixing")) {
    throw new UserError(`Transição não permitida: ${stateLabel(meta.state)} → ${stateLabel(to)}. Permitidas: ${allowed.map(stateLabel).join(", ") || "nenhuma"}.`);
  }
  if (meta.state === "approved") revokeApproval(meta, opts.note || "aprovação revogada");
  transition(meta, to, opts);
  return writeMeta(root, seriesId, episodeId, meta);
}

function revokeApproval(meta, reason) {
  if (!meta.approval) return;
  meta.approval_history.push({ ...meta.approval, revoked_at: now(), revoked_reason: reason });
  meta.approval = null;
}

/**
 * Registra a aprovação explícita do usuário para a montagem com a fingerprint informada.
 * @param quote texto exato com que o usuário aprovou (chat) ou a ação na interface
 */
export function approve(root, seriesId, episodeId, { quote, by = "user", fingerprint, previewRound } = {}) {
  if (typeof quote !== "string" || quote.trim().length < 3) {
    throw new UserError("A aprovação precisa citar a mensagem explícita do usuário (ex.: \"Aprovado, pode renderizar.\").");
  }
  if (typeof fingerprint !== "string" || !fingerprint) throw new UserError("Fingerprint da montagem ausente.");
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  if (!APPROVABLE.includes(meta.state)) {
    throw new UserError(`Não é possível aprovar no estado "${stateLabel(meta.state)}". Publique o preview e deixe o usuário revisar primeiro.`);
  }
  if (meta.preview.fingerprint && meta.preview.fingerprint !== fingerprint) {
    throw new UserError("A montagem atual é diferente da última versão publicada para revisão. Publique o preview (vw preview) e peça a aprovação dessa versão.");
  }
  meta.approval = { at: now(), by, quote: quote.trim().slice(0, 1000), fingerprint, preview_round: previewRound ?? meta.preview.round };
  transition(meta, "approved", { by, note: `aprovação: "${meta.approval.quote}"` });
  return writeMeta(root, seriesId, episodeId, meta);
}

/** Chamado sempre que a montagem muda. Invalida aprovação e marca correção em andamento. */
export function onAssemblyChanged(root, seriesId, episodeId, { reason = "montagem alterada", by = "claude", reopen = false } = {}) {
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  if (meta.state === "final_rendering") throw new UserError("Há um render final em andamento; aguarde antes de alterar a montagem.");
  if (meta.state === "final" && !reopen) {
    throw new UserError("Este episódio está finalizado. Para alterá-lo é preciso reabri-lo explicitamente (--reopen), o que exigirá nova aprovação.");
  }
  if (["approved", "ready_for_review", "in_review", "preview_updated", "final"].includes(meta.state)) {
    if (meta.state === "approved") revokeApproval(meta, reason);
    transition(meta, "fixing", { by, note: reason });
    writeMeta(root, seriesId, episodeId, meta);
  }
  return meta;
}

/** Publica uma nova rodada de preview (não renderiza nada). */
export function publishPreview(root, seriesId, episodeId, { fingerprint, by = "claude", note = "" }) {
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  if (["final_rendering"].includes(meta.state)) throw new UserError("Render final em andamento.");
  if (meta.state === "final") throw new UserError("Episódio finalizado. Reabra-o para publicar um novo preview.");
  if (meta.state === "approved" && meta.approval?.fingerprint === fingerprint) return meta; // nada mudou
  meta.preview = { round: (meta.preview.round ?? 0) + 1, published_at: now(), fingerprint, note };
  const to = meta.state === "production" ? "ready_for_review" : ["fixing", "approved"].includes(meta.state) ? "preview_updated" : meta.state;
  if (meta.state === "approved") revokeApproval(meta, "nova versão publicada");
  if (to !== meta.state) transition(meta, to, { by, note: `preview nº ${meta.preview.round}` });
  return writeMeta(root, seriesId, episodeId, meta);
}

/** Verifica o bloqueio do render final. Lança UserError explicando o motivo se não for permitido. */
export function assertFinalRenderAllowed(meta, fingerprint) {
  if (meta.state !== "approved" || !meta.approval) {
    throw new UserError(`Render final bloqueado: o episódio está em "${stateLabel(meta.state)}". O render final só é permitido depois da aprovação explícita do usuário.`);
  }
  if (meta.approval.fingerprint !== fingerprint) {
    throw new UserError("Render final bloqueado: a montagem atual não é a versão aprovada (algo mudou depois da aprovação). Publique o preview e peça nova aprovação.");
  }
}

export function beginFinalRender(root, seriesId, episodeId, fingerprint) {
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  assertFinalRenderAllowed(meta, fingerprint);
  transition(meta, "final_rendering", { note: "render final iniciado" });
  return writeMeta(root, seriesId, episodeId, meta);
}

export function finishFinalRender(root, seriesId, episodeId, { ok, record, error }) {
  const meta = readEpisodeMeta(root, seriesId, episodeId);
  if (meta.state !== "final_rendering") throw new UserError("Nenhum render final em andamento.");
  if (ok) {
    meta.final_renders.push({ ...record, approval: meta.approval });
    transition(meta, "final", { note: `render final verificado: ${record.file}` });
  } else {
    transition(meta, "approved", { note: `render final falhou: ${error}` });
    meta.last_final_render_error = { at: now(), error };
  }
  return writeMeta(root, seriesId, episodeId, meta);
}

export const metaFile = (root, s, e) => path.join(episodeDir(root, s, e), "Project_Data", "episode.json");
