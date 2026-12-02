// Operações de edição da timeline — funções puras (não alteram a entrada; devolvem uma cópia).
// Isomórfico: usado pela interface (servido em /core/timelineOps.mjs) e pelos testes.
// Tempos em segundos. Um clipe ocupa [timeline_start, timeline_start + (source_out - source_in)).

export const EPS = 1e-4;
export const r6 = (x) => Math.round(x * 1e6) / 1e6;
export const clipDur = (c) => r6(c.source_out - c.source_in);
export const clipEnd = (c) => r6(c.timeline_start + (c.source_out - c.source_in));
export const cloneTimeline = (tl) => JSON.parse(JSON.stringify(tl));

export class EditError extends Error {
  constructor(message) {
    super(message);
    this.userFacing = true; // mensagem para o usuário (CLI/servidor mostram sem stack)
  }
}

export function snapToFrame(t, fps) {
  return r6(Math.round(t * fps) / fps);
}

export function findClip(tl, clipId) {
  for (let ti = 0; ti < tl.tracks.length; ti++) {
    const track = tl.tracks[ti];
    const ci = track.clips.findIndex((c) => c.clip_id === clipId);
    if (ci >= 0) return { track, clip: track.clips[ci], ti, ci };
  }
  return null;
}

function mustFind(tl, clipId) {
  const f = findClip(tl, clipId);
  if (!f) throw new EditError(`Clipe "${clipId}" não encontrado.`);
  return f;
}

export function findTrack(tl, trackId) {
  return tl.tracks.find((t) => t.track_id === trackId) ?? null;
}

export function totalDuration(tl) {
  let d = 0;
  for (const t of tl.tracks) for (const c of t.clips) d = Math.max(d, clipEnd(c));
  return r6(d);
}

export function allClipIds(tl) {
  const s = new Set();
  for (const t of tl.tracks) for (const c of t.clips) s.add(c.clip_id);
  return s;
}

export function uniqueClipId(tl, base) {
  const ids = allClipIds(tl);
  const stem = base.replace(/_part\d+$/, "");
  for (let i = 2; ; i++) {
    const id = `${stem}_part${i}`;
    if (!ids.has(id)) return id;
  }
}

const sortTrack = (track) => track.clips.sort((a, b) => a.timeline_start - b.timeline_start);

/** Primeiro clipe da trilha que se sobrepõe a [start, end), ignorando `exceptId`. */
export function findOverlap(track, start, end, exceptId) {
  return track.clips.find((c) => c.clip_id !== exceptId && c.timeline_start < end - EPS && clipEnd(c) > start + EPS) ?? null;
}

/** Clipes ativos no instante t (todas as trilhas). */
export function activeClipsAt(tl, t) {
  const out = [];
  tl.tracks.forEach((track, ti) => {
    for (const c of track.clips) if (c.timeline_start <= t + EPS && clipEnd(c) > t + EPS) out.push({ track, clip: c, ti });
  });
  return out;
}

/** Divide o clipe no instante `time` (tempo da timeline). */
export function splitClip(tl0, clipId, time) {
  const tl = cloneTimeline(tl0);
  const { track, clip: c, ci } = mustFind(tl, clipId);
  if (time <= c.timeline_start + EPS || time >= clipEnd(c) - EPS) {
    throw new EditError("Posicione o playhead dentro do clipe para dividir.");
  }
  const offset = time - c.timeline_start;
  const b = JSON.parse(JSON.stringify(c));
  b.clip_id = uniqueClipId(tl, c.clip_id);
  b.origin_clip_id = c.origin_clip_id ?? c.clip_id;
  b.timeline_start = r6(time);
  b.source_in = r6(c.source_in + offset);
  c.source_out = r6(c.source_in + offset);
  track.clips.splice(ci + 1, 0, b);
  return { timeline: tl, newId: b.clip_id };
}

/** Move o clipe para `newStart`, opcionalmente para outra trilha do mesmo tipo. Sobreposição não é permitida. */
export function moveClip(tl0, clipId, newStart, targetTrackId) {
  const tl = cloneTimeline(tl0);
  const { track, clip: c, ci } = mustFind(tl, clipId);
  const target = targetTrackId ? findTrack(tl, targetTrackId) : track;
  if (!target) throw new EditError(`Trilha "${targetTrackId}" não encontrada.`);
  if (target.track_type !== track.track_type) throw new EditError("Só é possível mover clipes entre trilhas do mesmo tipo.");
  const start = r6(Math.max(0, newStart));
  const end = start + clipDur(c);
  const hit = findOverlap(target, start, end, c.clip_id);
  if (hit) throw new EditError(`Sobreposição com "${hit.name}" na trilha ${target.name}. Use outra trilha ou mova o outro clipe antes.`);
  track.clips.splice(ci, 1);
  c.timeline_start = start;
  target.clips.push(c);
  sortTrack(target);
  return { timeline: tl };
}

