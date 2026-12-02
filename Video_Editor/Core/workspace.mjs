// Operações de workspace: listar/criar séries e episódios, gerar e atualizar manifestos.
// Usado pelo servidor do editor e pela CLI (vw.mjs) — mesma lógica nos dois lugares.

import fs from "node:fs";
import path from "node:path";
import { MANIFEST_VERSION, WORKSPACE_FORMAT_VERSION } from "./version.mjs";
import { UserError, assertSafeId, episodeDir, isSafeId, mediaTypeOf, resolveMediaRef, seriesDir, toWorkspaceRel } from "./paths.mjs";
import { backupFile, readJson, readJsonIfExists, writeJsonAtomic } from "./jsonStore.mjs";
import { episodeFiles } from "./editModel.mjs";
import { isOpen } from "./reviewReport.mjs";
import { STATES, readEpisodeMeta } from "./episodeState.mjs";

// Estados do episódio: ver Core/episodeState.mjs (mantido com este nome por compatibilidade).
export const EPISODE_STATUSES = STATES;

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const nowIso = () => new Date().toISOString();
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function readWorkspaceConfig(root) {
  const cfg = readJson(path.join(root, "Workspace_Configuration", "workspace.json"));
  if (cfg.workspace_format_version > WORKSPACE_FORMAT_VERSION) {
    throw new UserError("workspace.json foi criado por uma versão mais nova do editor.");
  }
  return cfg;
}

function safeRead(file) {
  try {
    return { data: readJsonIfExists(file) };
  } catch (e) {
    return { data: null, error: e.message };
  }
}

function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export function listEpisodes(root, seriesId) {
  const dir = path.join(seriesDir(root, seriesId), "Episodes");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && isSafeId(d.name))
    .map((d) => d.name)
    .sort(natural.compare)
    .map((episodeId) => {
      const epDir = path.join(dir, episodeId);
      const f = episodeFiles(epDir);
      const meta = safeRead(f.episodeMeta);
      const man = safeRead(f.manifest);
      const rev = safeRead(path.join(epDir, "Review", "review.json"));
      let clips = 0;
      let duration = 0;
      for (const t of man.data?.timeline?.tracks ?? []) {
        for (const c of t.clips ?? []) {
          clips++;
          const d = typeof c.duration === "number" ? c.duration : (c.source_out ?? 0) - (c.source_in ?? 0);
          if (typeof c.timeline_start === "number" && d > 0) duration = Math.max(duration, c.timeline_start + d);
        }
      }
      const issues = rev.data?.issues ?? [];
      return {
        episode_id: episodeId,
        number: meta.data?.number ?? null,
        title: meta.data?.title ?? man.data?.title ?? "",
        status: meta.error ? "production" : readEpisodeMeta(root, seriesId, episodeId).state,
        preview_round: meta.data?.preview?.round ?? 0,
        has_manifest: !!man.data,
        manifest_error: man.error ?? null,
        has_edit: fs.existsSync(f.edit),
        clips,
        duration: r6(duration),
        issues_open: issues.filter(isOpen).length,
        issues_total: issues.length,
        updated_at: new Date(Math.max(mtime(f.manifest), mtime(f.edit), mtime(f.episodeMeta), mtime(path.join(epDir, "Review", "review.json"))) || Date.now()).toISOString(),
      };
    });
}

export function listWorkspace(root) {
  const dir = path.join(root, "Series");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && isSafeId(d.name))
    .map((d) => d.name)
    .sort(natural.compare)
    .map((seriesId) => {
      const meta = safeRead(path.join(dir, seriesId, "Series_Data", "series.json"));
      return {
        series_id: seriesId,
        name: meta.data?.name ?? seriesId,
        description: meta.data?.description ?? "",
        default_settings: meta.data?.default_settings ?? null,
        error: meta.error ?? (meta.data ? null : "Series_Data/series.json ausente"),
        episodes: listEpisodes(root, seriesId),
      };
    });
}

function fillPlaceholders(dir, vars) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) fillPlaceholders(p, vars);
    else if (/\.(md|json|txt)$/i.test(ent.name)) {
      let text = fs.readFileSync(p, "utf8");
      const before = text;
      for (const [k, v] of Object.entries(vars)) text = text.split(`{{${k}}}`).join(v);
      if (text !== before) fs.writeFileSync(p, text, "utf8");
    }
  }
}

