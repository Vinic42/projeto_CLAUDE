// Comandos do arsenal externo, expostos pelo vw (vw tools|ref|voice|3d). Carregado sob demanda:
// sem External_Tools/ o vw continua funcionando.

import fs from "node:fs";
import path from "node:path";
import { ToolError, authorizePaid, checkAll, clearLimit, loadRegistry, readStatus, readUsage, revokePaid, paidAuthorization } from "./registry.mjs";

export const XT_HELP = `
Arsenal externo (External_Tools/ — ver External_Tools/README.md)
  tools [status] [--category C]              Ferramentas: disponível, versão, cota, licença, alternativas
  tools usage [--tool T] [--days 31]         Consumo registrado (estimativas locais, não oficiais)
  tools quota <tool>                         Cota oficial quando o serviço permite consultar (ElevenLabs)
  tools authorize <tool> --quote "<mensagem exata do usuário>" --max-credits N [--days 30]   SÓ com pedido explícito
  tools revoke <tool> · tools unblock <tool>
  ref analyze <link|arquivo>... [--series S] [--title T] [--language pt] [--model small|medium] [--section 0:00-1:30]
              [--max-height 720] [--no-transcribe] [--force] [--redo]   Fluxo completo (fila: um item por vez)
  ref inspect <link>                         Metadados e verificação de permissão, sem baixar
  ref list · ref show <ref_id>               Biblioteca em Shared_Resources/References
  ref transcribe|scenes|report <ref_id> [...]   Etapas avulsas
  ref measure <ref_id|vídeo>... [--out D] [--width 480] [--window 10] [--move-thr 0.02] [--sheet-seconds 2] [--no-sheets]
              Medição objetiva de TODOS os frames: câmera (inclui push-in lento) e suavização, cortes, cor/luz,
              traço de nanquim, profundidade, palavras/s → measure.md/json, frames.csv, gráficos, folhas de contato
  ref compare <A,...> <B,...> [--out D] [--label-a R] [--label-b N] [--remeasure]
              A (referências: ref_id, vídeo ou measure.json; mediana entre elas) × B (ex.: nosso render) → compare.md
  ref note <ref_id> <nº cena|summary|inspiration> --desc "..." [--framing F] [--onscreen-text T] [--transition X] [--elements E]
  ref link <ref_id> <série> [--purpose a,b] [--notes N]   Liga à série (Reference_Videos/index.json)
  voice engines                              Motores de voz e controles reais de cada um
  voice say --text "..." --out F.wav [--engine E] [--voice V] [--series S --voice-id ID] [--direction JSON] [--params JSON] [--no-check]
  voice script <s> <e> [--file Scripts/dialogue.json] [--only line_id,...] [--engine E] [--no-check] [--allow-fallback]
               Gera todas as falas do roteiro (direção vocal → controles reais), verifica e grava Audio/Voice/
  voice check <arquivo.wav> --text "..."     Verificação: transcreve e compara, pausas, cortes, clipping
  voice compare --text "..." [--engines a,b] [--out-dir D]   Amostras lado a lado para o diretor ouvir
  3d blender <script.py> --out <arquivo.mp4|pasta> [--args JSON]   Roda o Blender sem interface
  3d new <s> <e> <cena> --kind blender|three [--force]          Cria projeto 3D em Production/<cena>_3d/
  3d render <s> <e> <cena> [--preview]       Renderiza (prévia: 25%, só Blender) o projeto 3D e mostra o próximo nome em Generated_Clips/`;

const list = (v) => (v && v !== true ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : []);
const s = (v) => (v === undefined || v === true ? undefined : String(v));

function fmtQuota(t) {
  if (!t.quota) return "sem cota (local)";
  return `${t.quota.free_amount ?? "?"} ${t.quota.unit ?? ""}/mês grátis${t.quota.paid_requires_authorization ? " · pago só com autorização" : ""}`;
}

