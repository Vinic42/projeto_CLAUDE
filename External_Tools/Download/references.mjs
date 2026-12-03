// Biblioteca de vídeos de referência: entrada por link (yt-dlp) ou arquivo, deduplicação, organização,
// extração de áudio, transcrição, detecção de cenas, frames e relatório.
// Pasta: Shared_Resources/References/<ref_id>/ (fora do git). Índice: Shared_Resources/References/index.json.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ToolError, WS_ROOT, choose, exec, logUsage, pyEnv, runPy, venvPython } from "../Integrations/registry.mjs";
import { probe, run } from "../../Video_Editor/Media_Engine/ffmpeg.mjs";

export const REF_ROOT = path.join(WS_ROOT, "Shared_Resources", "References");
const INDEX = path.join(REF_ROOT, "index.json");

const LIMITS = { max_duration_s: 3 * 3600, warn_size_bytes: 2 * 1024 ** 3 };

export function loadIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch {
    return { index_format_version: 1, items: [] };
  }
}
function saveIndex(ix) {
  fs.mkdirSync(REF_ROOT, { recursive: true });
  fs.writeFileSync(INDEX + ".tmp", JSON.stringify(ix, null, 2), "utf8");
  fs.renameSync(INDEX + ".tmp", INDEX);
}
export function refDir(refId) {
  const item = loadIndex().items.find((i) => i.ref_id === refId);
  if (!item) throw new ToolError(`Referência não encontrada: ${refId} (vw ref list)`);
  return path.join(REF_ROOT, refId);
}
function writeJ(file, data) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(file + ".tmp", file);
}
const readJ = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

function slug(s) {
  return (
    String(s || "video")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "video"
  );
}
function newRefId(title) {
  const ix = loadIndex();
  const n = ix.items.reduce((m, i) => Math.max(m, Number(/^ref_(\d+)/.exec(i.ref_id)?.[1] || 0)), 0) + 1;
  return `ref_${String(n).padStart(3, "0")}_${slug(title)}`;
}
function sha256(file) {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(1 << 20);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest("hex");
}

export function detectPlatform(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new ToolError(`URL inválida: ${url}`);
  }
  if (!/^https?:$/.test(u.protocol)) throw new ToolError(`Só links http(s): ${url}`);
  const h = u.hostname.replace(/^www\.|^m\./, "");
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) return "youtube";
  if (/(^|\.)tiktok\.com$/.test(h)) return "tiktok";
  if (/(^|\.)instagram\.com$/.test(h)) return "instagram";
  if (/(^|\.)vimeo\.com$/.test(h)) return "vimeo";
  if (/(^|\.)(x|twitter)\.com$/.test(h)) return "x";
  if (/(^|\.)facebook\.com$|^fb\.watch$/.test(h)) return "facebook";
  return "outra (tentativa pelo extrator genérico do yt-dlp)";
}

function ytdlp(args, opts = {}) {
  // Nunca usa cookies/login: apenas conteúdo acessível publicamente.
  return exec(venvPython("core"), ["-I", "-X", "utf8", "-m", "yt_dlp", "--no-playlist", "--ignore-config", "--no-cookies-from-browser", ...args], { env: pyEnv(), ...opts });
}

