// Camada de edição do usuário (Project_Data/edit.json).
// Estratégia: o manifesto é a fonte da sequência de PRODUÇÃO e nunca é alterado pelo editor.
// Na primeira edição salva, o editor cria edit.json com uma cópia da timeline + "base_manifest"
// (hash/revisão do manifesto usado). Cada salvamento guarda a versão anterior em Project_Data/History/.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EDIT_FORMAT_VERSION, EDITOR_VERSION } from "./version.mjs";
import { UserError } from "./paths.mjs";
import { backupFile, readJson, writeJsonAtomic } from "./jsonStore.mjs";
import { persistTracks, validateTimelineDoc } from "./manifest.mjs";

const EPS = 0.001;

export function episodeFiles(epDir) {
  const pd = path.join(epDir, "Project_Data");
  return {
    projectData: pd,
    manifest: path.join(pd, "manifest.json"),
    edit: path.join(pd, "edit.json"),
    history: path.join(pd, "History"),
    episodeMeta: path.join(pd, "episode.json"),
  };
}

export const hashText = (text) => crypto.createHash("sha256").update(text).digest("hex");

const EDIT_MIGRATIONS = {
  // 1: (d) => ({ ...d, edit_format_version: 2 }),
};

export function migrateEdit(raw) {
  if (!raw || typeof raw !== "object") throw new UserError("edit.json não é um objeto JSON.");
  let v = raw.edit_format_version;
  if (!Number.isInteger(v) || v < 1) throw new UserError('edit.json sem "edit_format_version" válido.');
  if (v > EDIT_FORMAT_VERSION) {
    throw new UserError(`edit.json usa o formato v${v}; este editor suporta até v${EDIT_FORMAT_VERSION}. Atualize o Video_Editor.`);
  }
  const from = v;
  let d = structuredClone(raw);
  while (v < EDIT_FORMAT_VERSION) {
    d = EDIT_MIGRATIONS[v](d);
    v = d.edit_format_version;
  }
  return { edit: d, migrated: from !== EDIT_FORMAT_VERSION, from };
}

/** Monta o documento edit.json a partir do estado da interface. */
export function buildEditDoc({ seriesId, episodeId, settings, tracks, markers, baseManifest, previous }) {
  return {
    edit_format_version: EDIT_FORMAT_VERSION,
    editor_version: EDITOR_VERSION,
    series_id: seriesId,
    episode_id: episodeId,
    base_manifest: baseManifest ?? previous?.base_manifest ?? null,
    created_at: previous?.created_at ?? new Date().toISOString(),
    saved_at: new Date().toISOString(),
    settings,
    markers: markers ?? { in: null, out: null },
    timeline: { tracks: persistTracks(tracks) },
  };
}

/** Grava edit.json guardando a versão anterior no histórico. */
export function saveEdit(epDir, doc) {
  const f = episodeFiles(epDir);
  const backup = backupFile(f.edit, f.history, "edit");
  writeJsonAtomic(f.edit, doc);
  return { backup: backup ? path.basename(backup) : null };
}

const HISTORY_RE = /^(edit|manifest)_\d{8}-\d{6}(_\d+)?\.json$/;

export function listHistory(epDir) {
  const dir = episodeFiles(epDir).history;
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => HISTORY_RE.test(n))
    .map((n) => {
      const st = fs.statSync(path.join(dir, n));
      return { name: n, kind: n.startsWith("edit") ? "edit" : "manifest", size: st.size, modified: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function readHistoryItem(epDir, name) {
  if (!HISTORY_RE.test(name)) throw new UserError("Nome de arquivo de histórico inválido.");
  return readJson(path.join(episodeFiles(epDir).history, name));
}

/** Valida um edit.json (ou snapshot do histórico) usando os segmentos do manifesto atual. */
export async function validateEdit(raw, ctx, segments, opts) {
  const { edit, migrated, from } = migrateEdit(raw);
  const res = await validateTimelineDoc({ settings: edit.settings, segments, timeline: edit.timeline }, ctx, { ...opts, kind: "edit" });
  if (migrated) res.infos.push({ code: "migrated", message: `edit.json v${from} lido com migração em memória.`, path: null });
  res.edit = edit;
  return res;
}

/** Marca em cada clipe de uma timeline vinda do manifesto qual era a fonte original (para detectar substituições). */
export function withBase(tracks) {
  return tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => ({ ...c, base: { source: c.source, source_in: c.source_in, source_out: c.source_out } })),
  }));
}

/**
 * Compara a timeline editada com a timeline atual do manifesto.
 * Detecta segmentos substituídos (fonte diferente da base) e clipes novos no manifesto.
 */
export function compareWithManifest(editTracks, manifestTracks) {
  const mClips = new Map();
  for (const t of manifestTracks) for (const c of t.clips) mClips.set(c.clip_id, c);
  const referenced = new Set();
  const replaced = [];
  for (const t of editTracks) {
    for (const ec of t.clips) {
      const key = ec.origin_clip_id ?? ec.clip_id;
      referenced.add(key);
      referenced.add(ec.clip_id);
      const mc = mClips.get(key);
      if (!mc) continue;
      const baseSource = ec.base?.source ?? ec.source;
      if (mc.source !== baseSource) {
        replaced.push({ clip_id: ec.clip_id, segment_id: ec.segment_id ?? mc.segment_id ?? null, from: ec.source, to: mc.source });
      }
    }
  }
  const added = [];
  for (const [id, mc] of mClips) if (!referenced.has(id)) added.push({ clip_id: id, source: mc.source });
  return { replaced, added, changed: replaced.length > 0 || added.length > 0 };
}

/** Aplica substituições de segmentos do manifesto na timeline editada, preservando cortes do usuário. */
export function applyManifestUpdates(editTracks, manifestTracks) {
  const mClips = new Map();
  for (const t of manifestTracks) for (const c of t.clips) mClips.set(c.clip_id, c);
  const applied = [];
  const tracks = structuredClone(editTracks);
  for (const t of tracks) {
    for (const ec of t.clips) {
      const mc = mClips.get(ec.origin_clip_id ?? ec.clip_id);
      if (!mc) continue;
      const base = ec.base ?? { source: ec.source, source_in: ec.source_in, source_out: ec.source_out };
      if (mc.source === base.source) continue;
      const untouched =
        !ec.origin_clip_id && Math.abs(ec.source_in - base.source_in) < EPS && Math.abs(ec.source_out - base.source_out) < EPS;
      const before = { source: ec.source, source_in: ec.source_in, source_out: ec.source_out };
      ec.source = mc.source;
      ec.media_type = mc.media_type;
      ec.source_duration = mc.source_duration;
      if (untouched) {
        ec.source_in = mc.source_in;
        ec.source_out = mc.source_out;
      } else if (mc.source_duration != null && ec.source_out > mc.source_duration) {
        ec.source_out = Math.max(ec.source_in + 0.04, mc.source_duration);
        if (ec.source_in >= ec.source_out) ec.source_in = 0;
      }
      ec.base = { source: mc.source, source_in: mc.source_in, source_out: mc.source_out };
      applied.push({ clip_id: ec.clip_id, segment_id: ec.segment_id ?? null, before, after: { source: ec.source, source_in: ec.source_in, source_out: ec.source_out }, kept_user_trim: !untouched });
    }
  }
  return { tracks, applied };
}