function templateDir(root, name) {
  const d = path.join(root, "Workspace_Configuration", "Templates", name);
  if (!fs.existsSync(d)) throw new UserError(`Modelo não encontrado: Workspace_Configuration/Templates/${name}`);
  return d;
}

export function createSeries(root, { series_id, name, description = "", settings } = {}) {
  assertSafeId(series_id, "ID da série");
  const dir = seriesDir(root, series_id);
  if (fs.existsSync(dir)) throw new UserError(`A série "${series_id}" já existe.`, 409);
  const cfg = readWorkspaceConfig(root);
  const defaults = { ...cfg.default_episode_settings, ...(settings ?? {}) };
  fs.cpSync(templateDir(root, "Series"), dir, { recursive: true, errorOnExist: true, force: false });
  fillPlaceholders(dir, { SERIES_ID: series_id, SERIES_NAME: name || series_id, DATE: nowIso().slice(0, 10) });
  fs.mkdirSync(path.join(dir, "Episodes"), { recursive: true });
  const meta = {
    series_format_version: 1,
    series_id,
    name: name || series_id,
    description,
    created_at: nowIso(),
    default_settings: defaults,
    episode_naming: "Episode_{NNN}",
  };
  writeJsonAtomic(path.join(dir, "Series_Data", "series.json"), meta);
  return { dir, meta };
}

export function createEpisode(root, seriesId, { number, title = "" } = {}) {
  const sDir = seriesDir(root, seriesId);
  const smeta = readJsonIfExists(path.join(sDir, "Series_Data", "series.json"));
  if (!smeta) throw new UserError(`Série "${seriesId}" não encontrada (falta Series_Data/series.json).`, 404);
  const existing = listEpisodes(root, seriesId);
  let n = number;
  if (n == null || n === "") {
    const nums = existing.map((e) => e.number ?? Number(/(\d+)$/.exec(e.episode_id)?.[1] ?? 0));
    n = Math.max(0, ...nums) + 1;
  }
  n = Number(n);
  if (!Number.isInteger(n) || n < 1 || n > 99999) throw new UserError("Número do episódio inválido.");
  const episodeId = `Episode_${String(n).padStart(3, "0")}`;
  const dir = episodeDir(root, seriesId, episodeId);
  if (fs.existsSync(dir)) throw new UserError(`O episódio ${episodeId} já existe nesta série.`, 409);
  fs.cpSync(templateDir(root, "Episode"), dir, { recursive: true, errorOnExist: true, force: false });
  fillPlaceholders(dir, { SERIES_ID: seriesId, SERIES_NAME: smeta.name, EPISODE_ID: episodeId, EPISODE_NUMBER: String(n), EPISODE_TITLE: title || episodeId, DATE: nowIso().slice(0, 10) });
  const f = episodeFiles(dir);
  const created = nowIso();
  writeJsonAtomic(f.episodeMeta, {
    episode_format_version: 2,
    series_id: seriesId,
    episode_id: episodeId,
    number: n,
    title,
    state: "production",
    status: "production",
    created_at: created,
    updated_at: created,
    references_consulted: [],
    notes: "",
  });
  const s = smeta.default_settings ?? {};
  writeJsonAtomic(f.manifest, {
    manifest_version: MANIFEST_VERSION,
    project_id: `${seriesId}__${episodeId}`,
    series_id: seriesId,
    episode_id: episodeId,
    project_name: smeta.name,
    episode_name: episodeId,
    title: title || episodeId,
    revision: 1,
    created_at: created,
    updated_at: created,
    generator: { name: "vw new-episode", notes: "Manifesto inicial vazio." },
    settings: {
      resolution: s.resolution ?? { width: 1080, height: 1920 },
      frame_rate: s.frame_rate ?? 30,
      aspect_ratio: s.aspect_ratio ?? "9:16",
      audio_sample_rate: s.audio_sample_rate ?? 48000,
    },
    segments: [],
    timeline: { tracks: defaultTracks() },
  });
  return { dir, episode_id: episodeId, number: n };
}

export function defaultTracks() {
  return [
    { track_id: "video_01", track_type: "video", name: "V1", role: "video", clips: [] },
    { track_id: "voice_01", track_type: "audio", name: "Voz", role: "voice", clips: [] },
    { track_id: "music_01", track_type: "audio", name: "Música", role: "music", clips: [] },
    { track_id: "sfx_01", track_type: "audio", name: "Efeitos", role: "sfx", clips: [] },
  ];
}

