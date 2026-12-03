// Voice Manager: o resto do projeto fala só com este módulo, nunca com um fornecedor.
//   ficha de voz (Series_References/Voices/<id>/voice.json) + direção da fala (roteiro)
//   → escolhe o motor (preferido da ficha; troca só com aviso/autorização)
//   → traduz a direção para controles que o motor REALMENTE suporta (o resto é declarado como não aplicado)
//   → gera por trechos, insere pausas reais, normaliza loudness → verifica (transcrição, cortes, pausas, clipping).
// Adaptadores: engines/local_tts.py (kokoro, chatterbox, qwen3-tts), engines/elevenlabs.mjs, TTS do Windows (Video_Editor).

import fs from "node:fs";
import path from "node:path";
import { APP_ROOT, ToolError, WS_ROOT, checkTool, getTool, loadRegistry, logUsage, runPy } from "../Integrations/registry.mjs";
import { probe, run } from "../../Video_Editor/Media_Engine/ffmpeg.mjs";

const CACHE = path.join(APP_ROOT, "Video_Editor", "Cache", "voice");
export const VOICE_ENGINES = ["elevenlabs", "chatterbox", "kokoro", "qwen3-tts", "windows-sapi"];
const ENGINE_VENV = { kokoro: "kokoro", chatterbox: "chatterbox", "qwen3-tts": "qwen3tts" };
const DEFAULT_VOICE = { kokoro: { "pt-BR": "pf_dora" }, "windows-sapi": { "pt-BR": "Microsoft Maria Desktop" }, "qwen3-tts": { "pt-BR": "Ryan" } };

// Emoções: arousal (energia) 0..1 orienta expressividade; tags reais do eleven_v3; frase para instrução do Qwen.
const EMOTIONS = {
  neutral: { a: 0.3, v3: null, pt: "neutro" },
  alegria: { a: 0.7, v3: "[cheerfully]", pt: "alegre" },
  tristeza: { a: 0.25, v3: "[sad]", pt: "triste, contido" },
  surpresa: { a: 0.8, v3: "[surprised]", pt: "surpreso" },
  serenidade: { a: 0.15, v3: "[calm]", pt: "sereno e calmo" },
  curiosidade: { a: 0.5, v3: "[curious]", pt: "curioso, intrigado" },
  medo: { a: 0.75, v3: "[nervous]", pt: "com medo, apreensivo" },
  confianca: { a: 0.5, v3: "[confident]", pt: "confiante e firme" },
  entusiasmo: { a: 0.9, v3: "[excited]", pt: "entusiasmado, empolgado" },
  irritacao: { a: 0.75, v3: "[annoyed]", pt: "irritado" },
  tensao: { a: 0.65, v3: "[tense]", pt: "tenso, em suspense" },
};
const EMO_ALIAS = { joy: "alegria", happy: "alegria", sadness: "tristeza", sad: "tristeza", surprise: "surpresa", serenity: "serenidade", calm: "serenidade", curiosity: "curiosidade", fear: "medo", confidence: "confianca", "confiança": "confianca", enthusiasm: "entusiasmo", excitement: "entusiasmo", irritation: "irritacao", "irritação": "irritacao", anger: "irritacao", tension: "tensao", "tensão": "tensao", suspense: "tensao" };
const PACE = { "muito lento": 0.82, very_slow: 0.82, lento: 0.9, slow: 0.9, moderado: 1, moderate: 1, normal: 1, rapido: 1.1, "rápido": 1.1, fast: 1.1, "muito rapido": 1.18, very_fast: 1.18 };
const VOLUME = { sussurro: -9, whisper: -9, baixo: -4, soft: -4, normal: 0, alto: 3, loud: 3 };

