// Cria uma série de demonstração com mídia sintética gerada pelo FFmpeg, usando o MESMO fluxo de produção
// real (new-series → new-episode → gerar arquivos → build-manifest → replace-segment).
// Uso: node Tests/demo_series.mjs [raiz_do_workspace] [--small]
// Também é usado pelos testes automatizados (com um workspace temporário).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEpisode, createSeries, buildManifestFromFiles, replaceSegment } from "../Core/workspace.mjs";
import { episodeDir, findWorkspaceRoot, seriesDir } from "../Core/paths.mjs";
import { writeJsonAtomic } from "../Core/jsonStore.mjs";
import { probe, run } from "../Media_Engine/ffmpeg.mjs";

const FONT = "C:/Windows/Fonts/arial.ttf";
const font = fs.existsSync(FONT) ? `fontfile='${FONT.replace(":", "\\:")}':` : "";

async function ff(args) {
  const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeoutMs: 120000 });
  if (r.code !== 0) throw new Error(`ffmpeg falhou: ${r.err}`);
}

export async function makeScene(file, { label, color, seconds, freq, w = 720, h = 1280, fps = 30 }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const vf = [
    `drawtext=${font}text='${label}':fontsize=${Math.round(w / 7)}:fontcolor=white:x=(w-tw)/2:y=h*0.30`,
    `drawtext=${font}text='%{pts\\:hms}  f%{frame_num}':fontsize=${Math.round(w / 18)}:fontcolor=white:x=(w-tw)/2:y=h*0.50`,
    `drawbox=x='mod(t*${Math.round(w / 3)}\\,${w - 80})':y=h*0.68:w=80:h=80:color=yellow@0.9:t=fill`,
  ].join(",");
  await ff([
    "-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}:r=${fps}:d=${seconds}`,
    "-f", "lavfi", "-i", `sine=f=${freq}:d=${seconds}:sample_rate=48000`,
    "-vf", vf, "-af", "volume=0.12", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file,
  ]);
}

export async function makeTone(file, { seconds, freq, pulse = false }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const expr = pulse ? `0.3*sin(2*PI*${freq}*t)*gt(sin(2*PI*2*t)\\,0)` : `0.15*sin(2*PI*${freq}*t)+0.1*sin(2*PI*${freq * 1.5}*t)`;
  await ff(["-f", "lavfi", "-i", `aevalsrc=${expr}:s=48000:d=${seconds}`, "-ac", "2", file]);
}

async function makeImage(file, { text, color }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ff(["-f", "lavfi", "-i", `color=c=${color}:s=512x512:d=1`, "-vf", `drawtext=${font}text='${text}':fontsize=48:fontcolor=white:x=(w-tw)/2:y=(h-th)/2`, "-frames:v", "1", file]);
}

