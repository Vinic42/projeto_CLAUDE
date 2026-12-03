// Gerenciador central das ferramentas externas: cadastro, disponibilidade, credenciais, cotas, consumo,
// escolha com alternativas e bloqueio de uso pago sem autorização.
// Estado dinâmico em External_Tools/Logs/ (não versionado): status.json, usage.jsonl, authorizations.json.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const XT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const APP_ROOT = path.resolve(XT_ROOT, "..");
// Conteúdo (Series/, Shared_Resources/) — VIDEO_WORKSPACE permite testes num workspace temporário.
export const WS_ROOT = process.env.VIDEO_WORKSPACE ? path.resolve(process.env.VIDEO_WORKSPACE) : APP_ROOT;
export const RUNTIME = path.join(XT_ROOT, "Runtime");
export const LOGS = process.env.XT_LOGS ? path.resolve(process.env.XT_LOGS) : path.join(XT_ROOT, "Logs");
export const MODELS = path.join(RUNTIME, "models");

export class ToolError extends Error {
  constructor(msg) {
    super(msg);
    this.userFacing = true;
  }
}

export function loadRegistry() {
  return JSON.parse(fs.readFileSync(path.join(XT_ROOT, "Configuration", "tools.json"), "utf8"));
}

export function getTool(id) {
  const t = loadRegistry().tools.find((x) => x.id === id);
  if (!t) throw new ToolError(`Ferramenta não cadastrada: ${id}`);
  return t;
}

// ---------- segredos: variáveis de ambiente ou Configuration/secrets.env (ignorado pelo git) ----------
let secretsCache = null;
export function secret(name) {
  if (process.env[name]) return process.env[name];
  if (!secretsCache) {
    secretsCache = {};
    const f = path.join(XT_ROOT, "Configuration", "secrets.env");
    if (fs.existsSync(f)) {
      for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && m[2]) secretsCache[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    }
  }
  return secretsCache[name] || null;
}

// ---------- processos ----------
export function venvPython(venv) {
  return path.join(RUNTIME, "venvs", venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
}

export function pyEnv(extra = {}) {
  fs.mkdirSync(MODELS, { recursive: true });
  return {
    ...process.env,
    HF_HOME: path.join(MODELS, "huggingface"),
    TORCH_HOME: path.join(MODELS, "torch"),
    XDG_CACHE_HOME: path.join(MODELS, "cache"),
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    HF_HUB_DISABLE_TELEMETRY: "1",
    HF_HUB_DISABLE_SYMLINKS_WARNING: "1",
    HF_HUB_DISABLE_XET: "1", // o download via xet travou em 0 bytes nesta máquina (2026-12-02)
    ...(secret("HF_TOKEN") ? { HF_TOKEN: secret("HF_TOKEN") } : {}),
    ...extra,
  };
}

/** Executa um comando; stdout/stderr acumulados; `onErr` recebe progresso. */
export function exec(cmd, args, { env, cwd, timeoutMs = 0, onErr, input } = {}) {
  return new Promise((resolve) => {
    const outB = [];
    let err = "";
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, env: env ?? process.env, cwd });
    } catch (e) {
      return resolve({ code: -1, out: "", err: e.message });
    }
    const timer = timeoutMs ? setTimeout(() => child.kill(), timeoutMs) : null;
    child.stdout.on("data", (d) => outB.push(d));
    child.stderr.on("data", (d) => {
      err += d;
      onErr?.(String(d));
    });
    const out = () => Buffer.concat(outB).toString("utf8");
    if (input != null) {
      child.stdin.write(input);
      child.stdin.end();
    }
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      resolve({ code: -1, out: out(), err: e.code === "ENOENT" ? `${cmd} não encontrado` : e.message });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, out: out(), err });
    });
  });
}

/** Roda um script Python de External_Tools num venv; o script imprime UMA linha JSON final em stdout. */
export async function runPy(venv, script, args, { timeoutMs = 0, quiet = false, env } = {}) {
  const py = venvPython(venv);
  if (!fs.existsSync(py)) throw new ToolError(`Ambiente Python "${venv}" não instalado (${py}). Veja External_Tools/README.md → Instalação.`);
  const r = await exec(py, ["-I", "-X", "utf8", path.join(XT_ROOT, script), ...args], {
    env: pyEnv(env),
    timeoutMs,
    onErr: quiet ? null : (s) => {
      for (const l of s.split(/\r?\n/)) if (/^\[xt\]/.test(l)) process.stderr.write(l + "\n");
    },
  });
  const last = r.out.trim().split(/\r?\n/).filter(Boolean).at(-1);
  let j = null;
  try {
    j = last ? JSON.parse(last) : null;
  } catch {}
  if (r.code !== 0 || !j || j.ok === false) {
    const why = j?.error || r.err.trim().split(/\r?\n/).slice(-6).join("\n") || `código ${r.code}`;
    throw new ToolError(`${script} falhou: ${why}`);
  }
  return j;
}

