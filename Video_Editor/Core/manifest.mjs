// Manifesto de vídeo: versão, migração e validação.
// O manifesto (Project_Data/manifest.json) é escrito pelo lado da PRODUÇÃO (IA/scripts).
// O editor apenas LÊ o manifesto; edições do usuário vão para Project_Data/edit.json.
// A mesma validação de timeline é usada para manifestos e para dados de edição.

import fs from "node:fs";
import { MANIFEST_VERSION } from "./version.mjs";
import { UserError, isSafeId, mediaTypeOf, resolveMediaRef } from "./paths.mjs";

export const TRACK_TYPES = ["video", "audio"];
export const TRACK_ROLES = ["video", "overlay", "voice", "narration", "dialogue", "music", "sfx", "ambience", "other"];
export const GENERATION_STATUS = ["planned", "generating", "generated", "failed", "replaced", "approved"];
export const SEGMENT_REVIEW_STATUS = ["not_reviewed", "in_review", "needs_fix", "approved"];
export const BROWSER_VIDEO_CODECS = ["h264", "vp8", "vp9", "av1"];
export const BROWSER_AUDIO_CODECS = ["aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8"];

/** Metadados de clipe que são preservados como estão (úteis para a IA). */
export const CLIP_EXTRA_FIELDS = ["characters", "environment", "scene_description", "script_ref", "generation_status", "review_status"];

const EPS = 0.001;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const isNum = (x) => typeof x === "number" && Number.isFinite(x);

// Migrações: MIGRATIONS[n] recebe um manifesto na versão n e devolve na versão n+1.
// Elas rodam em memória; o arquivo original só é regravado pelo comando "vw migrate" (com backup).
const MIGRATIONS = {
  // 1: (m) => ({ ...m, manifest_version: 2 }),
};

export function migrateManifest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new UserError("O manifesto não é um objeto JSON.");
  }
  let v = raw.manifest_version;
  if (!Number.isInteger(v) || v < 1) {
    throw new UserError('Campo "manifest_version" ausente ou inválido (deve ser um inteiro, ex.: 1).');
  }
  if (v > MANIFEST_VERSION) {
    throw new UserError(
      `Este manifesto usa a versão de formato ${v}, mas este Video_Editor suporta até a versão ${MANIFEST_VERSION}. Atualize o editor.`,
    );
  }
  const from = v;
  const notes = [];
  let m = structuredClone(raw);
  while (v < MANIFEST_VERSION) {
    const fn = MIGRATIONS[v];
    if (!fn) throw new UserError(`Não existe migração do manifesto v${v} para v${v + 1}.`);
    m = fn(m);
    notes.push(`migrado em memória de v${v} para v${v + 1}`);
    v = m.manifest_version;
  }
  return { manifest: m, migrated: from !== MANIFEST_VERSION, from, notes };
}

function newResult() {
  const R = { errors: [], warnings: [], infos: [] };
  const add = (list) => (code, message, where, extra = {}) => list.push({ code, message, path: where ?? null, ...extra });
  R.err = add(R.errors);
  R.warn = add(R.warnings);
  R.info = add(R.infos);
  return R;
}

function finish(R, data) {
  const { err, warn, info, ...rest } = R;
  return { ok: rest.errors.length === 0, ...rest, ...data };
}

