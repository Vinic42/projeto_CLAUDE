// Exportação/renderização da timeline com FFmpeg.
// O resultado é sempre um ARQUIVO NOVO em Renders/ (nunca sobrescreve) + um .render.json com a timeline usada.
// Gravação em "<nome>.part.mp4" e renomeação só no sucesso: um render interrompido não deixa arquivo final quebrado.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { checkFfmpeg, mediaConfig } from "./ffmpeg.mjs";

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const n = (x) => r6(x).toString();

/**
 * Monta argumentos e filtergraph.
 * @param tracks trilhas normalizadas; cada clipe com `abs` (caminho absoluto) e `has_audio`.
 * @param range {start, end} opcional (tempo da timeline)
 */
export function buildRenderPlan({ tracks, settings, range }) {
  const W = settings.resolution.width + (settings.resolution.width % 2);
  const H = settings.resolution.height + (settings.resolution.height % 2);
  const FPS = settings.frame_rate;
  const SR = settings.audio_sample_rate ?? 48000;
  // Timebase de 1 frame (23.976/29.97/59.94 viram 1001/24000, 1001/30000, 1001/60000).
  const TB = Number.isInteger(FPS) ? `1/${FPS}` : `1001/${Math.round(FPS * 1001)}`;
  const bg = (settings.background_color ?? "#000000").replace("#", "0x");
  let total = 0;
  for (const t of tracks) for (const c of t.clips) total = Math.max(total, c.timeline_start + (c.source_out - c.source_in));
  const A = range?.start ?? 0;
  const B = Math.min(range?.end ?? total, total);
  const D = r6(B - A);
  if (!(D > 0)) throw new Error("Nada para renderizar: a timeline (ou o intervalo) está vazia.");

  const inputs = [["-f", "lavfi", "-i", `color=c=${bg}:s=${W}x${H}:r=${Number.isInteger(FPS) ? FPS : TB.split("/").reverse().join("/")}:d=${n(D)}`], ["-f", "lavfi", "-t", n(D), "-i", `anullsrc=r=${SR}:cl=stereo`]];
  const filters = [];
  const audioLabels = ["[1:a]"];
  let last = "[0:v]";
  let k = 0;

  const clipWindow = (c) => {
    const s = c.timeline_start;
    const e = s + (c.source_out - c.source_in);
    const s2 = Math.max(s, A);
    const e2 = Math.min(e, B);
    if (e2 - s2 < 1e-4) return null;
    return { start: r6(s2 - A), srcIn: r6(c.source_in + (s2 - s)), dur: r6(e2 - s2) };
  };

  const order = [...tracks.filter((t) => t.track_type === "video"), ...tracks.filter((t) => t.track_type === "audio")];
  for (const t of order) {
    for (const c of [...t.clips].sort((a, b) => a.timeline_start - b.timeline_start)) {
      const w = clipWindow(c);
      if (!w) continue;
      const idx = inputs.length;
      if (c.media_type === "image") inputs.push(["-loop", "1", "-framerate", String(FPS), "-t", n(w.dur), "-i", c.abs]);
      else inputs.push(["-ss", n(w.srcIn), "-t", n(w.dur), "-i", c.abs]);
      if (t.track_type === "video") {
        const lbl = `[v${k}]`;
        // Deslocamento em número inteiro de frames (timebase = 1 frame) para não errar por arredondamento.
        const startFrame = Math.round(w.start * FPS);
        filters.push(
          `[${idx}:v]setpts=PTS-STARTPTS,fps=${FPS},settb=${TB},setpts=PTS+${startFrame},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black@0,format=yuva420p${lbl}`,
        );
        const out = `[o${k}]`;
        const s0 = n(startFrame / FPS - 0.0005);
        const e0 = n(Math.round((w.start + w.dur) * FPS) / FPS - 0.0005);
        filters.push(`${last}${lbl}overlay=x=0:y=0:eof_action=pass:enable='between(t,${s0},${e0})'${out}`);
        last = out;
      }
      const vol = (c.volume ?? 1) * (t.volume ?? 1);
      const wantsAudio = c.has_audio && !c.muted && !t.muted && vol > 0;
      if (wantsAudio) {
        const al = `[a${k}]`;
        filters.push(
          `[${idx}:a]asetpts=PTS-STARTPTS,aresample=${SR},aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${n(vol)},adelay=${Math.round(w.start * 1000)}:all=1${al}`,
        );
        audioLabels.push(al);
      }
      k++;
    }
  }
  filters.push(`${last}format=yuv420p[vout]`);
  filters.push(`${audioLabels.join("")}amix=inputs=${audioLabels.length}:normalize=0:dropout_transition=0:duration=first,atrim=0:${n(D)}[aout]`);

  const args = ["-hide_banner", "-y", "-nostats", "-progress", "pipe:1", ...inputs.flat()];
  return { args, filter: filters.join(";\n"), duration: D, width: W, height: H, fps: FPS, clipCount: k };
}

