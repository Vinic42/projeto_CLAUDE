// Servidor local do Video_Editor (somente 127.0.0.1). Sem dependências externas: Node + FFmpeg.
// Serve a interface, a API do workspace e os arquivos de mídia (com suporte a Range para o player).
// Regras: o servidor NUNCA altera arquivos de mídia nem o manifesto de produção. Ele grava apenas
// Project_Data/edit.json (+History), Project_Data/episode.json, Review/*, Renders/* e séries/episódios novos.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDITOR_VERSION, MANIFEST_VERSION, EDIT_FORMAT_VERSION } from "../Core/version.mjs";
import { EDITOR_ROOT, UserError, assertSafeId, episodeContext, findWorkspaceRoot, fromWorkspaceRel, mediaTypeOf, resolveMediaRef, toWorkspaceRel } from "../Core/paths.mjs";
import { parseJsonText, readJsonIfExists, timestamp, uniquePath } from "../Core/jsonStore.mjs";
import { persistTracks, validateManifest, validateTimelineDoc } from "../Core/manifest.mjs";
import { applyManifestUpdates, buildEditDoc, compareWithManifest, episodeFiles, hashText, listHistory, readHistoryItem, saveEdit, validateEdit, withBase } from "../Core/editModel.mjs";
import { exportReport, loadReview, saveReview } from "../Core/review.mjs";
import { EPISODE_STATUSES, buildManifestFromFiles, createEpisode, createSeries, listWorkspace, mediaListing, setEpisodeMeta } from "../Core/workspace.mjs";
import { checkFfmpeg, configureMedia, probe, thumbnails, waveform } from "../Media_Engine/ffmpeg.mjs";
import { buildRenderPlan, cancelJob, getJob, startRender } from "../Media_Engine/render.mjs";
import { APPROVABLE, MANUAL_TRANSITIONS, approve, onAssemblyChanged, readEpisodeMeta, setState, stateLabel } from "../Core/episodeState.mjs";
import { loadAssembly } from "../Core/assembly.mjs";
import { renderFinal } from "./pipeline.mjs";

const CONFIG_FILE = path.join(EDITOR_ROOT, "Configuration", "editor.config.json");

export function loadConfig() {
  const cfg = { host: "127.0.0.1", port: 3100, ffmpeg_path: "", ffprobe_path: "", cache_dir: "Cache", ...(readJsonIfExists(CONFIG_FILE) ?? {}) };
  if (process.env.PORT) cfg.port = Number(process.env.PORT);
  return cfg;
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
};
const ISOMORPHIC_CORE = new Set(["timelineOps.mjs", "reviewReport.mjs", "version.mjs"]);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function readBody(req, limit = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new UserError("Requisição grande demais.", 413));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new UserError("Corpo da requisição não é JSON válido."));
      }
    });
    req.on("error", reject);
  });
}

function serveFile(req, res, abs, { cache = "no-store" } = {}) {
  let st;
  try {
    st = fs.statSync(abs);
    if (!st.isFile()) throw new Error();
  } catch {
    return sendJson(res, 404, { error: `Arquivo não encontrado: ${path.basename(abs)}` });
  }
  const type = TYPES[path.extname(abs).toLowerCase()] ?? "application/octet-stream";
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": cache, "Last-Modified": st.mtime.toUTCString() };
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : st.size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, st.size - Number(m[2]));
      end = st.size - 1;
    }
    if (!m || start >= st.size || end < start) {
      res.writeHead(416, { "Content-Range": `bytes */${st.size}` });
      return res.end();
    }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": st.size });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(abs).pipe(res);
}