export function normalizeSettings(s, R) {
  const out = {
    resolution: { width: 1920, height: 1080 },
    frame_rate: 30,
    aspect_ratio: null,
    audio_sample_rate: 48000,
    background_color: "#000000",
  };
  if (!s || typeof s !== "object") {
    R.err("settings_missing", 'Bloco "settings" ausente (resolução e frame_rate são obrigatórios).', "settings");
    return out;
  }
  const w = s.resolution?.width;
  const h = s.resolution?.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w > 8192 || h > 8192) {
    R.err("resolution_invalid", "settings.resolution precisa de width e height inteiros entre 1 e 8192.", "settings.resolution");
  } else {
    out.resolution = { width: w, height: h };
    if (w % 2 || h % 2) R.warn("resolution_odd", `Resolução ${w}x${h} tem dimensão ímpar; o render H.264 exige dimensões pares.`, "settings.resolution");
  }
  if (!isNum(s.frame_rate) || s.frame_rate <= 0 || s.frame_rate > 240) {
    R.err("frame_rate_invalid", "settings.frame_rate deve ser um número entre 1 e 240.", "settings.frame_rate");
  } else out.frame_rate = s.frame_rate;
  if (s.aspect_ratio != null) {
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(s.aspect_ratio));
    if (!m) R.warn("aspect_invalid", `aspect_ratio "${s.aspect_ratio}" não está no formato L:A (ex.: 9:16).`, "settings.aspect_ratio");
    else {
      out.aspect_ratio = String(s.aspect_ratio);
      const declared = Number(m[1]) / Number(m[2]);
      const real = out.resolution.width / out.resolution.height;
      if (Math.abs(declared - real) / real > 0.01) {
        R.warn("aspect_mismatch", `aspect_ratio ${s.aspect_ratio} não corresponde à resolução ${out.resolution.width}x${out.resolution.height}.`, "settings.aspect_ratio");
      }
    }
  }
  if (s.audio_sample_rate != null) {
    if (!Number.isInteger(s.audio_sample_rate) || s.audio_sample_rate < 8000) R.warn("sample_rate_invalid", "settings.audio_sample_rate inválido; usando 48000.", "settings.audio_sample_rate");
    else out.audio_sample_rate = s.audio_sample_rate;
  }
  if (s.background_color != null) {
    if (!/^#[0-9a-fA-F]{6}$/.test(s.background_color)) R.warn("bg_invalid", "settings.background_color deve ser #RRGGBB.", "settings.background_color");
    else out.background_color = s.background_color;
  }
  return out;
}

function summarizeProbe(info) {
  if (!info) return null;
  return {
    duration: info.duration,
    format: info.format,
    size: info.size,
    video: info.video,
    audio: info.audio,
  };
}

