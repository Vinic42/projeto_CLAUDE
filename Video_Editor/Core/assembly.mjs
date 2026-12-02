// "Montagem ativa" do episódio: a sequência que o preview mostra e o render final usa.
//   - Project_Data/edit.json, se existir (edição feita no editor ou pelo Claude);
//   - senão Project_Data/manifest.json (sequência de produção).
// A fingerprint identifica exatamente uma montagem: timeline + settings + identidade (tamanho/data) dos arquivos.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UserError, episodeContext, resolveMediaRef } from "./paths.mjs";
import { backupFile, readJson, writeJsonAtomic } from "./jsonStore.mjs";
import { persistTracks, validateManifest, validateTimelineDoc } from "./manifest.mjs";
import { applyManifestUpdates, buildEditDoc, episodeFiles, hashText, saveEdit, migrateEdit } from "./editModel.mjs";
import { onAssemblyChanged } from "./episodeState.mjs";

export async function loadAssembly(root, seriesId, episodeId, { probe } = {}) {
  const ctx = episodeContext(root, seriesId, episodeId);
  if (!fs.existsSync(ctx.episodeDir)) throw new UserError(`Episódio não encontrado: ${seriesId}/${episodeId}`, 404);
  const f = episodeFiles(ctx.episodeDir);
  if (!fs.existsSync(f.manifest)) throw new UserError(`${seriesId}/${episodeId} não tem Project_Data/manifest.json.`);
  const manifestText = fs.readFileSync(f.manifest, "utf8");
  const manifestRaw = JSON.parse(manifestText.replace(/^﻿/, ""));
  const mv = await validateManifest(manifestRaw, ctx, { probe });
  let editRaw = null;
  let v = mv;
  let source = "manifest";
  if (fs.existsSync(f.edit)) {
    editRaw = migrateEdit(readJson(f.edit)).edit;
    v = await validateTimelineDoc({ settings: editRaw.settings, segments: mv.segments, timeline: editRaw.timeline }, ctx, { probe, kind: "edit" });
    source = "edit";
  }
  const a = {
    ctx,
    seriesId,
    episodeId,
    source,
    manifestRaw,
    manifestHash: hashText(manifestText),
    manifestValidation: mv,
    editRaw,
    validation: v,
    settings: v.settings,
    segments: mv.segments,
    tracks: v.timeline.tracks,
    duration: v.duration,
  };
  a.fingerprint = fingerprintOf(a);
  return a;
}

/** Impressão digital da montagem (mudou qualquer clipe, ajuste ou arquivo → muda). */
export function fingerprintOf(a) {
  const files = new Map();
  for (const t of a.tracks) {
    for (const c of t.clips) {
      const r = resolveMediaRef(c.source, a.ctx);
      if (!r.ok || files.has(r.rel)) continue;
      try {
        const st = fs.statSync(r.abs);
        files.set(r.rel, `${st.size}:${Math.round(st.mtimeMs)}`);
      } catch {
        files.set(r.rel, "missing");
      }
    }
  }
  const tracks = persistTracks(a.tracks).map((t) => ({ ...t, clips: t.clips.map(({ base, notes, inferred, ...c }) => c) }));
  const payload = JSON.stringify({ settings: a.settings, tracks, files: [...files].sort() });
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/**
 * Grava uma nova timeline na montagem ativa (edit.json ou manifesto), com backup, e atualiza o estado do episódio
 * (uma montagem alterada invalida aprovação e passa para "Correção em andamento").
 */
export function saveAssembly(a, tracks, { reason = "edição", by = "claude", reopen = false } = {}) {
  const { root } = a.ctx;
  onAssemblyChanged(root, a.seriesId, a.episodeId, { reason, by, reopen });
  const f = episodeFiles(a.ctx.episodeDir);
  if (a.source === "edit") {
    const doc = buildEditDoc({ seriesId: a.seriesId, episodeId: a.episodeId, settings: a.settings, tracks, markers: a.editRaw?.markers, baseManifest: a.editRaw?.base_manifest, previous: a.editRaw });
    const r = saveEdit(a.ctx.episodeDir, doc);
    return { file: "Project_Data/edit.json", backup: r.backup };
  }
  const m = structuredClone(a.manifestRaw);
  m.timeline = { ...(m.timeline ?? {}), tracks: persistTracks(tracks).map((t) => ({ ...t, clips: t.clips.map(({ base, ...c }) => c) })) };
  m.revision = (Number.isInteger(m.revision) ? m.revision : 0) + 1;
  m.updated_at = new Date().toISOString();
  const backup = backupFile(f.manifest, f.history, "manifest");
  writeJsonAtomic(f.manifest, m);
  return { file: "Project_Data/manifest.json", backup: backup ? path.basename(backup) : null };
}

/**
 * Depois que a produção mudou o manifesto (replace/add segment), leva as mudanças para o edit.json, se existir,
 * preservando os cortes. Retorna a lista de clipes atualizados.
 */
export async function syncEditWithManifest(root, seriesId, episodeId, { probe }) {
  const a = await loadAssembly(root, seriesId, episodeId, { probe });
  if (a.source !== "edit") return { applied: [], added: [] };
  const { tracks, applied } = applyManifestUpdates(a.tracks, a.manifestValidation.timeline.tracks);
  // Clipes novos no manifesto (segmentos adicionados) entram na edição na mesma trilha/posição.
  const ids = new Set(tracks.flatMap((t) => t.clips.flatMap((c) => [c.clip_id, c.origin_clip_id])));
  const added = [];
  for (const mt of a.manifestValidation.timeline.tracks) {
    for (const mc of mt.clips) {
      if (ids.has(mc.clip_id)) continue;
      let t = tracks.find((x) => x.track_id === mt.track_id);
      if (!t) tracks.push((t = { ...mt, clips: [] }));
      t.clips.push({ ...mc, base: { source: mc.source, source_in: mc.source_in, source_out: mc.source_out } });
      t.clips.sort((x, y) => x.timeline_start - y.timeline_start);
      added.push(mc.clip_id);
    }
  }
  if (!applied.length && !added.length) return { applied, added };
  const doc = buildEditDoc({
    seriesId,
    episodeId,
    settings: a.settings,
    tracks,
    markers: a.editRaw?.markers,
    baseManifest: { hash: a.manifestHash, revision: a.manifestRaw.revision ?? null },
    previous: a.editRaw,
  });
  saveEdit(a.ctx.episodeDir, doc);
  return { applied, added };
}