/** Metadados + verificação de permissão (sem baixar). */
export async function inspectUrl(url) {
  const platform = detectPlatform(url);
  const r = await ytdlp(["-J", "--skip-download", url], { timeoutMs: 180000 });
  if (r.code !== 0) {
    const msg = r.err.trim().split(/\r?\n/).filter((l) => /ERROR/.test(l)).join(" ") || r.err.trim().split(/\r?\n/).at(-1);
    return { ok: false, platform, reason: explainYtdlpError(msg), raw_error: msg };
  }
  const j = JSON.parse(r.out);
  const blockers = [];
  const avail = j.availability ?? null;
  if (avail && !["public", "unlisted"].includes(avail)) blockers.push(`conteúdo "${avail}" (exige conta/assinatura): não baixamos conteúdo restrito`);
  if (j.is_live || j.live_status === "is_live" || j.live_status === "is_upcoming") blockers.push("transmissão ao vivo / ainda não disponível");
  if ((j.formats || []).length && (j.formats || []).every((f) => f.has_drm)) blockers.push("protegido por DRM");
  if (j.duration && j.duration > LIMITS.max_duration_s) blockers.push(`duração ${Math.round(j.duration / 60)} min acima do limite de ${LIMITS.max_duration_s / 3600} h (peça confirmação)`);
  const heights = [...new Set((j.formats || []).filter((f) => f.vcodec && f.vcodec !== "none" && f.height).map((f) => f.height))].sort((a, b) => a - b);
  const meta = {
    url,
    webpage_url: j.webpage_url || url,
    platform,
    extractor: j.extractor_key || j.extractor,
    source_id: j.id,
    title: j.title,
    uploader: j.uploader || j.channel || j.creator || null,
    uploader_url: j.uploader_url || j.channel_url || null,
    upload_date: j.upload_date || null,
    duration: j.duration ?? null,
    language: j.language ?? null,
    license: j.license ?? null,
    availability: avail,
    age_limit: j.age_limit ?? null,
    description: (j.description || "").slice(0, 2000),
    tags: (j.tags || []).slice(0, 30),
    view_count: j.view_count ?? null,
    available_heights: heights,
    width: j.width ?? null,
    height: j.height ?? null,
    fps: j.fps ?? null,
    filesize_approx: j.filesize_approx ?? null,
    has_subtitles: Object.keys(j.subtitles || {}),
  };
  return { ok: blockers.length === 0, platform, meta, blockers, reason: blockers.join("; ") || null };
}

function explainYtdlpError(msg = "") {
  if (/private/i.test(msg)) return "vídeo privado — envie o arquivo diretamente se você tiver direito de uso";
  if (/sign in|login|log in|cookies|age/i.test(msg)) return "a plataforma exige login/confirmação de idade — não usamos contas nem cookies; envie o arquivo manualmente";
  if (/unsupported url/i.test(msg)) return "plataforma/URL não suportada pelo yt-dlp";
  if (/drm/i.test(msg)) return "protegido por DRM — não é contornado";
  if (/unavailable|removed|not available|404/i.test(msg)) return "vídeo indisponível ou removido";
  if (/rate|429|too many/i.test(msg)) return "a plataforma limitou as requisições (tente mais tarde)";
  return msg || "falha desconhecida do yt-dlp";
}

function findDuplicate({ extractor, source_id, sha }) {
  return loadIndex().items.find((i) => (extractor && source_id && i.extractor === extractor && i.source_id === source_id) || (sha && i.sha256 === sha)) || null;
}