function emotionOf(d) {
  const k = String(d?.emotion || "neutral").toLowerCase().normalize("NFC");
  return EMOTIONS[k] ? k : EMO_ALIAS[k] || (EMOTIONS[k.normalize("NFD").replace(/[̀-ͯ]/g, "")] ? k.normalize("NFD").replace(/[̀-ͯ]/g, "") : "neutral");
}
const AUDIO_RE = /\.(wav|mp3|flac|ogg|m4a)$/i; // "voz" que é um arquivo de áudio = amostra de referência
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- fichas de voz ----------
export function voiceDir(seriesId, voiceId) {
  return path.join(WS_ROOT, "Series", seriesId, "Series_References", "Voices", voiceId);
}
export function loadProfile(seriesId, voiceId) {
  const f = path.join(voiceDir(seriesId, voiceId), "voice.json");
  if (!fs.existsSync(f)) throw new ToolError(`Ficha de voz não encontrada: ${path.relative(WS_ROOT, f)} (crie com vw add-ref ${seriesId} voice ${voiceId})`);
  const p = JSON.parse(fs.readFileSync(f, "utf8"));
  p._dir = path.dirname(f);
  return p;
}
function normEngineId(name) {
  const n = String(name || "").toLowerCase();
  if (!n) return null;
  if (/eleven/.test(n)) return "elevenlabs";
  if (/chatter/.test(n)) return "chatterbox";
  if (/kokoro/.test(n)) return "kokoro";
  if (/qwen/.test(n)) return "qwen3-tts";
  if (/windows|sapi|system\.speech|maria/.test(n)) return "windows-sapi";
  return n;
}
/** Configuração do motor para a ficha: engines.<id> (formato novo) ou tool (formato antigo). */
export function engineCfg(profile, eng) {
  const c = { ...(profile?.engines?.[eng] || {}) };
  if (profile?.tool && normEngineId(profile.tool.name) === eng) {
    c.voice ??= profile.tool.voice_name_or_id || undefined;
    Object.assign(c, { ...(profile.tool.settings || {}), ...c });
  }
  if (["chatterbox", "qwen3-tts"].includes(eng) && c.voice && AUDIO_RE.test(c.voice) && !path.isAbsolute(c.voice)) {
    // @shared/… = Shared_Resources/… (amostras comuns a várias séries); senão, relativo à pasta da ficha
    if (/^@shared\//.test(c.voice)) c.voice = path.join(WS_ROOT, "Shared_Resources", c.voice.slice(8));
    else if (profile?._dir) c.voice = path.join(profile._dir, c.voice);
  }
  return c;
}

// ---------- escolha do motor ----------
export async function resolveEngine({ profile, engine, allowFallback = false }) {
  const preferred = normEngineId(engine) || normEngineId(profile?.preferred_engine) || normEngineId(profile?.tool?.name) || null;
  const order = [preferred, ...(profile?.fallback_order || []).map(normEngineId), ...loadRegistry().tools.filter((t) => t.category === "voice").sort((a, b) => a.priority - b.priority).map((t) => t.id)].filter((x, i, a) => x && a.indexOf(x) === i);
  const unavailable = [];
  for (const id of order) {
    const st = await checkTool(getTool(id));
    if (!st.available) {
      unavailable.push({ id, reason: st.detail });
      continue;
    }
    if (preferred && id !== preferred && profile && !allowFallback) {
      const t = getTool(id);
      throw new ToolError(
        [
          `A voz "${profile.voice_id}" usa ${preferred}, que está indisponível (${unavailable.find((u) => u.id === preferred)?.reason}).`,
          `Alternativa disponível: ${t.name}.`,
          `Diferenças: timbre ${engineCfg(profile, id).voice ? "configurado na ficha para este motor" : "NÃO definido na ficha (a identidade vocal vai mudar)"}; controles: ${JSON.stringify(t.controls)}; licença: ${t.license}.`,
          `Para usar mesmo assim, confirme com o usuário e repita com --allow-fallback (e registre a mudança em history da ficha).`,
        ].join("\n"),
      );
    }
    return { engine: id, fallback_from: preferred && id !== preferred ? preferred : null, unavailable };
  }
  throw new ToolError(`Nenhum motor de voz disponível: ${unavailable.map((u) => `${u.id} (${u.reason})`).join("; ")}`);
}

// ---------- direção → controles reais ----------
function splitPauses(text, direction) {
  // Pausas inline no texto: [pausa 500] / [pause 500ms] — convertidas em silêncio real (nunca enviadas ao motor).
  const pieces = [];
  const re = /\[(?:pausa|pause)\s*:?\s*(\d+)\s*(?:ms)?\]/gi;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    pieces.push({ text: text.slice(last, m.index), pause_after_ms: Number(m[1]) });
    last = m.index + m[0].length;
  }
  pieces.push({ text: text.slice(last), pause_after_ms: 0 });
  // Pausas estruturadas: { after: "palavra ou trecho", duration_ms }
  for (const p of direction?.pauses || []) {
    const needle = String(p.after || "").toLowerCase();
    if (!needle) continue;
    for (let i = 0; i < pieces.length; i++) {
      const idx = pieces[i].text.toLowerCase().indexOf(needle);
      if (idx < 0) continue;
      let cut = idx + needle.length;
      while (cut < pieces[i].text.length && /[,.;:!?…»”"')\]]/.test(pieces[i].text[cut])) cut++;
      const a = pieces[i].text.slice(0, cut);
      const b = pieces[i].text.slice(cut);
      if (!b.trim()) pieces[i].pause_after_ms = Math.max(pieces[i].pause_after_ms, Number(p.duration_ms) || 400);
      else pieces.splice(i, 1, { text: a, pause_after_ms: Number(p.duration_ms) || 400 }, { text: b, pause_after_ms: pieces[i].pause_after_ms });
      break;
    }
  }
  return pieces.map((p) => ({ ...p, text: p.text.replace(/\s+/g, " ").trim() })).filter((p) => p.text);
}

export function compileDirection(text, direction = {}, eng, cfg = {}) {
  const d = direction || {};
  const emo = emotionOf(d);
  const E = EMOTIONS[emo];
  const intensity = clamp(Number(d.intensity ?? 0.5), 0, 1);
  const paceRaw = d.pace ?? "moderado";
  const speed = clamp((typeof paceRaw === "number" ? paceRaw : PACE[String(paceRaw).toLowerCase()] ?? 1) * Number(cfg.speed ?? 1), 0.7, 1.3);
  const volume_db = typeof d.volume === "number" ? d.volume : VOLUME[String(d.volume || "normal").toLowerCase()] ?? 0;
  const applied = [];
  const unsupported = [];
  const params = {};
  let tempo = 1; // pós-processamento (atempo) para motores sem velocidade nativa
  const chunks = splitPauses(text, d);
  if (chunks.length > 1 || chunks.some((c) => c.pause_after_ms)) applied.push(`pausas: ${chunks.filter((c) => c.pause_after_ms).map((c) => c.pause_after_ms + " ms").join(", ")} (silêncio real entre trechos)`);
  if (volume_db) applied.push(`volume ${volume_db > 0 ? "+" : ""}${volume_db} dB (pós-processamento)`);
  const passthrough = Object.fromEntries(Object.entries(cfg).filter(([k]) => !["voice", "speed", "notes"].includes(k)));

  if (eng === "kokoro") {
    params.speed = r2(speed);
    applied.push(`velocidade ${params.speed} (nativo)`);
    if (emo !== "neutral") unsupported.push(`emoção "${emo}" (Kokoro não tem controle de emoção; só velocidade/pausas)`);
  } else if (eng === "windows-sapi") {
    params.rate = Math.round((speed - 1) * 10);
    applied.push(`rate ${params.rate} (nativo)`);
    if (emo !== "neutral") unsupported.push(`emoção "${emo}" (SAPI não suporta)`);
  } else if (eng === "chatterbox") {
    const ex = clamp((cfg.exaggeration ?? 0.5) + (intensity - 0.5) * 0.6 + (E.a - 0.4) * 0.5 * intensity, 0.25, 1.1);
    let cfgw = cfg.cfg_weight ?? 0.5;
    if (cfg.cfg_weight == null) {
      if (speed < 0.95) cfgw = Math.min(cfgw, 0.3);
      if (ex > 0.7) cfgw = Math.min(cfgw, 0.35);
    }
    Object.assign(params, { exaggeration: r2(ex), cfg_weight: r2(cfgw) });
    applied.push(`expressividade ${params.exaggeration} / cfg ${params.cfg_weight} (nativo, derivado de emoção "${emo}" e intensidade ${intensity})`);
    if (emo !== "neutral") unsupported.push(`tipo de emoção "${emo}" só influencia a intensidade expressiva (Chatterbox não distingue alegria de raiva)`);
    if (Math.abs(speed - 1) > 0.02) (tempo = speed), applied.push(`velocidade ${r2(speed)} (pós-processamento atempo)`);
  } else if (eng === "qwen3-tts") {
    const bits = [emo !== "neutral" ? `Tom ${E.pt}` : null, intensity >= 0.7 ? "com bastante intensidade" : intensity <= 0.3 ? "de forma sutil" : null, d.intonation ? `entonação ${d.intonation}` : null, speed < 0.95 ? "ritmo lento" : speed > 1.05 ? "ritmo rápido" : null, d.emphasis?.length ? `enfatizando ${d.emphasis.map((x) => `"${x}"`).join(", ")}` : null, d.intent ? `intenção: ${d.intent}` : null].filter(Boolean);
    const cloning = AUDIO_RE.test(String(cfg.voice || ""));
    if (bits.length && !cloning) (params.instruct = bits.join(", ") + "."), applied.push(`instrução: "${params.instruct}" (nativo)`);
    else if (bits.length) unsupported.push(`instrução de emoção/entonação (o modo de clonagem do Qwen não aceita instrução; a expressão vem da amostra)`);
  } else if (eng === "elevenlabs") {
    const model = cfg.model_id || "eleven_multilingual_v2";
    Object.assign(params, { model_id: model, speed: r2(clamp(speed, 0.7, 1.2)), stability: r2(clamp((cfg.stability ?? 0.5) - (intensity - 0.5) * 0.4 - (E.a - 0.4) * 0.2, 0.15, 0.9)), style: r2(clamp((cfg.style ?? 0) + intensity * E.a * 0.6, 0, 0.8)) });
    applied.push(`speed ${params.speed}, stability ${params.stability}, style ${params.style} (nativo)`);
    if (/v3/.test(model) && E.v3) {
      for (const c of chunks) c.text = `${E.v3} ${c.text}`;
      applied.push(`etiqueta de áudio ${E.v3} (suportada pelo eleven_v3)`);
    } else if (emo !== "neutral") unsupported.push(`etiqueta de emoção (só no eleven_v3; aqui a emoção vira stability/style)`);
  }
  if (d.emphasis?.length && eng !== "qwen3-tts") unsupported.push(`ênfase em ${d.emphasis.join(", ")} (sem controle real neste motor)`);
  if (d.intonation && !["qwen3-tts"].includes(eng) && !(eng === "elevenlabs" && /v3/.test(params.model_id || ""))) unsupported.push(`entonação "${d.intonation}" (sem controle real neste motor)`);
  return { engine: eng, emotion: emo, intensity, speed: r2(speed), volume_db, tempo: r2(tempo), params: { ...passthrough, ...params }, chunks, applied, unsupported };
}

// ---------- síntese (em lote: o modelo carrega uma vez para todas as falas do mesmo motor/voz) ----------
const chunkPath = (workDir, i) => path.join(workDir, `chunk_${String(i + 1).padStart(2, "0")}.wav`);

/** items: [{ compiled, workDir }] — mesmo motor, voz e idioma. */
async function engineSynthBatch(eng, voice, language, items) {
  if (eng === "elevenlabs") {
    const { synthesizeChunks } = await import("./engines/elevenlabs.mjs");
    for (const it of items) await synthesizeChunks(it.compiled.chunks.map((c, i) => ({ text: c.text, out: chunkPath(it.workDir, i) })), { voice, params: it.compiled.params });
    return;
  }
  if (eng === "windows-sapi") {
    const { synthesize } = await import("../../Video_Editor/Media_Engine/tts.mjs");
    for (const it of items) for (const [i, c] of it.compiled.chunks.entries()) {
      const out = chunkPath(it.workDir, i);
      fs.rmSync(out, { force: true });
      await synthesize({ text: c.text, out, voice, rate: it.compiled.params.rate ?? 0 });
    }
    return;
  }
  const chunks = items.flatMap((it) => it.compiled.chunks.map((c, i) => ({ text: c.text, out: chunkPath(it.workDir, i), params: it.compiled.params })));
  const job = path.join(items[0].workDir, "job.json");
  fs.writeFileSync(job, JSON.stringify({ engine: eng, language, voice, params: {}, chunks }), "utf8");
  return runPy(ENGINE_VENV[eng], "Voice/engines/local_tts.py", [job]);
}

/** Junta trechos com silêncios exatos, ajusta tempo/volume, normaliza loudness (-18 LUFS), 48 kHz mono. */
async function assemble(compiled, workDir, out) {
  const SR = 48000;
  const bufs = [Buffer.alloc(Math.round(0.08 * SR) * 2)];
  for (let i = 0; i < compiled.chunks.length; i++) {
    const src = path.join(workDir, `chunk_${String(i + 1).padStart(2, "0")}.wav`);
    const raw = src + ".pcm";
    // corta silêncio das bordas e aplica rampas curtas (10 ms entrada / 15 ms saída): nenhum corte vira estalo
    const af = ["silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03", "afade=t=in:d=0.01", "areverse", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05", "afade=t=in:d=0.015", "areverse"];
    if (compiled.tempo !== 1) af.push(`atempo=${compiled.tempo}`);
    af.push(`aresample=${SR}`);
    const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-af", af.join(","), "-ac", "1", "-f", "s16le", raw], { timeoutMs: 120000 });
    if (r.code !== 0) throw new ToolError(`ffmpeg (trecho ${i + 1}): ${r.err.trim()}`);
    bufs.push(fs.readFileSync(raw));
    const pause = compiled.chunks[i].pause_after_ms;
    if (pause && i < compiled.chunks.length - 1) bufs.push(Buffer.alloc(Math.round((pause / 1000) * SR) * 2));
    else if (i < compiled.chunks.length - 1) bufs.push(Buffer.alloc(Math.round(0.12 * SR) * 2));
  }
  bufs.push(Buffer.alloc(Math.round(0.12 * SR) * 2));
  const joined = path.join(workDir, "joined.pcm");
  fs.writeFileSync(joined, Buffer.concat(bufs));
  const vol = compiled.volume_db ? `,volume=${compiled.volume_db}dB` : "";
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", String(SR), "-ac", "1", "-i", joined, "-af", `loudnorm=I=-18:TP=-1.5:LRA=11${vol},aresample=${SR}`, "-c:a", "pcm_s16le", "-ar", String(SR), out], { timeoutMs: 120000 });
  if (r.code !== 0) throw new ToolError(`ffmpeg (montagem): ${r.err.trim()}`);
}

function nextFree(file) {
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file);
  const base = file.slice(0, -ext.length).replace(/_v\d{3}$/, "");
  for (let v = 2; ; v++) {
    const f = `${base}_v${String(v).padStart(3, "0")}${ext}`;
    if (!fs.existsSync(f)) return f;
  }
}

/** Corta sobra/ruído depois da última palavra reconhecida (0,25 s de folga). */
async function trimTail(file, speechEnd) {
  const cut = file.replace(/\.wav$/, "_cut.wav");
  const fade = Math.max(0, speechEnd + 0.25 - 0.08);
  const rc = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-t", String(speechEnd + 0.25), "-af", `afade=t=out:st=${fade.toFixed(3)}:d=0.08`, "-c:a", "pcm_s16le", cut], { timeoutMs: 60000 });
  if (rc.code !== 0) return false;
  fs.renameSync(cut, file);
  return true;
}

/** Prepara um pedido de fala: ficha, motor (sem troca silenciosa), direção → controles. */
async function prepare(opts) {
  const profile = opts.voiceId ? loadProfile(opts.series, opts.voiceId) : null;
  const { engine, fallback_from } = await resolveEngine({ profile, engine: opts.engine, allowFallback: opts.allowFallback });
  // Ajuste fino explícito (vw voice say --params '{"cfg_weight":0}'): sobrepõe a ficha, mas a direção ainda é aplicada.
  const cfg = { ...engineCfg(profile, engine), ...(opts.params || {}) };
  const language = opts.language || profile?.language || "pt-BR";
  const voice = opts.voice || cfg.voice || DEFAULT_VOICE[engine]?.[language] || null;
  if ((engine === "chatterbox" || (engine === "qwen3-tts" && AUDIO_RE.test(voice || ""))) && voice && !fs.existsSync(voice)) throw new ToolError(`Áudio de referência da voz não encontrado: ${voice}. Coloque uma amostra autorizada em samples/ ou remova engines.chatterbox.voice para usar a voz padrão do modelo.`);
  const direction = { ...(profile?.default_direction || {}), ...(opts.direction || {}) };
  const compiled = compileDirection(opts.text, direction, engine, { ...cfg, voice });
  const workDir = path.join(CACHE, `${Date.now()}_${process.pid}_${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(workDir, { recursive: true });
  return { opts, engine, fallback_from, voice, language, compiled, workDir, best: null };
}

/**
 * Gera várias falas. Por grupo (motor+voz+idioma): 1 carregamento do modelo, 1 verificação para todas, e só as
 * reprovadas voltam (até 3 tentativas nos motores com variação). Nunca sobrescreve (`out` ocupado → próxima versão).
 * reqs: [{ text, out, series, voiceId, engine, voice, direction, params, language, allowFallback, verify }]
 */
export async function speakMany(reqs, { onDone } = {}) {
  const t0 = Date.now();
  const P = [];
  try {
    for (const r of reqs) P.push(await prepare(r));
    const groups = new Map();
    for (const it of P) {
      const k = `${it.engine}|${it.voice}|${it.language}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    for (const items of groups.values()) {
      const { engine, voice, language } = items[0];
      const verify = items.some((it) => it.opts.verify);
      const attempts = verify && ["chatterbox", "qwen3-tts"].includes(engine) ? 3 : 1;
      let pending = items;
      for (let k = 0; k < attempts && pending.length; k++) {
        if (k > 0) for (const it of pending) it.compiled.params.seed = 1000 + k;
        process.stderr.write(`[xt] ${engine}: tentativa ${k + 1} — ${pending.length} fala(s)\n`);
        await engineSynthBatch(engine, voice, language, pending);
        for (const it of pending) {
          it.take = path.join(it.workDir, `take_${k + 1}.wav`);
          await assemble(it.compiled, it.workDir, it.take);
        }
        let vers = verify ? await verifyFiles(pending.map((it) => ({ file: it.take, text: it.opts.text, compiled: it.compiled })), language) : pending.map(() => null);
        // sobra após a última palavra: corta e verifica de novo (em lote)
        const trimmed = [];
        for (const [j, it] of pending.entries()) if (vers[j] && vers[j].issues.some((x) => /silêncio\/ruído final/.test(x)) && vers[j].speech_end > 0.5 && (await trimTail(it.take, vers[j].speech_end))) trimmed.push(j);
        if (trimmed.length) {
          const again = await verifyFiles(trimmed.map((j) => ({ file: pending[j].take, text: pending[j].opts.text, compiled: pending[j].compiled })), language);
          trimmed.forEach((j, n) => {
            const v = again[n];
            v.issues.unshift("(sobra após a última palavra cortada automaticamente)");
            v.ok = !v.issues.filter((x) => !/pequenas divergências|cortada automaticamente/.test(x)).length;
            vers[j] = v;
          });
        }
        const next = [];
        for (const [j, it] of pending.entries()) {
          const v = vers[j];
          if (!it.best || (v && v.score > it.best.ver.score)) {
            const keepF = path.join(it.workDir, `best.wav`);
            fs.copyFileSync(it.take, keepF);
            it.best = { file: keepF, ver: v, take: k + 1 };
          }
          if (v && !v.ok) {
            next.push(it);
            if (k + 1 < attempts) process.stderr.write(`[xt] ${path.basename(it.opts.out)}: tentativa ${k + 1} com problemas (${v.issues.join("; ")}); vai de novo\n`);
          }
        }
        pending = next;
      }
    }
    const results = [];
    for (const it of P) {
      const out = nextFree(path.resolve(it.opts.out));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(it.best.file, out);
      const info = await probe(out);
      if (it.engine !== "elevenlabs") logUsage({ tool: it.engine, category: "voice", characters: it.opts.text.length, audio_seconds: info.duration, wall_seconds: (Date.now() - t0) / 1000 / P.length, cost: 0 });
      const res = { out, duration: info.duration, engine: it.engine, fallback_from: it.fallback_from, voice: it.engine === "chatterbox" && it.voice ? path.relative(WS_ROOT, it.voice) : it.voice, language: it.language, compiled: { ...it.compiled, chunks: it.compiled.chunks.map((c) => ({ text: c.text, pause_after_ms: c.pause_after_ms })) }, verification: it.best.ver, take: it.best.take };
      results.push(res);
      onDone?.(res, it.opts);
    }
    return results;
  } finally {
    for (const it of P) fs.rmSync(it.workDir, { recursive: true, force: true });
  }
}

/** Gera UMA fala (lote de 1). */
export async function speak(opts) {
  return (await speakMany([opts]))[0];
}

// ---------- verificação ----------
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
// Números por extenso × algarismos ("nove" × "9") contam como iguais: a transcrição escolhe a forma, não a fala.
const NUM_WORDS = new Set("zero um uma dois duas tres quatro cinco seis sete oito nove dez onze doze treze quatorze catorze quinze dezesseis dezessete dezoito dezenove vinte trinta quarenta cinquenta sessenta setenta oitenta noventa cem cento duzentos duzentas trezentos trezentas quatrocentos quatrocentas quinhentos quinhentas seiscentos seiscentas setecentos setecentas oitocentos oitocentas novecentos novecentas mil milhao milhoes bilhao bilhoes".split(" "));
const isNum = (w) => /^d+$/.test(w) || NUM_WORDS.has(w);
const same = (a, b) => a === b || (isNum(a) && isNum(b));
function align(ref, hyp) {
  const n = ref.length;
  const m = hyp.length;
  const D = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (same(ref[i - 1], hyp[j - 1]) ? 0 : 1));
  const wrong = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (same(ref[i - 1], hyp[j - 1]) ? 0 : 1)) {
      if (!same(ref[i - 1], hyp[j - 1])) wrong.unshift(`${ref[i - 1]}→${hyp[j - 1]}`);
      i--, j--;
    } else if (i > 0 && D[i][j] === D[i - 1][j] + 1) wrong.unshift(`${ref[i - 1]}→∅`), i--;
    else wrong.unshift(`∅→${hyp[j - 1]}`), j--;
  }
  return { wer: n ? D[n][m] / n : 0, wrong, missingEnd: n > 0 && !hyp.slice(-3).includes(ref[n - 1]) };
}

