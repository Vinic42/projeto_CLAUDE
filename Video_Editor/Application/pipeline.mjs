// Pipeline de produção compartilhado pela CLI (operada pelo Claude) e pelo servidor do editor:
// localizar momentos, extrair frames sem renderizar, prévias de trecho, publicação de preview e RENDER FINAL
// (bloqueado até a aprovação explícita do usuário).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UserError, mediaTypeOf, resolveMediaRef, EDITOR_ROOT } from "../Core/paths.mjs";
import { timestamp, uniquePath } from "../Core/jsonStore.mjs";
import { persistTracks } from "../Core/manifest.mjs";
import { activeClipsAt, clipEnd } from "../Core/timelineOps.mjs";
import { loadAssembly } from "../Core/assembly.mjs";
import { readEpisodeMeta, beginFinalRender, finishFinalRender, assertFinalRenderAllowed, publishPreview } from "../Core/episodeState.mjs";
import { EDITOR_VERSION } from "../Core/version.mjs";
import { probe, run, mediaConfig } from "../Media_Engine/ffmpeg.mjs";
import { buildRenderPlan, startRender, getJob } from "../Media_Engine/render.mjs";

const r3 = (x) => Math.round(x * 1000) / 1000;

/** Tudo que está acontecendo no instante t: clipes, segmentos, arquivos e o tempo dentro de cada arquivo. */
export function locateIn(a, t) {
  const segs = new Map(a.segments.map((s) => [s.segment_id, s]));
  const active = activeClipsAt({ tracks: a.tracks }, t).map(({ track, clip, ti }) => ({
    track_id: track.track_id,
    track_type: track.track_type,
    role: track.role,
    layer: ti,
    clip_id: clip.clip_id,
    segment_id: clip.segment_id ?? null,
    segment_version: clip.segment_id ? segs.get(clip.segment_id)?.version ?? 1 : null,
    production: clip.segment_id ? segs.get(clip.segment_id)?.production ?? null : null,
    source: clip.source,
    source_time: r3(clip.source_in + (t - clip.timeline_start)),
    clip_start: clip.timeline_start,
    clip_end: clipEnd(clip),
    offset_in_clip: r3(t - clip.timeline_start),
    volume: clip.volume,
    muted: clip.muted || track.muted,
  }));
  const v1 = a.tracks.find((x) => x.track_type === "video");
  const sorted = v1 ? [...v1.clips].sort((x, y) => x.timeline_start - y.timeline_start) : [];
  const prev = [...sorted].reverse().find((c) => clipEnd(c) <= t + 1e-4) ?? null;
  const next = sorted.find((c) => c.timeline_start > t + 1e-4) ?? null;
  return { t, active, previous_clip: prev && { clip_id: prev.clip_id, end: clipEnd(prev) }, next_clip: next && { clip_id: next.clip_id, start: next.timeline_start } };
}

/** Extrai o frame que aparece no instante t direto do arquivo de origem (sem renderizar o episódio). */
export async function extractFrame(a, t, { out } = {}) {
  const loc = locateIn(a, t);
  const vis = loc.active.filter((c) => c.track_type === "video").sort((x, y) => y.layer - x.layer)[0];
  if (!vis) return { ok: false, reason: "Não há vídeo neste instante (espaço vazio).", loc };
  const r = resolveMediaRef(vis.source, a.ctx);
  if (!r.ok || !fs.existsSync(r.abs)) return { ok: false, reason: `Arquivo ausente: ${vis.source}`, loc };
  const dir = path.join(mediaConfig().cacheDir, "frames");
  fs.mkdirSync(dir, { recursive: true });
  const file = out ?? path.join(dir, `${a.seriesId}_${a.episodeId}_${String(t.toFixed(3)).replace(".", "_")}.png`);
  const args = mediaTypeOf(r.abs) === "image" ? ["-v", "error", "-y", "-i", r.abs, "-frames:v", "1", file] : ["-v", "error", "-y", "-ss", String(vis.source_time + 0.001), "-i", r.abs, "-frames:v", "1", file];
  const res = await run(mediaConfig().ffmpeg, args, { timeoutMs: 60000 });
  if (res.code !== 0) return { ok: false, reason: res.err.trim(), loc };
  return { ok: true, file, clip: vis, loc, note: loc.active.filter((c) => c.track_type === "video").length > 1 ? "Há trilhas de vídeo sobrepostas: o frame mostra só a camada de cima." : null };
}

