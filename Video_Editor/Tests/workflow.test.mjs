// Fluxo de produção autônoma supervisionada, testado de ponta a ponta num workspace temporário:
// estados, publicação de preview (sem render), aprovação explícita, bloqueio do render final,
// edição da montagem pela CLI (sem editor), localizar/frame, problemas do chat, render final verificado.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { tempWorkspace, ffmpegAvailable, makeColorClip, makeTone } from "./helpers.mjs";
import { EDITOR_ROOT, episodeDir } from "../Core/paths.mjs";
import { createSeries, createEpisode, buildManifestFromFiles } from "../Core/workspace.mjs";
import { readEpisodeMeta, setState, approve, publishPreview } from "../Core/episodeState.mjs";
import { loadAssembly, saveAssembly } from "../Core/assembly.mjs";
import { renderFinal, renderInspection, publish } from "../Application/pipeline.mjs";
import { createApp } from "../Application/server.mjs";
import { probe } from "../Media_Engine/ffmpeg.mjs";
import * as ops from "../Core/timelineOps.mjs";

const hasFF = await ffmpegAvailable();
const opts = { skip: !hasFF && "FFmpeg indisponível" };
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const PORT = 3187;
let root, ep;
const S = "S1";
const E = "Episode_001";

/** Roda a CLI real como o Claude faria, apontando para o workspace temporário. */
function vw(...args) {
  const r = spawnSync(process.execPath, [path.join(EDITOR_ROOT, "CLI", "vw.mjs"), ...args], { env: { ...process.env, VIDEO_WORKSPACE: root, PORT: String(PORT) }, encoding: "utf8", timeout: 120000 });
  return { code: r.status, out: r.stdout + r.stderr };
}
const finals = () => (fs.existsSync(path.join(ep, "Renders", "Final")) ? fs.readdirSync(path.join(ep, "Renders", "Final")).filter((n) => n.endsWith(".mp4")) : []);

test("preparar episódio", opts, async () => {
  root = tempWorkspace();
  createSeries(root, { series_id: S, name: "Série", settings: { resolution: { width: 64, height: 64 }, frame_rate: 30, aspect_ratio: "1:1" } });
  createEpisode(root, S, { title: "Piloto" });
  ep = episodeDir(root, S, E);
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_001.mp4"), "red", 2);
  await makeColorClip(path.join(ep, "Generated_Clips", "scene_002.mp4"), "blue", 2);
  await makeTone(path.join(ep, "Audio", "Music", "tema.wav"), 4);
  await buildManifestFromFiles(root, S, E, { probe });
  assert.equal(readEpisodeMeta(root, S, E).state, "production");
});

test("estados legados são convertidos com segurança (sem gravar)", opts, () => {
  const f = path.join(ep, "Project_Data", "episode.json");
  const orig = fs.readFileSync(f, "utf8");
  for (const [legacy, expected] of [["planning", "production"], ["review", "in_review"], ["approved", "in_review"], ["final", "final"]]) {
    const j = JSON.parse(orig);
    delete j.state;
    j.status = legacy;
    fs.writeFileSync(f, JSON.stringify(j));
    assert.equal(readEpisodeMeta(root, S, E).state, expected, legacy);
    assert.equal(readEpisodeMeta(root, S, E).approval, null);
  }
  fs.writeFileSync(f, orig);
});

test("aprovação e finalização não podem ser definidas à mão", opts, () => {
  assert.throws(() => setState(root, S, E, "approved"), /não pode ser definido manualmente/);
  assert.throws(() => setState(root, S, E, "final"), /não pode ser definido manualmente/);
  assert.throws(() => setState(root, S, E, "in_review"), /não permitida/);
  assert.throws(() => approve(root, S, E, { quote: "ok", fingerprint: "x" }), /citar|aprovar/);
});

test("render final bloqueado antes da aprovação (núcleo, CLI e API)", opts, async () => {
  await assert.rejects(renderFinal(root, S, E), /Render final bloqueado/);
  const r = vw("render-final", S, E);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /bloqueado/);
  assert.equal(finals().length, 0, "nenhum arquivo final criado");
  assert.equal(readEpisodeMeta(root, S, E).state, "production");
});

