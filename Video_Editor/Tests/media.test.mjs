// Testes com arquivos de mídia reais (gerados pelo FFmpeg) num workspace temporário isolado:
// validação de manifesto, séries/episódios, build-manifest, replace-segment, edição/merge, render.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { tempWorkspace, ffmpegAvailable, makeColorClip, makeRampClip, makeTone, lumaOfFrame, frameRGB, waitJob } from "./helpers.mjs";
import { createSeries, createEpisode, listWorkspace, buildManifestFromFiles, replaceSegment } from "../Core/workspace.mjs";
import { episodeContext, episodeDir, seriesDir } from "../Core/paths.mjs";
import { validateManifest } from "../Core/manifest.mjs";
import { applyManifestUpdates, compareWithManifest, withBase, migrateEdit } from "../Core/editModel.mjs";
import { saveReview, loadReview, exportReport } from "../Core/review.mjs";
import { readJson, writeJsonAtomic } from "../Core/jsonStore.mjs";
import { probe } from "../Media_Engine/ffmpeg.mjs";
import { buildRenderPlan, startRender, getJob } from "../Media_Engine/render.mjs";

const hasFF = await ffmpegAvailable();
const opts = { skip: !hasFF && "FFmpeg indisponível" };
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

let root, ep, ctx;
const codes = (list) => list.map((m) => m.code);

test("preparar workspace temporário", opts, async () => {
  root = tempWorkspace();
  createSeries(root, { series_id: "S1", name: "Série 1", settings: { resolution: { width: 64, height: 64 }, frame_rate: 30, aspect_ratio: "1:1" } });
  createSeries(root, { series_id: "S2", name: "Série 2" });
  const e = createEpisode(root, "S1", { title: "Piloto" });
  assert.equal(e.episode_id, "Episode_001");
  assert.equal(createEpisode(root, "S1", {}).episode_id, "Episode_002");
  ep = episodeDir(root, "S1", "Episode_001");
  ctx = episodeContext(root, "S1", "Episode_001");
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_001.mp4"), "red", 2);
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_002.mp4"), "blue", 1.5);
  await makeTone(path.join(ep, "Audio", "Voice", "scene_002_fala.wav"), 1);
  await makeTone(path.join(ep, "Audio", "Music", "tema.wav"), 10);
  await makeTone(path.join(ep, "Audio", "SFX", "porta.wav"), 0.5);
});

test("séries são independentes e têm a estrutura de referências", opts, () => {
  for (const s of ["S1", "S2"]) {
    for (const sub of ["Characters", "Voices", "Environments", "Visual_Style", "Reference_Videos", "Reference_Images", "Story_Information", "Continuity_Notes"]) {
      assert.ok(fs.existsSync(path.join(seriesDir(root, s), "Series_References", sub)), `${s}/${sub}`);
    }
  }
  const ws = listWorkspace(root);
  assert.deepEqual(ws.map((s) => [s.series_id, s.episodes.length]), [["S1", 2], ["S2", 0]]);
  assert.equal(readJson(path.join(seriesDir(root, "S1"), "Series_Data", "series.json")).default_settings.resolution.width, 64);
  assert.throws(() => createSeries(root, { series_id: "S1" }), /já existe/);
  assert.throws(() => createSeries(root, { series_id: "../fora" }), /inválido/);
  assert.match(fs.readFileSync(path.join(seriesDir(root, "S2"), "Series_References", "README.md"), "utf8"), /Série 2/);
});

test("manifesto inicial vazio é válido", opts, async () => {
  const v = await validateManifest(readJson(path.join(ep, "Project_Data", "manifest.json")), ctx, { probe });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.ok(codes(v.infos).includes("timeline_empty"));
});

test("build-manifest usa durações reais e alinha áudio ao segmento", opts, async () => {
  const mediaBefore = sha(path.join(ep, "Generated_Clips", "scene_001.mp4"));
  const r = await buildManifestFromFiles(root, "S1", "Episode_001", { probe });
  const m = r.manifest;
  const v1 = m.timeline.tracks.find((t) => t.track_id === "video_01").clips;
  assert.deepEqual(v1.map((c) => [c.clip_id, c.timeline_start]), [["scene_001", 0], ["scene_002", 2]]);
  assert.ok(Math.abs(v1[1].source_out - 1.5) < 0.05);
  const voice = m.timeline.tracks.find((t) => t.track_id === "voice_01").clips;
  assert.equal(voice[0].timeline_start, 2, "voz de scene_002 começa com o segmento");
  assert.ok(r.report.unplaced.includes("Audio/SFX/porta.wav"), "SFX sem segmento não é inventado");
  assert.ok(r.backup, "backup do manifesto anterior");
  assert.equal(sha(path.join(ep, "Generated_Clips", "scene_001.mp4")), mediaBefore, "mídia intacta");
  const v = await validateManifest(m, ctx, { probe });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
});