async function normalizeClip(c, where, track, ctx, opts, R, clipIds, segIds, fps) {
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    R.err("clip_invalid", "Clipe não é um objeto.", where);
    return null;
  }
  const id = c.clip_id;
  if (!isSafeId(id)) R.err("clip_id_invalid", `clip_id inválido ou ausente (${JSON.stringify(id)}).`, `${where}.clip_id`);
  else if (clipIds.has(id)) R.err("clip_id_duplicate", `clip_id duplicado: "${id}".`, `${where}.clip_id`, { clip_id: id });
  clipIds.add(id);
  const cid = isSafeId(id) ? id : null;
  const nc = {
    clip_id: id ?? `sem_id_${clipIds.size}`,
    segment_id: c.segment_id ?? null,
    origin_clip_id: c.origin_clip_id ?? null,
    name: typeof c.name === "string" && c.name ? c.name : String(id ?? "clip"),
    source: c.source,
    media_type: null,
    timeline_start: 0,
    source_in: 0,
    source_out: 0,
    volume: 1,
    muted: !!c.muted,
    notes: typeof c.notes === "string" ? c.notes : "",
    inferred: [],
    media_rel: null,
    missing: false,
    source_duration: null,
    probe: null,
  };
  if (c.base && typeof c.base === "object") nc.base = c.base;
  for (const k of CLIP_EXTRA_FIELDS) if (c[k] !== undefined) nc[k] = c[k];
  const ext = { clip_id: cid };

  // Fonte
  const r = resolveMediaRef(c.source, ctx);
  if (!r.ok) {
    R.err("source_invalid", `Clipe "${nc.clip_id}": ${r.error}.`, `${where}.source`, ext);
    nc.missing = true;
  } else {
    nc.media_rel = r.rel;
    const t = mediaTypeOf(r.abs);
    if (!["video", "audio", "image"].includes(t)) {
      R.err("format_unsupported", `Clipe "${nc.clip_id}": formato de arquivo não suportado (${r.rel}).`, `${where}.source`, ext);
    } else {
      nc.media_type = t;
      if (c.media_type != null && c.media_type !== t) {
        R.warn("media_type_mismatch", `Clipe "${nc.clip_id}": media_type declarado "${c.media_type}" mas a extensão indica "${t}".`, `${where}.media_type`, ext);
      }
      if (track.track_type === "video" && t === "audio") {
        R.err("track_incompatible", `Clipe "${nc.clip_id}": arquivo de áudio em trilha de vídeo.`, `${where}.source`, ext);
      }
      if (track.track_type === "audio" && t === "image") {
        R.err("track_incompatible", `Clipe "${nc.clip_id}": imagem em trilha de áudio.`, `${where}.source`, ext);
      }
    }
    if (!fs.existsSync(r.abs)) {
      R.err("file_missing", `Arquivo não encontrado: "${c.source}" (procurado em ${r.rel}). Clipe "${nc.clip_id}".`, `${where}.source`, ext);
      nc.missing = true;
    } else if (opts.probe && nc.media_type) {
      const info = await opts.probe(r.abs);
      if (!info.ok) {
        R.err("probe_failed", `Não foi possível ler "${c.source}": ${info.error}`, `${where}.source`, ext);
        nc.probe_error = info.error;
      } else {
        nc.probe = summarizeProbe(info);
        nc.source_duration = nc.media_type === "image" ? null : info.duration ?? null;
        if (track.track_type === "video" && nc.media_type === "video" && !info.video) {
          R.err("no_video_stream", `"${c.source}" não contém trilha de vídeo.`, `${where}.source`, ext);
        }
        if (track.track_type === "audio" && !info.audio) {
          R.err("no_audio_stream", `"${c.source}" não contém áudio.`, `${where}.source`, ext);
        }
        if (info.video && nc.media_type === "video" && !BROWSER_VIDEO_CODECS.includes(info.video.codec)) {
          R.warn("codec_preview", `"${c.source}" usa o codec ${info.video.codec}, que o preview do navegador pode não reproduzir (o render funciona). Prefira H.264.`, `${where}.source`, ext);
        }
        if (info.audio && !BROWSER_AUDIO_CODECS.includes(info.audio.codec)) {
          R.warn("codec_preview_audio", `"${c.source}" usa o codec de áudio ${info.audio.codec}, que o preview pode não reproduzir.`, `${where}.source`, ext);
        }
      }
    }
  }

  // Tempo
  if (!isNum(c.timeline_start) || c.timeline_start < 0) {
    R.err("timeline_start_invalid", `Clipe "${nc.clip_id}": timeline_start ausente ou inválido (segundos ≥ 0).`, `${where}.timeline_start`, ext);
  } else nc.timeline_start = r6(c.timeline_start);

  let si = c.source_in;
  if (si === undefined || si === null) si = 0;
  if (!isNum(si) || si < 0) {
    R.err("source_in_invalid", `Clipe "${nc.clip_id}": source_in inválido.`, `${where}.source_in`, ext);
    si = 0;
  }
  let so = c.source_out;
  const dur = c.duration;
  if (dur != null && (!isNum(dur) || dur <= 0)) {
    R.err("duration_invalid", `Clipe "${nc.clip_id}": duration inválida.`, `${where}.duration`, ext);
  }
  if (so === undefined || so === null) {
    if (isNum(dur) && dur > 0) so = si + dur;
    else if (nc.source_duration) {
      so = nc.source_duration;
      nc.inferred.push("source_out");
      R.info("inferred_out", `Clipe "${nc.clip_id}": source_out não declarado; inferido da duração real do arquivo (${so.toFixed(3)} s).`, `${where}.source_out`, ext);
    } else if (nc.media_type === "image") {
      R.err("image_duration", `Clipe "${nc.clip_id}": imagens precisam de "duration" ou "source_out".`, `${where}.duration`, ext);
    } else if (!nc.missing) {
      R.err("source_out_missing", `Clipe "${nc.clip_id}": source_out ausente e a duração do arquivo não pôde ser obtida.`, `${where}.source_out`, ext);
    }
  } else if (!isNum(so)) {
    R.err("source_out_invalid", `Clipe "${nc.clip_id}": source_out inválido.`, `${where}.source_out`, ext);
    so = undefined;
  }
  if (isNum(so)) {
    if (isNum(dur) && Math.abs(so - si - dur) > EPS) {
      R.err("duration_mismatch", `Clipe "${nc.clip_id}": duration (${dur}) diferente de source_out − source_in (${r6(so - si)}).`, `${where}.duration`, ext);
    }
    if (so <= si + EPS) {
      R.err("range_empty", `Clipe "${nc.clip_id}": source_out (${so}) deve ser maior que source_in (${si}).`, `${where}.source_out`, ext);
    }
    const tol = Math.max(0.05, 1 / fps);
    if (nc.source_duration != null && so > nc.source_duration + tol) {
      R.err("out_beyond_file", `Clipe "${nc.clip_id}": source_out (${r6(so)} s) passa do fim do arquivo (${r6(nc.source_duration)} s).`, `${where}.source_out`, ext);
    }
    nc.source_out = r6(so);
  } else nc.source_out = r6(si + 1); // valor provisório só para desenhar; já há erro registrado
  nc.source_in = r6(si);

  if (c.volume != null) {
    if (!isNum(c.volume) || c.volume < 0 || c.volume > 4) R.warn("volume_invalid", `Clipe "${nc.clip_id}": volume deve estar entre 0 e 4.`, `${where}.volume`, ext);
    else nc.volume = c.volume;
  }
  if (nc.segment_id != null && segIds.size > 0 && !segIds.has(nc.segment_id)) {
    R.warn("segment_unknown", `Clipe "${nc.clip_id}" referencia o segmento "${nc.segment_id}", que não existe em "segments".`, `${where}.segment_id`, ext);
  }
  return nc;
}