export function createApp({ root }) {
  const reviewClients = new Map();
  const epCtx = (s, e) => {
    assertSafeId(s, "Série");
    assertSafeId(e, "Episódio");
    const c = episodeContext(root, s, e);
    if (!fs.existsSync(c.episodeDir)) throw new UserError(`Episódio não encontrado: ${s}/${e}`, 404);
    return c;
  };

  const pubValidation = (v) => ({ ok: v.ok, errors: v.errors, warnings: v.warnings, infos: v.infos });

  async function loadManifestState(c) {
    const f = episodeFiles(c.episodeDir);
    if (!fs.existsSync(f.manifest)) return { exists: false };
    const text = fs.readFileSync(f.manifest, "utf8");
    const hash = hashText(text);
    let raw;
    try {
      raw = parseJsonText(text, "Project_Data/manifest.json");
    } catch (e) {
      return { exists: true, hash, parseError: e.message, validation: { ok: false, errors: [{ code: "json", message: e.message, path: null }], warnings: [], infos: [] } };
    }
    const v = await validateManifest(raw, c, { probe });
    return { exists: true, hash, raw, v };
  }

  /** Resolve fontes de uma timeline vinda da interface para o render. */
  async function resolveForRender(c, tracks) {
    const out = [];
    for (const t of tracks) {
      const nt = { ...t, clips: [] };
      for (const cl of t.clips) {
        const r = resolveMediaRef(cl.source, c);
        if (!r.ok) throw new UserError(`Clipe "${cl.clip_id}": ${r.error}`);
        if (!fs.existsSync(r.abs)) throw new UserError(`Arquivo não encontrado para o render: ${cl.source}`);
        const info = await probe(r.abs);
        if (!info.ok) throw new UserError(`Não foi possível ler ${cl.source}: ${info.error}`);
        nt.clips.push({ ...cl, abs: r.abs, media_type: mediaTypeOf(r.abs), has_audio: !!info.audio });
      }
      out.push(nt);
    }
    return out;
  }

  const routes = {
    "GET /api/info": async () => {
      const ff = await checkFfmpeg();
      return { editor_version: EDITOR_VERSION, manifest_version: MANIFEST_VERSION, edit_format_version: EDIT_FORMAT_VERSION, workspace_root: root, ffmpeg: ff, statuses: EPISODE_STATUSES };
    },

    "GET /api/workspace": async () => ({ series: listWorkspace(root) }),

    "POST /api/series": async (q, b) => {
      const r = createSeries(root, { series_id: b.series_id, name: b.name, description: b.description, settings: b.settings });
      return { series_id: r.meta.series_id, folder: toWorkspaceRel(root, r.dir) };
    },

    "POST /api/episodes": async (q, b) => {
      assertSafeId(b.series_id, "Série");
      const r = createEpisode(root, b.series_id, { number: b.number, title: b.title });
      return { episode_id: r.episode_id, folder: toWorkspaceRel(root, r.dir) };
    },

    "GET /api/episode": async (q) => {
      const c = epCtx(q.s, q.e);
      const f = episodeFiles(c.episodeDir);
      const seriesMeta = readJsonIfExists(path.join(c.seriesDir, "Series_Data", "series.json")) ?? {};
      const meta = readEpisodeMeta(root, c.seriesId, c.episodeId);
      const man = await loadManifestState(c);
      const segments = man.v?.segments ?? [];
      let edit = { exists: fs.existsSync(f.edit) };
      let source = "manifest";
      let chosen = man.v ?? null;
      let markers = { in: null, out: null };
      if (edit.exists) {
        try {
          const raw = parseJsonText(fs.readFileSync(f.edit, "utf8"), "Project_Data/edit.json");
          const ev = await validateEdit(raw, c, segments, { probe });
          const comparison = man.v ? compareWithManifest(ev.timeline.tracks, man.v.timeline.tracks) : null;
          edit = {
            exists: true,
            saved_at: ev.edit.saved_at,
            editor_version: ev.edit.editor_version,
            base_manifest: ev.edit.base_manifest,
            manifest_changed: !!man.hash && ev.edit.base_manifest?.hash !== man.hash,
            comparison,
            validation: pubValidation(ev),
          };
          source = "edit";
          chosen = ev;
          markers = ev.edit.markers ?? markers;
        } catch (e) {
          if (!e.userFacing) throw e;
          edit = { exists: true, error: e.message };
        }
      }
      const tracks = chosen ? (source === "manifest" ? withBase(chosen.timeline.tracks) : chosen.timeline.tracks) : [];
      return {
        series: { series_id: c.seriesId, name: seriesMeta.name ?? c.seriesId },
        episode: { episode_id: c.episodeId, folder: toWorkspaceRel(root, c.episodeDir), meta },
        manifest: man.exists
          ? { exists: true, hash: man.hash, meta: man.v?.meta ?? null, parse_error: man.parseError ?? null, validation: man.v ? pubValidation(man.v) : man.validation }
          : { exists: false },
        edit,
        source,
        base_manifest: man.exists ? { hash: man.hash, revision: man.v?.meta?.revision ?? null } : null,
        settings: chosen?.settings ?? null,
        segments,
        timeline: { tracks },
        duration: chosen?.duration ?? 0,
        markers,
        validation: chosen ? pubValidation(chosen) : null,
        review: loadReview(c.episodeDir, c.seriesId, c.episodeId),
        media: mediaListing(root, c.seriesId, c.episodeId),
        statuses: EPISODE_STATUSES,
        allowed_transitions: MANUAL_TRANSITIONS[meta.state] ?? [],
      };
    },

    "GET /api/episode/media": async (q) => {
      const c = epCtx(q.s, q.e);
      return { media: mediaListing(root, c.seriesId, c.episodeId) };
    },

    "GET /api/episode/manifest-timeline": async (q) => {
      const c = epCtx(q.s, q.e);
      const man = await loadManifestState(c);
      if (!man.v) throw new UserError(man.exists ? "O manifesto não pôde ser lido." : "Este episódio não tem manifesto.");
      return { timeline: { tracks: withBase(man.v.timeline.tracks) }, settings: man.v.settings, validation: pubValidation(man.v), base_manifest: { hash: man.hash, revision: man.v.meta?.revision ?? null } };
    },

    "POST /api/episode/validate": async (q, b) => {
      const c = epCtx(b.s, b.e);
      const man = await loadManifestState(c);
      const v = await validateTimelineDoc({ settings: b.settings, segments: man.v?.segments ?? [], timeline: { tracks: b.tracks } }, c, { probe, kind: "edit" });
      return { validation: pubValidation(v), timeline: v.timeline };
    },

    "POST /api/episode/save": async (q, b) => {
      const c = epCtx(b.s, b.e);
      if (!Array.isArray(b.tracks)) throw new UserError("Timeline ausente.");
      const f = episodeFiles(c.episodeDir);
      const previous = readJsonIfExists(f.edit);
      // Valida a estrutura antes de gravar (arquivos ausentes não impedem salvar, mas estrutura inválida sim).
      const man = await loadManifestState(c);
      const v = await validateTimelineDoc({ settings: b.settings, segments: man.v?.segments ?? [], timeline: { tracks: b.tracks } }, c, { kind: "edit" });
      const structural = v.errors.filter((e) => !["file_missing", "probe_failed"].includes(e.code));
      if (structural.length) throw new UserError(`Não foi possível salvar: ${structural[0].message}`);
      const doc = buildEditDoc({ seriesId: c.seriesId, episodeId: c.episodeId, settings: v.settings, tracks: b.tracks, markers: b.markers, baseManifest: b.base_manifest, previous });
      // Salvar muda a montagem: invalida aprovação e passa para "Correção em andamento" (episódio finalizado é recusado).
      const meta = onAssemblyChanged(root, c.seriesId, c.episodeId, { reason: "edição salva no editor", by: "editor" });
      const r = saveEdit(c.episodeDir, doc);
      return { saved_at: doc.saved_at, backup: r.backup, state: meta.state };
    },

    "GET /api/episode/history": async (q) => {
      const c = epCtx(q.s, q.e);
      return { items: listHistory(c.episodeDir) };
    },

    "GET /api/episode/history/item": async (q) => {
      const c = epCtx(q.s, q.e);
      const raw = readHistoryItem(c.episodeDir, q.name);
      const man = await loadManifestState(c);
      if (q.name.startsWith("edit_")) {
        const ev = await validateEdit(raw, c, man.v?.segments ?? [], { probe });
        return { timeline: ev.timeline, settings: ev.settings, markers: ev.edit.markers ?? null, validation: pubValidation(ev), base_manifest: ev.edit.base_manifest ?? null };
      }
      const mv = await validateManifest(raw, c, { probe });
      return { timeline: { tracks: withBase(mv.timeline.tracks) }, settings: mv.settings, markers: null, validation: pubValidation(mv), base_manifest: null };
    },

    "POST /api/episode/merge": async (q, b) => {
      const c = epCtx(b.s, b.e);
      const man = await loadManifestState(c);
      if (!man.v) throw new UserError("O manifesto não pôde ser lido.");
      const { tracks, applied } = applyManifestUpdates(b.tracks, man.v.timeline.tracks);
      const v = await validateTimelineDoc({ settings: b.settings, segments: man.v.segments, timeline: { tracks } }, c, { probe, kind: "edit" });
      return { timeline: v.timeline, applied, validation: pubValidation(v), base_manifest: { hash: man.hash, revision: man.v.meta?.revision ?? null } };
    },

    "GET /api/episode/review": async (q) => {
      const c = epCtx(q.s, q.e);
      return loadReview(c.episodeDir, c.seriesId, c.episodeId);
    },

    "POST /api/episode/review": async (q, b) => {
      const c = epCtx(b.s, b.e);
      return saveReview(c.episodeDir, c.seriesId, c.episodeId, b.issues);
    },

    "POST /api/episode/review/export": async (q, b) => {
      const c = epCtx(b.s, b.e);
      const file = exportReport(c.episodeDir, b.text);
      return { file: toWorkspaceRel(root, file) };
    },

    "POST /api/episode/meta": async (q, b) => {
      epCtx(b.s, b.e);
      if (b.title != null) setEpisodeMeta(root, b.s, b.e, { title: b.title });
      if (b.status != null) setState(root, b.s, b.e, b.status, { by: "user", note: "alterado na interface" });
      const meta = readEpisodeMeta(root, b.s, b.e);
      return { meta, allowed_transitions: MANUAL_TRANSITIONS[meta.state] ?? [] };
    },

    // Estado de revisão: usado pelo player de supervisão para mostrar a versão e detectar atualizações.
    "GET /api/episode/review-state": async (q) => {
      const c = epCtx(q.s, q.e);
      reviewClients.set(`${c.seriesId}/${c.episodeId}`, Date.now());
      const meta = readEpisodeMeta(root, c.seriesId, c.episodeId);
      let fingerprint = null;
      let error = null;
      try {
        fingerprint = (await loadAssembly(root, c.seriesId, c.episodeId, { probe })).fingerprint;
      } catch (e) {
        error = e.message;
      }
      return {
        state: meta.state,
        state_label: stateLabel(meta.state),
        preview: meta.preview,
        approval: meta.approval,
        final_renders: meta.final_renders,
        fingerprint,
        error,
        approvable: APPROVABLE.includes(meta.state) && !!fingerprint && fingerprint === meta.preview.fingerprint,
      };
    },

    "GET /api/review-clients": async (q) => {
      const t = reviewClients.get(`${q.s}/${q.e}`);
      return { active: !!t && Date.now() - t < 8000, last_seen: t ? new Date(t).toISOString() : null };
    },

    // Aprovação feita pelo próprio usuário na interface de revisão (ação humana explícita).
    "POST /api/episode/approve": async (q, b) => {
      const c = epCtx(b.s, b.e);
      if (b.confirm !== "APROVAR") throw new UserError("Confirmação ausente.");
      const a = await loadAssembly(root, c.seriesId, c.episodeId, { probe });
      if (b.fingerprint !== a.fingerprint) throw new UserError("A versão na tela não é a montagem atual. Recarregue o preview antes de aprovar.");
      const meta = approve(root, c.seriesId, c.episodeId, { quote: "Aprovado pelo usuário no botão 'Aprovar esta versão' da interface de revisão.", by: "user (interface)", fingerprint: a.fingerprint });
      return { meta };
    },

    "POST /api/episode/build-manifest": async (q, b) => {
      epCtx(b.s, b.e);
      const r = await buildManifestFromFiles(root, b.s, b.e, { probe, write: true });
      return { report: r.report, backup: r.backup, duration: r.duration };
    },

    "GET /api/probe": async (q) => probe(fromWorkspaceRel(root, q.p)),

    "GET /api/text": async (q) => {
      const abs = fromWorkspaceRel(root, q.p);
      if (mediaTypeOf(abs) !== "text") throw new UserError("Somente arquivos de texto podem ser lidos aqui.");
      const st = fs.statSync(abs);
      if (st.size > 1024 * 1024) throw new UserError("Arquivo de texto grande demais para visualizar (> 1 MB).");
      return { text: fs.readFileSync(abs, "utf8") };
    },

    "POST /api/render": async (q, b) => {
      const c = epCtx(b.s, b.e);
      if (b.mode === "final") {
        // Usa a montagem SALVA e aprovada (nunca o estado não salvo da tela). Bloqueado sem aprovação.
        const r = await renderFinal(root, c.seriesId, c.episodeId, { wait: false });
        if (r.ok === false) throw new UserError(r.error);
        return { job_id: r.job_id, output: toWorkspaceRel(root, r.output), mode: "final" };
      }
      if (!Array.isArray(b.tracks)) throw new UserError("Timeline ausente.");
      const tracks = await resolveForRender(c, b.tracks);
      let total = 0;
      for (const t of b.tracks) for (const cl of t.clips) total = Math.max(total, cl.timeline_start + (cl.source_out - cl.source_in));
      const range = b.range && Number.isFinite(b.range.start) && Number.isFinite(b.range.end) && b.range.end > b.range.start ? b.range : null;
      if (!range) throw new UserError("Durante produção/revisão só é possível gerar prévia de um TRECHO (marque entrada e saída). O episódio inteiro só é renderizado no render final, depois da aprovação.");
      if (Math.min(range.end, total) - range.start >= 0.9 * total) throw new UserError("O trecho cobre quase todo o episódio. Use o player de revisão; o render completo só acontece após a aprovação.");
      const plan = buildRenderPlan({ tracks, settings: b.settings, range });
      const base = String(b.name || `${c.episodeId}_PREVIEW`).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80) || "preview";
      const out = uniquePath(path.join(c.episodeDir, "Review", "Previews", `${base}_PREVIEW_${timestamp()}.mp4`));
      const sidecar = { kind: "inspection_preview", not_final: true, editor_version: EDITOR_VERSION, rendered_at: new Date().toISOString(), range, duration: plan.duration, settings: b.settings, timeline: { tracks: persistTracks(b.tracks) } };
      const id = await startRender({ plan, outFile: out, sidecar });
      return { job_id: id, output: toWorkspaceRel(root, out), duration: plan.duration, mode: "inspection" };
    },

    "GET /api/jobs": async (q) => {
      const j = getJob(q.id);
      if (!j) throw new UserError("Tarefa não encontrada.", 404);
      return { ...j, output: j.output ? toWorkspaceRel(root, j.output) : null };
    },

    "POST /api/jobs/cancel": async (q, b) => ({ canceled: cancelJob(b.id) }),

    "POST /api/shutdown": async () => {
      setTimeout(() => process.exit(0), 200);
      return { ok: true };
    },

    "POST /api/reveal": async (q, b) => {
      const abs = fromWorkspaceRel(root, b.p);
      if (!fs.existsSync(abs)) throw new UserError("Caminho não encontrado.", 404);
      if (process.platform === "win32") spawn("explorer.exe", fs.statSync(abs).isDirectory() ? [abs] : [`/select,${abs}`], { detached: true, stdio: "ignore" }).unref();
      else spawn(process.platform === "darwin" ? "open" : "xdg-open", [fs.statSync(abs).isDirectory() ? abs : path.dirname(abs)], { detached: true, stdio: "ignore" }).unref();
      return { ok: true };
    },
  };

  const interfaceDir = path.join(EDITOR_ROOT, "Interface");
  const componentsDir = path.join(EDITOR_ROOT, "Components");
  const coreDir = path.join(EDITOR_ROOT, "Core");

  return async function handler(req, res) {
    const url = new URL(req.url, "http://localhost");
    const q = Object.fromEntries(url.searchParams);
    const p = decodeURIComponent(url.pathname);
    try {
      if (p.startsWith("/api/")) {
        const fn = routes[`${req.method} ${p}`];
        if (!fn) return sendJson(res, 404, { error: `Rota desconhecida: ${req.method} ${p}` });
        const body = req.method === "POST" ? await readBody(req) : null;
        return sendJson(res, 200, await fn(q, body));
      }
      if (p === "/media") return serveFile(req, res, fromWorkspaceRel(root, q.p), { cache: "no-cache" });
      if (p === "/thumbs" || p === "/waveform") {
        const abs = fromWorkspaceRel(root, q.p);
        const r = p === "/thumbs" ? await thumbnails(abs) : await waveform(abs);
        if (!r.ok) return sendJson(res, 422, { error: r.error });
        return serveFile(req, res, r.file, { cache: "max-age=3600" });
      }
      if (p === "/" || p === "/index.html") return serveFile(req, res, path.join(interfaceDir, "index.html"));
      if (p === "/review" || p === "/review.html") return serveFile(req, res, path.join(interfaceDir, "review.html"));
      // Arquivos de produção com caminho real (ex.: cenas HTML/GSAP com assets relativos): /ws/Series/...
      if (p.startsWith("/ws/")) {
        const abs = fromWorkspaceRel(root, p.slice(4));
        const ok = [path.join(root, "Series"), path.join(root, "Shared_Resources")].some((d) => abs.startsWith(d + path.sep));
        if (!ok) return sendJson(res, 403, { error: "Somente Series/ e Shared_Resources/." });
        return serveFile(req, res, abs);
      }
      const staticMap = [
        ["/interface/", interfaceDir],
        ["/components/", componentsDir],
      ];
      for (const [prefix, dir] of staticMap) {
        if (p.startsWith(prefix)) {
          const abs = path.resolve(dir, p.slice(prefix.length));
          if (!abs.startsWith(dir + path.sep)) return sendJson(res, 403, { error: "Proibido" });
          return serveFile(req, res, abs);
        }
      }
      if (p.startsWith("/core/") && ISOMORPHIC_CORE.has(p.slice(6))) return serveFile(req, res, path.join(coreDir, p.slice(6)));
      return sendJson(res, 404, { error: "Não encontrado" });
    } catch (e) {
      if (e.userFacing) return sendJson(res, e.status ?? 400, { error: e.message });
      console.error(e);
      return sendJson(res, 500, { error: `Erro interno: ${e.message}` });
    }
  };
}

export async function startServer({ port, host } = {}) {
  const cfg = loadConfig();
  configureMedia({ ffmpeg: cfg.ffmpeg_path, ffprobe: cfg.ffprobe_path, cacheDir: cfg.cache_dir });
  const root = findWorkspaceRoot();
  const server = http.createServer(createApp({ root }));
  const p = port ?? cfg.port;
  const h = host ?? cfg.host;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(p, h, resolve);
  });
  const ff = await checkFfmpeg();
  console.log(`Video_Editor ${EDITOR_VERSION} — http://${h}:${server.address().port}`);
  console.log(`Workspace: ${root}`);
  console.log(ff.ffmpeg ? `FFmpeg ${ff.version}` : `AVISO: ${ff.error}`);
  return { server, root, url: `http://${h}:${server.address().port}` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((e) => {
    if (e.code === "EADDRINUSE") console.error(`A porta já está em uso. O editor provavelmente já está aberto. (${e.message})`);
    else console.error(e.message);
    process.exit(1);
  });
}
