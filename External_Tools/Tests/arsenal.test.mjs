// Testes do arsenal externo. Workspace e logs temporários (nunca tocam o projeto real).
// Rápidos por padrão; os que carregam modelos de IA/Blender só com XT_SLOW=1:
//   node --test External_Tools/Tests/          ·   $env:XT_SLOW=1; node --test External_Tools/Tests/

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WS = fs.mkdtempSync(path.join(os.tmpdir(), "xt-test-"));
fs.cpSync(path.join(APP, "Workspace_Configuration"), path.join(WS, "Workspace_Configuration"), { recursive: true });
fs.mkdirSync(path.join(WS, "Series"), { recursive: true });
fs.mkdirSync(path.join(WS, "Shared_Resources"), { recursive: true });
process.env.VIDEO_WORKSPACE = WS;
process.env.XT_LOGS = path.join(WS, "_logs");
delete process.env.ELEVENLABS_API_KEY;
const SLOW = process.env.XT_SLOW === "1";

const R = await import("../Integrations/registry.mjs");
const REF = await import("../Download/references.mjs");
const V = await import("../Voice/voice_manager.mjs");
const D = await import("../3D/three_d.mjs");
const { createSeries, createEpisode } = await import("../../Video_Editor/Core/workspace.mjs");
const { run } = await import("../../Video_Editor/Media_Engine/ffmpeg.mjs");

async function ff(args) {
  const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeoutMs: 120000 });
  if (r.code !== 0) throw new Error(r.err);
}

test("cadastro de ferramentas é consistente", () => {
  const reg = R.loadRegistry();
  const ids = new Set(reg.tools.map((t) => t.id));
  assert.equal(ids.size, reg.tools.length, "ids únicos");
  for (const t of reg.tools) {
    assert.ok(reg.categories[t.category], `${t.id}: categoria ${t.category}`);
    assert.ok(["local", "api", "hosted"].includes(t.kind), `${t.id}: kind`);
    for (const a of t.alternatives) assert.ok(ids.has(a), `${t.id}: alternativa ${a} cadastrada`);
    assert.ok(t.license, `${t.id}: licença`);
  }
  assert.ok(reg.tools.find((t) => t.id === "elevenlabs").quota.paid_requires_authorization);
});

test("ElevenLabs sem chave fica indisponível e não faz chamadas", async (t) => {
  if (R.secret("ELEVENLABS_API_KEY")) return t.skip("chave configurada nesta máquina");
  const st = await R.checkTool(R.getTool("elevenlabs"));
  assert.equal(st.available, false);
  const { synthesizeChunks } = await import("../Voice/engines/elevenlabs.mjs");
  await assert.rejects(() => synthesizeChunks([{ text: "oi", out: path.join(WS, "x.wav") }], { voice: "x" }), /sem chave/);
});

test("autorização de uso pago exige citação e limite; bloqueio por cota força alternativa", async () => {
  assert.throws(() => R.authorizePaid("elevenlabs", { quote: "", maxCredits: 10 }), /quote/);
  assert.throws(() => R.authorizePaid("elevenlabs", { quote: "pode usar", maxCredits: 0 }), /max-credits/);
  const a = R.authorizePaid("elevenlabs", { quote: "pode usar até 500 créditos", maxCredits: 500 });
  assert.equal(R.paidAuthorization("elevenlabs").max_credits, 500);
  R.consumePaid("elevenlabs", 500);
  assert.equal(R.paidAuthorization("elevenlabs"), null, "esgotou o limite autorizado");
  R.revokePaid("elevenlabs");
  assert.ok(a.expires_at);
  // ferramenta bloqueada por cota → indisponível → choose usa alternativa
  R.markLimited("windows-sapi", "teste de cota", 1);
  const st = await R.checkTool(R.getTool("windows-sapi"));
  assert.equal(st.available, false);
  assert.match(st.detail, /bloqueado/);
  const pick = await R.choose("voice", { prefer: "windows-sapi" });
  assert.notEqual(pick.chosen?.id, "windows-sapi");
  assert.equal(pick.fallback_from.tool.id, "windows-sapi");
  R.clearLimit("windows-sapi");
  assert.equal((await R.checkTool(R.getTool("windows-sapi"))).available, process.platform === "win32");
});

test("consumo é registrado e somado", () => {
  R.logUsage({ tool: "kokoro", category: "voice", characters: 40, cost: 0 });
  R.logUsage({ tool: "kokoro", category: "voice", characters: 60, cost: 0 });
  const u = R.readUsage({ tool: "kokoro" });
  assert.equal(u.reduce((a, e) => a + e.characters, 0), 100);
});

