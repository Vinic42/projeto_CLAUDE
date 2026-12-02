// Testes das funções puras: operações de timeline, relatório de revisão, caminhos.
import test from "node:test";
import assert from "node:assert/strict";
import * as ops from "../Core/timelineOps.mjs";
import { buildReviewReport, formatTimestamp, parseTimestamp, formatTimecode } from "../Core/reviewReport.mjs";
import { resolveMediaRef, isSafeId } from "../Core/paths.mjs";
import { EDITOR_VERSION } from "../Core/version.mjs";
import fs from "node:fs";
import path from "node:path";

const clip = (id, start, inn, out, extra = {}) => ({ clip_id: id, name: id, source: `Generated_Clips/${id}.mp4`, media_type: "video", timeline_start: start, source_in: inn, source_out: out, source_duration: 10, volume: 1, muted: false, ...extra });
const tl = () => ({
  tracks: [
    { track_id: "video_01", track_type: "video", name: "V1", role: "video", clips: [clip("a", 0, 0, 4), clip("b", 4, 0, 5), clip("c", 9, 1, 3)] },
    { track_id: "voice_01", track_type: "audio", name: "Voz", role: "voice", clips: [clip("v", 1, 0, 3, { media_type: "audio" })] },
  ],
});
const starts = (t, i = 0) => t.tracks[i].clips.map((c) => `${c.clip_id}@${c.timeline_start}[${c.source_in}-${c.source_out}]`).join(" ");

test("versão do package.json = versão do editor", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"));
  assert.equal(pkg.version, EDITOR_VERSION);
});

test("split divide o clipe e não altera a entrada", () => {
  const t0 = tl();
  const { timeline, newId } = ops.splitClip(t0, "b", 6);
  assert.equal(starts(timeline), "a@0[0-4] b@4[0-2] b_part2@6[2-5] c@9[1-3]");
  assert.equal(timeline.tracks[0].clips[2].origin_clip_id, "b");
  assert.equal(newId, "b_part2");
  assert.equal(starts(t0), "a@0[0-4] b@4[0-5] c@9[1-3]", "entrada intacta");
  assert.throws(() => ops.splitClip(t0, "b", 4), /dentro do clipe/);
});

test("move sem sobreposição; sobreposição é recusada", () => {
  const { timeline } = ops.moveClip(tl(), "c", 12);
  assert.equal(starts(timeline), "a@0[0-4] b@4[0-5] c@12[1-3]");
  assert.throws(() => ops.moveClip(tl(), "c", 8), /Sobreposição/);
  assert.throws(() => ops.moveClip(tl(), "c", 0, "voice_01"), /mesmo tipo/);
});

test("trim respeita limites do arquivo e dos vizinhos", () => {
  // borda final de "a" não pode passar do início de "b" (4)
  assert.deepEqual(ops.trimBounds(tl(), "a", "end", 30), { min: 0.033333, max: 4 });
  const { timeline } = ops.trimClip(tl(), "c", "start", 8.5, 30); // c pode recuar 1 s (source_in=1), mas b termina em 9
  assert.equal(starts(timeline).split(" ")[2], "c@9[1-3]");
  const r2 = ops.trimClip(tl(), "c", "start", 9.5, 30);
  assert.equal(starts(r2.timeline).split(" ")[2], "c@9.5[1.5-3]");
  const r3 = ops.trimClip(tl(), "c", "end", 50, 30); // source_duration = 10
  assert.equal(starts(r3.timeline).split(" ")[2], "c@9[1-10]");
});

test("delete com e sem ripple; removeRange em todas as trilhas", () => {
  assert.equal(starts(ops.deleteClip(tl(), "b").timeline), "a@0[0-4] c@9[1-3]");
  assert.equal(starts(ops.deleteClip(tl(), "b", { ripple: true }).timeline), "a@0[0-4] c@4[1-3]");
  const { timeline } = ops.removeRange(tl(), 2, 5);
  assert.equal(starts(timeline), "a@0[0-2] b@2[1-5] c@6[1-3]");
  assert.equal(starts(timeline, 1), "v@1[0-1]", "voz cortada em 2 s");
  const r = ops.removeRange(tl(), 1.5, 2.5);
  assert.equal(starts(r.timeline, 1), "v@1[0-0.5] v_part2@1.5[1.5-3]");
});

