// Narração/vozes com o sintetizador local do Windows (System.Speech, gratuito, offline).
// Qualidade "voz de sistema" — adequada para rascunhos, guias de tempo e narração simples.
// Para vozes de maior qualidade, use outra ferramenta de TTS e registre-a em Voices/<id>/voice.json.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UserError } from "../Core/paths.mjs";

function ps(script, env) {
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, env: { ...process.env, ...env } });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ code: -1, out, err: e.message }));
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

export async function listVoices() {
  if (process.platform !== "win32") return [];
  const r = await ps("Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture + '|' + $_.VoiceInfo.Gender }");
  return r.out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [name, culture, gender] = l.split("|");
      return { name, culture, gender };
    });
}

/**
 * Gera um WAV. Nunca sobrescreve: falha se `out` já existir.
 * @param rate -10..10 · volume 0..100
 */
export async function synthesize({ text, out, voice, rate = 0, volume = 100, withWords = false }) {
  if (process.platform !== "win32") throw new UserError("O TTS local usa o sintetizador do Windows e não está disponível neste sistema.");
  if (!text || !text.trim()) throw new UserError("Texto vazio.");
  if (fs.existsSync(out)) throw new UserError(`Já existe ${out}. Use outro nome (nunca sobrescrevemos áudio gerado).`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = path.join(os.tmpdir(), `vw-tts-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(tmp, text, "utf8");
  const script = [
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "if ($env:VW_TTS_VOICE) { $s.SelectVoice($env:VW_TTS_VOICE) }",
    "$s.Rate = [int]$env:VW_TTS_RATE",
    "$s.Volume = [int]$env:VW_TTS_VOLUME",
    // Formato nativo da voz: as posições de palavra (AudioPosition) só batem com o áudio nele.
    "$s.SetOutputToWaveFile($env:VW_TTS_OUT)",
    "$t = [System.IO.File]::ReadAllText($env:VW_TTS_TEXT, [System.Text.Encoding]::UTF8)",
    // Cada palavra falada: posição no texto e instante no áudio (para legendas sincronizadas).
    "$words = New-Object System.Collections.ArrayList",
    "$s.add_SpeakProgress({ param($sender, $ev) [void]$words.Add(('{0}|{1}|{2}' -f $ev.CharacterPosition, $ev.CharacterCount, [int64]$ev.AudioPosition.TotalMilliseconds)) })",
    "$s.Speak($t)",
    "$s.Dispose()",
    "if ($env:VW_TTS_WORDS) { [System.IO.File]::WriteAllLines($env:VW_TTS_WORDS, [string[]]$words) }",
  ].join("; ");
  const wordsFile = withWords ? `${tmp}.words` : "";
  let words = null;
  try {
    const r = await ps(script, { VW_TTS_VOICE: voice ?? "", VW_TTS_RATE: String(Math.max(-10, Math.min(10, Math.round(rate)))), VW_TTS_VOLUME: String(Math.max(0, Math.min(100, Math.round(volume)))), VW_TTS_OUT: out, VW_TTS_TEXT: tmp, VW_TTS_WORDS: wordsFile });
    if (r.code !== 0 || !fs.existsSync(out)) throw new UserError(`TTS falhou: ${(r.err || r.out).trim().split("\n").slice(-2).join(" ")}`);
    if (withWords && fs.existsSync(wordsFile)) {
      words = fs
        .readFileSync(wordsFile, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
          const [pos, len, ms] = l.split("|").map(Number);
          return { text: text.substr(pos, len), start: Math.round(ms) / 1000, char: pos };
        });
    }
  } finally {
    fs.rmSync(tmp, { force: true });
    if (wordsFile) fs.rmSync(wordsFile, { force: true });
  }
  return withWords ? { out, words } : out;
}
