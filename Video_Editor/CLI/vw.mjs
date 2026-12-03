#!/usr/bin/env node
// vw — ferramenta de linha de comando do workspace (usada pelo usuário e pela IA de produção).
// Execute sem argumentos para ver a ajuda:  node Video_Editor/CLI/vw.mjs

import fs from "node:fs";
import path from "node:path";
import { EDITOR_VERSION, MANIFEST_VERSION } from "../Core/version.mjs";
import { UserError, assertSafeId, episodeContext, findWorkspaceRoot, isSafeId, seriesDir } from "../Core/paths.mjs";
import { backupFile, readJson, readJsonIfExists, writeJsonAtomic } from "../Core/jsonStore.mjs";
import { migrateManifest, validateManifest } from "../Core/manifest.mjs";
import { episodeFiles } from "../Core/editModel.mjs";
import { loadReview, exportReport } from "../Core/review.mjs";
import { buildReviewReport, formatTimestamp, isOpen, statusLabel, typeLabel } from "../Core/reviewReport.mjs";
import { buildManifestFromFiles, createEpisode, createSeries, listEpisodes, listWorkspace, replaceSegment } from "../Core/workspace.mjs";
import { checkFfmpeg, probe } from "../Media_Engine/ffmpeg.mjs";
import { productionCommands, PRODUCTION_HELP } from "./production.mjs";

const HELP = `vw ${EDITOR_VERSION} — ferramentas do workspace de vídeo

Séries e episódios
  list                                         Lista séries e episódios
  new-series <id> [--name N] [--description D] [--width W --height H --fps F --aspect 9:16]
  new-episode <série> [--number N] [--title T]
  add-ref <série> character|voice|environment <id>   Cria item de referência a partir do modelo

Consulta (para a IA)
  context <série>                              Resumo das referências permanentes da série
  episode-info <série> <episódio>              Segmentos, arquivos, status e problemas abertos

Manifesto
  validate <série> <episódio>                  Valida o manifesto (estrutura, arquivos, durações reais)
  validate --file <manifest.json> --series <s> --episode <e>
  build-manifest <série> <episódio> [--dry-run]   Gera/atualiza o manifesto a partir dos arquivos (backup automático)
  replace-segment <série> <episódio> <segment_id> <novo_arquivo> [--reason R] [--no-ripple]
  migrate <série> <episódio>                   Regrava manifesto antigo no formato atual (com backup)
  probe <arquivo>                              Metadados reais de um arquivo de mídia

Revisão
  report <série> <episódio> [--all|--unverified] [--save]   Relatório de revisão para a IA
${PRODUCTION_HELP}`;

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) opt[k] = true;
      else {
        opt[k] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { pos, opt };
}

const need = (v, what) => {
  if (v === undefined || v === true) throw new UserError(`Falta o argumento: ${what}\n\n${HELP}`);
  return v;
};

function printValidation(v) {
  const icon = { errors: "ERRO ", warnings: "AVISO", infos: "info " };
  for (const k of ["errors", "warnings", "infos"]) for (const m of v[k]) console.log(`  ${icon[k]} ${m.message}${m.path ? `  [${m.path}]` : ""}`);
  console.log(`\n${v.ok ? "OK" : "INVÁLIDO"} — ${v.errors.length} erro(s), ${v.warnings.length} aviso(s), ${v.infos.length} info(s). Duração: ${formatTimestamp(v.duration ?? 0)}`);
}

function firstLines(file, n = 6) {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("<!--")).slice(0, n);
  } catch {
    return [];
  }
}

function listRefItems(dir, jsonName) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_TEMPLATE_"))
    .map((d) => {
      const j = readJsonIfExists(path.join(dir, d.name, jsonName)) ?? {};
      const files = fs.existsSync(path.join(dir, d.name)) ? fs.readdirSync(path.join(dir, d.name), { recursive: true }).filter((f) => !String(f).endsWith(".json")) : [];
      return { id: d.name, data: j, files };
    });
}