async function resolveTracks(a) {
  const out = [];
  for (const t of a.tracks) {
    const nt = { ...t, clips: [] };
    for (const c of t.clips) {
      const r = resolveMediaRef(c.source, a.ctx);
      if (!r.ok || !fs.existsSync(r.abs)) throw new UserError(`Arquivo ausente para o render: ${c.source}`);
      const info = await probe(r.abs);
      if (!info.ok) throw new UserError(`Não foi possível ler ${c.source}: ${info.error}`);
      nt.clips.push({ ...c, abs: r.abs, media_type: mediaTypeOf(r.abs), has_audio: !!info.audio });
    }
    out.push(nt);
  }
  return out;
}

const RENDER_ERRORS = ["file_missing", "probe_failed", "source_invalid", "out_beyond_file", "range_empty", "format_unsupported", "track_incompatible", "no_video_stream", "no_audio_stream"];

/**
 * Prévia técnica de um TRECHO (para inspeção). Nunca o episódio inteiro: trechos que cobrem ≥ 90% são recusados.
 * Saída em Review/Previews/ (não é entrega).
 */
export async function renderInspection(root, s, e, { from, to, wait = false } = {}) {
  const a = await loadAssembly(root, s, e, { probe });
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw new UserError("Informe o trecho: --from <s> --to <s>.");
  const end = Math.min(to, a.duration);
  if (end - from >= 0.9 * a.duration) {
    throw new UserError(`Prévia recusada: o trecho (${r3(end - from)} s) cobre quase todo o episódio (${a.duration} s). Use o player de revisão; o episódio inteiro só é renderizado no render final, após aprovação.`);
  }
  if (a.validation.errors.some((x) => RENDER_ERRORS.includes(x.code))) throw new UserError(`A montagem tem erros: ${a.validation.errors[0].message}`);
  const plan = buildRenderPlan({ tracks: await resolveTracks(a), settings: a.settings, range: { start: from, end } });
  const dir = path.join(a.ctx.episodeDir, "Review", "Previews");
  const outFile = uniquePath(path.join(dir, `${e}_PREVIEW_${r3(from)}-${r3(end)}s_${timestamp()}.mp4`.replace(/\.(?=\d)/g, "_")));
  const id = await startRender({ plan, outFile, sidecar: { kind: "inspection_preview", not_final: true, range: { from, to: end }, fingerprint: a.fingerprint, rendered_at: new Date().toISOString() } });
  if (!wait) return { job_id: id, output: outFile };
  const job = await waitFor(id);
  if (job.status !== "done") throw new UserError(`Prévia falhou: ${job.error}`);
  return { job_id: id, output: outFile };
}