/** Limites (tempo da timeline) para arrastar a borda de um clipe. */
export function trimBounds(tl, clipId, edge, fps) {
  const { track, clip: c } = mustFind(tl, clipId);
  const minLen = 1 / fps;
  const srcDur = c.media_type === "image" || c.source_duration == null ? Infinity : c.source_duration;
  const others = track.clips.filter((o) => o.clip_id !== c.clip_id);
  if (edge === "start") {
    const prevEnd = Math.max(0, ...others.filter((o) => clipEnd(o) <= c.timeline_start + EPS).map(clipEnd));
    const min = Math.max(prevEnd, c.media_type === "image" ? 0 : c.timeline_start - c.source_in);
    const max = clipEnd(c) - minLen;
    return { min: r6(min), max: r6(max) };
  }
  const nextStart = Math.min(Infinity, ...others.filter((o) => o.timeline_start >= clipEnd(c) - EPS).map((o) => o.timeline_start));
  const min = c.timeline_start + minLen;
  const max = Math.min(nextStart, c.timeline_start + (srcDur - c.source_in));
  return { min: r6(min), max: r6(max) };
}

/** Arrasta a borda `edge` ("start" | "end") do clipe para o instante `time` (limitado aos bounds). */
export function trimClip(tl0, clipId, edge, time, fps) {
  const tl = cloneTimeline(tl0);
  const { clip: c } = mustFind(tl, clipId);
  const { min, max } = trimBounds(tl, clipId, edge, fps);
  const t = r6(Math.min(max, Math.max(min, time)));
  if (edge === "start") {
    const delta = t - c.timeline_start;
    c.timeline_start = t;
    c.source_in = r6(Math.max(0, c.source_in + delta));
  } else {
    c.source_out = r6(c.source_in + (t - c.timeline_start));
  }
  return { timeline: tl };
}

/** Define tempos numericamente (painel de propriedades). */
export function setClipTiming(tl0, clipId, patch, fps) {
  const tl = cloneTimeline(tl0);
  const { track, clip: c } = mustFind(tl, clipId);
  const n = {
    timeline_start: patch.timeline_start ?? c.timeline_start,
    source_in: patch.source_in ?? c.source_in,
    source_out: patch.source_out ?? c.source_out,
  };
  for (const [k, v] of Object.entries(n)) {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new EditError(`Valor inválido para ${k}.`);
  }
  if (n.source_out - n.source_in < 1 / fps - EPS) throw new EditError("A duração precisa ser de pelo menos 1 frame (saída > entrada).");
  const srcDur = c.media_type === "image" ? null : c.source_duration;
  if (srcDur != null && n.source_out > srcDur + Math.max(0.05, 1 / fps)) {
    throw new EditError(`A saída (${r6(n.source_out)} s) passa do fim do arquivo (${r6(srcDur)} s).`);
  }
  const hit = findOverlap(track, n.timeline_start, n.timeline_start + (n.source_out - n.source_in), c.clip_id);
  if (hit) throw new EditError(`Sobreposição com "${hit.name}" na mesma trilha.`);
  c.timeline_start = r6(n.timeline_start);
  c.source_in = r6(n.source_in);
  c.source_out = r6(n.source_out);
  sortTrack(track);
  return { timeline: tl };
}

/** Remove o clipe. Com ripple, os clipes seguintes da MESMA trilha andam para trás. */
export function deleteClip(tl0, clipId, { ripple = false } = {}) {
  const tl = cloneTimeline(tl0);
  const { track, clip: c, ci } = mustFind(tl, clipId);
  track.clips.splice(ci, 1);
  if (ripple) {
    const d = clipDur(c);
    for (const o of track.clips) if (o.timeline_start >= c.timeline_start - EPS) o.timeline_start = r6(o.timeline_start - d);
  }
  return { timeline: tl };
}

/** Remove o intervalo [a, b) de todas as trilhas (ou das indicadas) e fecha o espaço. */
export function removeRange(tl0, a, b, { trackIds } = {}) {
  if (!(b - a > EPS)) throw new EditError("Marque entrada (I) e saída (O) para definir o trecho a remover.");
  const tl = cloneTimeline(tl0);
  const len = b - a;
  for (const track of tl.tracks) {
    if (trackIds && !trackIds.includes(track.track_id)) continue;
    const out = [];
    for (const c of track.clips) {
      const s = c.timeline_start;
      const e = clipEnd(c);
      if (e <= a + EPS) out.push(c);
      else if (s >= b - EPS) {
        c.timeline_start = r6(s - len);
        out.push(c);
      } else {
        if (s < a - EPS) {
          const left = JSON.parse(JSON.stringify(c));
          left.source_out = r6(c.source_in + (a - s));
          out.push(left);
        }
        if (e > b + EPS) {
          const right = JSON.parse(JSON.stringify(c));
          if (s < a - EPS) {
            right.clip_id = uniqueClipId({ tracks: [...tl.tracks, { clips: out }] }, c.clip_id);
            right.origin_clip_id = c.origin_clip_id ?? c.clip_id;
          }
          right.source_in = r6(c.source_in + (b - s));
          right.timeline_start = r6(a);
          out.push(right);
        }
      }
    }
    track.clips = out;
    sortTrack(track);
  }
  return { timeline: tl };
}