/** Verifica arquivos de fala: transcreve (WhisperX), WER, palavras com tempo, pausas, início/fim, clipping. */
export async function verifyFiles(items, language = "pt-BR") {
  const list = path.join(CACHE, `verify_${Date.now()}.json`);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(list, JSON.stringify(items.map((x) => x.file)), "utf8");
  let tr;
  try {
    tr = await runPy("whisperx", "Voice/verify.py", [list, "--language", language.split("-")[0]], { quiet: true });
  } catch (e) {
    return items.map(() => ({ ok: null, score: 0, issues: [`verificação indisponível: ${e.message.slice(0, 160)}`] }));
  } finally {
    fs.rmSync(list, { force: true });
  }
  const res = [];
  for (const [k, it] of items.entries()) {
    const t = tr.results[k];
    const info = await probe(it.file);
    const a = align(norm(it.text), norm(t.text || ""));
    const words = t.words || [];
    const issues = [];
    if (a.wer > 0.2) issues.push(`texto diverge (WER ${(a.wer * 100).toFixed(0)}%: ${a.wrong.slice(0, 6).join(", ")}) — possível erro de pronúncia/palavra trocada`);
    else if (a.wrong.length) issues.push(`pequenas divergências: ${a.wrong.slice(0, 4).join(", ")} (pode ser só a transcrição)`);
    if (a.missingEnd) issues.push("a última palavra não foi reconhecida — possível corte no final");
    const first = words[0]?.start ?? 0;
    const lastEnd = words.at(-1)?.end ?? info.duration;
    if (first > 0.6) issues.push(`silêncio inicial de ${first.toFixed(2)} s`);
    if (info.duration - lastEnd > 1.0) issues.push(`silêncio/ruído final de ${(info.duration - lastEnd).toFixed(2)} s`);
    if (t.peak_db != null && t.peak_db > -0.3) issues.push(`clipping (pico ${t.peak_db.toFixed(1)} dBFS)`);
    for (const j of t.joins || []) if (j.before_db > -28) issues.push(`corte abrupto em ${j.at.toFixed(2)} s (som a ${j.before_db} dB termina seco antes da pausa — fim de palavra cortado)`);
    // Ritmo plausível: narração em pt-BR fica em ~1,8–3,5 palavras/s. Muito abaixo = fala arrastada ou trechos inventados.
    const nWords = norm(it.text).length;
    const pausesS = (it.compiled?.chunks || []).reduce((acc, c) => acc + (c.pause_after_ms || 0) / 1000, 0);
    const speechS = Math.max(0.1, lastEnd - first - pausesS);
    if (nWords >= 4 && nWords / speechS < 1.2) issues.push(`fala lenta demais (${(nWords / speechS).toFixed(1)} palavras/s) — possível arrasto ou trecho inventado`);
    if (nWords >= 4 && nWords / speechS > 5) issues.push(`fala rápida demais (${(nWords / speechS).toFixed(1)} palavras/s)`);
    // Pausas pedidas × medidas: maior intervalo entre palavras perto de cada fronteira de trecho.
    const pauseChecks = [];
    if (it.compiled && words.length) {
      let wi = 0;
      for (const c of it.compiled.chunks.slice(0, -1)) {
        wi += norm(c.text).length;
        const w0 = words[wi - 1];
        const w1 = words[wi];
        if (w0 && w1 && c.pause_after_ms) {
          const got = Math.round((w1.start - w0.end) * 1000);
          pauseChecks.push({ after: w0.word, wanted_ms: c.pause_after_ms, measured_ms: got });
          if (Math.abs(got - c.pause_after_ms) > 250 + c.pause_after_ms * 0.3) issues.push(`pausa após "${w0.word}": pedida ${c.pause_after_ms} ms, medida ${got} ms`);
        }
      }
    }
    const serious = issues.filter((x) => !/pequenas divergências/.test(x));
    res.push({ ok: serious.length === 0, score: 1 - a.wer - serious.length * 0.1, wer: r2(a.wer), heard: t.text, issues, pauses: pauseChecks, words: words.map((w, i) => ({ id: `w${i}`, text: w.word, start: w.start, end: w.end })), speech_end: lastEnd, duration: info.duration, peak_db: t.peak_db });
  }
  return res;
}

