// Frames parados de uma composição (revisão de visual sem renderizar o vídeo).
// uso: node scripts/stills.mjs <Composição> <prefixo_saida> <frame,frame,...> [escala=0.5] [entry=src/index.ts]
// Baseado em templates/scripts/bridge-stills.mjs (mromidev/claude-animated-shorts, MIT).
// Cada bundle do Remotion copia public/ para o temporário e não apaga: o temporário fica em Video_Editor/Cache/remotion-tmp.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const TMP = process.env.REMOTION_TMP || path.resolve(ROOT, "../../Video_Editor/Cache/remotion-tmp");
fs.mkdirSync(TMP, { recursive: true });
process.env.TEMP = process.env.TMP = TMP;

const { bundle } = await import("@remotion/bundler");
const { renderStill, selectComposition } = await import("@remotion/renderer");

const [id, prefix, frames, scale = "0.5", entry = "src/index.ts"] = process.argv.slice(2);
if (!id || !prefix || !frames) {
  console.error("uso: node scripts/stills.mjs <Composição> <prefixo_saida> <frame,frame,...> [escala] [entry]");
  process.exit(1);
}
const browserExecutable = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const chromiumOptions = { gl: "angle" };
fs.mkdirSync(path.dirname(path.resolve(prefix)), { recursive: true });
let t0 = Date.now();
const serveUrl = await bundle({ entryPoint: path.resolve(ROOT, entry), publicDir: path.resolve(ROOT, "public") });
console.log(`bundle ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const composition = await selectComposition({ serveUrl, id, browserExecutable, chromiumOptions });
const onBrowserLog = (l) => { if (l.type === "error" || l.type === "warning") console.log(`[${l.type}]`, l.text.slice(0, 300)); };
for (const f of frames.split(",").map(Number)) {
  t0 = Date.now();
  const output = `${prefix}${String(f).padStart(4, "0")}.jpg`;
  await renderStill({ composition, serveUrl, frame: f, output, imageFormat: "jpeg", jpegQuality: 88, scale: Number(scale), browserExecutable, chromiumOptions, timeoutInMilliseconds: 300000, onBrowserLog });
  console.log(`still ${f} ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${output}`);
}