const commands = {
  async list(root) {
    const series = listWorkspace(root);
    if (!series.length) return console.log("Nenhuma série. Crie com: vw new-series <id> --name \"Nome\"");
    for (const s of series) {
      console.log(`\n${s.series_id} — ${s.name}${s.error ? `  (!) ${s.error}` : ""}`);
      for (const e of s.episodes) {
        console.log(`  ${e.episode_id}  ${e.status.padEnd(10)} ${String(e.clips).padStart(3)} clipes  ${formatTimestamp(e.duration)}  ${e.issues_open} problema(s) aberto(s)  ${e.title ?? ""}`);
      }
    }
  },

  async "new-series"(root, [id], o) {
    const settings = {};
    if (o.width || o.height) settings.resolution = { width: Number(need(o.width, "--width")), height: Number(need(o.height, "--height")) };
    if (o.fps) settings.frame_rate = Number(o.fps);
    if (o.aspect) settings.aspect_ratio = String(o.aspect);
    const r = createSeries(root, { series_id: need(id, "<id>"), name: o.name === true ? undefined : o.name, description: o.description === true ? "" : o.description, settings });
    console.log(`Série criada: ${path.relative(root, r.dir)}`);
  },

  async "new-episode"(root, [s], o) {
    const r = createEpisode(root, need(s, "<série>"), { number: o.number, title: o.title === true ? "" : o.title });
    console.log(`Episódio criado: ${path.relative(root, r.dir)}`);
  },

  async "add-ref"(root, [s, kind, id]) {
    const map = { character: ["Characters", "_TEMPLATE_character", "character.json", "character_id"], voice: ["Voices", "_TEMPLATE_voice", "voice.json", "voice_id"], environment: ["Environments", "_TEMPLATE_environment", "environment.json", "environment_id"] };
    const m = map[need(kind, "character|voice|environment")];
    if (!m) throw new UserError("Tipo deve ser character, voice ou environment.");
    assertSafeId(need(id, "<id>"), "ID");
    const base = path.join(seriesDir(root, need(s, "<série>")), "Series_References", m[0]);
    const dest = path.join(base, id);
    if (fs.existsSync(dest)) throw new UserError(`Já existe: ${path.relative(root, dest)}`);
    let tpl = path.join(base, m[1]);
    if (!fs.existsSync(tpl)) tpl = path.join(root, "Workspace_Configuration", "Templates", "Series", "Series_References", m[0], m[1]);
    fs.cpSync(tpl, dest, { recursive: true, errorOnExist: true, force: false });
    const jf = path.join(dest, m[2]);
    const j = readJson(jf);
    j[m[3]] = id;
    writeJsonAtomic(jf, j);
    console.log(`Criado: ${path.relative(root, dest)} — preencha ${m[2]} e adicione as referências.`);
  },

  async context(root, [s]) {
    const sDir = seriesDir(root, need(s, "<série>"));
    const meta = readJsonIfExists(path.join(sDir, "Series_Data", "series.json"));
    if (!meta) throw new UserError(`Série não encontrada: ${s}`);
    const R = path.join(sDir, "Series_References");
    const rel = (p) => path.relative(root, p).split(path.sep).join("/");
    console.log(`SÉRIE ${meta.series_id} — ${meta.name}\n${meta.description ?? ""}`);
    console.log(`Formato padrão: ${JSON.stringify(meta.default_settings)}`);
    console.log(`Referências: ${rel(R)}/\n`);
    console.log("PERSONAGENS");
    for (const c of listRefItems(path.join(R, "Characters"), "character.json")) {
      console.log(`  - ${c.id}: ${c.data.name ?? ""} — ${c.data.visual?.summary ?? ""}`);
      if (c.data.consistency_rules?.length) console.log(`      regras: ${c.data.consistency_rules.join(" | ")}`);
      if (c.data.voice_id) console.log(`      voz: ${c.data.voice_id}`);
      if (c.files.length) console.log(`      arquivos: ${c.files.join(", ")}`);
    }
    console.log("VOZES");
    for (const v of listRefItems(path.join(R, "Voices"), "voice.json")) {
      console.log(`  - ${v.id}: ${v.data.character_id ?? ""} ${v.data.description ?? ""} | ferramenta: ${v.data.preferred_engine ? `${v.data.preferred_engine} ${v.data.engines?.[v.data.preferred_engine]?.voice ?? ""}` : `${v.data.tool?.name || "?"} ${v.data.tool?.voice_name_or_id ?? ""}`}`);
      if (v.files.length) console.log(`      amostras: ${v.files.join(", ")}`);
    }
    console.log("CENÁRIOS");
    for (const e of listRefItems(path.join(R, "Environments"), "environment.json")) console.log(`  - ${e.id}: ${e.data.name ?? ""} — ${e.data.description ?? ""}`);
    for (const [label, idx] of [["VÍDEOS DE REFERÊNCIA", "Reference_Videos"], ["IMAGENS DE REFERÊNCIA", "Reference_Images"]]) {
      const items = readJsonIfExists(path.join(R, idx, "index.json"))?.items ?? [];
      console.log(`${label} (${items.length} catalogados)`);
      for (const it of items) console.log(`  - ${it.file}: ${it.title ?? it.subject ?? ""} ${it.purpose ? `[${[].concat(it.purpose).join(", ")}]` : ""} ${it.what_to_adapt ?? it.notes ?? ""}`);
    }
    console.log("\nARQUIVOS DE TEXTO (leia os relevantes antes de produzir):");
    for (const sub of ["Visual_Style", "Story_Information", "Continuity_Notes"]) {
      const dir = path.join(R, sub);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((n) => /\.(md|json|txt)$/i.test(n))) console.log(`  - ${rel(path.join(dir, f))}`);
    }
    const pend = firstLines(path.join(R, "Continuity_Notes", "pending_suggestions.md"), 20).filter((l) => l.startsWith("- [ ]"));
    if (pend.length) console.log(`\nSUGESTÕES PENDENTES DE DECISÃO DO USUÁRIO:\n${pend.map((l) => "  " + l).join("\n")}`);
    console.log("\nEPISÓDIOS");
    for (const e of listEpisodes(root, s)) console.log(`  - ${e.episode_id} [${e.status}] ${e.title ?? ""}`);
  },

  async "episode-info"(root, [s, e]) {
    const c = episodeContext(root, need(s, "<série>"), need(e, "<episódio>"));
    const f = episodeFiles(c.episodeDir);
    const meta = readJsonIfExists(f.episodeMeta) ?? {};
    console.log(`${s}/${e} — ${meta.title ?? ""} [${meta.status ?? "?"}]`);
    if (fs.existsSync(f.manifest)) {
      const v = await validateManifest(readJson(f.manifest), c, { probe });
      console.log(`Manifesto rev ${v.meta?.revision ?? "?"} — ${v.ok ? "válido" : `${v.errors.length} erro(s)`} — duração ${formatTimestamp(v.duration)}`);
      for (const sg of v.segments) console.log(`  segmento ${sg.segment_id} v${sg.version ?? 1} [${sg.generation_status ?? "?"}/${sg.review_status ?? "?"}] ${sg.current_source ?? ""} ${sg.scene_description ? "— " + sg.scene_description : ""}`);
      for (const t of v.timeline.tracks) {
        console.log(`  trilha ${t.track_id} (${t.track_type}/${t.role})`);
        for (const cl of t.clips) console.log(`    ${formatTimestamp(cl.timeline_start)}  ${cl.clip_id.padEnd(24)} ${cl.source} [${cl.source_in}–${cl.source_out}]${cl.missing ? "  (AUSENTE)" : ""}`);
      }
    } else console.log("Sem manifesto.");
    console.log(`Edição salva no editor: ${fs.existsSync(f.edit) ? "sim (Project_Data/edit.json)" : "não"}`);
    const rv = loadReview(c.episodeDir, s, e);
    const open = rv.issues.filter(isOpen);
    console.log(`Problemas: ${open.length} aberto(s) de ${rv.issues.length}`);
    for (const i of open) console.log(`  ${i.id} ${formatTimestamp(i.timestamp)} ${i.segment_id ?? "-"} ${typeLabel(i.type)} [${statusLabel(i.status)}]: ${i.description}`);
  },

  async validate(root, [s, e], o) {
    let raw;
    let ctx;
    if (o.file) {
      raw = readJson(path.resolve(o.file));
      const ss = o.series ?? raw.series_id;
      const ee = o.episode ?? raw.episode_id;
      if (!isSafeId(ss) || !isSafeId(ee)) throw new UserError("Informe --series e --episode para resolver os caminhos.");
      ctx = episodeContext(root, ss, ee);
    } else {
      ctx = episodeContext(root, need(s, "<série>"), need(e, "<episódio>"));
      raw = readJson(episodeFiles(ctx.episodeDir).manifest);
    }
    const v = await validateManifest(raw, ctx, { probe });
    printValidation(v);
    process.exitCode = v.ok ? 0 : 1;
  },

  async "build-manifest"(root, [s, e], o) {
    const r = await buildManifestFromFiles(root, need(s, "<série>"), need(e, "<episódio>"), { probe, write: !o["dry-run"] });
    for (const l of r.report.placed) console.log(`  + ${l}`);
    for (const l of r.report.unplaced) console.log(`  ? não posicionado automaticamente: ${l}`);
    for (const l of r.report.warnings) console.log(`  ! ${l}`);
    for (const l of r.report.old_versions) console.log(`  · versão antiga preservada: ${l}`);
    if (o["dry-run"]) console.log("\n(dry-run) Nada foi gravado.\n" + JSON.stringify(r.manifest, null, 2));
    else console.log(`\nManifesto gravado (revisão ${r.manifest.revision}). Duração do vídeo: ${formatTimestamp(r.duration)}${r.backup ? `. Backup: Project_Data/History/${r.backup}` : ""}`);
  },

  async "replace-segment"(root, [s, e, seg, file], o) {
    const r = await replaceSegment(root, need(s, "<série>"), need(e, "<episódio>"), need(seg, "<segment_id>"), need(file, "<novo_arquivo>"), { probe, reason: o.reason === true ? "" : o.reason ?? "", ripple: !o["no-ripple"] });
    console.log(`Segmento ${seg} agora na versão ${r.segment.version}: ${r.segment.current_source}`);
    for (const c of r.changes) console.log(`  clipe ${c.clip_id} (${c.track_id}) atualizado; variação de duração ${c.delta >= 0 ? "+" : ""}${c.delta} s`);
    for (const w of r.warnings) console.log(`  ! ${w}`);
    console.log(`Backup do manifesto anterior: Project_Data/History/${r.backup}. Arquivo antigo preservado.`);
  },

  async migrate(root, [s, e]) {
    const c = episodeContext(root, need(s, "<série>"), need(e, "<episódio>"));
    const f = episodeFiles(c.episodeDir);
    const mig = migrateManifest(readJson(f.manifest));
    if (!mig.migrated) return console.log(`Manifesto já está na versão atual (${MANIFEST_VERSION}). Nada a fazer.`);
    const b = backupFile(f.manifest, f.history, "manifest");
    writeJsonAtomic(f.manifest, mig.manifest);
    console.log(`Migrado de v${mig.from} para v${MANIFEST_VERSION}. Backup: ${path.basename(b)}`);
  },

  async probe(root, [file]) {
    console.log(JSON.stringify(await probe(path.resolve(need(file, "<arquivo>"))), null, 2));
  },

  async report(root, [s, e], o) {
    const c = episodeContext(root, need(s, "<série>"), need(e, "<episódio>"));
    const f = episodeFiles(c.episodeDir);
    const rv = loadReview(c.episodeDir, s, e);
    const m = readJsonIfExists(f.manifest) ?? {};
    const meta = readJsonIfExists(f.episodeMeta) ?? {};
    const text = buildReviewReport({ seriesId: s, episodeId: e, title: meta.title || m.title, issues: rv.issues, segments: m.segments ?? [], editorVersion: EDITOR_VERSION }, o.all ? "all" : o.unverified ? "unverified" : "open");
    console.log(text);
    if (o.save) console.log(`Salvo em: ${path.relative(root, exportReport(c.episodeDir, text))}`);
  },
};