// ---------- roteiro do episódio ----------
function episodePath(series, episode) {
  const d = path.join(WS_ROOT, "Series", series, "Episodes", episode);
  if (!fs.existsSync(d)) throw new ToolError(`Episódio não encontrado: ${series}/${episode}`);
  return d;
}

/**
 * Gera as falas de Scripts/dialogue.json. Cada fala → Audio/Voice/<line_id>.wav (nova versão se já existir),
 * tempos por palavra em Production/audio/<line_id>.words.json e o registro em Production/audio/voice_lines.json.
 */
export async function renderScript(series, episode, { file = "Scripts/dialogue.json", only = [], engine, allowFallback, verify = true } = {}) {
  const ep = episodePath(series, episode);
  const sf = path.join(ep, file);
  if (!fs.existsSync(sf)) throw new ToolError(`Roteiro de falas não encontrado: ${path.relative(WS_ROOT, sf)} (formato em Documentation/08_Arsenal_Externo.md)`);
  const script = JSON.parse(fs.readFileSync(sf, "utf8"));
  const regF = path.join(ep, "Production", "audio", "voice_lines.json");
  const reg = fs.existsSync(regF) ? JSON.parse(fs.readFileSync(regF, "utf8")) : { format: "voice_lines/1", lines: {} };
  const lines = (script.lines || []).filter((l) => !only.length || only.includes(l.line_id));
  if (!lines.length) throw new ToolError("Nenhuma fala selecionada.");
  for (const l of lines) if (!l.line_id || !/^[A-Za-z0-9_.-]+$/.test(l.line_id)) throw new ToolError(`Fala sem line_id válido: ${JSON.stringify(l).slice(0, 80)}`);
  const voiceOf = (l) => l.voice_id || script.speakers?.[l.speaker] || l.speaker;
  const reqs = lines.map((l) => ({ text: l.text, out: path.join(ep, "Audio", "Voice", `${l.line_id}.wav`), series, voiceId: voiceOf(l), engine: l.engine || engine || script.defaults?.engine, direction: l.voice_direction, language: l.language, allowFallback, verify, _line: l }));
  process.stderr.write(`[xt] ${lines.length} fala(s) em lote
`);
  const results = [];
  // Cada fala é registrada assim que o lote termina (registro salvo a cada fala).
  await speakMany(reqs, {
    onDone: (r, req) => {
      const l = req._line;
      const voiceId = voiceOf(l);
      const rel = path.relative(ep, r.out).replace(/\\/g, "/");
      const wordsRel = `Production/audio/${path.basename(r.out, ".wav")}.words.json`;
      if (r.verification?.words?.length) {
        fs.mkdirSync(path.join(ep, "Production", "audio"), { recursive: true });
        fs.writeFileSync(path.join(ep, wordsRel), JSON.stringify({ text: l.text, voice: r.voice, engine: r.engine, duration: r.duration, speech_end: r.verification.speech_end, timing_method: "WhisperX (alinhamento no áudio gerado)", words: r.verification.words }, null, 2), "utf8");
      }
      const prev = reg.lines[l.line_id];
      reg.lines[l.line_id] = { line_id: l.line_id, scene_id: l.scene_id || null, speaker: l.speaker, voice_id: voiceId, text: l.text, file: rel, words: r.verification?.words?.length ? wordsRel : null, duration: r.duration, engine: r.engine, voice: r.voice, fallback_from: r.fallback_from, direction: l.voice_direction || null, applied: r.compiled.applied, not_applied: r.compiled.unsupported, params: r.compiled.params, verification: r.verification ? { ok: r.verification.ok, wer: r.verification.wer, issues: r.verification.issues, pauses: r.verification.pauses } : null, take: r.take, generated_at: new Date().toISOString(), history: [...(prev?.history || []), ...(prev ? [{ file: prev.file, engine: prev.engine, generated_at: prev.generated_at }] : [])] };
      results.push(reg.lines[l.line_id]);
      fs.mkdirSync(path.dirname(regF), { recursive: true });
      fs.writeFileSync(regF, JSON.stringify(reg, null, 2), "utf8");
    },
  });
  const byScene = {};
  for (const l of Object.values(reg.lines)) if (l.scene_id) byScene[l.scene_id] = r2((byScene[l.scene_id] || 0) + l.duration);
  return { results, scene_speech_seconds: byScene, registry: path.relative(WS_ROOT, regF) };
}