/** Registra/baixa uma referência. Devolve { ref_id, dir, duplicate }. */
export async function ingest(input, { title, series, maxHeight = 720, section, force = false } = {}) {
  const isUrl = /^[a-z][a-z0-9+.-]+:\/\//i.test(input); // ftp:// etc. são recusados por detectPlatform
  let meta;
  if (isUrl) {
    const pick = await choose("download", { prefer: "yt-dlp" });
    if (pick.chosen?.id !== "yt-dlp") throw new ToolError(`yt-dlp indisponível (${pick.fallback_from?.reason}). Envie o arquivo do vídeo e use: vw ref add <arquivo>`);
    const ins = await inspectUrl(input);
    if (!ins.ok) throw new ToolError(`Não vou baixar ${input}: ${ins.reason}.${ins.meta ? "" : " Se você tiver o arquivo e direito de uso, envie-o: vw ref add <arquivo>"}`);
    meta = ins.meta;
    const dup = findDuplicate({ extractor: meta.extractor, source_id: meta.source_id });
    if (dup && !force) return { ref_id: dup.ref_id, dir: path.join(REF_ROOT, dup.ref_id), duplicate: true };
    if (meta.filesize_approx && meta.filesize_approx > LIMITS.warn_size_bytes && !force) throw new ToolError(`Arquivo estimado em ${(meta.filesize_approx / 1024 ** 3).toFixed(1)} GB. Confirme com o usuário e repita com --force.`);
  } else {
    const abs = path.resolve(input);
    if (!fs.existsSync(abs)) throw new ToolError(`Arquivo não encontrado: ${abs}`);
    const sha = sha256(abs);
    const dup = findDuplicate({ sha });
    if (dup && !force) return { ref_id: dup.ref_id, dir: path.join(REF_ROOT, dup.ref_id), duplicate: true };
    meta = { url: null, platform: "arquivo local", source_file: abs, title: title || path.basename(abs, path.extname(abs)), sha256: sha };
  }
  const refId = newRefId(title || meta.title);
  const dir = path.join(REF_ROOT, refId);
  fs.mkdirSync(path.join(dir, "source"), { recursive: true });
  let original;
  if (isUrl) {
    const fmt = `bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/bv*+ba/b`;
    const args = ["-f", fmt, "--merge-output-format", "mp4", "--no-part", "--restrict-filenames", "--no-mtime", "-o", path.join(dir, "source", "original.%(ext)s"), "--write-subs", "--sub-langs", "pt.*,en.*", "--convert-subs", "srt", "--write-thumbnail", "--convert-thumbnails", "jpg"];
    if (section) args.push("--download-sections", `*${section}`, "--force-keyframes-at-cuts");
    args.push(meta.webpage_url);
    process.stderr.write(`[xt] baixando ${meta.platform}: ${meta.title}\n`);
    const r = await ytdlp(args, { timeoutMs: 3 * 3600e3 });
    const files = fs.readdirSync(path.join(dir, "source"));
    original = files.find((f) => /^original\.(mp4|mkv|webm|mov)$/.test(f));
    if (r.code !== 0 || !original) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ToolError(`Download falhou: ${explainYtdlpError(r.err.split(/\r?\n/).filter((l) => /ERROR/.test(l)).join(" "))}`);
    }
    original = path.join(dir, "source", original);
    meta.sha256 = sha256(original);
    meta.section = section || null;
    logUsage({ tool: "yt-dlp", category: "download", ref_id: refId, bytes: fs.statSync(original).size, cost: 0 });
  } else {
    const ext = path.extname(meta.source_file).toLowerCase() || ".mp4";
    original = path.join(dir, "source", `original${ext}`);
    fs.copyFileSync(meta.source_file, original);
  }
  // Integridade: o arquivo precisa decodificar e ter duração.
  const info = await probe(original);
  if (!info.ok || !info.duration) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new ToolError(`Arquivo inválido/incompleto: ${info.error || "sem duração"}`);
  }
  meta = { ...meta, ref_id: refId, original: path.relative(dir, original).replace(/\\/g, "/"), probed: { duration: info.duration, width: info.video?.width ?? null, height: info.video?.height ?? null, fps: info.video?.fps ?? null, has_audio: !!info.audio }, added_at: new Date().toISOString(), series: series ? [series] : [] };
  writeJ(path.join(dir, "metadata.json"), meta);
  const ix = loadIndex();
  ix.items.push({ ref_id: refId, title: meta.title, url: meta.webpage_url || null, platform: meta.platform, extractor: meta.extractor || null, source_id: meta.source_id || null, sha256: meta.sha256, duration: info.duration, added_at: meta.added_at, series: meta.series, status: { downloaded: true } });
  saveIndex(ix);
  return { ref_id: refId, dir, duplicate: false };
}

function setStatus(refId, patch) {
  const ix = loadIndex();
  const it = ix.items.find((i) => i.ref_id === refId);
  if (it) it.status = { ...(it.status || {}), ...patch };
  saveIndex(ix);
}

async function extractAudio(dir) {
  const meta = readJ(path.join(dir, "metadata.json"));
  const out = path.join(dir, "audio.wav");
  if (fs.existsSync(out)) return out;
  const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", path.join(dir, meta.original), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out], { timeoutMs: 3600e3 });
  if (r.code !== 0) return null; // vídeo sem áudio
  return out;
}