export const clipEnd = (c) => r6(c.timeline_start + (c.source_out - c.source_in));

/**
 * Valida e normaliza um documento com settings/segments/timeline (manifesto ou edição).
 * @param opts.probe async (abs) => {ok, duration, video, audio, ...}
 * @param opts.kind "manifest" | "edit"
 */
export async function validateTimelineDoc(doc, ctx, opts = {}) {
  const R = newResult();
  const settings = normalizeSettings(doc.settings, R);
  const fps = settings.frame_rate;

  const segments = [];
  const segIds = new Map();
  if (doc.segments !== undefined && !Array.isArray(doc.segments)) {
    R.err("segments_invalid", '"segments" deve ser uma lista.', "segments");
  } else {
    (doc.segments ?? []).forEach((sg, i) => {
      const where = `segments[${i}]`;
      if (!sg || typeof sg !== "object") return R.err("segment_invalid", "Segmento não é um objeto.", where);
      if (!isSafeId(sg.segment_id)) return R.err("segment_id_invalid", `segment_id inválido (${JSON.stringify(sg.segment_id)}).`, `${where}.segment_id`);
      if (segIds.has(sg.segment_id)) return R.err("segment_id_duplicate", `segment_id duplicado: "${sg.segment_id}".`, `${where}.segment_id`);
      if (sg.version != null && !(Number.isInteger(sg.version) && sg.version >= 1)) R.warn("segment_version", `Segmento "${sg.segment_id}": version deve ser inteiro ≥ 1.`, `${where}.version`);
      if (sg.generation_status != null && !GENERATION_STATUS.includes(sg.generation_status)) R.warn("segment_status", `Segmento "${sg.segment_id}": generation_status desconhecido "${sg.generation_status}".`, `${where}.generation_status`);
      if (sg.review_status != null && !SEGMENT_REVIEW_STATUS.includes(sg.review_status)) R.warn("segment_status", `Segmento "${sg.segment_id}": review_status desconhecido "${sg.review_status}".`, `${where}.review_status`);
      segIds.set(sg.segment_id, sg);
      segments.push({ version: 1, ...sg });
    });
  }

  const tl = doc.timeline;
  if (!tl || typeof tl !== "object" || !Array.isArray(tl.tracks)) {
    R.err("timeline_missing", '"timeline.tracks" ausente: é preciso uma lista de trilhas.', "timeline.tracks");
    return finish(R, { settings, segments, timeline: { tracks: [] }, duration: 0 });
  }

  const trackIds = new Set();
  const clipIds = new Set();
  const tracks = [];
  for (let ti = 0; ti < tl.tracks.length; ti++) {
    const t = tl.tracks[ti];
    const where = `timeline.tracks[${ti}]`;
    if (!t || typeof t !== "object") {
      R.err("track_invalid", "Trilha não é um objeto.", where);
      continue;
    }
    let tid = t.track_id;
    if (!isSafeId(tid)) {
      R.err("track_id_invalid", `track_id inválido (${JSON.stringify(tid)}).`, `${where}.track_id`);
      tid = `track_${ti + 1}`;
    } else if (trackIds.has(tid)) {
      R.err("track_id_duplicate", `track_id duplicado: "${tid}".`, `${where}.track_id`);
      tid = `${tid}_${ti + 1}`;
    }
    trackIds.add(tid);
    if (!TRACK_TYPES.includes(t.track_type)) {
      R.err("track_type_invalid", `Trilha "${tid}": track_type deve ser "video" ou "audio".`, `${where}.track_type`);
    }
    const type = TRACK_TYPES.includes(t.track_type) ? t.track_type : "video";
    const nt = {
      track_id: tid,
      track_type: type,
      name: typeof t.name === "string" && t.name ? t.name : tid,
      role: TRACK_ROLES.includes(t.role) ? t.role : type === "video" ? "video" : "other",
      muted: !!t.muted,
      volume: isNum(t.volume) && t.volume >= 0 && t.volume <= 4 ? t.volume : 1,
      clips: [],
    };
    if (t.clips !== undefined && !Array.isArray(t.clips)) {
      R.err("clips_invalid", `Trilha "${tid}": "clips" deve ser uma lista.`, `${where}.clips`);
    }
    const clips = Array.isArray(t.clips) ? t.clips : [];
    for (let ci = 0; ci < clips.length; ci++) {
      const nc = await normalizeClip(clips[ci], `${where}.clips[${ci}]`, nt, ctx, opts, R, clipIds, segIds, fps);
      if (nc) nt.clips.push(nc);
    }
    tracks.push(nt);
  }

  // Sobreposições, espaços e ordem
  let duration = 0;
  const firstVideo = tracks.find((t) => t.track_type === "video");
  for (const t of tracks) {
    const sorted = [...t.clips].sort((a, b) => a.timeline_start - b.timeline_start);
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      duration = Math.max(duration, clipEnd(a));
      const b = sorted[i + 1];
      if (b && b.timeline_start < clipEnd(a) - EPS) {
        R.warn("overlap", `Trilha "${t.track_id}": "${a.clip_id}" e "${b.clip_id}" se sobrepõem por ${r6(clipEnd(a) - b.timeline_start)} s (em ${r6(b.timeline_start)} s).`, null, { clip_id: b.clip_id });
      }
      if (t === firstVideo) {
        const prevEnd = i === 0 ? 0 : clipEnd(sorted[i - 1]);
        if (a.timeline_start > prevEnd + EPS) {
          R.info("gap", `Trilha "${t.track_id}": espaço vazio de ${r6(prevEnd)} s a ${r6(a.timeline_start)} s.`, null, { clip_id: a.clip_id });
        }
      }
    }
    if (t === firstVideo && segIds.size) {
      const orders = sorted.map((c) => segIds.get(c.segment_id)?.order).filter(isNum);
      for (let i = 1; i < orders.length; i++) {
        if (orders[i] < orders[i - 1]) {
          (opts.kind === "edit" ? R.info : R.warn)("order_mismatch", `A ordem dos clipes na trilha "${t.track_id}" difere do campo "order" dos segmentos.`, null);
          break;
        }
      }
    }
  }
  if (tracks.every((t) => t.clips.length === 0)) R.info("timeline_empty", "A timeline ainda não tem clipes.", "timeline.tracks");

  return finish(R, { settings, segments, timeline: { tracks }, duration: r6(duration) });
}