const jobs = new Map();

export function getJob(id) {
  const j = jobs.get(id);
  if (!j) return null;
  const { child, ...pub } = j;
  return pub;
}

export function cancelJob(id) {
  const j = jobs.get(id);
  if (j?.child && j.status === "running") {
    j.canceled = true;
    j.child.kill();
    return true;
  }
  return false;
}

/** Inicia um render em segundo plano. Retorna o id do job. */
export async function startRender({ plan, outFile, sidecar, onDone }) {
  const av = await checkFfmpeg();
  if (!av.ffmpeg) throw new Error(av.error);
  const cfg = mediaConfig();
  const id = crypto.randomUUID().slice(0, 8);
  const dir = path.join(cfg.cacheDir, "render");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const filterFile = path.join(dir, `${id}.filtergraph.txt`);
  fs.writeFileSync(filterFile, plan.filter, "utf8");
  const part = outFile.replace(/\.mp4$/i, "") + ".part.mp4";
  const major = parseInt(av.version ?? "0", 10);
  const filterArg = Number.isFinite(major) && major >= 7 ? ["-/filter_complex", filterFile] : ["-filter_complex_script", filterFile];
  const args = [
    ...plan.args,
    ...filterArg,
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(plan.fps),
    "-c:a", "aac", "-b:a", "192k",
    "-t", n(plan.duration), "-movflags", "+faststart",
    part,
  ];
  const job = { id, status: "running", progress: 0, output: outFile, error: null, log: "", started_at: new Date().toISOString(), finished_at: null, duration: plan.duration };
  jobs.set(id, job);
  const child = spawn(cfg.ffmpeg, args, { windowsHide: true });
  job.child = child;
  child.stdout.on("data", (d) => {
    const m = /out_time_(?:us|ms)=(\d+)/g;
    let x;
    const s = String(d);
    while ((x = m.exec(s))) job.progress = Math.min(0.999, Number(x[1]) / 1e6 / plan.duration);
  });
  child.stderr.on("data", (d) => {
    job.log = (job.log + d).slice(-4000);
  });
  const done = (ok, err) => {
    job.finished_at = new Date().toISOString();
    delete job.child;
    try {
      fs.rmSync(filterFile, { force: true });
    } catch {}
    if (ok) {
      fs.renameSync(part, outFile);
      if (sidecar) fs.writeFileSync(outFile.replace(/\.mp4$/i, "") + ".render.json", JSON.stringify(sidecar, null, 2), "utf8");
      job.status = "done";
      job.progress = 1;
    } else {
      try {
        fs.rmSync(part, { force: true });
      } catch {}
      job.status = job.canceled ? "canceled" : "error";
      job.error = job.canceled ? "Cancelado pelo usuário." : err || job.log.trim().split("\n").slice(-3).join(" ");
    }
    if (onDone) Promise.resolve().then(() => onDone(getJob(id))).catch((e) => console.error("onDone", e));
  };
  child.on("error", (e) => done(false, e.message));
  child.on("close", (code) => done(code === 0 && fs.existsSync(part)));
  return id;
}