export async function createDemoSeries(root, { small = false, seriesId = "Demo_Series" } = {}) {
  const dims = small ? { w: 180, h: 320 } : { w: 720, h: 1280 };
  createSeries(root, {
    series_id: seriesId,
    name: "Série Demo",
    description: "Série de demonstração com mídia sintética (pode ser apagada).",
    settings: { resolution: { width: dims.w, height: dims.h }, frame_rate: 30, aspect_ratio: "9:16", audio_sample_rate: 48000 },
  });
  const sDir = seriesDir(root, seriesId);
  const R = path.join(sDir, "Series_References");

  // Referências permanentes de exemplo
  fs.cpSync(path.join(R, "Characters", "_TEMPLATE_character"), path.join(R, "Characters", "luna"), { recursive: true });
  writeJsonAtomic(path.join(R, "Characters", "luna", "character.json"), {
    character_id: "luna", name: "Luna", role: "protagonista", status: "active", first_appearance: "Episode_001",
    visual: { summary: "Raposa laranja estilizada, olhos verdes grandes, cachecol azul", hair: "pelagem laranja com ponta da cauda branca", eyes: "verdes", distinctive_marks: ["mancha branca em forma de estrela na testa"] },
    default_outfit: { description: "cachecol azul-turquesa", colors: ["#1fb5c9"], accessories: [] },
    consistency_rules: ["Sempre com o cachecol azul-turquesa", "Mancha em estrela na testa sempre visível de frente"],
    personality: "curiosa, otimista", behavior: "", expressions: ["sorriso", "surpresa"], voice_id: "voz_luna",
    reference_images: [{ file: "images/luna_frente.png", view: "frente", notes: "imagem sintética de demonstração" }],
    generation_prompt_base: "", intentional_changes: [], notes: "Exemplo de demonstração.",
  });
  await makeImage(path.join(R, "Characters", "luna", "images", "luna_frente.png"), { text: "LUNA", color: "darkorange" });
  fs.cpSync(path.join(R, "Voices", "_TEMPLATE_voice"), path.join(R, "Voices", "voz_luna"), { recursive: true });
  writeJsonAtomic(path.join(R, "Voices", "voz_luna", "voice.json"), {
    voice_id: "voz_luna", character_id: "luna", type: "character", language: "pt-BR", description: "voz jovem e clara (demo: tom sintético)",
    tone: "alegre", pace: "médio", pitch: "médio-agudo", accent: "", pronunciation_notes: [], tool: { name: "(demo)", voice_name_or_id: "", settings: {} },
    samples: [{ file: "samples/amostra_01.wav", notes: "tom sintético" }], rules: [], history: [], notes: "",
  });
  await makeTone(path.join(R, "Voices", "voz_luna", "samples", "amostra_01.wav"), { seconds: 2, freq: 660, pulse: true });

  // Episódio 1
  const e1 = createEpisode(root, seriesId, { title: "O começo" });
  const d1 = episodeDir(root, seriesId, e1.episode_id);
  const scenes1 = [
    ["scene_001", "CENA 1", "navy", 4, 220],
    ["scene_002", "CENA 2", "darkgreen", 5, 247],
    ["scene_003", "CENA 3", "maroon", 3.5, 262],
    ["scene_004", "CENA 4", "indigo", 4.5, 294],
  ];
  for (const [id, label, color, seconds, freq] of scenes1) await makeScene(path.join(d1, "Generated_Clips", `${id}.mp4`), { label, color, seconds, freq, ...dims });
  await makeTone(path.join(d1, "Audio", "Voice", "scene_001_fala.wav"), { seconds: 2.5, freq: 660, pulse: true });
  await makeTone(path.join(d1, "Audio", "Voice", "scene_003_fala.wav"), { seconds: 2, freq: 550, pulse: true });
  await makeTone(path.join(d1, "Audio", "Music", "tema.wav"), { seconds: 20, freq: 110 });
  await buildManifestFromFiles(root, seriesId, e1.episode_id, { probe });

  // Episódio 2 — com um segmento regenerado (v002) registrado via replace-segment
  const e2 = createEpisode(root, seriesId, { title: "A descoberta" });
  const d2 = episodeDir(root, seriesId, e2.episode_id);
  const scenes2 = [
    ["scene_001", "EP2 CENA 1", "teal", 3, 330],
    ["scene_002", "EP2 CENA 2", "olive", 4, 349],
    ["scene_003", "EP2 CENA 3", "purple", 3, 392],
  ];
  for (const [id, label, color, seconds, freq] of scenes2) await makeScene(path.join(d2, "Generated_Clips", `${id}.mp4`), { label, color, seconds, freq, ...dims });
  await makeTone(path.join(d2, "Audio", "Music", "tema_ep2.wav"), { seconds: 12, freq: 131 });
  await buildManifestFromFiles(root, seriesId, e2.episode_id, { probe });
  await makeScene(path.join(d2, "Generated_Clips", "scene_002_v002.mp4"), { label: "EP2 CENA 2 v2", color: "darkslateblue", seconds: 4.5, freq: 349, ...dims });
  await replaceSegment(root, seriesId, e2.episode_id, "scene_002", "Generated_Clips/scene_002_v002.mp4", { probe, reason: "Demo: personagem com cor errada no v001" });

  return { seriesId, episodes: [e1.episode_id, e2.episode_id] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const root = args.find((a) => !a.startsWith("--")) ?? findWorkspaceRoot();
  const r = await createDemoSeries(path.resolve(root), { small: args.includes("--small") });
  console.log(`Série de demonstração criada: Series/${r.seriesId} (${r.episodes.join(", ")})`);
}