export const xtCommands = {
  async tools(root, [sub = "status", arg], o) {
    if (sub === "status") {
      const rows = await checkAll({ category: s(o.category) });
      const cats = loadRegistry().categories;
      let cur = null;
      for (const { tool: t, status: st } of rows.sort((a, b) => a.tool.category.localeCompare(b.tool.category) || a.tool.priority - b.tool.priority)) {
        if (cur !== t.category) console.log(`\n${cats[t.category] || t.category}`), (cur = t.category);
        console.log(`  ${st.available ? "✔" : "✖"} ${t.id.padEnd(20)} ${t.kind.padEnd(5)} ${(st.version || "").slice(0, 28).padEnd(28)} ${st.available ? "" : "— " + st.detail}`);
        if (o.verbose) console.log(`      licença: ${t.license}\n      cota: ${fmtQuota(t)}\n      alternativas: ${t.alternatives.join(", ") || "—"}${t.hardware ? `\n      hardware: ${t.hardware}` : ""}`);
      }
      return;
    }
    if (sub === "usage") {
      const u = readUsage({ tool: s(o.tool), sinceDays: Number(o.days || 31) });
      const by = {};
      for (const e of u) {
        const k = e.tool;
        by[k] ||= { calls: 0, characters: 0, credits_est: 0, audio_seconds: 0, cost: 0 };
        by[k].calls++;
        by[k].characters += e.characters || 0;
        by[k].credits_est += e.credits_est || 0;
        by[k].audio_seconds += e.audio_seconds || 0;
        by[k].cost += e.cost || 0;
      }
      if (!u.length) return console.log("Nenhum consumo registrado no período.");
      console.log(`Consumo nos últimos ${o.days || 31} dias (registro local; créditos são ESTIMATIVAS, não números oficiais):`);
      for (const [k, v] of Object.entries(by)) console.log(`  ${k.padEnd(18)} ${v.calls} chamadas · ${v.characters} caracteres · ~${Math.round(v.credits_est)} créditos · ${v.audio_seconds.toFixed(0)} s de áudio · custo pago registrado: ${v.cost}`);
      return;
    }
    if (sub === "quota") {
      if (arg !== "elevenlabs") return console.log(`${arg}: sem consulta oficial de cota (${loadRegistry().tools.find((t) => t.id === arg)?.quota ? "veja o painel do serviço" : "ferramenta local, sem cota"}).`);
      const { subscription } = await import("../Voice/engines/elevenlabs.mjs");
      const sub = await subscription();
      console.log(`ElevenLabs (oficial): plano ${sub.tier} · usados ${sub.character_count}/${sub.character_limit} · restam ${sub.character_limit - sub.character_count} · renova ${sub.next_character_count_reset_unix ? new Date(sub.next_character_count_reset_unix * 1000).toISOString().slice(0, 10) : "?"}`);
      return;
    }
    if (sub === "authorize") {
      const a = authorizePaid(arg, { quote: s(o.quote), maxCredits: o["max-credits"], days: Number(o.days || 30) });
      return console.log(`Uso pago de ${arg} autorizado até ${a.expires_at.slice(0, 10)}, limite ${a.max_credits} créditos. Citação: "${a.quote}"`);
    }
    if (sub === "revoke") return revokePaid(arg), console.log(`Autorização de ${arg} removida.`);
    if (sub === "unblock") return clearLimit(arg), console.log(`Bloqueio de cota de ${arg} removido.`);
    throw new ToolError(`tools ${sub}? ${XT_HELP}`);
  },

  async ref(root, [sub, ...args], o) {
    const R = await import("../Download/references.mjs");
    if (sub === "inspect") {
      for (const u of args) {
        const r = await R.inspectUrl(u);
        console.log(JSON.stringify({ permitido: r.ok, motivo: r.reason, plataforma: r.platform, ...r.meta, description: r.meta?.description?.slice(0, 300) }, null, 2));
      }
      return;
    }
    if (sub === "analyze" || sub === "add") {
      if (!args.length) throw new ToolError("Informe um ou mais links/arquivos.");
      const opts = { series: s(o.series), title: s(o.title), language: s(o.language), model: s(o.model) || "small", section: s(o.section), maxHeight: Number(o["max-height"] || 720), noTranscribe: !!o["no-transcribe"], force: !!o.force, redo: !!o.redo };
      const results = [];
      for (const [i, item] of args.entries()) {
        console.log(`[${i + 1}/${args.length}] ${item}`);
        try {
          const r = await R.analyze(item, opts);
          results.push(r);
          console.log(`  ✔ ${r.ref_id}${r.duplicate ? " (já existia)" : ""} · ${r.stats.scene_count} cenas · ${r.stats.words_per_minute} pal/min · relatório: ${path.relative(root, r.report)}`);
        } catch (e) {
          console.log(`  ✖ ${e.message}`);
        }
      }
      if (results.length) console.log(`\nPróximo passo (Claude): ver frames/sheet_*.jpg e registrar descrições com "vw ref note", depois "vw ref report".`);
      return;
    }
    if (sub === "list") {
      const ix = R.loadIndex();
      if (!ix.items.length) return console.log("Biblioteca vazia.");
      for (const i of ix.items) console.log(`${i.ref_id.padEnd(36)} ${String(Math.round(i.duration || 0)).padStart(5)} s  ${i.platform.slice(0, 12).padEnd(12)} ${Object.keys(i.status || {}).filter((k) => i.status[k]).join(",").padEnd(36)} ${i.series?.join(",") || ""}  ${i.title || ""}`);
      return;
    }
    if (sub === "measure") {
      if (!args.length) throw new ToolError("Informe ref_id(s) ou vídeo(s).");
      for (const t of args) {
        const r = await R.measure(t, { out: args.length === 1 ? s(o.out) : undefined, width: s(o.width), window: s(o.window), moveThr: s(o["move-thr"]), sheetSeconds: s(o["sheet-seconds"]), noSheets: !!o["no-sheets"] });
        const m = r.summary;
        console.log(`✔ ${t}: ${m.frames} frames · ${m.cuts} cortes (${m.cuts_per_min}/min) · câmera em movimento ${Math.round(m.camera_moving_frac * 100)}% · ease ${m.ease_in_median_frames ?? "—"}/${m.ease_out_median_frames ?? "—"} frames · sat ${m.sat_median} · preto p2 ${m.black_point_median}${m.speech ? ` · ${m.speech.words_per_sec} pal/s` : ""}\n  → ${path.relative(root, path.join(r.out, "measure.md"))}`);
      }
      return;
    }
    if (sub === "compare") {
      const [a, b] = args.map(list);
      if (!a?.length || !b?.length) throw new ToolError("Uso: vw ref compare <A,...> <B,...>");
      const r = await R.compare(a, b, { out: s(o.out), labelA: s(o["label-a"]), labelB: s(o["label-b"]), remeasure: !!o.remeasure });
      console.log(`${r.out_of_tolerance.length ? `✖ fora da tolerância: ${r.out_of_tolerance.join(", ")}` : "✔ tudo dentro da tolerância"}\n  → ${path.relative(root, path.join(r.out, "compare.md"))}`);
      return;
    }
    const id = args[0];
    if (sub === "show") return console.log(fs.readFileSync(path.join(R.refDir(id), "reference_report.md"), "utf8"));
    if (sub === "transcribe") return console.log(JSON.stringify(await R.transcribe(id, { model: s(o.model) || "small", language: s(o.language), engine: s(o.engine), diarize: o.diarize === undefined ? "auto" : o.diarize !== "0" })));
    if (sub === "scenes") return console.log(JSON.stringify(await R.analyzeScenes(id, { threshold: s(o.threshold) })));
    if (sub === "report") return console.log(JSON.stringify(R.buildReport(id).stats, null, 2));
    if (sub === "note") {
      const target = args[1];
      if (target === "inspiration") {
        const f = path.join(R.refDir(id), "scene_analysis.json");
        const sa = JSON.parse(fs.readFileSync(f, "utf8"));
        sa.inspiration = s(o.desc);
        fs.writeFileSync(f, JSON.stringify(sa, null, 2), "utf8");
      } else R.noteScene(id, target, { description: s(o.desc), framing: s(o.framing), onscreen_text: s(o["onscreen-text"]), transition: s(o.transition), elements: s(o.elements) });
      R.buildReport(id);
      return console.log(`Nota registrada em ${id} (cena ${target}); relatório atualizado.`);
    }
    if (sub === "link") return R.linkToSeries(id, args[1], { purpose: list(o.purpose), notes: s(o.notes) || "" }), console.log(`${id} ligado à série ${args[1]}.`);
    throw new ToolError(`ref ${sub}? ${XT_HELP}`);
  },

  async voice(root, args, o) {
    const V = await import("../Voice/voice_manager.mjs");
    return V.voiceCommand(root, args, o);
  },

  async "3d"(root, args, o) {
    const D = await import("../3D/three_d.mjs");
    return D.threeDCommand(root, args, o);
  },
};
