// Resolução segura de caminhos dentro do workspace.
// Todo caminho de mídia em manifestos é RELATIVO. Prefixos aceitos:
//   "Generated_Clips/a.mp4"      -> relativo à pasta do episódio
//   "@series/Series_References/Voices/x.wav" -> relativo à pasta da série
//   "@shared/Music/tema.mp3"     -> relativo a Shared_Resources/
//   "@workspace/qualquer/coisa"  -> relativo à raiz do workspace
// Nenhum caminho pode sair da raiz do workspace.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

export function isSafeId(id) {
  return typeof id === "string" && ID_RE.test(id) && !id.includes("..");
}

export function assertSafeId(id, what = "id") {
  if (!isSafeId(id)) {
    throw new UserError(
      `${what} inválido: "${id}". Use apenas letras, números, "_", "-" ou "." (sem espaços, máx. 80).`,
    );
  }
}

/** Erro com mensagem destinada ao usuário (exibida sem stack). */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.userFacing = true;
    this.status = status;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const EDITOR_ROOT = path.resolve(here, "..");

/** Localiza a raiz do workspace (pasta com Workspace_Configuration/workspace.json). */
export function findWorkspaceRoot(start = EDITOR_ROOT) {
  if (process.env.VIDEO_WORKSPACE) {
    const p = path.resolve(process.env.VIDEO_WORKSPACE);
    if (!fs.existsSync(path.join(p, "Workspace_Configuration", "workspace.json"))) {
      throw new Error(`VIDEO_WORKSPACE=${p} não contém Workspace_Configuration/workspace.json`);
    }
    return p;
  }
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, "Workspace_Configuration", "workspace.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    "Raiz do workspace não encontrada (procurei Workspace_Configuration/workspace.json acima de " +
      start +
      "). Defina a variável VIDEO_WORKSPACE.",
  );
}

export function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function seriesDir(root, seriesId) {
  assertSafeId(seriesId, "ID da série");
  return path.join(root, "Series", seriesId);
}

export function episodeDir(root, seriesId, episodeId) {
  assertSafeId(episodeId, "ID do episódio");
  return path.join(seriesDir(root, seriesId), "Episodes", episodeId);
}

/** Caminho relativo à raiz do workspace, sempre com "/". */
export function toWorkspaceRel(root, abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

/** Converte caminho relativo ao workspace (vindo da interface) para absoluto, com checagem. */
export function fromWorkspaceRel(root, rel) {
  if (typeof rel !== "string" || rel === "" || rel.includes("\0")) {
    throw new UserError("Caminho vazio ou inválido.");
  }
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) {
    throw new UserError(`Caminho absoluto não permitido: ${rel}`);
  }
  const abs = path.resolve(root, rel);
  if (!isInside(root, abs)) throw new UserError(`Caminho fora do workspace: ${rel}`, 403);
  return abs;
}

/**
 * Resolve uma referência de mídia de um manifesto.
 * @returns {{ok:true, abs:string, rel:string} | {ok:false, error:string}}
 */
export function resolveMediaRef(ref, ctx) {
  if (typeof ref !== "string" || ref.trim() === "") return { ok: false, error: "caminho vazio" };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) {
    return { ok: false, error: `URLs não são suportadas como fonte ("${ref}"). Baixe o arquivo para a pasta do episódio.` };
  }
  if (path.isAbsolute(ref) || /^[a-zA-Z]:/.test(ref) || ref.startsWith("\\\\")) {
    return { ok: false, error: `caminho absoluto não permitido ("${ref}"). Use caminho relativo à pasta do episódio.` };
  }
  let base = ctx.episodeDir;
  let rest = ref;
  const m = /^@(series|shared|workspace)\/(.*)$/.exec(ref);
  if (m) {
    rest = m[2];
    if (m[1] === "series") base = ctx.seriesDir;
    else if (m[1] === "shared") base = path.join(ctx.root, "Shared_Resources");
    else base = ctx.root;
  } else if (ref.startsWith("@")) {
    return { ok: false, error: `prefixo desconhecido em "${ref}" (use @series/, @shared/ ou @workspace/)` };
  }
  if (!base) return { ok: false, error: `não há contexto para resolver "${ref}"` };
  const abs = path.resolve(base, rest);
  if (!isInside(ctx.root, abs)) return { ok: false, error: `caminho sai do workspace ("${ref}")` };
  return { ok: true, abs, rel: toWorkspaceRel(ctx.root, abs) };
}

export function episodeContext(root, seriesId, episodeId) {
  return {
    root,
    seriesId,
    episodeId,
    seriesDir: seriesDir(root, seriesId),
    episodeDir: episodeDir(root, seriesId, episodeId),
  };
}

export const VIDEO_EXT = [".mp4", ".mov", ".webm", ".mkv", ".m4v"];
export const AUDIO_EXT = [".wav", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac"];
export const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
export const TEXT_EXT = [".md", ".txt", ".json", ".srt", ".vtt", ".csv", ".yaml", ".yml"];

export function mediaTypeOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXT.includes(ext)) return "video";
  if (AUDIO_EXT.includes(ext)) return "audio";
  if (IMAGE_EXT.includes(ext)) return "image";
  if (TEXT_EXT.includes(ext)) return "text";
  return "other";
}