// ---------- disponibilidade ----------
function findBlender() {
  const cands = [];
  if (process.env.BLENDER_PATH) cands.push(process.env.BLENDER_PATH);
  const pf = process.env.ProgramFiles || "C:/Program Files";
  const base = path.join(pf, "Blender Foundation");
  if (fs.existsSync(base)) for (const d of fs.readdirSync(base).sort().reverse()) cands.push(path.join(base, d, "blender.exe"));
  return cands.find((c) => fs.existsSync(c)) || null;
}
export const blenderPath = findBlender;

async function commandVersion(cmd) {
  const isWin = process.platform === "win32";
  const r = await exec(isWin ? "cmd.exe" : cmd, isWin ? ["/d", "/s", "/c", `${cmd} ${cmd === "ffmpeg" ? "-version" : "--version"}`] : [cmd === "ffmpeg" ? "-version" : "--version"], { timeoutMs: 20000 });
  return r.code === 0 ? (r.out || r.err).trim().split(/\r?\n/)[0] : null;
}

export async function checkTool(t) {
  const c = t.check || {};
  const res = { id: t.id, available: false, version: null, detail: "" };
  try {
    if (c.always) Object.assign(res, { available: true });
    else if (c.platform) Object.assign(res, { available: process.platform === c.platform, detail: process.platform });
    else if (c.env) {
      const has = !!secret(c.env);
      Object.assign(res, { available: has, detail: has ? "chave configurada" : `falta ${c.env} (Configuration/secrets.env ou variável de ambiente)` });
    } else if (c.venv) {
      const py = venvPython(c.venv);
      if (!fs.existsSync(py)) res.detail = `ambiente ${c.venv} não instalado`;
      else {
        const r = await exec(py, ["-I", "-X", "utf8", "-c", `import importlib.metadata as m, importlib.util as u, sys; n=sys.argv[1]; s=u.find_spec(n); print('OK' if s else 'NO')`, c.module], { env: pyEnv(), timeoutMs: 60000 });
        const ok = r.out.trim().startsWith("OK");
        let version = null;
        if (ok) {
          const dist = { yt_dlp: "yt-dlp", scenedetect: "scenedetect", whisperx: "whisperx", faster_whisper: "faster-whisper", kokoro: "kokoro", chatterbox: "chatterbox-tts", qwen_tts: "qwen-tts" }[c.module] || c.module;
          const v = await exec(py, ["-I", "-X", "utf8", "-c", "import importlib.metadata as m,sys; print(m.version(sys.argv[1]))", dist], { env: pyEnv(), timeoutMs: 30000 });
          version = v.code === 0 ? v.out.trim() : null;
        }
        Object.assign(res, { available: ok, version, detail: ok ? `venv ${c.venv}` : `módulo ${c.module} ausente no venv ${c.venv}` });
      }
    } else if (c.blender) {
      const b = findBlender();
      if (b) {
        const v = await exec(b, ["--version"], { timeoutMs: 60000 });
        Object.assign(res, { available: v.code === 0, version: v.out.trim().split(/\r?\n/)[0] || null, detail: b });
      } else res.detail = "Blender não encontrado (instale com winget ou defina BLENDER_PATH)";
    } else if (c.command) {
      const v = await commandVersion(c.command);
      const fileOk = !c.file || fs.existsSync(path.join(APP_ROOT, c.file));
      Object.assign(res, { available: !!v && fileOk, version: v, detail: !v ? `${c.command} não encontrado` : fileOk ? "" : `falta ${c.file}` });
    }
  } catch (e) {
    res.detail = e.message;
  }
  // Bloqueio temporário por cota esgotada / erro de limite.
  const st = readStatus()[t.id];
  if (res.available && st?.blocked_until && new Date(st.blocked_until) > new Date()) {
    res.available = false;
    res.detail = `bloqueado até ${st.blocked_until}: ${st.blocked_reason}`;
  }
  res.checked_at = new Date().toISOString();
  return res;
}

