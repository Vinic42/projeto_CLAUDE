// Produção 3D: Blender (Python, modo background) ou Three.js dentro do HyperFrames.
// Projeto da cena em Series/<s>/Episodes/<e>/Production/<cena>_3d/ ; saída sempre com nome novo em Generated_Clips/.
// Recursos 3D reutilizáveis: Series/<s>/Series_References/3D_Assets/ (da série) ou Shared_Resources/3D_Assets/ (comuns).

import fs from "node:fs";
import path from "node:path";
import { APP_ROOT, ToolError, WS_ROOT, XT_ROOT, blenderPath, exec, logUsage } from "../Integrations/registry.mjs";
import { probe, run } from "../../Video_Editor/Media_Engine/ffmpeg.mjs";
import { nextSegmentFile } from "../../Video_Editor/Core/workspace.mjs";

const TPL = path.join(XT_ROOT, "3D", "templates");
const VENDOR = path.join(XT_ROOT, "3D", "vendor", "three");
const CACHE = path.join(APP_ROOT, "Video_Editor", "Cache", "3d");

function epDir(s, e) {
  const d = path.join(WS_ROOT, "Series", s, "Episodes", e);
  if (!fs.existsSync(d)) throw new ToolError(`Episódio não encontrado: ${s}/${e}`);
  return d;
}
function settingsOf(s, e) {
  const tryRead = (f) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch {
      return null;
    }
  };
  const m = tryRead(path.join(epDir(s, e), "Project_Data", "manifest.json"));
  const ser = tryRead(path.join(WS_ROOT, "Series", s, "Series_Data", "series.json"));
  const st = m?.settings || ser?.default_settings || { resolution: { width: 1080, height: 1920 }, frame_rate: 30 };
  return { width: st.resolution.width, height: st.resolution.height, fps: st.frame_rate || 30 };
}
function copyDir(a, b) {
  fs.mkdirSync(b, { recursive: true });
  for (const n of fs.readdirSync(a)) {
    const sa = path.join(a, n);
    const sb = path.join(b, n);
    if (fs.statSync(sa).isDirectory()) copyDir(sa, sb);
    else if (!fs.existsSync(sb)) fs.copyFileSync(sa, sb);
  }
}
const hfCmd = (args, opts) => exec(process.platform === "win32" ? "cmd.exe" : "hyperframes", process.platform === "win32" ? ["/d", "/s", "/c", "hyperframes", ...args] : args, opts);

/** Roda o Blender sem interface: blender -b --factory-startup -P <script> -- <args...> */
export async function runBlender(script, args = [], { timeoutMs = 4 * 3600e3 } = {}) {
  const b = blenderPath();
  if (!b) throw new ToolError("Blender não encontrado (winget install BlenderFoundation.Blender ou defina BLENDER_PATH). Alternativa: --kind three (Three.js no HyperFrames).");
  const r = await exec(b, ["-b", "--factory-startup", "-noaudio", "-P", script, "--", ...args], { timeoutMs, onErr: () => {} });
  const ok = /"ok": true/.test(r.out);
  if (r.code !== 0 || !ok) throw new ToolError(`Blender falhou: ${(r.err + r.out).split(/\r?\n/).filter((l) => /Error|Traceback|error/i.test(l)).slice(-6).join("\n") || `código ${r.code}`}`);
  return r;
}

export async function newProject(s, e, scene, { kind = "blender", force = false } = {}) {
  const dir = path.join(epDir(s, e), "Production", `${scene}_3d`);
  if (fs.existsSync(dir) && !force) throw new ToolError(`Já existe ${path.relative(WS_ROOT, dir)} (não sobrescrevo).`);
  const st = settingsOf(s, e);
  if (kind === "blender") {
    copyDir(path.join(TPL, "blender"), dir);
    const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
    Object.assign(pj, st);
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(pj, null, 2), "utf8");
  } else if (kind === "three") {
    const res = st.width > st.height ? "landscape" : st.width === st.height ? "square" : "portrait";
    const r = await hfCmd(["init", dir, "-e", "blank", "--non-interactive", "--skip-skills", "--resolution", res], { timeoutMs: 180000 });
    if (r.code !== 0 || !fs.existsSync(path.join(dir, "index.html"))) throw new ToolError(`hyperframes init falhou: ${r.err.slice(-300)}`);
    let html = fs.readFileSync(path.join(TPL, "three", "index.html"), "utf8");
    const { width: W, height: H } = st;
    html = html.replace(/width=1080, height=1920/g, `width=${W}, height=${H}`).replace(/width: 1080px; height: 1920px/g, `width: ${W}px; height: ${H}px`).replace(/data-width="1080" data-height="1920"/g, `data-width="${W}" data-height="${H}"`).replace(/width="1080" height="1920"/g, `width="${W}" height="${H}"`).replace(/setSize\(1080, 1920/g, `setSize(${W}, ${H}`).replace(/1080 \/ 1920/g, `${W} / ${H}`).replace(/data-resolution="portrait"/, `data-resolution="${res}"`);
    fs.writeFileSync(path.join(dir, "index.html"), html, "utf8");
    copyDir(VENDOR, path.join(dir, "assets", "three"));
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ kind: "three", ...st, notes: "Composição em index.html (Three.js desenhado a partir do tempo da timeline)." }, null, 2), "utf8");
  } else throw new ToolError(`--kind ${kind}? (blender | three)`);
  return dir;
}

