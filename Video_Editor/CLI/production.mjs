// Comandos de produção autônoma (operados pelo Claude): estado do episódio, aprovação, preview,
// localizar momentos, frames, edição da montagem, problemas, segmentos, TTS e render final.

import fs from "node:fs";
import path from "node:path";
import { UserError, episodeContext, mediaTypeOf, seriesDir } from "../Core/paths.mjs";
import { readJsonIfExists } from "../Core/jsonStore.mjs";
import * as ops from "../Core/timelineOps.mjs";
import { formatTimestamp, parseTimestamp, ISSUE_TYPES, ISSUE_STATUSES, isOpen, statusLabel, typeLabel } from "../Core/reviewReport.mjs";
import { loadReview, saveReview } from "../Core/review.mjs";
import { loadAssembly, saveAssembly, syncEditWithManifest } from "../Core/assembly.mjs";
import { readEpisodeMeta, setState, approve, stateLabel, MANUAL_TRANSITIONS, onAssemblyChanged } from "../Core/episodeState.mjs";
import { addSegment, nextSegmentFile, replaceSegment } from "../Core/workspace.mjs";
import { probe } from "../Media_Engine/ffmpeg.mjs";
import { synthesize, listVoices } from "../Media_Engine/tts.mjs";
import { locateIn, extractFrame, renderInspection, renderFinal, publish } from "../Application/pipeline.mjs";
import { ensureServer, stopServer, serverInfo, serverConfig, openBrowser } from "../Application/browser.mjs";

export const PRODUCTION_HELP = `
Produção autônoma (Claude)
  state <s> <e> [<novo_estado>] [--note N] [--reopen]   Mostra/altera o estado (aprovação/final têm comandos próprios)
  preview <s> <e> [--note N] [--no-open]     Publica a montagem atual como nova rodada de revisão e abre o player
  approve <s> <e> --quote "<mensagem exata do usuário>"   SOMENTE após aprovação explícita do usuário no chat
  render-final <s> <e>                       Render final (bloqueado sem aprovação) + verificação + finalização
  render-preview <s> <e> --from A --to B     Prévia técnica de um trecho (< 90% do episódio) em Review/Previews
  server start|stop|status
  timeline <s> <e>                           Montagem ativa (fonte, fingerprint, clipes)
  locate <s> <e> <tempo>                     O que está no instante (clipes, segmentos, arquivos, tempo no arquivo)
  frame <s> <e> <tempo> [--out arquivo.png]  Extrai o frame do instante direto do arquivo de origem (sem render)
  edit <s> <e> <op> ...                      Edita a montagem ativa (com backup). Ops:
      split <clip|auto> <t> · move <clip> <start> [--track T] · trim <clip> [--start t] [--in s] [--out s] [--duration d]
      delete <clip> [--ripple] · remove-range <a> <b> · swap <clip> left|right · close-gaps <track>
      volume <clip|track> <0-4> · mute|unmute <clip|track> · add <track> <arquivo> <start|end> [--in --out --id --segment]
      add-track video|audio [--role R --name N] · remove-track <track>
  issue add <s> <e> --at <t> --desc "..." [--type T] [--suggestion S] [--quote "fala do usuário"]
  issue list <s> <e> [--all] · issue set <s> <e> <ISS-id> [--status S] [--note N]
  next-file <s> <e> <segment_id> [--ext .mp4]   Próximo nome de versão livre (nunca sobrescreve)
  add-segment <s> <e> <segment_id> <arquivo> [--after SEG | --at t] [--name N --desc D --characters a,b --environment E]
              [--method M --tool T --source PASTA --command "..."]
  replace-segment ... [--method M --tool T --source PASTA --command "..."]   (também sincroniza edit.json)
  tts --text "..." | --text-file F  --out <arquivo.wav> [--voice "Microsoft Maria Desktop"] [--rate -10..10]
      [--series S --voice-id ID]  (usa a voz registrada em Voices/ID/voice.json)   ·   tts --list
      [--series S --episode E]  → --out relativo à pasta do episódio  ·  [--words tempos.json] tempos de cada palavra (legendas)
`;

const t = (v, what = "tempo") => {
  const x = parseTimestamp(v);
  if (x == null) throw new UserError(`${what} inválido: ${v} (use segundos ou MM:SS.mmm)`);
  return x;
};
const need = (v, what) => {
  if (v === undefined || v === true) throw new UserError(`Falta o argumento: ${what}`);
  return v;
};
const str = (v) => (v === true || v == null ? undefined : String(v));
const production = (o) => (o.method || o.tool || o.source || o.command ? { method: str(o.method), tool: str(o.tool), source_project: str(o.source), command: str(o.command) } : undefined);