export function setEpisodeMeta(root, seriesId, episodeId, patch) {
  const f = episodeFiles(episodeDir(root, seriesId, episodeId));
  const meta = readJsonIfExists(f.episodeMeta) ?? { episode_format_version: 1, series_id: seriesId, episode_id: episodeId };
  if (patch.status != null) throw new UserError("Use setState (Core/episodeState.mjs) para mudar o estado do episódio.");
  if (typeof patch.title === "string") meta.title = patch.title.slice(0, 200);
  meta.updated_at = nowIso();
  writeJsonAtomic(f.episodeMeta, meta);
  return meta;
}

// ---------------------------------------------------------------------------------------------
// Listagem de mídia (painel de arquivos)

const SKIP_DIRS = new Set(["History", "node_modules", ".git"]);

function walk(dir, base, out, depth = 0) {
  if (depth > 5 || out.length > 3000 || !fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => natural.compare(a.name, b.name))) {
    if (ent.name.startsWith(".") || ent.name.includes(".tmp-")) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith("_TEMPLATE_")) walk(p, base, out, depth + 1);
    } else {
      const st = fs.statSync(p);
      out.push({ abs: p, rel_to_base: path.relative(base, p).split(path.sep).join("/"), size: st.size, modified: st.mtime.toISOString() });
    }
  }
}

export function mediaListing(root, seriesId, episodeId) {
  const sDir = seriesDir(root, seriesId);
  const eDir = episodeDir(root, seriesId, episodeId);
  const groups = [];
  const make = (scope, base, sub, prefix) => {
    const files = [];
    walk(path.join(base, sub), base, files);
    const byFolder = new Map();
    for (const f of files) {
      const folder = path.posix.dirname(f.rel_to_base);
      if (!byFolder.has(folder)) byFolder.set(folder, []);
      byFolder.get(folder).push({
        name: path.basename(f.abs),
        rel: toWorkspaceRel(root, f.abs),
        ref: prefix + f.rel_to_base,
        kind: mediaTypeOf(f.abs),
        size: f.size,
        modified: f.modified,
      });
    }
    for (const [folder, items] of byFolder) groups.push({ scope, folder, items });
  };
  for (const sub of ["Generated_Clips", "Audio", "Assets", "Episode_References", "Renders", "Scripts", "Generation", "Review", "Notes"]) make("episode", eDir, sub, "");
  make("series", sDir, "Series_References", "@series/");
  make("shared", path.join(root, "Shared_Resources"), "", "@shared/");
  return groups;
}

// ---------------------------------------------------------------------------------------------
// Manifesto a partir dos arquivos (lado da produção)

const VERSION_RE = /^(.*?)[_-]v(\d{1,4})$/i;

export function parseSegmentFile(name) {
  const stem = path.basename(name, path.extname(name));
  const m = VERSION_RE.exec(stem);
  const base = (m ? m[1] : stem).replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[^A-Za-z0-9]+/, "") || "segment";
  return { segment_id: base.slice(0, 80), version: m ? Number(m[2]) : 1 };
}

function listFiles(dir, kinds) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith(".") && kinds.includes(mediaTypeOf(d.name)))
    .map((d) => d.name)
    .sort(natural.compare);
}

/**
 * Gera (ou atualiza) o manifesto a partir dos arquivos reais do episódio.
 * Convenções: Generated_Clips/<segmento>[_vNNN].mp4 (sequência por nome ou pelo "order" existente);
 * Audio/Voice e Audio/SFX: arquivos cujo nome começa com o id do segmento ficam alinhados ao início dele;
 * Audio/Music: primeiro arquivo em 0 s. O que não puder ser posicionado com segurança é relatado, não inventado.
 */