export async function transcribe(refId, { model = "small", language, diarize = "auto", engine } = {}) {
  const dir = refDir(refId);
  const audio = await extractAudio(dir);
  if (!audio) {
    writeJ(path.join(dir, "transcript.json"), { language: null, segments: [], note: "vídeo sem trilha de áudio" });
    return { segments: 0 };
  }
  const pick = await choose("transcription", { prefer: engine || "whisperx" });
  if (!pick.chosen) throw new ToolError("Nenhuma ferramenta de transcrição disponível.");
  const args = [audio, path.join(dir, "transcript.json"), "--model", model, "--engine", pick.chosen.id];
  if (language) args.push("--language", language);
  if (diarize !== "auto") args.push("--diarize", diarize ? "1" : "0");
  const t0 = Date.now();
  const r = await runPy("whisperx", "Transcription/transcribe.py", args);
  logUsage({ tool: pick.chosen.id, category: "transcription", ref_id: refId, audio_seconds: r.duration, wall_seconds: (Date.now() - t0) / 1000, cost: 0 });
  setStatus(refId, { transcribed: true });
  return { ...r, engine: pick.chosen.id, fallback_from: pick.fallback_from };
}

export async function analyzeScenes(refId, { threshold } = {}) {
  const dir = refDir(refId);
  const meta = readJ(path.join(dir, "metadata.json"));
  const pick = await choose("video_analysis", { prefer: "pyscenedetect" });
  if (pick.chosen?.id !== "pyscenedetect") throw new ToolError(`Detecção de cenas indisponível: ${pick.fallback_from?.reason}`);
  const args = [path.join(dir, meta.original), path.join(dir, "scene_analysis.json"), "--frames", path.join(dir, "frames")];
  if (threshold) args.push("--threshold", String(threshold));
  const t0 = Date.now();
  const r = await runPy("core", "Video_Analysis/scenes.py", args);
  logUsage({ tool: "pyscenedetect", category: "video_analysis", ref_id: refId, wall_seconds: (Date.now() - t0) / 1000, cost: 0 });
  setStatus(refId, { scenes: true });
  return r;
}

// ---- Medição objetiva (Video_Analysis/measure.py): câmera, cortes, cor, traço, fala — todos os frames ----

const MEASURE_CACHE = path.join(WS_ROOT, "Video_Editor", "Cache", "measure");
const isRef = (x) => loadIndex().items.some((i) => i.ref_id === x);

/** Alvo → { video, out, transcript, refId }. Aceita ref_id da biblioteca ou caminho de vídeo (ex.: um render nosso). */
function measureTarget(target, out) {
  if (isRef(target)) {
    const dir = refDir(target);
    const meta = readJ(path.join(dir, "metadata.json"));
    return { video: path.join(dir, meta.original), out: out || path.join(dir, "measure"), transcript: path.join(dir, "transcript.json"), refId: target };
  }
  const video = path.resolve(target);
  if (!fs.existsSync(video)) throw new ToolError(`Não é ref_id nem arquivo: ${target} (vw ref list)`);
  const name = path.basename(video).replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_");
  return { video, out: out || path.join(MEASURE_CACHE, name), transcript: null, refId: null };
}

export async function measure(target, { out, width, window, moveThr, sheetSeconds, noSheets, transcript } = {}) {
  const t = measureTarget(target, out);
  const args = ["measure", t.video, t.out];
  if (width) args.push("--width", String(width));
  if (window) args.push("--window", String(window));
  if (moveThr) args.push("--move-thr", String(moveThr));
  if (sheetSeconds) args.push("--sheet-seconds", String(sheetSeconds));
  if (noSheets) args.push("--no-sheets");
  const tr = transcript || t.transcript;
  if (tr && fs.existsSync(tr)) args.push("--transcript", tr);
  const t0 = Date.now();
  const r = await runPy("core", "Video_Analysis/measure.py", args);
  logUsage({ tool: "measure", category: "video_analysis", ref_id: t.refId, wall_seconds: (Date.now() - t0) / 1000, cost: 0 });
  if (t.refId) setStatus(t.refId, { measured: true });
  return r;
}