function printTimeline(a) {
  console.log(`${a.seriesId}/${a.episodeId} — montagem: ${a.source === "edit" ? "Project_Data/edit.json" : "Project_Data/manifest.json"} · fingerprint ${a.fingerprint} · duração ${formatTimestamp(a.duration)}`);
  console.log(`Formato: ${a.settings.resolution.width}x${a.settings.resolution.height} · ${a.settings.frame_rate} fps · validação: ${a.validation.errors.length} erro(s), ${a.validation.warnings.length} aviso(s)`);
  for (const e of a.validation.errors) console.log(`  ERRO ${e.message}`);
  for (const tr of a.tracks) {
    console.log(`  [${tr.track_id}] ${tr.track_type}/${tr.role}${tr.muted ? " (muda)" : ""}${tr.volume !== 1 ? ` vol ${tr.volume}` : ""}`);
    for (const c of tr.clips) console.log(`    ${formatTimestamp(c.timeline_start)}–${formatTimestamp(ops.clipEnd(c))}  ${c.clip_id.padEnd(22)} ${c.source} [${c.source_in}–${c.source_out}]${c.volume !== 1 ? ` vol ${c.volume}` : ""}${c.muted ? " mudo" : ""}${c.missing ? " AUSENTE" : ""}`);
  }
}

function findTarget(a, id) {
  const tr = a.tracks.find((x) => x.track_id === id);
  if (tr) return { kind: "track", id };
  for (const x of a.tracks) if (x.clips.some((c) => c.clip_id === id)) return { kind: "clip", id };
  throw new UserError(`Clipe ou trilha "${id}" não encontrado. Veja: vw timeline <s> <e>`);
}

async function clipFromFile(a, ref, start, o) {
  const r = (await import("../Core/paths.mjs")).resolveMediaRef(ref, a.ctx);
  if (!r.ok || !fs.existsSync(r.abs)) throw new UserError(`Arquivo inválido ou ausente: ${ref}`);
  const info = await probe(r.abs);
  if (!info.ok) throw new UserError(`Não foi possível ler ${ref}: ${info.error}`);
  const kind = mediaTypeOf(r.abs);
  const si = o.in != null ? t(o.in, "--in") : 0;
  const so = o.out != null ? t(o.out, "--out") : kind === "image" ? si + 3 : info.duration;
  const base = str(o.id) ?? path.basename(ref, path.extname(ref)).replace(/[^A-Za-z0-9_.-]/g, "_");
  return { clip_id: base, segment_id: str(o.segment) ?? null, name: str(o.name) ?? base, source: ref, media_type: kind, timeline_start: start, source_in: si, source_out: so, volume: 1, muted: false, source_duration: kind === "image" ? null : info.duration, media_rel: r.rel };
}