/** Renderiza o projeto 3D da cena para o próximo nome livre de Generated_Clips/. */
export async function renderProject(s, e, scene, { preview = false } = {}) {
  const ep = epDir(s, e);
  const dir = path.join(ep, "Production", `${scene}_3d`);
  const pj = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
  const next = nextSegmentFile(WS_ROOT, s, e, scene, ".mp4");
  const out = path.join(ep, next.ref);
  const t0 = Date.now();
  let command;
  if (pj.kind === "blender") {
    const frames = path.join(CACHE, `${s}_${e}_${scene}_${Date.now()}`);
    fs.mkdirSync(frames, { recursive: true });
    let projFile = path.join(dir, "project.json");
    if (preview) {
      // prévia rápida: 25% da resolução, poucas amostras (para conferir enquadramento/movimento)
      const p2 = { ...pj, resolution_percentage: 25, samples: 8 };
      projFile = path.join(frames, "project_preview.json");
      fs.writeFileSync(projFile, JSON.stringify(p2), "utf8");
      // caminhos de assets continuam relativos ao projeto original
      p2.objects = (p2.objects || []).map((o) => (o.file ? { ...o, file: path.join(dir, o.file) } : o));
      fs.writeFileSync(projFile, JSON.stringify(p2), "utf8");
    }
    await runBlender(path.join(dir, pj.script || "scene.py"), [projFile, frames]);
    const target = preview ? path.join(CACHE, `${scene}_preview_${Date.now()}.mp4`) : out;
    const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-framerate", String(pj.fps || 30), "-i", path.join(frames, "frame_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-movflags", "+faststart", target], { timeoutMs: 3600e3 });
    if (r.code !== 0) throw new ToolError(`ffmpeg (frames → mp4): ${r.err.trim()}`);
    fs.rmSync(frames, { recursive: true, force: true });
    command = `blender -b --factory-startup -P Production/${scene}_3d/${pj.script || "scene.py"} -- project.json <frames> && ffmpeg -framerate ${pj.fps} -i frame_%04d.png -c:v libx264 -crf 16`;
    if (preview) return { out: target, preview: true };
  } else {
    if (preview) throw new ToolError("Para prévia de Three.js use: hyperframes snapshot <pasta> (ou vw frame depois de registrar).");
    const r = await hfCmd(["render", dir, "-o", out], { timeoutMs: 3600e3 });
    if (r.code !== 0 || !fs.existsSync(out)) throw new ToolError(`hyperframes render falhou: ${(r.err || r.out).slice(-500)}`);
    command = `hyperframes render Production/${scene}_3d -o ${next.ref}`;
  }
  const info = await probe(out);
  logUsage({ tool: pj.kind === "blender" ? "blender" : "threejs-hyperframes", category: "3d", scene, wall_seconds: (Date.now() - t0) / 1000, cost: 0 });
  return { out, ref: next.ref, version: next.version, duration: info.duration, kind: pj.kind, command, tool: pj.kind === "blender" ? "Blender" : "Three.js + HyperFrames" };
}

const s_ = (v) => (v === undefined || v === true ? undefined : String(v));
export async function threeDCommand(root, [sub, ...args], o) {
  if (sub === "blender") {
    const [script] = args;
    const extra = o.args ? [String(o.args)] : [];
    const r = await runBlender(path.resolve(script), [...extra, ...(o.out ? [path.resolve(String(o.out))] : [])]);
    return console.log(r.out.trim().split(/\r?\n/).at(-1));
  }
  if (sub === "new") {
    const [s, e, scene] = args;
    const dir = await newProject(s, e, scene, { kind: s_(o.kind) || "blender", force: !!o.force });
    return console.log(`Projeto 3D criado: ${path.relative(root, dir)} (edite project.json / scene.py ou index.html; depois: vw 3d render ${s} ${e} ${scene})`);
  }
  if (sub === "render") {
    const [s, e, scene] = args;
    const r = await renderProject(s, e, scene, { preview: !!o.preview });
    if (r.preview) return console.log(`Prévia (25%): ${r.out}`);
    console.log(`Renderizado: ${r.ref} (${r.duration?.toFixed(2)} s, ${r.tool})`);
    console.log(`Registre: vw ${r.version > 1 ? "replace-segment" : "add-segment"} ${s} ${e} ${scene} ${r.ref} --method 3d --tool "${r.tool}" --source Production/${scene}_3d --command "${r.command}"`);
    return;
  }
  throw new ToolError(`3d ${sub}? (blender | new | render)`);
}
