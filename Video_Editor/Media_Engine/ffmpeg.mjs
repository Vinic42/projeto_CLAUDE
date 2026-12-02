// Acesso ao FFmpeg/FFprobe: metadados (com cache), miniaturas e waveforms (cache em disco).
// Nada aqui altera arquivos de mídia: tudo é leitura, e os derivados vão para Video_Editor/Cache/.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EDITOR_ROOT, mediaTypeOf } from "../Core/paths.mjs";

let config = { ffmpeg: "ffmpeg", ffprobe: "ffprobe", cacheDir: path.join(EDITOR_ROOT, "Cache") };

export function configureMedia(opts = {}) {
  config = { ...config, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v)) };
  if (!path.isAbsolute(config.cacheDir)) config.cacheDir = path.join(EDITOR_ROOT, config.cacheDir);
}

export const mediaConfig = () => config;

/** Executa um processo e captura stdout/stderr. */
export function run(cmd, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, out, err: e.message });
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out, err: e.code === "ENOENT" ? `${cmd} não encontrado` : e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

let availability = null;
export async function checkFfmpeg() {
  if (availability) return availability;
  const [a, b] = await Promise.all([run(config.ffmpeg, ["-version"], { timeoutMs: 10000 }), run(config.ffprobe, ["-version"], { timeoutMs: 10000 })]);
  availability = {
    ffmpeg: a.code === 0,
    ffprobe: b.code === 0,
    version: a.code === 0 ? (/ffmpeg version (\S+)/.exec(a.out)?.[1] ?? "?") : null,
    error: a.code !== 0 || b.code !== 0 ? "FFmpeg/FFprobe não encontrados no PATH. Metadados, miniaturas e exportação ficam indisponíveis." : null,
  };
  return availability;
}

// Limita processos simultâneos para não travar a máquina.
let active = 0;
const queue = [];
function limited(fn) {
  return new Promise((resolve, reject) => {
    const go = () => {
      active++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--;
          queue.shift()?.();
        });
    };
    if (active < 4) go();
    else queue.push(go);
  });
}

const fpsOf = (s) => {
  const [n, d] = String(s ?? "0/1").split("/").map(Number);
  return d ? Math.round((n / d) * 1000) / 1000 : 0;
};

const probeCache = new Map();

/** Metadados de um arquivo. Nunca lança: devolve {ok:false, error}. */
export async function probe(abs) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    return { ok: false, error: "arquivo não encontrado" };
  }
  const key = `${abs}|${st.size}|${st.mtimeMs}`;
  if (probeCache.has(key)) return probeCache.get(key);
  const p = limited(async () => {
    const r = await run(config.ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", abs], { timeoutMs: 30000 });
    if (r.code !== 0) return { ok: false, error: (r.err || "ffprobe falhou").trim().split("\n").slice(-2).join(" ") };
    let j;
    try {
      j = JSON.parse(r.out);
    } catch {
      return { ok: false, error: "saída do ffprobe ilegível" };
    }
    const kind = mediaTypeOf(abs);
    const vs = (j.streams ?? []).find((s) => s.codec_type === "video" && !(kind !== "image" && s.disposition?.attached_pic));
    const as = (j.streams ?? []).find((s) => s.codec_type === "audio");
    let duration = Number(j.format?.duration);
    if (!Number.isFinite(duration)) {
      duration = Math.max(Number(vs?.duration) || 0, Number(as?.duration) || 0) || null;
    }
    let video = null;
    if (vs) {
      let width = vs.width;
      let height = vs.height;
      const rot = Number(vs.side_data_list?.find((d) => d.rotation != null)?.rotation ?? vs.tags?.rotate ?? 0);
      if (Math.abs(rot) % 180 === 90) [width, height] = [height, width];
      video = { codec: vs.codec_name, width, height, fps: fpsOf(vs.avg_frame_rate) || fpsOf(vs.r_frame_rate), pix_fmt: vs.pix_fmt ?? null, rotation: rot || 0 };
    }
    const audio = as ? { codec: as.codec_name, sample_rate: Number(as.sample_rate) || null, channels: as.channels ?? null, channel_layout: as.channel_layout ?? null } : null;
    return {
      ok: true,
      kind,
      duration: kind === "image" ? null : duration,
      format: j.format?.format_name ?? null,
      format_long: j.format?.format_long_name ?? null,
      bit_rate: Number(j.format?.bit_rate) || null,
      size: st.size,
      video,
      audio,
    };
  });
  probeCache.set(key, p);
  const res = await p;
  if (!res.ok) probeCache.delete(key);
  return res;
}

function cacheFile(abs, kind, ext) {
  const st = fs.statSync(abs);
  const h = crypto.createHash("sha1").update(`${abs}|${st.size}|${st.mtimeMs}|${kind}`).digest("hex").slice(0, 24);
  const dir = path.join(config.cacheDir, kind);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${h}.${ext}`);
}

const inflight = new Map();
async function cached(abs, kind, ext, make) {
  const out = cacheFile(abs, kind, ext);
  if (fs.existsSync(out)) return { ok: true, file: out };
  if (inflight.has(out)) return inflight.get(out);
  const p = limited(async () => {
    const tmp = `${out}.part.${ext}`;
    const r = await make(tmp);
    if (r.code !== 0 || !fs.existsSync(tmp)) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {}
      return { ok: false, error: (r.err || "ffmpeg falhou").trim().split("\n").slice(-2).join(" ") };
    }
    fs.renameSync(tmp, out);
    return { ok: true, file: out };
  }).finally(() => inflight.delete(out));
  inflight.set(out, p);
  return p;
}

/** Faixa de miniaturas (N quadros lado a lado) cobrindo o arquivo inteiro. */
export async function thumbnails(abs, { count = 10, height = 72 } = {}) {
  const info = await probe(abs);
  if (!info.ok || !info.video) return { ok: false, error: info.error ?? "sem vídeo" };
  if (info.kind === "image") {
    return cached(abs, "thumbs", "jpg", (tmp) => run(config.ffmpeg, ["-v", "error", "-y", "-i", abs, "-vf", `scale=-2:${height}`, "-frames:v", "1", tmp]));
  }
  const dur = Math.max(info.duration || 1, 0.1);
  const rate = count / dur;
  return cached(abs, "thumbs", "jpg", (tmp) =>
    run(config.ffmpeg, ["-v", "error", "-y", "-i", abs, "-an", "-vf", `fps=${rate.toFixed(6)},scale=-2:${height},tile=${count}x1`, "-frames:v", "1", "-q:v", "5", tmp], { timeoutMs: 300000 }),
  );
}

/** Imagem da forma de onda do áudio do arquivo inteiro. */
export async function waveform(abs, { width = 1600, height = 64 } = {}) {
  const info = await probe(abs);
  if (!info.ok || !info.audio) return { ok: false, error: info.error ?? "sem áudio" };
  return cached(abs, "waveforms", "png", (tmp) =>
    run(config.ffmpeg, ["-v", "error", "-y", "-i", abs, "-filter_complex", `aformat=channel_layouts=mono,showwavespic=s=${width}x${height}:colors=#9fd3ff:scale=sqrt`, "-frames:v", "1", tmp], { timeoutMs: 300000 }),
  );
}