Object.assign(commands, productionCommands);

// Arsenal externo (download/transcrição/análise de referências, vozes, 3D, gerenciador de ferramentas).
// Opcional: se External_Tools/ não existir, o vw continua funcionando só com os comandos acima.
const XT_URL = new URL("../../External_Tools/Integrations/cli.mjs", import.meta.url);
let XT_HELP = "";
if (fs.existsSync(XT_URL)) {
  try {
    const xt = await import(XT_URL);
    Object.assign(commands, xt.xtCommands);
    XT_HELP = xt.XT_HELP;
  } catch (e) {
    XT_HELP = `
(Arsenal externo indisponível: ${e.message})`;
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") return console.log(HELP + XT_HELP);
  const fn = commands[cmd];
  if (!fn) throw new UserError(`Comando desconhecido: ${cmd}\n\n${HELP}`);
  const { pos, opt } = parseArgs(rest);
  const root = findWorkspaceRoot();
  if (["validate", "build-manifest", "replace-segment", "probe", "episode-info", "render-final", "render-preview", "frame", "locate", "timeline", "add-segment", "edit", "preview"].includes(cmd)) {
    const ff = await checkFfmpeg();
    if (!ff.ffprobe) console.error(`AVISO: ${ff.error}`);
  }
  await fn(root, pos, opt);
}

main().catch((e) => {
  console.error(e.userFacing ? `Erro: ${e.message}` : e.stack);
  process.exitCode = 1;
});
