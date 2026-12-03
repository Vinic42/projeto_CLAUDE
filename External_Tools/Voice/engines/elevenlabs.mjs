// Adaptador ElevenLabs (API). Regras: nunca chamar sem chave; consultar a assinatura antes de gerar;
// plano diferente de "free" (pode cobrar excedente) exige autorização registrada (vw tools authorize);
// cota insuficiente ou erro de limite → bloqueia a ferramenta e devolve erro para o gerenciador sugerir alternativa.

import fs from "node:fs";
import { ToolError, consumePaid, logUsage, markLimited, paidAuthorization, secret } from "../../Integrations/registry.mjs";

const API = "https://api.elevenlabs.io/v1";

function key() {
  const k = secret("ELEVENLABS_API_KEY");
  if (!k) throw new ToolError("ElevenLabs sem chave: defina ELEVENLABS_API_KEY em External_Tools/Configuration/secrets.env (o arquivo não vai para o git).");
  return k;
}

async function call(path, init = {}) {
  const r = await fetch(API + path, { ...init, headers: { "xi-api-key": key(), ...(init.headers || {}) } });
  if (!r.ok) {
    const body = await r.text();
    if (r.status === 401 && /quota|credits/i.test(body)) markLimited("elevenlabs", "cota esgotada (resposta da API)", 24 * 7);
    else if (r.status === 429) markLimited("elevenlabs", "limite de requisições (429)", 1);
    else if (r.status === 402 || /quota_exceeded|insufficient/i.test(body)) markLimited("elevenlabs", "cota/créditos insuficientes", 24 * 7);
    throw new ToolError(`ElevenLabs ${r.status}: ${body.slice(0, 300)}`);
  }
  return r;
}

export async function subscription() {
  return (await call("/user/subscription")).json();
}

export async function listVoices() {
  return (await (await call("/voices")).json()).voices.map((v) => ({ voice_id: v.voice_id, name: v.name, labels: v.labels, category: v.category }));
}

/** Custo estimado em créditos (aproximação local, não oficial). */
export function estimateCredits(text, model) {
  return Math.ceil(text.length * (/flash|turbo/.test(model) ? 0.5 : 1));
}

/**
 * Gera os trechos. params: { voice_id, model_id, stability, similarity_boost, style, speed, seed }
 */
export async function synthesizeChunks(chunks, { voice, params = {} }) {
  const model = params.model_id || "eleven_multilingual_v2";
  const need = chunks.reduce((a, c) => a + estimateCredits(c.text, model), 0);
  const sub = await subscription();
  const remaining = (sub.character_limit ?? 0) - (sub.character_count ?? 0);
  const auth = paidAuthorization("elevenlabs");
  if (sub.tier !== "free" && !auth) throw new ToolError(`A conta ElevenLabs está no plano "${sub.tier}" (pode gerar cobrança). Uso bloqueado até autorização explícita do usuário (vw tools authorize elevenlabs --quote ... --max-credits N).`);
  if (remaining < need && !(auth && auth.max_credits - auth.used >= need)) {
    markLimited("elevenlabs", `cota insuficiente: restam ${remaining}, necessários ~${need}`, 24);
    throw new ToolError(`ElevenLabs: restam ${remaining} créditos e a geração precisa de ~${need}. Não faço chamadas pagas: escolha uma alternativa.`);
  }
  if (!voice) throw new ToolError("ElevenLabs: falta o voice_id (ficha de voz → engines.elevenlabs.voice).");
  const out = [];
  for (const ch of chunks) {
    const p = { ...params, ...(ch.params || {}) };
    const body = {
      text: ch.text,
      model_id: model,
      ...(p.language_code ? { language_code: p.language_code } : {}),
      ...(p.seed != null ? { seed: Number(p.seed) } : {}),
      voice_settings: { stability: p.stability ?? 0.5, similarity_boost: p.similarity_boost ?? 0.75, style: p.style ?? 0, use_speaker_boost: true, ...(p.speed ? { speed: Math.max(0.7, Math.min(1.2, p.speed)) } : {}) },
    };
    const r = await call(`/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_24000`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "audio/pcm" }, body: JSON.stringify(body) });
    const pcm = Buffer.from(await r.arrayBuffer());
    // WAV 24 kHz mono 16 bits
    const h = Buffer.alloc(44);
    h.write("RIFF", 0);
    h.writeUInt32LE(36 + pcm.length, 4);
    h.write("WAVEfmt ", 8);
    h.writeUInt32LE(16, 16);
    h.writeUInt16LE(1, 20);
    h.writeUInt16LE(1, 22);
    h.writeUInt32LE(24000, 24);
    h.writeUInt32LE(48000, 28);
    h.writeUInt16LE(2, 32);
    h.writeUInt16LE(16, 34);
    h.write("data", 36);
    h.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(ch.out, Buffer.concat([h, pcm]));
    const credits = estimateCredits(ch.text, model);
    if (sub.tier !== "free" && auth) consumePaid("elevenlabs", credits);
    logUsage({ tool: "elevenlabs", category: "voice", characters: ch.text.length, credits_est: credits, model, tier: sub.tier, cost: sub.tier === "free" ? 0 : "ver painel" });
    out.push({ out: ch.out, seconds: pcm.length / 48000 });
  }
  return { sample_rate: 24000, chunks: out, quota_before: { used: sub.character_count, limit: sub.character_limit, tier: sub.tier } };
}
