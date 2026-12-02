// Inicia o servidor do editor (se ainda não estiver rodando) e abre a interface numa janela de aplicativo
// (Edge/Chrome em modo --app). Uso: node Application/launcher.mjs [--no-browser]

import { spawn } from "node:child_process";
import fs from "node:fs";
import { loadConfig, startServer } from "./server.mjs";

const cfg = loadConfig();
const url = `http://${cfg.host}:${cfg.port}/`;

async function alreadyRunning() {
  try {
    const r = await fetch(`${url}api/info`, { signal: AbortSignal.timeout(1500) });
    return r.ok && typeof (await r.json()).editor_version === "string";
  } catch {
    return false;
  }
}

function openBrowser(target) {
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
  if (exe) {
    spawn(exe, [`--app=${target}`, "--window-size=1600,960"], { detached: true, stdio: "ignore" }).unref();
  } else if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
  }
}

const noBrowser = process.argv.includes("--no-browser");
if (await alreadyRunning()) {
  console.log(`O editor já está rodando em ${url}`);
  if (!noBrowser) openBrowser(url);
} else {
  try {
    await startServer();
  } catch (e) {
    console.error(e.code === "EADDRINUSE" ? `A porta ${cfg.port} está ocupada por outro programa. Altere "port" em Configuration/editor.config.json.` : e.message);
    process.exit(1);
  }
  if (!noBrowser) openBrowser(url);
  console.log("Feche esta janela para encerrar o editor.");
}