export async function checkAll({ category } = {}) {
  const tools = loadRegistry().tools.filter((t) => !category || t.category === category);
  const results = await Promise.all(tools.map((t) => checkTool(t)));
  const st = readStatus();
  for (const r of results) st[r.id] = { ...(st[r.id] || {}), available: r.available, version: r.version, detail: r.detail, checked_at: r.checked_at };
  writeStatus(st);
  return tools.map((t, i) => ({ tool: t, status: results[i] }));
}

// ---------- estado, consumo, autorizações ----------
function jsonFile(name, dflt) {
  const f = path.join(LOGS, name);
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return dflt;
  }
}
function writeJson(name, data) {
  fs.mkdirSync(LOGS, { recursive: true });
  const f = path.join(LOGS, name);
  fs.writeFileSync(f + ".tmp", JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(f + ".tmp", f);
}
export const readStatus = () => jsonFile("status.json", {});
export const writeStatus = (s) => writeJson("status.json", s);

export function markLimited(id, reason, hours = 24) {
  const st = readStatus();
  st[id] = { ...(st[id] || {}), blocked_until: new Date(Date.now() + hours * 3600e3).toISOString(), blocked_reason: reason };
  writeStatus(st);
}
export function clearLimit(id) {
  const st = readStatus();
  if (st[id]) delete st[id].blocked_until, delete st[id].blocked_reason;
  writeStatus(st);
}

/** Registra consumo (estimado ou oficial) por chamada. */
export function logUsage(entry) {
  fs.mkdirSync(LOGS, { recursive: true });
  fs.appendFileSync(path.join(LOGS, "usage.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n", "utf8");
}
export function readUsage({ tool, sinceDays = 31 } = {}) {
  const f = path.join(LOGS, "usage.jsonl");
  if (!fs.existsSync(f)) return [];
  const since = Date.now() - sinceDays * 86400e3;
  return fs
    .readFileSync(f, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((e) => e && (!tool || e.tool === tool) && new Date(e.at).getTime() >= since);
}

/** Autorização explícita do usuário para uso pago (com citação e limite). Nunca criada sem pedido do usuário no chat. */
export function authorizePaid(id, { quote, maxCredits, days = 30 }) {
  if (!quote || quote.trim().length < 3) throw new ToolError("Autorização de uso pago exige --quote com a mensagem exata do usuário.");
  if (!(Number(maxCredits) > 0)) throw new ToolError("Informe --max-credits (limite de créditos autorizado).");
  const a = jsonFile("authorizations.json", {});
  a[id] = { quote, max_credits: Number(maxCredits), granted_at: new Date().toISOString(), expires_at: new Date(Date.now() + days * 86400e3).toISOString(), used: 0 };
  writeJson("authorizations.json", a);
  return a[id];
}
export function revokePaid(id) {
  const a = jsonFile("authorizations.json", {});
  delete a[id];
  writeJson("authorizations.json", a);
}
export function paidAuthorization(id) {
  const a = jsonFile("authorizations.json", {})[id];
  if (!a || new Date(a.expires_at) < new Date() || a.used >= a.max_credits) return null;
  return a;
}
export function consumePaid(id, credits) {
  const a = jsonFile("authorizations.json", {});
  if (a[id]) a[id].used = (a[id].used || 0) + credits;
  writeJson("authorizations.json", a);
}

/**
 * Escolhe ferramenta de uma categoria: a preferida (se disponível) ou a próxima por prioridade.
 * Devolve { chosen, fallback_from, unavailable } — quem chama decide se a troca exige perguntar ao usuário.
 */
export async function choose(category, { prefer, exclude = [] } = {}) {
  const list = (await checkAll({ category })).filter((x) => !exclude.includes(x.tool.id));
  const avail = list.filter((x) => x.status.available).sort((a, b) => a.tool.priority - b.tool.priority);
  const pref = prefer ? list.find((x) => x.tool.id === prefer) : null;
  if (pref?.status.available) return { chosen: pref.tool, fallback_from: null, unavailable: [] };
  const alts = pref ? pref.tool.alternatives.map((id) => avail.find((x) => x.tool.id === id)).filter(Boolean) : [];
  const pick = alts[0] || avail[0];
  return { chosen: pick?.tool || null, fallback_from: pref ? { tool: pref.tool, reason: pref.status.detail } : null, unavailable: list.filter((x) => !x.status.available).map((x) => ({ id: x.tool.id, reason: x.status.detail })) };
}