/** Valida um manifesto bruto (objeto já lido do JSON). Nunca lança: erros vão para o resultado. */
export async function validateManifest(raw, ctx, opts = {}) {
  let mig;
  try {
    mig = migrateManifest(raw);
  } catch (e) {
    if (!e.userFacing) throw e;
    return {
      ok: false,
      errors: [{ code: "manifest_version", message: e.message, path: "manifest_version" }],
      warnings: [],
      infos: [],
      settings: null,
      segments: [],
      timeline: { tracks: [] },
      duration: 0,
      meta: null,
    };
  }
  const m = mig.manifest;
  const res = await validateTimelineDoc(m, ctx, { ...opts, kind: "manifest" });
  for (const k of ["project_id", "series_id", "episode_id"]) {
    if (typeof m[k] !== "string" || !m[k]) res.warnings.push({ code: "id_missing", message: `Campo "${k}" ausente no manifesto.`, path: k });
  }
  if (ctx?.seriesId && m.series_id && m.series_id !== ctx.seriesId) {
    res.warnings.push({ code: "series_mismatch", message: `series_id do manifesto ("${m.series_id}") difere da pasta da série ("${ctx.seriesId}").`, path: "series_id" });
  }
  if (ctx?.episodeId && m.episode_id && m.episode_id !== ctx.episodeId) {
    res.warnings.push({ code: "episode_mismatch", message: `episode_id do manifesto ("${m.episode_id}") difere da pasta do episódio ("${ctx.episodeId}").`, path: "episode_id" });
  }
  if (mig.migrated) res.infos.push({ code: "migrated", message: `Manifesto v${mig.from} lido com migração em memória (arquivo não foi alterado).`, path: "manifest_version" });
  res.meta = {
    manifest_version: m.manifest_version,
    original_version: mig.from,
    migrated: mig.migrated,
    revision: Number.isInteger(m.revision) ? m.revision : null,
    project_id: m.project_id ?? null,
    series_id: m.series_id ?? null,
    episode_id: m.episode_id ?? null,
    project_name: m.project_name ?? null,
    episode_name: m.episode_name ?? null,
    title: m.title ?? null,
    created_at: m.created_at ?? null,
    updated_at: m.updated_at ?? null,
    generator: m.generator ?? null,
    render: m.render ?? null,
  };
  res.ok = res.errors.length === 0;
  return res;
}