async function applyEdit(root, s, e, opName, args, o) {
  const a = await loadAssembly(root, s, e, { probe });
  const tl = { tracks: a.tracks };
  const F = a.settings.frame_rate;
  let r;
  let label = opName;
  switch (opName) {
    case "split": {
      const at = t(need(args[1], "<tempo>"));
      let id = need(args[0], "<clip|auto>");
      if (id === "auto") {
        const act = ops.activeClipsAt(tl, at).filter((x) => x.track.track_type === "video").sort((x, y) => y.ti - x.ti)[0];
        if (!act) throw new UserError("Nenhum clipe de vídeo nesse instante.");
        id = act.clip.clip_id;
      }
      r = ops.splitClip(tl, id, at);
      label = `dividir ${id} em ${formatTimestamp(at)}`;
      break;
    }
    case "move":
      r = ops.moveClip(tl, need(args[0], "<clip>"), t(need(args[1], "<start>")), str(o.track));
      label = `mover ${args[0]} para ${args[1]}`;
      break;
    case "trim": {
      const id = need(args[0], "<clip>");
      const c = tl.tracks.flatMap((x) => x.clips).find((x) => x.clip_id === id);
      if (!c) throw new UserError(`Clipe "${id}" não encontrado.`);
      const patch = {};
      if (o.start != null) patch.timeline_start = ops.snapToFrame(t(o.start), F);
      if (o.in != null) patch.source_in = t(o.in);
      if (o.out != null) patch.source_out = t(o.out);
      if (o.duration != null) patch.source_out = (patch.source_in ?? c.source_in) + t(o.duration);
      if (!Object.keys(patch).length) throw new UserError("Informe --start, --in, --out ou --duration.");
      r = ops.setClipTiming(tl, id, patch, F);
      label = `ajustar ${id} ${JSON.stringify(patch)}`;
      break;
    }
    case "delete":
      r = ops.deleteClip(tl, need(args[0], "<clip>"), { ripple: !!o.ripple });
      label = `excluir ${args[0]}${o.ripple ? " (fechando espaço)" : ""}`;
      break;
    case "remove-range":
      r = ops.removeRange(tl, t(need(args[0], "<a>")), t(need(args[1], "<b>")));
      label = `remover trecho ${args[0]}–${args[1]}`;
      break;
    case "swap": {
      const d = { left: -1, "-1": -1, right: 1, 1: 1, "1": 1 }[need(args[1], "left|right")];
      if (!d) throw new UserError("Use left ou right.");
      r = ops.swapWithNeighbor(tl, need(args[0], "<clip>"), d);
      label = `trocar ${args[0]} ${args[1]}`;
      break;
    }
    case "close-gaps":
      r = ops.closeGaps(tl, need(args[0], "<track>"));
      label = `fechar espaços em ${args[0]}`;
      break;
    case "volume":
    case "mute":
    case "unmute": {
      const target = findTarget(a, need(args[0], "<clip|track>"));
      const patch = opName === "volume" ? { volume: Number(need(args[1], "<volume>")) } : { muted: opName === "mute" };
      if (patch.volume != null && !(patch.volume >= 0 && patch.volume <= 4)) throw new UserError("Volume entre 0 e 4 (1 = original).");
      r = target.kind === "track" ? ops.setTrackProps(tl, target.id, patch) : ops.setClipProps(tl, target.id, patch);
      label = `${opName} ${args[0]} ${args[1] ?? ""}`.trim();
      break;
    }
    case "add": {
      const trackId = need(args[0], "<track>");
      const tr = tl.tracks.find((x) => x.track_id === trackId);
      if (!tr) throw new UserError(`Trilha "${trackId}" não encontrada.`);
      const startArg = need(args[2], "<start|end>");
      const start = startArg === "end" ? ops.trackEnd(tr) : t(startArg);
      r = ops.addClip(tl, trackId, await clipFromFile(a, need(args[1], "<arquivo>"), start, o));
      label = `adicionar ${args[1]} em ${trackId} @ ${formatTimestamp(start)}`;
      break;
    }
    case "add-track": {
      const type = need(args[0], "video|audio");
      if (!["video", "audio"].includes(type)) throw new UserError("Tipo: video ou audio.");
      r = ops.addTrack(tl, type);
      const nt = r.timeline.tracks.find((x) => x.track_id === r.newId);
      if (o.role) nt.role = String(o.role);
      if (o.name) nt.name = String(o.name);
      label = `nova trilha ${r.newId}`;
      break;
    }
    case "remove-track":
      r = ops.removeTrack(tl, need(args[0], "<track>"));
      label = `remover trilha ${args[0]}`;
      break;
    default:
      throw new UserError(`Operação desconhecida: ${opName}. Veja vw help.`);
  }
  const saved = saveAssembly(a, r.timeline.tracks, { reason: label, reopen: !!o.reopen });
  const after = await loadAssembly(root, s, e, { probe });
  console.log(`OK: ${label} → ${saved.file}${saved.backup ? ` (backup: History/${saved.backup})` : ""}`);
  console.log(`Estado: ${stateLabel(readEpisodeMeta(root, s, e).state)} · nova fingerprint ${after.fingerprint}. Publique com: vw preview ${s} ${e}`);
  for (const w of after.validation.errors) console.log(`  ERRO ${w.message}`);
  for (const w of after.validation.warnings) console.log(`  AVISO ${w.message}`);
}