export async function waitFor(id) {
  for (;;) {
    const j = getJob(id);
    if (!j || j.status !== "running") return j;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Confere se o arquivo final pode ser lido do começo ao fim e bate com o que foi planejado. */
export async function verifyRender(file, plan, { expectAudio }) {
  const problems = [];
  const info = await probe(file);
  if (!info.ok) return { ok: false, problems: [`ffprobe: ${info.error}`] };
  if (!info.video) problems.push("sem trilha de vídeo");
  if (info.video && (info.video.width !== plan.width || info.video.height !== plan.height)) problems.push(`resolução ${info.video.width}x${info.video.height} ≠ ${plan.width}x${plan.height}`);
  if (Math.abs((info.duration ?? 0) - plan.duration) > 1 / plan.fps + 0.05) problems.push(`duração ${info.duration} s ≠ ${plan.duration} s`);
  if (expectAudio && !info.audio) problems.push("sem trilha de áudio");
  const dec = await run(mediaConfig().ffmpeg, ["-v", "error", "-i", file, "-f", "null", "-"], { timeoutMs: 30 * 60 * 1000 });
  if (dec.code !== 0 || dec.err.trim()) problems.push(`decodificação completa falhou: ${(dec.err || "").trim().split("\n").slice(0, 2).join(" ")}`);
  const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  return { ok: problems.length === 0, problems, info: { duration: info.duration, video: info.video, audio: info.audio, size: info.size, sha256: sha } };
}

/**
 * RENDER FINAL. Só roda com o episódio em "Aprovado" e com a montagem idêntica (fingerprint) à aprovada.
 * Renderiza, verifica integridade, grava em Renders/Final/ e marca o episódio como Finalizado.
 * @param onProgress opcional: recebe o job em andamento
 */
export async function renderFinal(root, s, e, { wait = true } = {}) {
  const a = await loadAssembly(root, s, e, { probe });
  assertFinalRenderAllowed(readEpisodeMeta(root, s, e), a.fingerprint);
  if (a.validation.errors.length) throw new UserError(`Render final bloqueado: a montagem tem erros (${a.validation.errors[0].message}).`);
  const tracks = await resolveTracks(a);
  const plan = buildRenderPlan({ tracks, settings: a.settings });
  const expectAudio = tracks.some((t) => t.clips.some((c) => c.has_audio && !c.muted && !t.muted));
  beginFinalRender(root, s, e, a.fingerprint);
  const outFile = uniquePath(path.join(a.ctx.episodeDir, "Renders", "Final", `${e}_FINAL_${timestamp()}.mp4`));
  const sidecar = { kind: "final", editor_version: EDITOR_VERSION, rendered_at: new Date().toISOString(), series_id: s, episode_id: e, fingerprint: a.fingerprint, source: a.source, settings: a.settings, duration: plan.duration, timeline: { tracks: persistTracks(a.tracks) } };
  const done = new Promise((resolve) => {
    startRender({
      plan,
      outFile,
      sidecar,
      onDone: async (job) => {
        try {
          if (job.status !== "done") {
            finishFinalRender(root, s, e, { ok: false, error: job.error });
            return resolve({ ok: false, error: job.error, job });
          }
          const ver = await verifyRender(outFile, plan, { expectAudio });
          if (!ver.ok) {
            // O arquivo não é apagado: fica para diagnóstico, mas o episódio NÃO é finalizado.
            finishFinalRender(root, s, e, { ok: false, error: `verificação falhou: ${ver.problems.join("; ")}` });
            return resolve({ ok: false, error: ver.problems.join("; "), file: outFile, job });
          }
          const rel = path.relative(root, outFile).split(path.sep).join("/");
          finishFinalRender(root, s, e, { ok: true, record: { file: rel, rendered_at: new Date().toISOString(), fingerprint: a.fingerprint, ...ver.info } });
          resolve({ ok: true, file: outFile, rel, verify: ver, job });
        } catch (err) {
          try {
            finishFinalRender(root, s, e, { ok: false, error: err.message });
          } catch {}
          resolve({ ok: false, error: err.message, job });
        }
      },
    }).then((id) => !wait && resolve({ started: true, job_id: id, output: outFile }), (err) => {
      finishFinalRender(root, s, e, { ok: false, error: err.message });
      resolve({ ok: false, error: err.message });
    });
  });
  return done;
}

/** Publica a montagem atual como nova rodada de preview (sem renderizar). */
export async function publish(root, s, e, { note } = {}) {
  const a = await loadAssembly(root, s, e, { probe });
  if (a.validation.errors.length) {
    throw new UserError(`Preview não publicado: a montagem tem ${a.validation.errors.length} erro(s). Primeiro: ${a.validation.errors[0].message}`);
  }
  const meta = publishPreview(root, s, e, { fingerprint: a.fingerprint, note });
  return { meta, assembly: a };
}

export const SERVER_SCRIPT = path.join(EDITOR_ROOT, "Application", "server.mjs");