// ---------- CLI ----------
const s = (v) => (v === undefined || v === true ? undefined : String(v));
function printLine(r) {
  console.log(`  ${r.file || r.out}  ${r.duration?.toFixed(2)} s  [${r.engine}${r.fallback_from ? ` em vez de ${r.fallback_from}` : ""} · ${r.voice ?? "voz padrão"}]`);
  for (const a of r.applied || r.compiled?.applied || []) console.log(`     ✔ ${a}`);
  for (const u of r.not_applied || r.compiled?.unsupported || []) console.log(`     – não aplicado: ${u}`);
  const v = r.verification;
  if (v) console.log(v.ok === null ? `     ? ${v.issues.join("; ")}` : v.ok ? `     ✔ verificado (WER ${(v.wer * 100).toFixed(0)}%${v.pauses?.length ? `, pausas ${v.pauses.map((p) => `${p.measured_ms}/${p.wanted_ms} ms`).join(", ")}` : ""})` : `     ✖ problemas: ${v.issues.join("; ")}`);
}

export async function voiceCommand(root, [sub, ...args], o) {
  if (sub === "engines") {
    for (const t of loadRegistry().tools.filter((x) => x.category === "voice").sort((a, b) => a.priority - b.priority)) {
      const st = await checkTool(t);
      console.log(`${st.available ? "✔" : "✖"} ${t.id} — ${t.name} (${t.kind})${st.available ? "" : ` — ${st.detail}`}\n    controles: ${JSON.stringify(t.controls)}\n    licença: ${t.license}`);
    }
    return;
  }
  if (sub === "say") {
    const text = o["text-file"] ? fs.readFileSync(path.resolve(String(o["text-file"])), "utf8") : s(o.text);
    if (!text) throw new ToolError('Falta --text "..."');
    const r = await speak({ text, out: s(o.out) || path.join(CACHE, "say.wav"), series: s(o.series), voiceId: s(o["voice-id"]), engine: s(o.engine), voice: s(o.voice), direction: o.direction ? JSON.parse(String(o.direction)) : undefined, params: o.params ? JSON.parse(String(o.params)) : undefined, language: s(o.language), allowFallback: !!o["allow-fallback"], verify: !o["no-check"] });
    printLine(r);
    return;
  }
  if (sub === "script") {
    const [series, episode] = args;
    const r = await renderScript(series, episode, { file: s(o.file), only: s(o.only)?.split(",") || [], engine: s(o.engine), allowFallback: !!o["allow-fallback"], verify: !o["no-check"] });
    for (const l of r.results) printLine(l);
    console.log(`\nFala por cena (s): ${JSON.stringify(r.scene_speech_seconds)}\nRegistro: ${r.registry}`);
    const bad = r.results.filter((l) => l.verification && l.verification.ok === false);
    if (bad.length) console.log(`Falas com problema: ${bad.map((l) => l.line_id).join(", ")} → corrija o texto/direção e regenere só elas com --only.`);
    return;
  }
  if (sub === "check") {
    const [file] = args;
    const [v] = await verifyFiles([{ file: path.resolve(file), text: s(o.text) || "" }], s(o.language) || "pt-BR");
    console.log(JSON.stringify({ ...v, words: undefined, word_count: v.words?.length }, null, 2));
    return;
  }
  if (sub === "compare") {
    const text = s(o.text);
    if (!text) throw new ToolError('Falta --text "..."');
    const engines = s(o.engines)?.split(",") || VOICE_ENGINES;
    const dir = path.resolve(s(o["out-dir"]) || path.join(CACHE, "compare"));
    fs.mkdirSync(dir, { recursive: true });
    const rows = [];
    for (const e of engines) {
      try {
        const st = await checkTool(getTool(e));
        if (!st.available) throw new ToolError(st.detail);
        const t0 = Date.now();
        const r = await speak({ text, out: path.join(dir, `${e}${o.voice ? "_" + o.voice : ""}.wav`), engine: e, voice: s(o.voice), direction: o.direction ? JSON.parse(String(o.direction)) : undefined, language: s(o.language) || "pt-BR", verify: true });
        rows.push({ engine: e, file: r.out, seconds: r.duration, wall: (Date.now() - t0) / 1000, wer: r.verification?.wer, issues: r.verification?.issues });
        printLine(r);
      } catch (err) {
        rows.push({ engine: e, error: err.message.split("\n")[0] });
        console.log(`  ✖ ${e}: ${err.message.split("\n")[0]}`);
      }
    }
    fs.writeFileSync(path.join(dir, "comparison.json"), JSON.stringify({ text, rows, at: new Date().toISOString() }, null, 2), "utf8");
    console.log(`\nAmostras em ${dir} — a naturalidade precisa ser julgada ouvindo (a verificação automática mede inteligibilidade, não naturalidade).`);
    return;
  }
  throw new ToolError(`voice ${sub}? (engines | say | script | check | compare)`);
}
