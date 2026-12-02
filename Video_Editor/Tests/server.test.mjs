// Testes da API HTTP do editor num workspace temporário: abrir episódio, salvar edição, histórico,
// proteção dos arquivos originais, detecção de manifesto atualizado, streaming com Range e bloqueio de caminhos.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { tempWorkspace, ffmpegAvailable, makeColorClip, makeTone } from "./helpers.mjs";
import { createApp } from "../Application/server.mjs";
import { createSeries, createEpisode, buildManifestFromFiles, replaceSegment } from "../Core/workspace.mjs";
import { episodeDir } from "../Core/paths.mjs";
import { probe } from "../Media_Engine/ffmpeg.mjs";

const hasFF = await ffmpegAvailable();
const opts = { skip: !hasFF && "FFmpeg indisponível" };
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
let root, server, base, ep;

const get = async (p, q) => {
  const r = await fetch(`${base}${p}${q ? `?${new URLSearchParams(q)}` : ""}`);
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.arrayBuffer(), headers: r.headers };
};
const post = async (p, b) => {
  const r = await fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
};

test("subir servidor", opts, async () => {
  root = tempWorkspace();
  createSeries(root, { series_id: "S1", name: "Série 1", settings: { resolution: { width: 64, height: 64 }, frame_rate: 30, aspect_ratio: "1:1" } });
  createEpisode(root, "S1", { title: "Piloto" });
  ep = episodeDir(root, "S1", "Episode_001");
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_001.mp4"), "red", 2);
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_002.mp4"), "blue", 2);
  await makeTone(path.join(ep, "Audio", "Music", "tema.wav"), 4);
  await buildManifestFromFiles(root, "S1", "Episode_001", { probe });
  server = http.createServer(createApp({ root }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test("workspace e episódio carregam com timeline do manifesto", opts, async () => {
  const ws = await get("/api/workspace");
  assert.equal(ws.body.series[0].episodes[0].clips, 3);
  const e = await get("/api/episode", { s: "S1", e: "Episode_001" });
  assert.equal(e.status, 200);
  assert.equal(e.body.source, "manifest");
  assert.equal(e.body.validation.ok, true);
  assert.equal(e.body.timeline.tracks[0].clips.length, 2);
  assert.ok(e.body.timeline.tracks[0].clips[0].media_rel.endsWith("Generated_Clips/scene_001.mp4"));
  assert.ok(e.body.media.some((g) => g.folder === "Generated_Clips"));
  assert.equal((await get("/api/episode", { s: "S1", e: "Nao_Existe" })).status, 404);
});

test("salvar edição não altera manifesto nem mídia; histórico guarda versões", opts, async () => {
  const man = path.join(ep, "Project_Data", "manifest.json");
  const media = path.join(ep, "Generated_Clips", "scene_001.mp4");
  const shaMan = sha(man);
  const shaMedia = sha(media);
  const e = (await get("/api/episode", { s: "S1", e: "Episode_001" })).body;
  const tracks = structuredClone(e.timeline.tracks);
  tracks[0].clips[0].source_out = 1.5; // corte não destrutivo
  let r = await post("/api/episode/save", { s: "S1", e: "Episode_001", tracks, settings: e.settings, markers: { in: 0.5, out: 1 }, base_manifest: e.base_manifest });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.backup, null, "primeiro salvamento não tem anterior");
  tracks[0].clips[0].source_out = 1.2;
  r = await post("/api/episode/save", { s: "S1", e: "Episode_001", tracks, settings: e.settings, base_manifest: e.base_manifest });
  assert.match(r.body.backup, /^edit_\d{8}-\d{6}/);
  assert.equal(sha(man), shaMan, "manifesto intacto");
  assert.equal(sha(media), shaMedia, "mídia intacta");
  const again = (await get("/api/episode", { s: "S1", e: "Episode_001" })).body;
  assert.equal(again.source, "edit");
  assert.equal(again.timeline.tracks[0].clips[0].source_out, 1.2);
  assert.equal(again.edit.manifest_changed, false);
  const hist = (await get("/api/episode/history", { s: "S1", e: "Episode_001" })).body.items;
  assert.ok(hist.some((h) => h.kind === "edit"));
  const item = await get("/api/episode/history/item", { s: "S1", e: "Episode_001", name: hist.find((h) => h.kind === "edit").name });
  assert.equal(item.body.timeline.tracks[0].clips[0].source_out, 1.5, "versão anterior recuperável");
  // estrutura inválida não é salva
  const bad = structuredClone(tracks);
  bad[0].clips[1].clip_id = bad[0].clips[0].clip_id;
  assert.equal((await post("/api/episode/save", { s: "S1", e: "Episode_001", tracks: bad, settings: e.settings })).status, 400);
});

test("manifesto atualizado pela produção é detectado e aplicado mantendo cortes", opts, async () => {
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_002_v002.mp4"), "green", 2);
  await replaceSegment(root, "S1", "Episode_001", "scene_002", "Generated_Clips/scene_002_v002.mp4", { probe, reason: "teste" });
  const e = (await get("/api/episode", { s: "S1", e: "Episode_001" })).body;
  assert.equal(e.edit.manifest_changed, true);
  assert.deepEqual(e.edit.comparison.replaced.map((x) => x.to), ["Generated_Clips/scene_002_v002.mp4"]);
  const m = await post("/api/episode/merge", { s: "S1", e: "Episode_001", tracks: e.timeline.tracks, settings: e.settings });
  assert.equal(m.body.applied.length, 1);
  assert.equal(m.body.timeline.tracks[0].clips[0].source_out, 1.2, "corte do usuário em scene_001 preservado");
  assert.equal(m.body.timeline.tracks[0].clips[1].source, "Generated_Clips/scene_002_v002.mp4");
});

test("mídia com Range, caminhos fora do workspace bloqueados", opts, async () => {
  const rel = "Series/S1/Episodes/Episode_001/Generated_Clips/scene_001.mp4";
  const r = await fetch(`${base}/media?p=${encodeURIComponent(rel)}`, { headers: { Range: "bytes=0-99" } });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 100);
  assert.match(r.headers.get("content-range"), /^bytes 0-99\/\d+$/);
  assert.equal((await fetch(`${base}/media?p=${encodeURIComponent("../../Windows/win.ini")}`)).status, 403);
  assert.equal((await fetch(`${base}/media?p=${encodeURIComponent("C:/Windows/win.ini")}`)).status, 400);
  assert.equal((await get("/api/episode", { s: "..", e: "x" })).status, 400);
  assert.equal((await fetch(`${base}/core/manifest.mjs`)).status, 404, "módulos de servidor não são expostos");
  assert.equal((await fetch(`${base}/core/timelineOps.mjs`)).status, 200);
  const th = await fetch(`${base}/thumbs?p=${encodeURIComponent(rel)}`);
  assert.equal(th.status, 200);
  assert.equal(th.headers.get("content-type"), "image/jpeg");
});

test("revisão via API e criação de série/episódio", opts, async () => {
  const r = await post("/api/episode/review", { s: "S1", e: "Episode_001", issues: [{ id: "ISS-001", timestamp: 1, type: "sync", status: "pending", description: "x" }] });
  assert.equal(r.status, 200);
  assert.equal((await get("/api/episode/review", { s: "S1", e: "Episode_001" })).body.issues.length, 1);
  assert.equal((await post("/api/series", { series_id: "Nova", name: "Nova" })).status, 200);
  assert.equal((await post("/api/series", { series_id: "Nova" })).status, 409);
  const ne = await post("/api/episodes", { series_id: "Nova", title: "Um" });
  assert.equal(ne.body.episode_id, "Episode_001");
  assert.ok(!fs.existsSync(path.join(root, "Series", "S1", "Episodes", "Episode_002")), "série S1 não foi afetada");
});

test("encerrar", opts, async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(root, { recursive: true, force: true });
});