/** Resolve para measure.json, medindo antes se preciso. */
async function measureJson(target, opts) {
  if (/\.json$/i.test(target) && fs.existsSync(target)) return path.resolve(target);
  const t = measureTarget(target);
  const f = path.join(t.out, "measure.json");
  if (!fs.existsSync(f) || opts.remeasure) await measure(target, { noSheets: true, ...opts, out: t.out });
  return f;
}

/** A (uma ou mais referências, mediana entre elas) × B (ex.: nosso render). */
export async function compare(aList, bList, { out, labelA = "Referencia", labelB = "Nosso", remeasure = false } = {}) {
  const A = [];
  for (const x of aList) A.push(await measureJson(x, { remeasure }));
  const B = [];
  for (const x of bList) B.push(await measureJson(x, { remeasure }));
  const name = (l) => path.basename(path.dirname(l[0])).slice(0, 40);
  const dir = out || path.join(WS_ROOT, "Video_Editor", "Cache", "compare", `${name(B)}__vs__${A.length > 1 ? `${A.length}_refs` : name(A)}`);
  return runPy("core", "Video_Analysis/measure.py", ["compare", "--a", A.join(","), "--b", B.join(","), "--out", dir, "--label-a", labelA, "--label-b", labelB]);
}

/** Notas visuais do Claude (depois de ver as folhas de contato) mescladas na análise de cenas. */
export function noteScene(refId, sceneIdx, fields) {
  const dir = refDir(refId);
  const f = path.join(dir, "scene_analysis.json");
  const sa = readJ(f);
  if (!sa) throw new ToolError("Rode a análise de cenas antes (vw ref analyze/scenes).");
  if (sceneIdx === "summary") sa.visual_summary = fields.description;
  else {
    const sc = sa.scenes.find((s) => s.index === Number(sceneIdx));
    if (!sc) throw new ToolError(`Cena ${sceneIdx} não existe (1..${sa.scenes.length}).`);
    sc.visual = { ...(sc.visual || {}), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null)) };
  }
  writeJ(f, sa);
}

const ts = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
};