test("validação detecta erros reais", opts, async () => {
  const good = readJson(path.join(ep, "Project_Data", "manifest.json"));
  const mut = (fn) => {
    const m = structuredClone(good);
    fn(m);
    return validateManifest(m, ctx, { probe });
  };
  const v1 = good.timeline.tracks[0].clips;
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[0].source = "Generated_Clips/nao_existe.mp4"))).errors).includes("file_missing"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[0].source = "../../../../../fora.mp4"))).errors).includes("source_invalid"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[0].duration = 99))).errors).includes("duration_mismatch"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[0].source_out = 30))).errors).includes("out_beyond_file"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[1].clip_id = v1[0].clip_id))).errors).includes("clip_id_duplicate"));
  assert.ok(codes((await mut((m) => (m.manifest_version = 99))).errors).includes("manifest_version"));
  assert.ok(codes((await mut((m) => delete m.manifest_version)).errors).includes("manifest_version"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[1].timeline_start = 1))).warnings).includes("overlap"));
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[1].timeline_start = 5))).infos).includes("gap"));
  assert.ok(codes((await mut((m) => m.timeline.tracks[1].clips.push({ clip_id: "x", source: "Generated_Clips/scene_001.mp4", timeline_start: 0, source_in: 0, source_out: 1 }))).errors).length === 0, "vídeo em trilha de áudio usa o áudio");
  assert.ok(codes((await mut((m) => (m.timeline.tracks[0].clips[0].source = "Audio/Music/tema.wav"))).errors).includes("track_incompatible"));
  // source_out ausente: inferido do arquivo e marcado
  const inf = await mut((m) => {
    delete m.timeline.tracks[0].clips[0].source_out;
    delete m.timeline.tracks[0].clips[0].duration;
  });
  assert.equal(inf.ok, true);
  assert.deepEqual(inf.timeline.tracks[0].clips[0].inferred, ["source_out"]);
  // formato conceitual do usuário (sem segments/ids extras) também é aceito
  const minimal = { manifest_version: 1, project_id: "p", series_id: "S1", episode_id: "Episode_001", settings: { resolution: { width: 64, height: 64 }, frame_rate: 30, aspect_ratio: "1:1" }, timeline: { tracks: [{ track_id: "video_01", track_type: "video", clips: [{ clip_id: "scene_001", source: "Generated_Clips/scene_001.mp4", timeline_start: 0, source_in: 0, source_out: 2, duration: 2 }] }] } };
  assert.equal((await validateManifest(minimal, ctx, { probe })).ok, true);
});

test("replace-segment preserva o arquivo antigo, versiona e faz ripple", opts, async () => {
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_001_v002.mp4"), "green", 3);
  const oldSha = sha(path.join(ep, "Generated_Clips", "scene_001.mp4"));
  const before = readJson(path.join(ep, "Project_Data", "manifest.json"));
  const r = await replaceSegment(root, "S1", "Episode_001", "scene_001", "Generated_Clips/scene_001_v002.mp4", { probe, reason: "teste" });
  assert.equal(r.segment.version, 2);
  assert.equal(r.segment.history[0].source, "Generated_Clips/scene_001.mp4");
  const m = readJson(path.join(ep, "Project_Data", "manifest.json"));
  const v = m.timeline.tracks[0].clips;
  assert.equal(v[0].source, "Generated_Clips/scene_001_v002.mp4");
  assert.ok(Math.abs(v[1].timeline_start - 3) < 0.05, "scene_002 deslocada pelo ripple");
  assert.equal(m.revision, before.revision + 1);
  assert.equal(sha(path.join(ep, "Generated_Clips", "scene_001.mp4")), oldSha, "original preservado");
  await assert.rejects(replaceSegment(root, "S1", "Episode_001", "scene_001", "Generated_Clips/scene_001_v002.mp4", { probe }), /mesmo que o atual/);
  assert.ok(fs.readdirSync(path.join(ep, "Project_Data", "History")).some((n) => n.startsWith("manifest_")));
});

test("edição: detecta substituição no manifesto e aplica mantendo cortes do usuário", opts, async () => {
  const old = await validateManifest(readJson(path.join(ep, "Project_Data", "History", fs.readdirSync(path.join(ep, "Project_Data", "History")).filter((n) => n.startsWith("manifest_")).sort().at(-1))), ctx, { probe });
  const cur = await validateManifest(readJson(path.join(ep, "Project_Data", "manifest.json")), ctx, { probe });
  const edit = withBase(old.timeline.tracks);
  edit[0].clips[1].source_out = 1; // usuário cortou scene_002
  const cmp = compareWithManifest(edit, cur.timeline.tracks);
  assert.deepEqual(cmp.replaced.map((r) => [r.clip_id, r.to]), [["scene_001", "Generated_Clips/scene_001_v002.mp4"]]);
  const { tracks, applied } = applyManifestUpdates(edit, cur.timeline.tracks);
  assert.equal(applied.length, 1);
  assert.equal(tracks[0].clips[0].source, "Generated_Clips/scene_001_v002.mp4");
  assert.ok(Math.abs(tracks[0].clips[0].source_out - 3) < 0.05, "clipe não cortado recebe a nova duração");
  assert.equal(tracks[0].clips[1].source_out, 1, "corte do usuário preservado");
  assert.throws(() => migrateEdit({ edit_format_version: 99 }), /suporta até/);
});

