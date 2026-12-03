// Openverse (openverse.org): acervo aberto de áudio (Freesound, Jamendo, ccMixter…). Sem conta, sem custo.
// Só licenças CC0 e CC BY (nunca NC/SA/ND). CC BY exige crédito: registrado em CREDITS.md ao lado do arquivo.
// Limite anônimo: ~20 buscas/min, 200/dia — erros 429 bloqueiam a ferramenta temporariamente.

import fs from "node:fs";
import path from "node:path";
import { ToolError, logUsage, markLimited } from "../Integrations/registry.mjs";

const API = "https://api.openverse.org/v1/audio/";
const UA = { "User-Agent": "video-workspace/1.0 (local)" };

/** category: "sound_effect" | "music"; duração em segundos. */
export async function search(q, { category = null, minDur = 0, maxDur = 1e9, pageSize = 20 } = {}) {
  pageSize = Math.min(20, pageSize); // limite do acesso anônimo
  const u = new URL(API);
  u.searchParams.set("q", q);
  u.searchParams.set("license", "cc0,by");
  u.searchParams.set("page_size", String(pageSize));
  if (category) u.searchParams.set("category", category);
  const r = await fetch(u, { headers: UA });
  if (r.status === 429) {
    markLimited("openverse", "limite de buscas (429)", 1);
    throw new ToolError("Openverse: limite de buscas atingido (tente em alguns minutos).");
  }
  if (!r.ok) throw new ToolError(`Openverse ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  logUsage({ tool: "openverse", category: "audio", query: q, cost: 0 });
  return j.results
    .filter((x) => ["cc0", "by"].includes(String(x.license).toLowerCase()))
    .map((x) => ({ id: x.id, title: x.title, creator: x.creator, license: x.license, license_version: x.license_version, duration: x.duration ? x.duration / 1000 : null, url: x.url, filetype: x.filetype, source: x.foreign_landing_url, provider: x.provider, attribution: x.attribution }))
    .filter((x) => x.url && (x.duration == null || (x.duration >= minDur && x.duration <= maxDur)));
}

/** Baixa um resultado para `dir/<nome>.<ext>` (nunca sobrescreve) e acrescenta o crédito em dir/CREDITS.md. */
export async function download(item, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = (item.filetype || path.extname(new URL(item.url).pathname).slice(1) || "mp3").toLowerCase().replace(/^mp3d+$/, "mp3"); // Jamendo rotula "mp32"
  let out = path.join(dir, `${name}.${ext}`);
  for (let v = 2; fs.existsSync(out); v++) out = path.join(dir, `${name}_v${String(v).padStart(3, "0")}.${ext}`);
  const r = await fetch(item.url, { headers: UA, redirect: "follow" });
  if (!r.ok) throw new ToolError(`download ${r.status}: ${item.url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) throw new ToolError(`arquivo vazio/inválido: ${item.url}`);
  fs.writeFileSync(out, buf);
  const credit = item.attribution || `"${item.title}" by ${item.creator} — ${item.license.toUpperCase()} ${item.license_version || ""} — ${item.source}`;
  const cf = path.join(dir, "CREDITS.md");
  if (!fs.existsSync(cf)) fs.writeFileSync(cf, "# Créditos de áudio (Openverse — CC0 / CC BY)\n\nCC BY exige crédito onde o vídeo for publicado.\n\n", "utf8");
  fs.appendFileSync(cf, `- \`${path.basename(out)}\` — ${credit} (licença: ${item.license.toUpperCase()}${item.license_version ? " " + item.license_version : ""}; fonte: ${item.source})\n`, "utf8");
  return { file: out, credit, license: item.license };
}