export const productionCommands = {
  async state(root, [s, e, to], o) {
    need(e, "<episódio>");
    if (to) {
      const m = setState(root, s, e, to, { note: str(o.note) ?? "", reopen: !!o.reopen });
      return console.log(`Estado: ${stateLabel(m.state)}`);
    }
    const m = readEpisodeMeta(root, s, e);
    console.log(`${s}/${e}: ${stateLabel(m.state)} (${m.state})`);
    console.log(`Preview publicado: nº ${m.preview.round}${m.preview.published_at ? ` em ${m.preview.published_at} · fingerprint ${m.preview.fingerprint}` : " (nunca)"}`);
    console.log(m.approval ? `Aprovação: ${m.approval.at} — "${m.approval.quote}" (fingerprint ${m.approval.fingerprint})` : "Aprovação: nenhuma");
    for (const f of m.final_renders) console.log(`Render final: ${f.file} (${f.rendered_at})`);
    console.log(`Transições manuais permitidas: ${(MANUAL_TRANSITIONS[m.state] ?? []).join(", ") || "nenhuma"}`);
    for (const h of m.state_history.slice(-8)) console.log(`  ${h.at}  ${h.from} → ${h.to}  ${h.by}  ${h.note ?? ""}`);
  },

  async preview(root, [s, e], o) {
    need(e, "<episódio>");
    const { meta, assembly: a } = await publish(root, s, e, { note: str(o.note) });
    const { url } = await ensureServer();
    const link = `${url}/review#/${encodeURIComponent(s)}/${encodeURIComponent(e)}`;
    const clients = await (await fetch(`${url}/api/review-clients?s=${encodeURIComponent(s)}&e=${encodeURIComponent(e)}`)).json();
    let opened = "não aberto (--no-open)";
    if (!o["no-open"]) opened = clients.active ? "já estava aberto — o player recarrega sozinho" : `aberto em ${openBrowser(link)}`;
    console.log(`Preview nº ${meta.preview.round} publicado · estado: ${stateLabel(meta.state)} · fingerprint ${a.fingerprint} · ${formatTimestamp(a.duration)}`);
    console.log(`Player de revisão: ${link}  (${opened})`);
    console.log("Nada foi renderizado: o player reproduz os segmentos e a montagem atuais.");
  },

  async approve(root, [s, e], o) {
    need(e, "<episódio>");
    const quote = need(o.quote, '--quote "<mensagem do usuário>"');
    const a = await loadAssembly(root, s, e, { probe });
    const m = approve(root, s, e, { quote: String(quote), by: "user (chat)", fingerprint: a.fingerprint });
    console.log(`Aprovado: ${s}/${e} · fingerprint ${a.fingerprint} · "${m.approval.quote}". Render final liberado: vw render-final ${s} ${e}`);
  },

  async "render-final"(root, [s, e]) {
    need(e, "<episódio>");
    console.log("Verificando aprovação e montagem…");
    const r = await renderFinal(root, s, e, { wait: true });
    if (!r.ok) throw new UserError(`Render final não concluído: ${r.error}${r.file ? ` (arquivo para diagnóstico: ${r.file})` : ""}. O episódio NÃO foi finalizado.`);
    const v = r.verify.info;
    console.log(`Render final verificado: ${r.rel}`);
    console.log(`  ${v.video.width}x${v.video.height} ${v.video.codec} · ${v.audio ? `${v.audio.codec} ${v.audio.sample_rate} Hz` : "sem áudio"} · ${formatTimestamp(v.duration)} · ${(v.size / 1048576).toFixed(1)} MB · sha256 ${v.sha256.slice(0, 16)}…`);
    console.log("Episódio marcado como Finalizado. Próximo passo: atualizar continuidade da série.");
  },

  async "render-preview"(root, [s, e], o) {
    need(e, "<episódio>");
    const r = await renderInspection(root, s, e, { from: t(need(o.from, "--from")), to: t(need(o.to, "--to")), wait: true });
    console.log(`Prévia de trecho (não é entrega): ${path.relative(root, r.output)}`);
  },

  async server(root, [cmd]) {
    if (cmd === "start") {
      const r = await ensureServer();
      return console.log(r.started ? `Servidor iniciado em ${r.url}` : `Servidor já estava rodando em ${r.url}`);
    }
    if (cmd === "stop") return console.log((await stopServer()) ? "Servidor encerrado." : "Servidor não estava rodando.");
    const info = await serverInfo();
    console.log(info ? `Rodando em ${serverConfig().url} (v${info.editor_version})` : "Parado.");
  },

  async timeline(root, [s, e]) {
    printTimeline(await loadAssembly(root, s, need(e, "<episódio>"), { probe }));
  },

  async locate(root, [s, e, at]) {
    const a = await loadAssembly(root, s, need(e, "<episódio>"), { probe });
    const time = t(need(at, "<tempo>"));
    const r = locateIn(a, time);
    console.log(`${s}/${e} @ ${formatTimestamp(time)} (de ${formatTimestamp(a.duration)}) · montagem ${a.source} · fingerprint ${a.fingerprint}`);
    if (!r.active.length) console.log("  (nada neste instante)");
    for (const c of r.active) {
      console.log(`  [${c.track_id} ${c.role}] ${c.clip_id} · segmento ${c.segment_id ?? "-"}${c.segment_version ? ` v${c.segment_version}` : ""} · ${c.source} @ ${formatTimestamp(c.source_time)} (clipe ${formatTimestamp(c.clip_start)}–${formatTimestamp(c.clip_end)}, ${c.offset_in_clip}s dentro)${c.muted ? " MUDO" : ""}`);
      if (c.production) console.log(`      produção: ${JSON.stringify(c.production)}`);
    }
    if (r.previous_clip) console.log(`  corte anterior: fim de ${r.previous_clip.clip_id} em ${formatTimestamp(r.previous_clip.end)}`);
    if (r.next_clip) console.log(`  próximo corte: início de ${r.next_clip.clip_id} em ${formatTimestamp(r.next_clip.start)}`);
  },

  async frame(root, [s, e, at], o) {
    const a = await loadAssembly(root, s, need(e, "<episódio>"), { probe });
    const r = await extractFrame(a, t(need(at, "<tempo>")), { out: str(o.out) && path.resolve(o.out) });
    if (!r.ok) throw new UserError(r.reason);
    console.log(`Frame: ${r.file}`);
    console.log(`  de ${r.clip.source} @ ${formatTimestamp(r.clip.source_time)} (clipe ${r.clip.clip_id})${r.note ? ` · ${r.note}` : ""}`);
  },

  async edit(root, [s, e, op, ...rest], o) {
    need(e, "<episódio>");
    await applyEdit(root, s, e, need(op, "<operação>"), rest, o);
  },

  async issue(root, [sub, s, e, id], o) {
    need(e, "<episódio>");
    const ctx = episodeContext(root, s, e);
    const rv = loadReview(ctx.episodeDir, s, e);
    if (sub === "list") {
      const list = rv.issues.filter((i) => o.all || isOpen(i) || i.status === "fixed").sort((a, b) => a.timestamp - b.timestamp);
      if (!list.length) console.log("Nenhum problema neste filtro.");
      for (const i of list) console.log(`${i.id} ${formatTimestamp(i.timestamp)} [${statusLabel(i.status)}] ${typeLabel(i.type)} · ${i.segment_id ?? "-"} · ${i.file ?? "-"}\n    ${i.description}${i.suggestion ? `\n    correção: ${i.suggestion}` : ""}`);
      return;
    }
    if (sub === "add") {
      const at = t(need(o.at, "--at"));
      const type = str(o.type) ?? "other";
      if (!ISSUE_TYPES.some((x) => x.id === type)) throw new UserError(`Tipo inválido. Use: ${ISSUE_TYPES.map((x) => x.id).join(", ")}`);
      const a = await loadAssembly(root, s, e, { probe });
      const loc = locateIn(a, at);
      const c = loc.active.filter((x) => x.track_type === "video").sort((x, y) => y.layer - x.layer)[0] ?? loc.active[0];
      const max = Math.max(0, ...rv.issues.map((i) => Number(/(\d+)$/.exec(i.id)?.[1] ?? 0)));
      const issue = {
        id: `ISS-${String(max + 1).padStart(3, "0")}`,
        timestamp: at,
        clip_id: c?.clip_id ?? null,
        track_id: c?.track_id ?? null,
        segment_id: c?.segment_id ?? null,
        segment_version: c?.segment_version ?? null,
        file: c?.source ?? null,
        source_time: c?.source_time ?? null,
        type,
        status: "pending",
        description: String(need(o.desc, "--desc")),
        suggestion: str(o.suggestion) ?? "",
        notes: o.quote ? `Feedback do usuário (chat): "${o.quote}"` : "",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      saveReview(ctx.episodeDir, s, e, [...rv.issues, issue]);
      return console.log(`${issue.id} registrado @ ${formatTimestamp(at)} · ${issue.segment_id ?? "-"} · ${issue.file ?? "-"} @ ${formatTimestamp(issue.source_time ?? 0)}`);
    }
    if (sub === "set") {
      const i = rv.issues.find((x) => x.id === need(id, "<ISS-id>"));
      if (!i) throw new UserError(`Problema ${id} não encontrado.`);
      if (o.status) {
        if (!ISSUE_STATUSES.some((x) => x.id === o.status)) throw new UserError(`Status: ${ISSUE_STATUSES.map((x) => x.id).join(", ")}`);
        if (o.status === "verified") throw new UserError("Só o usuário verifica correções. Marque como 'fixed' e peça a revisão.");
        i.status = String(o.status);
      }
      if (o.note) i.notes = [i.notes, String(o.note)].filter(Boolean).join("\n");
      i.updated_at = new Date().toISOString();
      saveReview(ctx.episodeDir, s, e, rv.issues);
      return console.log(`${i.id}: ${statusLabel(i.status)}`);
    }
    throw new UserError("Use: issue add|list|set");
  },

  async "next-file"(root, [s, e, seg], o) {
    const r = nextSegmentFile(root, s, need(e, "<episódio>"), need(seg, "<segment_id>"), str(o.ext) ?? ".mp4");
    console.log(r.ref);
  },

  async "add-segment"(root, [s, e, seg, file], o) {
    onAssemblyChanged(root, s, need(e, "<episódio>"), { reason: `segmento ${seg} adicionado`, reopen: !!o.reopen });
    const r = await addSegment(root, s, need(e, "<episódio>"), need(seg, "<segment_id>"), need(file, "<arquivo>"), {
      probe,
      after: str(o.after),
      at: o.at != null ? t(o.at) : undefined,
      name: str(o.name),
      description: str(o.desc),
      characters: str(o.characters)?.split(",").map((x) => x.trim()).filter(Boolean),
      environment: str(o.environment),
      production: production(o),
      ripple: !o["no-ripple"],
    });
    const sync = await syncEditWithManifest(root, s, e, { probe });
    console.log(`Segmento ${seg} adicionado @ ${formatTimestamp(r.start)} (${r.duration} s)${sync.added.length ? " · também adicionado ao edit.json" : ""}.`);
  },

  async "replace-segment"(root, [s, e, seg, file], o) {
    onAssemblyChanged(root, s, need(e, "<episódio>"), { reason: `segmento ${seg} substituído`, reopen: !!o.reopen });
    const r = await replaceSegment(root, s, need(e, "<episódio>"), need(seg, "<segment_id>"), need(file, "<novo_arquivo>"), { probe, reason: str(o.reason) ?? "", ripple: !o["no-ripple"], production: production(o) });
    const sync = await syncEditWithManifest(root, s, e, { probe });
    console.log(`Segmento ${seg} agora na versão ${r.segment.version}: ${r.segment.current_source}`);
    for (const c of r.changes) console.log(`  clipe ${c.clip_id} (${c.track_id}) atualizado; variação de duração ${c.delta >= 0 ? "+" : ""}${c.delta} s`);
    if (sync.applied.length) console.log(`  edit.json sincronizado: ${sync.applied.length} clipe(s) apontam para a nova versão (cortes preservados).`);
    for (const w of r.warnings) console.log(`  ! ${w}`);
    console.log(`Backup do manifesto anterior: Project_Data/History/${r.backup}. Arquivo antigo preservado. Publique: vw preview ${s} ${e}`);
  },

  async tts(root, args, o) {
    if (o.list) {
      for (const v of await listVoices()) console.log(`${v.name} | ${v.culture} | ${v.gender}`);
      return;
    }
    let voice = str(o.voice);
    let rate = o.rate != null ? Number(o.rate) : 0;
    let volume = o.volume != null ? Number(o.volume) : 100;
    if (o["voice-id"]) {
      const vj = readJsonIfExists(path.join(seriesDir(root, need(o.series, "--series")), "Series_References", "Voices", String(o["voice-id"]), "voice.json"));
      if (!vj) throw new UserError(`Voz ${o["voice-id"]} não encontrada em Series_References/Voices.`);
      if (vj.tool?.name && !/windows|sapi|system\.speech/i.test(vj.tool.name)) throw new UserError(`A voz ${o["voice-id"]} usa a ferramenta "${vj.tool.name}", não o TTS do Windows. Use essa ferramenta para manter a consistência vocal.`);
      voice = voice ?? vj.tool?.voice_name_or_id;
      rate = o.rate != null ? rate : vj.tool?.settings?.rate ?? 0;
      volume = o.volume != null ? volume : vj.tool?.settings?.volume ?? 100;
    }
    const text = o["text-file"] ? fs.readFileSync(path.resolve(String(o["text-file"])), "utf8") : String(need(o.text, '--text "..."'));
    // Com --series e --episode, --out é relativo à pasta do episódio (ex.: Audio/Voice/scene_001_fala.wav).
    const out = o.episode ? path.resolve(episodeContext(root, String(need(o.series, "--series")), String(o.episode)).episodeDir, String(need(o.out, "--out"))) : path.resolve(String(need(o.out, "--out")));
    const r = await synthesize({ text, out, voice, rate, volume, withWords: !!o.words });
    const info = await probe(out);
    console.log(`Áudio gerado: ${out} (${info.duration?.toFixed(3)} s, voz ${voice ?? "padrão"})`);
    if (o.words) {
      // As posições informadas pelo SAPI não são confiáveis (variam com o rate). Os tempos são medidos no áudio:
      // cada trecho entre pontuações recebe um intervalo de fala real (silencedetect) e as palavras dentro dele
      // são distribuídas proporcionalmente ao tamanho.
      const { run } = await import("../Media_Engine/ffmpeg.mjs");
      const sd = await run("ffmpeg", ["-hide_banner", "-i", out, "-af", "silencedetect=noise=-38dB:d=0.06", "-f", "null", "-"]);
      const sil = [];
      for (const m of sd.err.matchAll(/silence_(start|end): ([\d.]+)/g)) {
        if (m[1] === "start") sil.push([Number(m[2]), info.duration]);
        else if (sil.length) sil.at(-1)[1] = Number(m[2]);
      }
      let speech = [];
      let cur = 0;
      for (const [a, b] of sil) {
        if (a - cur > 0.03) speech.push([cur, a]);
        cur = b;
      }
      if (info.duration - cur > 0.03) speech.push([cur, info.duration]);
      if (!speech.length) speech = [[0, info.duration]];
      const tokens = r.words.map((w) => w.text);
      const phrases = [];
      let ph = [];
      tokens.forEach((tk, i) => {
        ph.push(i);
        const after = text.slice(r.words[i].char + tk.length, (r.words[i + 1]?.char ?? text.length));
        if (/[,.;:!?…]/.test(after) || i === tokens.length - 1) {
          phrases.push(ph);
          ph = [];
        }
      });
      // Junta intervalos separados pelas menores pausas até haver um por frase (ou usa a fala inteira).
      while (speech.length > phrases.length && speech.length > 1) {
        let k = 0;
        for (let i = 1; i < speech.length - 1; i++) if (speech[i + 1][0] - speech[i][1] < speech[k + 1][0] - speech[k][1]) k = i;
        speech.splice(k, 2, [speech[k][0], speech[k + 1][1]]);
      }
      const spans = speech.length === phrases.length ? speech : null;
      const words = [];
      const place = (idxs, a, b) => {
        const weights = idxs.map((i) => tokens[i].length + 1);
        const total = weights.reduce((x, y) => x + y, 0);
        let t0 = a;
        idxs.forEach((i, j) => {
          const t1 = t0 + ((b - a) * weights[j]) / total;
          words[i] = { id: `w${i}`, text: tokens[i], start: Math.round(t0 * 1000) / 1000, end: Math.round(t1 * 1000) / 1000 };
          t0 = t1;
        });
      };
      if (spans) phrases.forEach((p, k) => place(p, spans[k][0], spans[k][1]));
      else place(tokens.map((_, i) => i), speech[0][0], speech.at(-1)[1]);
      const speechEnd = speech.at(-1)[1];
      const wf = o.episode ? path.resolve(episodeContext(root, String(o.series), String(o.episode)).episodeDir, String(o.words)) : path.resolve(String(o.words));
      fs.mkdirSync(path.dirname(wf), { recursive: true });
      fs.writeFileSync(wf, JSON.stringify({ text, voice: voice ?? null, rate, duration: info.duration, speech_end: speechEnd, timing_method: spans ? "pausas medidas no áudio por frase" : "proporcional na fala inteira", words }, null, 2), "utf8");
      console.log(`Tempos de ${words.length} palavras: ${wf} (fala termina em ${speechEnd.toFixed(3)} s)`);
    }
  },
};