/** Encosta os clipes da trilha uns nos outros a partir de 0. */
export function closeGaps(tl0, trackId) {
  const tl = cloneTimeline(tl0);
  const track = findTrack(tl, trackId);
  if (!track) throw new EditError(`Trilha "${trackId}" não encontrada.`);
  sortTrack(track);
  let pos = 0;
  for (const c of track.clips) {
    c.timeline_start = r6(pos);
    pos = clipEnd(c);
  }
  return { timeline: tl };
}

/** Troca o clipe de lugar com o vizinho (dir = -1 esquerda, +1 direita), preservando o espaço entre eles. */
export function swapWithNeighbor(tl0, clipId, dir) {
  const tl = cloneTimeline(tl0);
  const { track } = mustFind(tl, clipId);
  sortTrack(track);
  const i = track.clips.findIndex((c) => c.clip_id === clipId);
  const j = i + dir;
  if (j < 0 || j >= track.clips.length) throw new EditError(dir < 0 ? "Não há clipe à esquerda." : "Não há clipe à direita.");
  const [L, R] = i < j ? [track.clips[i], track.clips[j]] : [track.clips[j], track.clips[i]];
  const gap = R.timeline_start - clipEnd(L);
  const s = L.timeline_start;
  R.timeline_start = r6(s);
  L.timeline_start = r6(s + clipDur(R) + gap);
  sortTrack(track);
  return { timeline: tl };
}

export function addClip(tl0, trackId, clip) {
  const tl = cloneTimeline(tl0);
  const track = findTrack(tl, trackId);
  if (!track) throw new EditError(`Trilha "${trackId}" não encontrada.`);
  if (track.track_type === "video" && clip.media_type === "audio") throw new EditError("Arquivos de áudio vão em trilhas de áudio.");
  if (track.track_type === "audio" && clip.media_type === "image") throw new EditError("Imagens vão em trilhas de vídeo.");
  const c = { ...clip };
  if (allClipIds(tl).has(c.clip_id)) c.clip_id = uniqueClipId(tl, c.clip_id);
  const hit = findOverlap(track, c.timeline_start, c.timeline_start + clipDur(c));
  if (hit) throw new EditError(`Sobreposição com "${hit.name}" na trilha ${track.name}.`);
  track.clips.push(c);
  sortTrack(track);
  return { timeline: tl, newId: c.clip_id };
}

/** Primeiro instante livre na trilha (fim do último clipe). */
export function trackEnd(track) {
  return r6(Math.max(0, ...track.clips.map(clipEnd)));
}

export function addTrack(tl0, type) {
  const tl = cloneTimeline(tl0);
  const n = tl.tracks.filter((t) => t.track_type === type).length + 1;
  let id = `${type}_${String(n).padStart(2, "0")}`;
  for (let k = n; tl.tracks.some((t) => t.track_id === id); k++) id = `${type}_${String(k + 1).padStart(2, "0")}`;
  const track = { track_id: id, track_type: type, name: `${type === "video" ? "V" : "A"}${n}`, role: type === "video" ? "overlay" : "other", muted: false, volume: 1, clips: [] };
  tl.tracks.push(track);
  return { timeline: tl, newId: id };
}

export function removeTrack(tl0, trackId) {
  const tl = cloneTimeline(tl0);
  const i = tl.tracks.findIndex((t) => t.track_id === trackId);
  if (i < 0) throw new EditError("Trilha não encontrada.");
  if (tl.tracks[i].clips.length) throw new EditError("Só é possível remover trilhas vazias.");
  tl.tracks.splice(i, 1);
  return { timeline: tl };
}

const CLIP_EDITABLE = ["name", "volume", "muted", "notes"];
const TRACK_EDITABLE = ["name", "volume", "muted", "role"];

export function setClipProps(tl0, clipId, patch) {
  const tl = cloneTimeline(tl0);
  const { clip } = mustFind(tl, clipId);
  for (const k of CLIP_EDITABLE) if (k in patch) clip[k] = patch[k];
  return { timeline: tl };
}

export function setTrackProps(tl0, trackId, patch) {
  const tl = cloneTimeline(tl0);
  const track = findTrack(tl, trackId);
  if (!track) throw new EditError("Trilha não encontrada.");
  for (const k of TRACK_EDITABLE) if (k in patch) track[k] = patch[k];
  return { timeline: tl };
}
