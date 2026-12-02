// Estado central da interface + histórico de desfazer/refazer (snapshots da timeline).

import { cloneTimeline, totalDuration } from "/core/timelineOps.mjs";

const listeners = new Map();

export const S = {
  info: null, // /api/info
  ep: null, // resposta de /api/episode (sem a timeline)
  seriesId: null,
  episodeId: null,
  settings: null,
  segments: [],
  timeline: { tracks: [] },
  baseManifest: null,
  markers: { in: null, out: null },
  review: { issues: [] },
  validation: null,
  sel: { kind: null, id: null },
  time: 0,
  playing: false,
  dirty: false,
  undo: [],
  redo: [],
  pps: 60, // pixels por segundo na timeline
  snap: true,
  volume: 1,
  mutedAll: false,
};

export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
}

export function emit(evt, data) {
  for (const fn of listeners.get(evt) ?? []) {
    try {
      fn(data);
    } catch (e) {
      console.error(`listener ${evt}`, e);
    }
  }
}

export const duration = () => totalDuration(S.timeline);
export const fps = () => S.settings?.frame_rate ?? 30;

const MAX_UNDO = 300;

/** Aplica uma nova timeline como uma ação desfazível. */
export function commit(timeline, label) {
  S.undo.push({ timeline: S.timeline, markers: { ...S.markers }, label });
  if (S.undo.length > MAX_UNDO) S.undo.shift();
  S.redo = [];
  S.timeline = timeline;
  S.dirty = true;
  if (S.sel.kind === "clip" && !findClipById(S.sel.id)) S.sel = { kind: null, id: null };
  emit("timeline", { label });
  emit("dirty");
}

export function undo() {
  const u = S.undo.pop();
  if (!u) return false;
  S.redo.push({ timeline: S.timeline, markers: { ...S.markers }, label: u.label });
  S.timeline = u.timeline;
  S.markers = u.markers;
  S.dirty = true;
  emit("timeline", { label: `Desfazer: ${u.label}` });
  emit("dirty");
  return u.label;
}

export function redo() {
  const r = S.redo.pop();
  if (!r) return false;
  S.undo.push({ timeline: S.timeline, markers: { ...S.markers }, label: r.label });
  S.timeline = r.timeline;
  S.markers = r.markers;
  S.dirty = true;
  emit("timeline", { label: `Refazer: ${r.label}` });
  emit("dirty");
  return r.label;
}

export function resetHistory() {
  S.undo = [];
  S.redo = [];
}

export function select(kind, id) {
  S.sel = { kind, id };
  emit("selection");
}

export function setTime(t, { fromPlayback = false } = {}) {
  const d = duration();
  S.time = Math.max(0, Math.min(Number.isFinite(t) ? t : 0, d));
  emit("time", { fromPlayback });
}

export function findClipById(id) {
  for (let ti = 0; ti < S.timeline.tracks.length; ti++) {
    const track = S.timeline.tracks[ti];
    const clip = track.clips.find((c) => c.clip_id === id);
    if (clip) return { track, clip, ti };
  }
  return null;
}

export const snapshot = () => cloneTimeline(S.timeline);
