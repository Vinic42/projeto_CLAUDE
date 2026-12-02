// Utilitários de teste: workspace temporário isolado (nunca toca o workspace real).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EDITOR_ROOT } from "../Core/paths.mjs";
import { run } from "../Media_Engine/ffmpeg.mjs";

export const REAL_WORKSPACE = path.resolve(EDITOR_ROOT, "..");

export function tempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vw-test-"));
  fs.cpSync(path.join(REAL_WORKSPACE, "Workspace_Configuration"), path.join(dir, "Workspace_Configuration"), { recursive: true });
  fs.mkdirSync(path.join(dir, "Shared_Resources"), { recursive: true });
  fs.mkdirSync(path.join(dir, "Series"), { recursive: true });
  return dir;
}

export async function ffmpegAvailable() {
  return (await run("ffmpeg", ["-version"], { timeoutMs: 10000 })).code === 0;
}

export async function ff(args) {
  const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeoutMs: 120000 });
  if (r.code !== 0) throw new Error(r.err);
}

/** Clipe cujo brilho (luma) = índice do frame × 4 — permite verificar qual frame da origem aparece no render. */
export async function makeRampClip(file, seconds = 2, fps = 30) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ff(["-f", "lavfi", "-i", `color=c=black:s=32x32:r=${fps}:d=${seconds},format=yuv420p,geq=lum='N*4':cb=128:cr=128`, "-f", "lavfi", "-i", `sine=f=440:d=${seconds}`, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file]);
}

export async function makeColorClip(file, color, seconds, { audio = true, w = 32, h = 32 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = ["-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}:r=30:d=${seconds}`];
  if (audio) args.push("-f", "lavfi", "-i", `sine=f=440:d=${seconds}`, "-c:a", "aac", "-shortest");
  await ff([...args, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
}

export async function makeTone(file, seconds) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ff(["-f", "lavfi", "-i", `sine=f=330:d=${seconds}`, file]);
}

export async function frameRGB(file, n) {
  return new Promise((resolve, reject) => {
    import("node:child_process").then(({ spawn }) => {
      const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${n}),scale=1:1:flags=area,format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "pipe:1"]);
      const chunks = [];
      p.stdout.on("data", (d) => chunks.push(d));
      p.on("close", (code) => (code === 0 ? resolve([...Buffer.concat(chunks)].slice(0, 3)) : reject(new Error("ffmpeg falhou"))));
    });
  });
}

export async function lumaOfFrame(file, n) {
  return new Promise((resolve, reject) => {
    import("node:child_process").then(({ spawn }) => {
      const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${n}),scale=1:1:flags=area,format=gray`, "-frames:v", "1", "-f", "rawvideo", "pipe:1"]);
      const chunks = [];
      p.stdout.on("data", (d) => chunks.push(d));
      p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)[0]) : reject(new Error("ffmpeg falhou"))));
    });
  });
}

export async function waitJob(getJob, id, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    const j = getJob(id);
    if (j.status !== "running") return j;
    if (Date.now() - t0 > timeoutMs) throw new Error("render demorou demais");
    await new Promise((r) => setTimeout(r, 200));
  }
}