test("preview é publicado sem renderizar nada", opts, async () => {
  const before = fs.readdirSync(ep, { recursive: true }).filter((n) => String(n).endsWith(".mp4")).length;
  const r = vw("preview", S, E, "--no-open");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Preview nº 1 publicado/);
  const meta = readEpisodeMeta(root, S, E);
  assert.equal(meta.state, "ready_for_review");
  assert.equal(meta.preview.fingerprint, (await loadAssembly(root, S, E, { probe })).fingerprint);
  const after = fs.readdirSync(ep, { recursive: true }).filter((n) => String(n).endsWith(".mp4")).length;
  assert.equal(after, before, "nenhum vídeo novo foi gerado");
});

test("feedback do chat → localizar, frame, problema, correção pela CLI → preview atualizado", opts, async () => {
  let r = vw("locate", S, E, "2.5");
  assert.match(r.out, /scene_002 .*Generated_Clips\/scene_002\.mp4 @ 00:00\.500/);
  r = vw("frame", S, E, "2.5");
  assert.equal(r.code, 0, r.out);
  const png = /Frame: (.+\.png)/.exec(r.out)[1].trim();
  assert.ok(fs.existsSync(png) && !png.includes(path.join(ep, "Generated_Clips")), "frame extraído fora das pastas de conteúdo");
  r = vw("issue", "add", S, E, "--at", "2.5", "--type", "bad_cut", "--desc", "Corte cedo demais", "--quote", "o corte está muito cedo");
  assert.match(r.out, /ISS-001 registrado .*scene_002/);
  const mediaSha = sha(path.join(ep, "Generated_Clips", "scene_002.mp4"));
  r = vw("edit", S, E, "trim", "scene_002", "--out", "1.5");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Correção em andamento/);
  r = vw("edit", S, E, "volume", "music_01", "0.5");
  assert.equal(r.code, 0, r.out);
  assert.equal(sha(path.join(ep, "Generated_Clips", "scene_002.mp4")), mediaSha, "mídia original intacta");
  assert.ok(fs.readdirSync(path.join(ep, "Project_Data", "History")).some((n) => n.startsWith("manifest_")), "backup antes de editar");
  r = vw("issue", "set", S, E, "ISS-001", "--status", "verified");
  assert.notEqual(r.code, 0, "o Claude não pode marcar como verificado");
  vw("issue", "set", S, E, "ISS-001", "--status", "fixed", "--note", "saída ajustada para 1.5 s");
  r = vw("preview", S, E, "--no-open");
  assert.match(r.out, /Preview nº 2 publicado · estado: Preview atualizado/);
  const a = await loadAssembly(root, S, E, { probe });
  assert.equal(a.tracks[0].clips[1].source_out, 1.5);
  assert.equal(a.tracks.find((t) => t.track_id === "music_01").volume, 0.5);
  assert.equal(finals().length, 0, "correções não geraram render final");
});

test("prévia técnica só de trechos; episódio inteiro é recusado", opts, async () => {
  // duração total = 4 s (a música vai até 4 s): 0–3.8 s = 95% → recusado
  await assert.rejects(renderInspection(root, S, E, { from: 0, to: 3.8, wait: true }), /cobre quase todo o episódio/);
  await assert.rejects(renderInspection(root, S, E, { from: 0, to: 99, wait: true }), /cobre quase todo o episódio/);
  const r = await renderInspection(root, S, E, { from: 0.5, to: 1.5, wait: true });
  assert.ok(r.output.includes(path.join("Review", "Previews")) && fs.existsSync(r.output));
  assert.equal(readEpisodeMeta(root, S, E).state, "preview_updated", "prévia de trecho não muda o estado");
});

