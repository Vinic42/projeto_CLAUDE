// Leitura/escrita segura de JSON: escrita atômica (arquivo temporário + rename) e backups.

import fs from "node:fs";
import path from "node:path";
import { UserError } from "./paths.mjs";

export function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") throw new UserError(`Arquivo não encontrado: ${file}`, 404);
    throw e;
  }
  return parseJsonText(text, file);
}

export function parseJsonText(text, file = "JSON") {
  try {
    return JSON.parse(text.replace(/^﻿/, ""));
  } catch (e) {
    throw new UserError(`JSON inválido em ${file}: ${e.message}`);
  }
}

export function readJsonIfExists(file) {
  return fs.existsSync(file) ? readJson(file) : null;
}

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

export function timestamp(d = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Caminho que ainda não existe: base.ext, base_2.ext, base_3.ext... */
export function uniquePath(file) {
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length || undefined);
  for (let i = 2; ; i++) {
    const cand = `${base}_${i}${ext}`;
    if (!fs.existsSync(cand)) return cand;
  }
}

/** Copia `file` para `historyDir/<nome>_<timestamp>.<ext>` (nunca sobrescreve). Retorna o caminho ou null. */
export function backupFile(file, historyDir, prefix) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(historyDir, { recursive: true });
  const ext = path.extname(file);
  const name = prefix ?? path.basename(file, ext);
  const dest = uniquePath(path.join(historyDir, `${name}_${timestamp()}${ext}`));
  fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
  return dest;
}