export async function buildManifestFromFiles(root, seriesId, episodeId, { probe, write = true, imageDuration = 3 } = {}) {
  const sDir = seriesDir(root, seriesId);
  const eDir = episodeDir(root, seriesId, episodeId);
  if (!fs.existsSync(eDir)) throw new UserError(`Episódio não encontrado: ${seriesId}/${episodeId}`, 404);
  const f = episodeFiles(eDir);
  const smeta = readJsonIfExists(path.join(sDir, "Series_Data", "series.json")) ?? {};
  const old = fs.existsSync(f.manifest) ? readJson(f.manifest) : null;
  const report = { placed: [], unplaced: [], warnings: [], old_versions: [] };
  const ctx = { root, seriesDir: sDir, episodeDir: eDir };

  const durationOf = async (ref) => {
    const r = resolveMediaRef(ref, ctx);
    const info = await probe(r.abs);
    if (!info.ok) {
      report.warnings.push(`Ignorado (não foi possível ler): ${ref} — ${info.error}`);
      return null;
    }
    return info.duration;
  };

  // Segmentos (vídeos/imagens) — maior versão de cada segmento
  const segFiles = new Map();
  for (const name of listFiles(path.join(eDir, "Generated_Clips"), ["video", "image"])) {
    const { segment_id, version } = parseSegmentFile(name);
    const prev = segFiles.get(segment_id);
    const item = { name, version, ref: `Generated_Clips/${name}`, kind: mediaTypeOf(name) };
    if (!prev || version > prev.version) {
      if (prev) report.old_versions.push(prev.ref);
      segFiles.set(segment_id, item);
    } else report.old_versions.push(item.ref);
  }
  const oldSegs = new Map((old?.segments ?? []).map((s) => [s.segment_id, s]));
  const segIds = [...segFiles.keys()].sort((a, b) => {
    const oa = oldSegs.get(a)?.order;
    const ob = oldSegs.get(b)?.order;
    if (typeof oa === "number" && typeof ob === "number" && oa !== ob) return oa - ob;
    return natural.compare(a, b);
  });

  const segments = [];
  const videoClips = [];
  const segStart = new Map();
  let pos = 0;
  for (const id of segIds) {
    const file = segFiles.get(id);
    let dur = file.kind === "image" ? imageDuration : await durationOf(file.ref);
    if (dur == null) continue;
    if (file.kind === "image") report.warnings.push(`${file.ref}: imagem recebeu duração padrão de ${imageDuration} s.`);
    const prev = oldSegs.get(id) ?? {};
    const history = Array.isArray(prev.history) ? [...prev.history] : [];
    if (prev.current_source && prev.current_source !== file.ref && !history.some((h) => h.source === prev.current_source)) {
      history.push({ version: prev.version ?? 1, source: prev.current_source, replaced_at: nowIso(), reason: "Nova versão encontrada em Generated_Clips" });
    }
    segments.push({
      segment_id: id,
      name: prev.name ?? id,
      order: segments.length + 1,
      version: file.version,
      current_source: file.ref,
      scene_description: prev.scene_description ?? "",
      characters: prev.characters ?? [],
      environment: prev.environment ?? null,
      script_ref: prev.script_ref ?? null,
      generation_status: prev.generation_status ?? "generated",
      review_status: prev.current_source && prev.current_source !== file.ref ? "not_reviewed" : prev.review_status ?? "not_reviewed",
      notes: prev.notes ?? "",
      history,
    });
    segStart.set(id, pos);
    videoClips.push({ clip_id: id, segment_id: id, name: prev.name ?? id, source: file.ref, media_type: file.kind, timeline_start: r6(pos), source_in: 0, source_out: r6(dur), duration: r6(dur), volume: 1, muted: false });
    report.placed.push(`${file.ref} @ ${r6(pos)} s (${r6(dur)} s)`);
    pos += dur;
  }

  const placeAligned = async (sub, kinds, allowSingleAtZero) => {
    const clips = [];
    const files = listFiles(path.join(eDir, sub), kinds);
    const unmatched = [];
    for (const name of files) {
      const ref = `${sub}/${name}`;
      const stem = path.basename(name, path.extname(name));
      const seg = [...segStart.keys()].sort((a, b) => b.length - a.length).find((id) => stem === id || stem.startsWith(`${id}_`) || stem.startsWith(`${id}-`));
      if (!seg) {
        unmatched.push(ref);
        continue;
      }
      const dur = await durationOf(ref);
      if (dur == null) continue;
      clips.push({ clip_id: `${sub.split("/").pop().toLowerCase()}_${stem}`.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80), segment_id: seg, name: stem, source: ref, media_type: mediaTypeOf(name), timeline_start: r6(segStart.get(seg)), source_in: 0, source_out: r6(dur), duration: r6(dur), volume: 1, muted: false });
      report.placed.push(`${ref} @ ${r6(segStart.get(seg))} s (início de ${seg})`);
    }
    if (allowSingleAtZero && unmatched.length === 1 && clips.length === 0) {
      const ref = unmatched.pop();
      const dur = await durationOf(ref);
      if (dur != null) {
        const stem = path.basename(ref, path.extname(ref));
        clips.push({ clip_id: `${sub.split("/").pop().toLowerCase()}_${stem}`.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80), name: stem, source: ref, media_type: mediaTypeOf(ref), timeline_start: 0, source_in: 0, source_out: r6(dur), duration: r6(dur), volume: 1, muted: false });
        report.placed.push(`${ref} @ 0 s`);
      }
    }
    for (const ref of unmatched) report.unplaced.push(ref);
    return clips;
  };

  const voice = await placeAligned("Audio/Voice", ["audio"], true);
  const sfx = await placeAligned("Audio/SFX", ["audio"], false);
  const music = [];
  const musicFiles = listFiles(path.join(eDir, "Audio", "Music"), ["audio"]);
  if (musicFiles.length) {
    const ref = `Audio/Music/${musicFiles[0]}`;
    const dur = await durationOf(ref);
    if (dur != null) {
      music.push({ clip_id: `music_${parseSegmentFile(musicFiles[0]).segment_id}`, name: path.basename(ref), source: ref, media_type: "audio", timeline_start: 0, source_in: 0, source_out: r6(Math.min(dur, Math.max(pos, 0.04))), volume: 1, muted: false });
      if (dur > pos && pos > 0) report.warnings.push(`Música ${ref} cortada em ${r6(pos)} s (fim do vídeo).`);
      report.placed.push(`${ref} @ 0 s`);
    }
    for (const n of musicFiles.slice(1)) report.unplaced.push(`Audio/Music/${n}`);
  }
  for (const n of listFiles(path.join(eDir, "Audio"), ["audio"])) report.unplaced.push(`Audio/${n}`);
  for (const c of music) c.duration = r6(c.source_out - c.source_in);

  const oldTrack = (id) => (old?.timeline?.tracks ?? []).find((t) => t.track_id === id) ?? {};
  const s = old?.settings ?? {
    resolution: smeta.default_settings?.resolution ?? { width: 1080, height: 1920 },
    frame_rate: smeta.default_settings?.frame_rate ?? 30,
    aspect_ratio: smeta.default_settings?.aspect_ratio ?? "9:16",
    audio_sample_rate: 48000,
  };
  const manifest = {
    manifest_version: MANIFEST_VERSION,
    project_id: old?.project_id ?? `${seriesId}__${episodeId}`,
    series_id: seriesId,
    episode_id: episodeId,
    project_name: old?.project_name ?? smeta.name ?? seriesId,
    episode_name: old?.episode_name ?? episodeId,
    title: old?.title ?? episodeId,
    revision: (Number.isInteger(old?.revision) ? old.revision : 0) + 1,
    created_at: old?.created_at ?? nowIso(),
    updated_at: nowIso(),
    generator: { name: "vw build-manifest", notes: "Gerado a partir dos arquivos reais (durações via ffprobe)." },
    settings: s,
    render: old?.render ?? undefined,
    segments,
    timeline: {
      tracks: [
        { ...defaultTracks()[0], ...pickTrack(oldTrack("video_01")), clips: videoClips },
        { ...defaultTracks()[1], ...pickTrack(oldTrack("voice_01")), clips: voice },
        { ...defaultTracks()[2], ...pickTrack(oldTrack("music_01")), clips: music },
        { ...defaultTracks()[3], ...pickTrack(oldTrack("sfx_01")), clips: sfx },
      ],
    },
  };
  let backup = null;
  if (write) {
    backup = backupFile(f.manifest, f.history, "manifest");
    writeJsonAtomic(f.manifest, manifest);
  }
  return { manifest, report, backup: backup ? path.basename(backup) : null, duration: r6(pos) };
}