test("swap, closeGaps, addClip, addTrack/removeTrack", () => {
  assert.equal(starts(ops.swapWithNeighbor(tl(), "a", 1).timeline), "b@0[0-5] a@5[0-4] c@9[1-3]");
  const gap = ops.moveClip(tl(), "c", 15).timeline;
  assert.equal(starts(ops.closeGaps(gap, "video_01").timeline), "a@0[0-4] b@4[0-5] c@9[1-3]");
  assert.throws(() => ops.addClip(tl(), "video_01", clip("x", 3, 0, 2)), /Sobreposição/);
  assert.throws(() => ops.addClip(tl(), "video_01", clip("x", 20, 0, 2, { media_type: "audio" })), /trilhas de áudio/);
  const add = ops.addTrack(tl(), "video");
  assert.equal(add.newId, "video_02");
  assert.equal(ops.removeTrack(add.timeline, "video_02").timeline.tracks.length, 2);
  assert.throws(() => ops.removeTrack(tl(), "video_01"), /vazias/);
});

test("timestamps e relatório", () => {
  assert.equal(formatTimestamp(14.28), "00:14.280");
  assert.equal(formatTimestamp(3725.5), "01:02:05.500");
  assert.equal(parseTimestamp("00:14.280"), 14.28);
  assert.equal(parseTimestamp("1:02:05,5"), 3725.5);
  assert.equal(parseTimestamp("abc"), null);
  assert.equal(formatTimecode(10.5, 30), "00:00:10:15");
  const issues = [
    { id: "ISS-002", timestamp: 27.1, segment_id: "scene_005", segment_version: 1, file: "Generated_Clips/scene_005.mp4", type: "sync", status: "pending", description: "voz atrasada", suggestion: "realinhar" },
    { id: "ISS-001", timestamp: 14.28, segment_id: "scene_003", segment_version: 1, file: "Generated_Clips/scene_003.mp4", source_time: 2.28, type: "character_inconsistency", status: "in_progress", description: "cachecol some", suggestion: "regenerar" },
    { id: "ISS-003", timestamp: 3, type: "other", status: "verified", description: "ok" },
  ];
  const r = buildReviewReport({ seriesId: "S1", episodeId: "Episode_003", issues, segments: [{ segment_id: "scene_003", version: 2 }] });
  assert.match(r, /EPISODE REVIEW — EPISODE_003/);
  assert.ok(r.indexOf("Issue 001") < r.indexOf("Issue 002"), "ordenado por tempo");
  assert.match(r, /Segment: scene_003 \(version 1; current version is 2\)/);
  assert.match(r, /Time inside file: 00:02.280/);
  assert.match(r, /Type: Character inconsistency/);
  assert.doesNotMatch(r, /Issue 003/, "verificado fica fora do escopo 'open'");
  assert.match(buildReviewReport({ seriesId: "S1", episodeId: "E", issues }, "all"), /Issue 003/);
});

test("resolução de caminhos é segura", () => {
  const root = path.resolve("/ws");
  const ctx = { root, seriesDir: path.join(root, "Series", "S"), episodeDir: path.join(root, "Series", "S", "Episodes", "E") };
  assert.equal(resolveMediaRef("Generated_Clips/a.mp4", ctx).rel, "Series/S/Episodes/E/Generated_Clips/a.mp4");
  assert.equal(resolveMediaRef("@series/Series_References/Voices/v/a.wav", ctx).rel, "Series/S/Series_References/Voices/v/a.wav");
  assert.equal(resolveMediaRef("@shared/Music/m.mp3", ctx).rel, "Shared_Resources/Music/m.mp3");
  assert.equal(resolveMediaRef("../../../../../etc/passwd", ctx).ok, false);
  assert.equal(resolveMediaRef("C:/Videos/a.mp4", ctx).ok, false);
  assert.equal(resolveMediaRef("/abs/a.mp4", ctx).ok, false);
  assert.equal(resolveMediaRef("https://x.com/a.mp4", ctx).ok, false);
  assert.equal(resolveMediaRef("@outro/a.mp4", ctx).ok, false);
  assert.ok(isSafeId("Episode_001") && !isSafeId("../x") && !isSafeId("a b") && !isSafeId(""));
});