test("API: render sem trecho e render final antes da aprovação são recusados; aprovação exige a versão na tela", opts, async () => {
  const server = http.createServer(createApp({ root }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const epData = await (await fetch(`${base}/api/episode?s=${S}&e=${E}`)).json();
    let r = await post("/api/render", { s: S, e: E, tracks: epData.timeline.tracks, settings: epData.settings });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /TRECHO/);
    r = await post("/api/render", { s: S, e: E, mode: "final" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /bloqueado/);
    r = await post("/api/episode/approve", { s: S, e: E, fingerprint: "antiga", confirm: "APROVAR" });
    assert.equal(r.status, 400);
    const st = await (await fetch(`${base}/api/episode/review-state?s=${S}&e=${E}`)).json();
    assert.equal(st.approvable, true);
    assert.equal(st.preview.round, 2);
    const html = await fetch(`${base}/review`);
    assert.equal(html.status, 200);
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(finals().length, 0);
});

test("aprovação explícita → qualquer mudança cancela a aprovação", opts, async () => {
  let r = vw("approve", S, E);
  assert.notEqual(r.code, 0, "sem citação não aprova");
  r = vw("approve", S, E, "--quote", "Aprovado, pode renderizar.");
  assert.equal(r.code, 0, r.out);
  assert.equal(readEpisodeMeta(root, S, E).state, "approved");
  r = vw("edit", S, E, "volume", "music_01", "0.6");
  assert.equal(r.code, 0, r.out);
  const meta = readEpisodeMeta(root, S, E);
  assert.equal(meta.state, "fixing");
  assert.equal(meta.approval, null);
  assert.equal(meta.approval_history.length, 1);
  r = vw("render-final", S, E);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /bloqueado/);
  // aprovar sem republicar não é possível (montagem ≠ versão publicada)
  assert.notEqual(vw("approve", S, E, "--quote", "Aprovado").code, 0);
});

test("montagem mudou depois da aprovação (arquivo trocado no disco) → render final recusado", opts, async () => {
  vw("preview", S, E, "--no-open");
  assert.equal(vw("approve", S, E, "--quote", "Pode finalizar e renderizar.").code, 0);
  const a = await loadAssembly(root, S, E, { probe });
  const meta = readEpisodeMeta(root, S, E);
  assert.equal(meta.approval.fingerprint, a.fingerprint);
  // simula um arquivo regenerado no mesmo nome por fora do fluxo (proibido, mas precisa ser detectado)
  const f = path.join(ep, "Generated_Clips", "scene_001.mp4");
  const bak = f + ".bak";
  fs.copyFileSync(f, bak);
  await makeColorClip(path.join(ep, "Generated_Clips", "tmp.mp4"), "green", 2);
  fs.copyFileSync(path.join(ep, "Generated_Clips", "tmp.mp4"), f);
  await assert.rejects(renderFinal(root, S, E), /não é a versão aprovada/);
  fs.copyFileSync(bak, f);
  fs.utimesSync(f, fs.statSync(bak).atime, fs.statSync(bak).mtime);
  fs.rmSync(bak);
  fs.rmSync(path.join(ep, "Generated_Clips", "tmp.mp4"));
  // ao restaurar, a fingerprint volta a ser a aprovada
  assert.equal((await loadAssembly(root, S, E, { probe })).fingerprint, meta.approval.fingerprint);
});

test("render final após aprovação: verificado, em Renders/Final, episódio Finalizado e travado", opts, async () => {
  const r = vw("render-final", S, E);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Render final verificado/);
  const files = finals();
  assert.equal(files.length, 1);
  const meta = readEpisodeMeta(root, S, E);
  assert.equal(meta.state, "final");
  assert.equal(meta.final_renders.length, 1);
  assert.match(meta.final_renders[0].sha256, /^[0-9a-f]{64}$/);
  assert.ok(Math.abs(meta.final_renders[0].duration - 4) < 0.1);
  const info = await probe(path.join(ep, "Renders", "Final", files[0]));
  assert.ok(info.video && info.audio);
  // finalizado: edição exige reabertura explícita
  const blocked = vw("edit", S, E, "volume", "music_01", "0.7");
  assert.notEqual(blocked.code, 0);
  assert.match(blocked.out, /finalizado/);
  assert.notEqual(vw("render-final", S, E).code, 0, "não renderiza de novo sem nova aprovação");
});

test("reabrir episódio finalizado exige nova aprovação", opts, async () => {
  const r = vw("edit", S, E, "volume", "music_01", "0.7", "--reopen");
  assert.equal(r.code, 0, r.out);
  assert.equal(readEpisodeMeta(root, S, E).state, "fixing");
  assert.notEqual(vw("render-final", S, E).code, 0);
  assert.equal(finals().length, 1, "o final anterior foi preservado");
});

test("encerrar servidor de teste e limpar", opts, () => {
  vw("server", "stop");
  fs.rmSync(root, { recursive: true, force: true });
});