function pickTrack(t) {
  const o = {};
  for (const k of ["name", "role", "muted", "volume"]) if (t[k] !== undefined) o[k] = t[k];
  return o;
}

/**
 * Registra uma nova versão de um segmento no manifesto (o arquivo antigo é preservado).
 * Atualiza os clipes que usavam a fonte antiga; com ripple, desloca os clipes seguintes da mesma trilha.
 */
export async function replaceSegment(root, seriesId, episodeId, segmentId, newRef, { reason = "", probe, ripple = true, production } = {}) {
  const sDir = seriesDir(root, seriesId);
  const eDir = episodeDir(root, seriesId, episodeId);
  const f = episodeFiles(eDir);
  const m = readJson(f.manifest);
  const ctx = { root, seriesDir: sDir, episodeDir: eDir };
  const r = resolveMediaRef(newRef, ctx);
  if (!r.ok) throw new UserError(`Novo arquivo inválido: ${r.error}`);
  if (!fs.existsSync(r.abs)) throw new UserError(`Novo arquivo não encontrado: ${newRef}`);
  const info = await probe(r.abs);
  if (!info.ok) throw new UserError(`Não foi possível ler ${newRef}: ${info.error}`);
  const newDur = info.duration;

  m.segments = Array.isArray(m.segments) ? m.segments : [];
  let seg = m.segments.find((s) => s.segment_id === segmentId);
  const clips = [];
  for (const t of m.timeline?.tracks ?? []) for (const c of t.clips ?? []) if (c.segment_id === segmentId && t.track_type === "video") clips.push({ t, c });
  if (!seg && !clips.length) throw new UserError(`Segmento "${segmentId}" não existe no manifesto.`);
  if (!seg) {
    seg = { segment_id: segmentId, name: segmentId, version: 1, history: [] };
    m.segments.push(seg);
  }
  const oldRef = seg.current_source ?? clips[0]?.c.source;
  if (oldRef === newRef) throw new UserError("O novo arquivo é o mesmo que o atual. Salve a nova versão com outro nome (ex.: _v002).");

  const backup = backupFile(f.manifest, f.history, "manifest");
  const oldVersion = Number.isInteger(seg.version) ? seg.version : 1;
  seg.history = Array.isArray(seg.history) ? seg.history : [];
  seg.history.push({ version: oldVersion, source: oldRef ?? null, replaced_at: nowIso(), reason });
  seg.version = Math.max(oldVersion + 1, parseSegmentFile(newRef).version);
  seg.current_source = newRef;
  seg.generation_status = "generated";
  seg.review_status = "not_reviewed";
  if (production) seg.production = { ...(seg.production ?? {}), ...production, updated_at: nowIso() };

  let oldFileDur = null;
  if (oldRef) {
    const ro = resolveMediaRef(oldRef, ctx);
    if (ro.ok && fs.existsSync(ro.abs)) {
      const oi = await probe(ro.abs);
      if (oi.ok) oldFileDur = oi.duration;
    }
  }
  const changes = [];
  for (const t of m.timeline?.tracks ?? []) {
    for (const c of t.clips ?? []) {
      if (c.source !== oldRef || (c.segment_id && c.segment_id !== segmentId)) continue;
      const si = c.source_in ?? 0;
      const so = c.source_out ?? (typeof c.duration === "number" ? si + c.duration : oldFileDur ?? newDur);
      const oldLen = so - si;
      const coveredWhole = si < 0.001 && oldFileDur != null && Math.abs(so - oldFileDur) < 0.05;
      let newOut = coveredWhole ? newDur : Math.min(so, newDur);
      if (newOut <= si) newOut = newDur;
      const newIn = newOut <= si ? 0 : si;
      c.source = newRef;
      c.source_in = r6(newIn);
      c.source_out = r6(newOut);
      c.duration = r6(newOut - newIn);
      const delta = r6(c.duration - oldLen);
      changes.push({ track_id: t.track_id, clip_id: c.clip_id, delta });
      if (ripple && Math.abs(delta) > 0.0005) {
        for (const o of t.clips) if (o !== c && o.timeline_start >= c.timeline_start + oldLen - 0.001) o.timeline_start = r6(o.timeline_start + delta);
      }
    }
  }
  m.revision = (Number.isInteger(m.revision) ? m.revision : 0) + 1;
  m.updated_at = nowIso();
  writeJsonAtomic(f.manifest, m);
  const warnings = [];
  if (changes.some((c) => Math.abs(c.delta) > 0.0005)) {
    warnings.push("A duração do segmento mudou. Verifique o alinhamento das trilhas de áudio (voz/efeitos) no editor.");
  }
  return { segment: seg, changes, backup: backup ? path.basename(backup) : null, warnings };
}