test("revisão: salvar, backup e exportar relatório", opts, () => {
  const issue = { id: "ISS-001", timestamp: 1.5, segment_id: "scene_001", type: "visual_error", status: "pending", description: "teste" };
  saveReview(ep, "S1", "Episode_001", [issue]);
  saveReview(ep, "S1", "Episode_001", [issue, { ...issue, id: "ISS-002", type: "tipo_invalido" }]);
  const r = loadReview(ep, "S1", "Episode_001");
  assert.equal(r.issues.length, 2);
  assert.equal(r.issues[1].type, "other", "tipo desconhecido vira 'other'");
  assert.equal(readJson(path.join(ep, "Review", "review.json.bak")).issues.length, 1);
  assert.throws(() => saveReview(ep, "S1", "Episode_001", [issue, issue]), /duplicado/);
  const f = exportReport(ep, "relatório");
  assert.ok(fs.existsSync(f) && f.includes(`Review${path.sep}Reports`));
});

test("render: frames exatos, áudio presente, arquivo novo e .render.json", opts, async () => {
  const dir = path.join(ep, "Generated_Clips");
  await makeRampClip(path.join(dir, "ramp.mp4"), 2);
  const abs = (f) => path.join(dir, f);
  const settings = { resolution: { width: 32, height: 32 }, frame_rate: 30, audio_sample_rate: 48000, background_color: "#000000" };
  const tracks = [
    {
      track_id: "video_01", track_type: "video", volume: 1, clips: [
        // vermelho 0–1 s; rampa com entrada no frame 31 colocada no frame 40 (1.333 s), por 0.5 s
        { clip_id: "r", source: "Generated_Clips/scene_002.mp4", abs: abs("scene_002.mp4"), media_type: "video", has_audio: true, timeline_start: 0, source_in: 0, source_out: 1, volume: 1 },
        { clip_id: "ramp", source: "Generated_Clips/ramp.mp4", abs: abs("ramp.mp4"), media_type: "video", has_audio: true, timeline_start: 40 / 30, source_in: 31 / 30, source_out: 31 / 30 + 0.5, volume: 1 },
      ],
    },
    { track_id: "music_01", track_type: "audio", volume: 1, clips: [{ clip_id: "m", source: "Audio/Music/tema.wav", abs: path.join(ep, "Audio", "Music", "tema.wav"), media_type: "audio", has_audio: true, timeline_start: 0, source_in: 0, source_out: 2, volume: 0.5 }] },
  ];
  const plan = buildRenderPlan({ tracks, settings });
  assert.equal(plan.duration, 2);
  const out = path.join(ep, "Renders", "teste.mp4");
  const id = await startRender({ plan, outFile: out, sidecar: { ok: true } });
  const job = await waitJob(getJob, id);
  assert.equal(job.status, "done", job.error ?? "");
  assert.ok(fs.existsSync(out) && fs.existsSync(out.replace(/\.mp4$/, ".render.json")));
  assert.ok(!fs.existsSync(out.replace(/\.mp4$/, ".part.mp4")));
  const info = await probe(out);
  assert.ok(Math.abs(info.duration - 2) < 0.05);
  assert.ok(info.audio, "tem áudio");
  const [r0, g0, b0] = await frameRGB(out, 29);
  assert.ok(b0 > 150 && r0 < 80, `frame 29 deve ser azul (scene_002), veio ${[r0, g0, b0]}`);
  const black = await lumaOfFrame(out, 35);
  assert.ok(black < 20, "frame 35 = espaço vazio (preto)");
  // A rampa tem Y = frame × 4 (faixa limitada); "gray" converte para faixa cheia: gray = (Y − 16) × 255/219.
  // Frame 40 da saída deve mostrar o frame 31 da rampa; frame 50 → frame 41 (sem erro de ±1 frame).
  const toFrame = (gray) => Math.round((gray * 219 / 255 + 16) / 4);
  assert.equal(toFrame(await lumaOfFrame(out, 40)), 31, "frame 40 da saída = frame 31 da origem");
  assert.equal(toFrame(await lumaOfFrame(out, 50)), 41, "frame 50 da saída = frame 41 da origem");
  assert.equal(toFrame(await lumaOfFrame(out, 54)), 45, "último frame do clipe = frame 45 da origem");
  assert.ok((await lumaOfFrame(out, 55)) < 20, "depois do clipe volta ao fundo preto");
});

test("limpar workspace temporário", opts, () => {
  fs.rmSync(root, { recursive: true, force: true });
});
