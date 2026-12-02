// Abrir o servidor do editor e janelas do navegador a partir da CLI (o Claude usa isso para abrir o preview).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { EDITOR_ROOT } from "../Core/paths.mjs";
import { readJsonIfExists } from "../Core/jsonStore.mjs";

export function serverConfig() {
  const cfg = { host: "127.0.0.1", port: 3100, ...(readJsonIfExists(path.join(EDITOR_ROOT, "Configuration", "editor.config.json")) ?? {}) };
  if (process.env.PORT) cfg.port = Number(process.env.PORT);
  return { ...cfg, url: `http://${cfg.host}:${cfg.port}` };
}

export async function serverInfo(base = serverConfig().url) {
  try {
    const r = await fetch(`${base}/api/info`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j.editor_version === "string" ? j : null;
  } catch {
    return null;
  }
}

/** Garante o servidor rodando em segundo plano (processo independente). */
export async function ensureServer() {
  const { url } = serverConfig();
  if (await serverInfo(url)) return { url, started: false };
  const logDir = path.join(EDITOR_ROOT, "Cache");
  fs.mkdirSync(logDir, { recursive: true });
  const log = fs.openSync(path.join(logDir, "server.log"), "a");
  spawn(process.execPath, [path.join(EDITOR_ROOT, "Application", "server.mjs")], { detached: true, stdio: ["ignore", log, log], windowsHide: true, cwd: EDITOR_ROOT }).unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await serverInfo(url)) return { url, started: true };
  }
  throw new Error(`O servidor do editor não respondeu em ${url}. Veja Video_Editor/Cache/server.log.`);
}

export async function stopServer() {
  const { url } = serverConfig();
  if (!(await serverInfo(url))) return false;
  try {
    await fetch(`${url}/api/shutdown`, { method: "POST" });
  } catch {}
  return true;
}

export function openBrowser(target) {
  const candidates =
    process.platform === "win32"
      ? [
          `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
          `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
          `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
        ]
      : ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"];
  const exe = candidates.find((p) => p && fs.existsSync(p));
  if (exe) spawn(exe, [`--app=${target}`, "--window-size=1500,950"], { detached: true, stdio: "ignore" }).unref();
  else if (process.platform === "win32") spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore" }).unref();
  else spawn(process.platform === "darwin" ? "open" : "xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
  return exe ?? "navegador padrão";
}

/** Caminho do Chrome/Edge local (para Remotion/HyperFrames não precisarem baixar navegador). */
export function localChrome() {
  return [
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ].find((p) => p && fs.existsSync(p)) ?? null;
}