/** Correlaciona falas e cenas; escreve timestamps.json e reference_report.md. */
export function buildReport(refId) {
  const dir = refDir(refId);
  const meta = readJ(path.join(dir, "metadata.json"));
  const tr = readJ(path.join(dir, "transcript.json")) || { segments: [] };
  const sa = readJ(path.join(dir, "scene_analysis.json")) || { scenes: [] };
  const dur = meta.probed?.duration || 0;
  const scenes = sa.scenes || [];
  const segs = tr.segments || [];
  // Falas por cena (sobreposição temporal).
  for (const sc of scenes) {
    sc.speech = segs.filter((g) => g.end > sc.start && g.start < sc.end).map((g) => g.id);
    const spoken = segs.reduce((acc, g) => acc + Math.max(0, Math.min(g.end, sc.end) - Math.max(g.start, sc.start)), 0);
    sc.speech_ratio = sc.end > sc.start ? Math.round((spoken / (sc.end - sc.start)) * 100) / 100 : 0;
  }
  // Cortes que caem durante uma fala vs. em pausas.
  const cuts = scenes.slice(1).map((s) => s.start);
  const cutsInPause = cuts.filter((c) => !segs.some((g) => c > g.start + 0.15 && c < g.end - 0.15)).length;
  const lens = scenes.map((s) => s.end - s.start);
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const words = segs.flatMap((g) => g.words || []);
  const speechTime = segs.reduce((a, g) => a + (g.end - g.start), 0);
  const wpm = speechTime > 0 ? Math.round((words.length || segs.map((g) => g.text.split(/\s+/).length).reduce((a, b) => a + b, 0)) / (speechTime / 60)) : 0;
  const speakers = [...new Set(segs.map((g) => g.speaker).filter(Boolean))];
  const timeline = [];
  for (const sc of scenes) timeline.push({ start: sc.start, end: sc.end, kind: "cena", text: `Cena ${sc.index}${sc.camera ? ` · câmera: ${sc.camera}` : ""}${sc.visual?.description ? ` · ${sc.visual.description}` : ""}` });
  for (const g of segs) timeline.push({ start: g.start, end: g.end, kind: "fala", text: `${g.speaker ? g.speaker + ": " : ""}${g.text}` });
  timeline.sort((a, b) => a.start - b.start || (a.kind === "cena" ? -1 : 1));
  const stats = {
    duration: dur,
    scene_count: scenes.length,
    avg_scene_seconds: Math.round(avg * 100) / 100,
    min_scene_seconds: lens.length ? Math.round(Math.min(...lens) * 100) / 100 : null,
    max_scene_seconds: lens.length ? Math.round(Math.max(...lens) * 100) / 100 : null,
    cuts_per_minute: dur ? Math.round((cuts.length / (dur / 60)) * 10) / 10 : 0,
    cuts_in_pauses: cuts.length ? `${cutsInPause}/${cuts.length}` : "—",
    speech_seconds: Math.round(speechTime * 10) / 10,
    speech_coverage: dur ? Math.round((speechTime / dur) * 100) : 0,
    words_per_minute: wpm,
    speakers,
    language: tr.language || meta.language || null,
    pauses_over_700ms: (tr.pauses || []).filter((p) => p.duration >= 0.7).length,
  };
  writeJ(path.join(dir, "timestamps.json"), { ref_id: refId, stats, timeline });
  writeJ(path.join(dir, "scene_analysis.json"), sa);

  const L = [];
  L.push(`# Referência ${refId}: ${meta.title || ""}`, "");
  L.push(`| Campo | Valor |`, `|---|---|`);
  L.push(`| Origem | ${meta.webpage_url ? `[${meta.platform}](${meta.webpage_url})` : meta.platform} |`);
  if (meta.uploader) L.push(`| Autor/canal | ${meta.uploader} |`);
  if (meta.upload_date) L.push(`| Publicado | ${meta.upload_date.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")} |`);
  L.push(`| Licença declarada | ${meta.license || "não informada (tratar como protegida: só inspiração estrutural)"} |`);
  L.push(`| Duração | ${ts(dur)} (${dur.toFixed(1)} s)${meta.section ? ` — só o trecho ${meta.section}` : ""} |`);
  L.push(`| Resolução | ${meta.probed?.width}×${meta.probed?.height} @ ${meta.probed?.fps ?? "?"} fps |`);
  L.push(`| Idioma | ${stats.language || "—"} |`);
  L.push(`| Falantes | ${speakers.length ? speakers.join(", ") : tr.diarization ? "1" : "não identificados (diarização desativada)"} |`);
  L.push(`| Adicionado | ${meta.added_at?.slice(0, 10)} |`, "");
  L.push(`## Ritmo e estrutura`, "");
  L.push(`- ${stats.scene_count} cenas · média ${stats.avg_scene_seconds} s (mín ${stats.min_scene_seconds ?? "—"} s, máx ${stats.max_scene_seconds ?? "—"} s) · ${stats.cuts_per_minute} cortes/min`);
  L.push(`- Fala cobre ${stats.speech_coverage}% do vídeo · ${stats.words_per_minute} palavras/min · ${stats.pauses_over_700ms} pausas ≥ 0,7 s`);
  L.push(`- Cortes em pausas da fala: ${stats.cuts_in_pauses} (alto = edição acompanha a narração; baixo = cortes no meio das frases)`);
  const cams = scenes.reduce((m, s) => ((m[s.camera || "?"] = (m[s.camera || "?"] || 0) + 1), m), {});
  if (scenes.length) L.push(`- Movimento de câmera estimado: ${Object.entries(cams).map(([k, v]) => `${k} ×${v}`).join(", ")}`);
  if (sa.visual_summary) L.push("", sa.visual_summary);
  L.push("", `## Cenas`, "", `| # | Tempo | Duração | Câmera | Movimento | Fala | Descrição visual |`, `|---|---|---|---|---|---|---|`);
  for (const s of scenes) L.push(`| ${s.index} | ${ts(s.start)}–${ts(s.end)} | ${(s.end - s.start).toFixed(1)} s | ${s.camera || "—"} | ${s.motion ?? "—"} | ${Math.round((s.speech_ratio || 0) * 100)}% | ${[s.visual?.description, s.visual?.framing && `enquadramento: ${s.visual.framing}`, s.visual?.onscreen_text && `texto: "${s.visual.onscreen_text}"`, s.visual?.transition && `transição: ${s.visual.transition}`].filter(Boolean).join(" · ") || "_(pendente: ver frames)_"} |`);
  L.push("", `Frames: \`frames/\` (um por cena) · folhas de contato: \`frames/sheet_*.jpg\``, "");
  L.push(`## Linha do tempo (fala × imagem)`, "", `| Tempo | Elemento | Descrição |`, `|---|---|---|`);
  for (const t of timeline) L.push(`| ${ts(t.start)}–${ts(t.end)} | ${t.kind === "cena" ? "Cena" : "Narração"} | ${t.text.replace(/\|/g, "/").slice(0, 220)} |`);
  L.push("", `## Transcrição`, "");
  for (const g of segs) L.push(`- **${ts(g.start)}**${g.speaker ? ` _${g.speaker}_` : ""} ${g.text}`);
  if (!segs.length) L.push("_(sem fala transcrita)_");
  L.push("", `## O que aproveitar (inspiração estrutural, não cópia)`, "");
  L.push(sa.inspiration || "_(preencher após a análise visual: estrutura do roteiro, ritmo, recursos de câmera/edição adaptáveis. Não reutilizar personagens, textos, marcas, músicas ou imagens do original.)_");
  fs.writeFileSync(path.join(dir, "reference_report.md"), L.join("\n") + "\n", "utf8");
  setStatus(refId, { report: true });
  return { stats, report: path.join(dir, "reference_report.md") };
}