/** Campos persistidos de um clipe (remove dados derivados como media_rel/probe). */
export function persistClip(c) {
  const out = {
    clip_id: c.clip_id,
    ...(c.segment_id != null ? { segment_id: c.segment_id } : {}),
    ...(c.origin_clip_id != null ? { origin_clip_id: c.origin_clip_id } : {}),
    name: c.name,
    source: c.source,
    ...(c.media_type ? { media_type: c.media_type } : {}),
    timeline_start: r6(c.timeline_start),
    source_in: r6(c.source_in),
    source_out: r6(c.source_out),
    duration: r6(c.source_out - c.source_in),
    volume: isNum(c.volume) ? c.volume : 1,
    muted: !!c.muted,
  };
  if (c.notes) out.notes = c.notes;
  if (Array.isArray(c.inferred) && c.inferred.length) out.inferred = c.inferred;
  for (const k of CLIP_EXTRA_FIELDS) if (c[k] !== undefined) out[k] = c[k];
  if (c.base) out.base = c.base;
  return out;
}

export function persistTracks(tracks) {
  return tracks.map((t) => ({
    track_id: t.track_id,
    track_type: t.track_type,
    name: t.name,
    role: t.role,
    muted: !!t.muted,
    volume: isNum(t.volume) ? t.volume : 1,
    clips: t.clips.map(persistClip),
  }));
}