test("direção vocal vira controles reais por motor (e declara o que não aplica)", () => {
  const dir = { emotion: "serenity", intensity: 0.4, pace: "slow", emphasis: ["maiores mudanças"], pauses: [{ after: "começam", duration_ms: 500 }] };
  const text = "Às vezes, as maiores mudanças começam quando menos esperamos.";
  const k = V.compileDirection(text, dir, "kokoro", {});
  assert.deepEqual(k.chunks.map((c) => c.text), ["Às vezes, as maiores mudanças começam", "quando menos esperamos."]);
  assert.equal(k.chunks[0].pause_after_ms, 500);
  assert.equal(k.params.speed, 0.9);
  assert.equal(k.emotion, "serenidade");
  assert.ok(k.unsupported.some((u) => /emoção/.test(u)) && k.unsupported.some((u) => /ênfase/.test(u)));
  const c = V.compileDirection(text, { emotion: "entusiasmo", intensity: 0.9 }, "chatterbox", {});
  assert.ok(c.params.exaggeration > 0.7 && c.params.cfg_weight <= 0.35, JSON.stringify(c.params));
  const calm = V.compileDirection(text, { emotion: "serenidade", intensity: 0.2 }, "chatterbox", {});
  assert.ok(calm.params.exaggeration < c.params.exaggeration);
  const q = V.compileDirection(text, dir, "qwen3-tts", {});
  assert.match(q.params.instruct, /sereno/);
  assert.match(q.params.instruct, /maiores mudanças/);
  const e2 = V.compileDirection(text, { emotion: "tristeza" }, "elevenlabs", { model_id: "eleven_v3" });
  assert.match(e2.chunks[0].text, /^\[sad\]/);
  const e1 = V.compileDirection(text, { emotion: "tristeza" }, "elevenlabs", {});
  assert.doesNotMatch(e1.chunks[0].text, /\[/, "etiquetas só no eleven_v3");
  const inline = V.compileDirection("Primeiro. [pausa 300] Depois.", {}, "kokoro", {});
  assert.deepEqual(inline.chunks.map((x) => [x.text, x.pause_after_ms]), [["Primeiro.", 300], ["Depois.", 0]]);
  const w = V.compileDirection("Oi.", {}, "windows-sapi", {});
  assert.equal(w.params.rate, 0);
});

test("série nova já vem com a ficha do narrador padrão; @shared/ aponta para Shared_Resources", () => {
  createSeries(WS, { series_id: "Serie_Teste", name: "Teste", settings: { resolution: { width: 1080, height: 1920 }, frame_rate: 30 } });
  const prof = V.loadProfile("Serie_Teste", "narrador");
  assert.equal(prof.preferred_engine, "chatterbox");
  assert.equal(V.engineCfg(prof, "chatterbox").voice, path.join(WS, "Shared_Resources", "Voice_Samples", "narrador_masc_expressivo_ref.wav"));
  assert.equal(V.engineCfg(prof, "kokoro").voice, "pm_alex");
  assert.deepEqual(prof.fallback_order, ["kokoro", "qwen3-tts"]);
});

test("ficha de voz: troca de motor de personagem recorrente exige confirmação", async () => {
  const vd = path.join(WS, "Series", "Serie_Teste", "Series_References", "Voices", "narrador");
  fs.mkdirSync(vd, { recursive: true });
  fs.writeFileSync(path.join(vd, "voice.json"), JSON.stringify({ voice_id: "narrador", language: "pt-BR", preferred_engine: "elevenlabs", engines: { elevenlabs: { voice: "abc" }, kokoro: { voice: "pm_alex" } }, fallback_order: ["kokoro", "windows-sapi"] }));
  const prof = V.loadProfile("Serie_Teste", "narrador");
  await assert.rejects(() => V.resolveEngine({ profile: prof }), /indisponível[\s\S]*--allow-fallback/);
  const r = await V.resolveEngine({ profile: prof, allowFallback: true });
  assert.equal(r.fallback_from, "elevenlabs");
  assert.ok(["kokoro", "windows-sapi", "chatterbox", "qwen3-tts"].includes(r.engine));
});

test("referências: URL inválida/plataforma, arquivo local, deduplicação, cenas, relatório, ligação à série", async (t) => {
  assert.throws(() => REF.detectPlatform("ftp://x.com/a"), /http/);
  assert.equal(REF.detectPlatform("https://youtu.be/abc"), "youtube");
  assert.equal(REF.detectPlatform("https://www.tiktok.com/@a/video/1"), "tiktok");
  assert.equal(REF.detectPlatform("https://www.instagram.com/reel/x/"), "instagram");
  const src = path.join(WS, "fonte.mp4");
  // 3 cenas de cores diferentes (2 s cada) com áudio
  await ff(["-f", "lavfi", "-i", "color=c=red:s=320x568:r=30:d=2", "-f", "lavfi", "-i", "color=c=green:s=320x568:r=30:d=2", "-f", "lavfi", "-i", "color=c=blue:s=320x568:r=30:d=2", "-f", "lavfi", "-i", "sine=f=300:d=6", "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0,format=yuv420p[v]", "-map", "[v]", "-map", "3", "-c:v", "libx264", "-c:a", "aac", "-shortest", src]);
  const a = await REF.ingest(src, { title: "Teste cores" });
  assert.equal(a.duplicate, false);
  assert.match(a.ref_id, /^ref_001_Teste_cores$/);
  assert.ok(fs.existsSync(path.join(a.dir, "source", "original.mp4")));
  const meta = JSON.parse(fs.readFileSync(path.join(a.dir, "metadata.json"), "utf8"));
  assert.equal(meta.probed.width, 320);
  assert.equal(meta.probed.has_audio, true);
  const b = await REF.ingest(src, {});
  assert.equal(b.duplicate, true, "mesmo arquivo (sha256) não é duplicado");
  assert.equal(REF.loadIndex().items.length, 1);
  if (!(await R.checkTool(R.getTool("pyscenedetect"))).available) return t.skip("PySceneDetect não instalado");
  const sc = await REF.analyzeScenes(a.ref_id);
  assert.equal(sc.scenes, 3, "três cenas detectadas");
  const sa = JSON.parse(fs.readFileSync(path.join(a.dir, "scene_analysis.json"), "utf8"));
  assert.ok(Math.abs(sa.scenes[1].start - 2) < 0.1 && Math.abs(sa.scenes[2].start - 4) < 0.1, JSON.stringify(sa.scenes.map((s) => s.start)));
  assert.ok(fs.existsSync(path.join(a.dir, "frames", "sheet_01.jpg")));
  REF.noteScene(a.ref_id, 2, { description: "tela verde", framing: "plano chapado" });
  // transcrição simulada para testar a correlação fala × cena
  fs.writeFileSync(path.join(a.dir, "transcript.json"), JSON.stringify({ language: "pt", segments: [{ id: 1, start: 0.5, end: 1.9, text: "um", words: [] }, { id: 2, start: 2.5, end: 4.5, text: "dois três", words: [] }], pauses: [{ start: 1.9, end: 2.5, duration: 0.6 }] }));
  const rep = REF.buildReport(a.ref_id);
  assert.equal(rep.stats.scene_count, 3);
  assert.equal(rep.stats.cuts_in_pauses, "1/2", "corte em 2 s cai na pausa; corte em 4 s cai durante a fala");
  const md = fs.readFileSync(rep.report, "utf8");
  assert.match(md, /tela verde/);
  assert.match(md, /Linha do tempo/);
  REF.linkToSeries(a.ref_id, "Serie_Teste", { purpose: ["ritmo"] });
  const six = JSON.parse(fs.readFileSync(path.join(WS, "Series", "Serie_Teste", "Series_References", "Reference_Videos", "index.json"), "utf8"));
  assert.equal(six.items[0].ref_id, a.ref_id);
  assert.match(six.items[0].file, /^@shared\/References\//);
});

test("3D: projeto novo herda a resolução do episódio e não sobrescreve", async () => {
  createEpisode(WS, "Serie_Teste", { number: 1, title: "Piloto" });
  const dir = await D.newProject("Serie_Teste", "Episode_001", "scene_001", { kind: "blender" });
  const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
  assert.equal(pj.width, 1080);
  assert.equal(pj.height, 1920);
  assert.equal(pj.engine, "CYCLES");
  await assert.rejects(() => D.newProject("Serie_Teste", "Episode_001", "scene_001", { kind: "blender" }), /não sobrescrevo/);
});

test("3D (lento): Blender renderiza o projeto para Generated_Clips com nome novo", { skip: !SLOW || !R.blenderPath() }, async () => {
  const pjf = path.join(WS, "Series", "Serie_Teste", "Episodes", "Episode_001", "Production", "scene_001_3d", "project.json");
  const pj = JSON.parse(fs.readFileSync(pjf, "utf8"));
  Object.assign(pj, { duration: 0.5, resolution_percentage: 20, samples: 4 });
  fs.writeFileSync(pjf, JSON.stringify(pj));
  const r = await D.renderProject("Serie_Teste", "Episode_001", "scene_001");
  assert.equal(r.ref, "Generated_Clips/scene_001.mp4");
  assert.ok(Math.abs(r.duration - 0.5) < 0.05);
  const r2 = await D.renderProject("Serie_Teste", "Episode_001", "scene_001");
  assert.equal(r2.ref, "Generated_Clips/scene_001_v002.mp4", "segunda versão não sobrescreve");
});

test("voz (lento): Kokoro gera fala com pausa real, verificada por transcrição", { skip: !SLOW }, async () => {
  const out = path.join(WS, "fala.wav");
  const r = await V.speak({ text: "Às vezes, as maiores mudanças começam quando menos esperamos.", out, engine: "kokoro", voice: "pf_dora", direction: { pace: "lento", pauses: [{ after: "começam", duration_ms: 600 }] }, verify: true });
  assert.equal(r.engine, "kokoro");
  assert.ok(r.verification.ok, JSON.stringify(r.verification.issues));
  assert.ok(r.verification.wer <= 0.1);
  const p = r.verification.pauses[0];
  assert.ok(p && Math.abs(p.measured_ms - 600) < 250, JSON.stringify(r.verification.pauses));
  const r2 = await V.speak({ text: "Teste.", out, engine: "kokoro", verify: false });
  assert.notEqual(r2.out, out, "nunca sobrescreve: gera _v002");
});

test.after(() => fs.rmSync(WS, { recursive: true, force: true }));