/** Liga a referência à série: entrada em Series_References/Reference_Videos/index.json (sem copiar o vídeo). */
export function linkToSeries(refId, seriesId, { purpose = [], notes = "" } = {}) {
  const dir = refDir(refId);
  const meta = readJ(path.join(dir, "metadata.json"));
  const f = path.join(WS_ROOT, "Series", seriesId, "Series_References", "Reference_Videos", "index.json");
  if (!fs.existsSync(path.dirname(f))) throw new ToolError(`Série ${seriesId} sem Series_References/Reference_Videos.`);
  const ix = readJ(f) || { index_format_version: 1, items: [] };
  if (!ix.items.some((i) => i.ref_id === refId)) {
    ix.items.push({ ref_id: refId, file: `@shared/References/${refId}/${meta.original}`, report: `@shared/References/${refId}/reference_report.md`, title: meta.title, purpose, what_to_adapt: notes, what_not_to_copy: "Personagens, textos, marcas, músicas e imagens do original", source: meta.webpage_url || "arquivo local", added_at: new Date().toISOString().slice(0, 10) });
    fs.copyFileSync(f, f + ".bak");
    writeJ(f, ix);
  }
  meta.series = [...new Set([...(meta.series || []), seriesId])];
  writeJ(path.join(dir, "metadata.json"), meta);
  const gix = loadIndex();
  const it = gix.items.find((i) => i.ref_id === refId);
  if (it) it.series = meta.series;
  saveIndex(gix);
}

/** Fluxo completo para um item. */
export async function analyze(input, opts = {}) {
  const log = (m) => process.stderr.write(`[xt] ${m}\n`);
  const { ref_id, dir, duplicate } = await ingest(input, opts);
  if (duplicate) log(`já processado antes: ${ref_id} (use --force para baixar de novo)`);
  const ix = loadIndex().items.find((i) => i.ref_id === ref_id);
  const st = ix?.status || {};
  if (!opts.noTranscribe && (!st.transcribed || opts.redo)) {
    log("transcrevendo…");
    await transcribe(ref_id, opts);
  }
  if (!st.scenes || opts.redo) {
    log("detectando cenas e extraindo frames…");
    await analyzeScenes(ref_id, opts);
  }
  if (opts.series) linkToSeries(ref_id, opts.series, {});
  const rep = buildReport(ref_id);
  return { ref_id, dir, duplicate, ...rep };
}