/** Próximo nome de versão livre para um segmento: Generated_Clips/scene_003.mp4, scene_003_v002.mp4, … */
export function nextSegmentFile(root, seriesId, episodeId, segmentId, ext = ".mp4") {
  assertSafeId(segmentId, "ID do segmento");
  const dir = path.join(episodeDir(root, seriesId, episodeId), "Generated_Clips");
  const existing = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  let max = 0;
  for (const n of existing) {
    const p = parseSegmentFile(n);
    if (p.segment_id === segmentId) max = Math.max(max, p.version);
  }
  const v = max + 1;
  const name = v === 1 ? `${segmentId}${ext}` : `${segmentId}_v${String(v).padStart(3, "0")}${ext}`;
  return { ref: `Generated_Clips/${name}`, version: v, exists_before: max > 0 };
}

/**
 * Registra um segmento NOVO no manifesto: entra na trilha de vídeo (no fim, depois de outro segmento ou num tempo),
 * com a duração real do arquivo e metadados de produção (método/ferramenta/projeto de origem).
 */
export async function addSegment(root, seriesId, episodeId, segmentId, ref, opts = {}) {
  const { probe, after, at, name, description, characters, environment, production, track = "video_01", ripple = true } = opts;
  assertSafeId(segmentId, "ID do segmento");
  const eDir = episodeDir(root, seriesId, episodeId);
  const f = episodeFiles(eDir);
  const m = readJson(f.manifest);
  const ctx = { root, seriesDir: seriesDir(root, seriesId), episodeDir: eDir };
  m.segments = Array.isArray(m.segments) ? m.segments : [];
  if (m.segments.some((x) => x.segment_id === segmentId)) throw new UserError(`O segmento "${segmentId}" já existe. Para uma nova versão use replace-segment.`);
  const r = resolveMediaRef(ref, ctx);
  if (!r.ok) throw new UserError(`Arquivo inválido: ${r.error}`);
  if (!fs.existsSync(r.abs)) throw new UserError(`Arquivo não encontrado: ${ref}`);
  const kind = mediaTypeOf(r.abs);
  if (!["video", "image"].includes(kind)) throw new UserError("Segmentos precisam ser vídeo ou imagem.");
  const info = await probe(r.abs);
  if (!info.ok) throw new UserError(`Não foi possível ler ${ref}: ${info.error}`);
  const dur = kind === "image" ? 3 : info.duration;
  m.timeline = m.timeline ?? { tracks: [] };
  let t = m.timeline.tracks.find((x) => x.track_id === track);
  if (!t) m.timeline.tracks.unshift((t = { track_id: track, track_type: "video", name: "V1", role: "video", clips: [] }));
  const end = (c) => c.timeline_start + ((c.source_out ?? (c.source_in ?? 0) + (c.duration ?? 0)) - (c.source_in ?? 0));
  let start;
  if (Number.isFinite(at)) start = at;
  else if (after) {
    const prev = t.clips.find((c) => c.segment_id === after || c.clip_id === after);
    if (!prev) throw new UserError(`Segmento/clipe "${after}" não encontrado na trilha ${track}.`);
    start = end(prev);
  } else start = Math.max(0, ...t.clips.map(end));
  start = r6(start);
  if (ripple) for (const c of t.clips) if (c.timeline_start >= start - 0.0005) c.timeline_start = r6(c.timeline_start + dur);
  const backup = backupFile(f.manifest, f.history, "manifest");
  m.segments.push({
    segment_id: segmentId,
    name: name ?? segmentId,
    order: m.segments.length + 1,
    version: parseSegmentFile(ref).version,
    current_source: ref,
    scene_description: description ?? "",
    characters: characters ?? [],
    environment: environment ?? null,
    generation_status: "generated",
    review_status: "not_reviewed",
    notes: "",
    history: [],
    ...(production ? { production: { ...production, created_at: nowIso() } } : {}),
  });
  t.clips.push({ clip_id: segmentId, segment_id: segmentId, name: name ?? segmentId, source: ref, media_type: kind, timeline_start: start, source_in: 0, source_out: r6(dur), duration: r6(dur), volume: 1, muted: false });
  t.clips.sort((a, b) => a.timeline_start - b.timeline_start);
  const pos = new Map(t.clips.filter((c) => c.segment_id).map((c, i) => [c.segment_id, i + 1]));
  for (const sg of m.segments) if (pos.has(sg.segment_id)) sg.order = pos.get(sg.segment_id);
  m.revision = (Number.isInteger(m.revision) ? m.revision : 0) + 1;
  m.updated_at = nowIso();
  writeJsonAtomic(f.manifest, m);
  return { start, duration: r6(dur), backup: backup ? path.basename(backup) : null };
}
