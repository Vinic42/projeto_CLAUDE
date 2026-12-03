// "A menina enviada pelo correio" (Testes/Episode_001): timeline, cameras, lens. Every shot is timed to the narration's
// word timings (Series/Testes/Episodes/Episode_001/Production/audio/narracao.words.json, 35.05 s).
// Camera grammar from the bridge short (motion.md): symmetric smootherstep glides of 18-40 f, cuts on big reframes,
// every hold creeps in (0.15-0.35 %/f, ~0.6 %/f on punch words), 4-5 deg rolls on emphasis, 7-frame kicks on impacts.
// World layout (metres, ground y = 0): main street along z (cobbles x -5..5); family house on the left (facade x -6,
// door z 0); station on the right (facade x 6, z 24); post office on the right, set back (facade x 8, z 60) with an
// outdoor counter; railway far behind the town (track along x at z -120) for the mail car.
import type { LightName } from "./lights";

export const FPS = 30;
export const TOTAL = 1056; // 35.2 s (narration ends 35.05 s)
export const D0 = 0;
export type V3 = [number, number, number];

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (x: number) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
export const easeOut = (u: number) => 1 - (1 - clamp01(u)) ** 4;

// ---------------- places ----------------
export const HOME: V3 = [-4.6, 0, 0]; // doorstep of the family house
export const BOARD: V3 = [5.0, 0, 21.8]; // station price board (faces -x, the street)
export const PO = { x: 8, z: 60 }; // post office facade
export const COUNTER = { x0: 6.35, x1: 6.95, z0: 58.6, z1: 61.4, h: 1.1 };
export const CLERK: V3 = [7.45, 0, 60.0];
export const NOTICE: V3 = [7.94, 1.75, 61.85]; // on the facade, right of the door
export const RAIL_Z = -120;
/** mail car centre x at time t (s): runs +x at 9 m/s through shot 5 */
export const carX = (t: number) => -40 + 9 * (t - 18.7);
export const CAR = { len: 12, w: 3, h: 3.1, floor: 1.15 };

// ---------------- shots ----------------
export type Light = LightName;
export type ShotDef = { id: number; a: number; b: number; light: Light; sunAz?: number; sunEl?: number };
export const SHOTS: ShotDef[] = [
  { id: 1, a: 0, b: 165, light: "day", sunAz: 165, sunEl: 58 }, // ISS-001: high frontal sun, the door hood's shadow sits right under it      // "Em 1914, um casal mandou a filhinha para a casa da avó... pelo correio."
  { id: 2, a: 165, b: 297, light: "day", sunAz: 110 },    // "A passagem de trem era cara. Os selos custavam 53 centavos."
  { id: 3, a: 297, b: 423, light: "day", sunAz: 100 },    // "Então eles colaram os selos no casaquinho dela e levaram até a agência."
  { id: 4, a: 423, b: 561, light: "day", sunAz: 115 },    // "O funcionário olha a menina, olha os selos: Vocês querem despachar... a criança?"
  { id: 5, a: 561, b: 675, light: "day", sunAz: 165, sunEl: 62 }, // ISS-004: high sun, the roof shades the interior // sun behind the lens: the car side is lit   // "E despachou. Mais de cem quilômetros no vagão do correio, no meio das cartas."
  { id: 6, a: 675, b: 891, light: "night", sunAz: 120 },  // "Mas como isso era permitido? Acontece que a lei proibia ... mandar gente."
  // sun raking down the street from screen right (a low sun behind the lens put the facade in the houses' shadow)
  { id: 7, a: 891, b: TOTAL, light: "golden", sunAz: 80, sunEl: 22 }, // "Seis anos depois, ... criança não é animal vivo inofensivo."
];
/** crossfades (frames) at place/time changes; a white 4-frame flash after the hook */
export const XFADE: Record<number, number> = { 6: 8, 7: 8 };
export const FLASH_AT = 165;

export const shotAt = (f: number) => SHOTS.find((s) => f >= s.a && f < s.b) ?? SHOTS[SHOTS.length - 1];
export const layersAt = (f: number): { id: number; alpha: number }[] => {
  for (const s of SHOTS) {
    const x = XFADE[s.id];
    if (x && f >= s.a - x / 2 && f < s.a + x / 2) return [{ id: s.id - 1, alpha: 1 }, { id: s.id, alpha: (f - (s.a - x / 2) + 1) / (x + 1) }];
  }
  return [{ id: shotAt(f).id, alpha: 1 }];
};

// ---------------- story beats (seconds, from the word timings) ----------------
export const BEAT = {
  pelocorreio: 4.39,
  selos: 7.33,
  colaram: 10.44, stamps: [10.5, 10.94, 11.36] as number[], levaram: 12.36,
  olhaMenina: 14.84, olhaSelos: 15.74, voces: 16.62, crianca: 18.02,
  despachou: 18.74, cartas: 21.52,
  comoPermitido: 22.58, acontece: 23.98, pages: [24.72, 25.38, 25.84] as number[], ninguem: 27.22, gente: 28.8,
  seisAnos: 29.78, hits: [31.29, 31.84] as number[], crianca2: 32.95, animal: 33.87,
};
/** the family walks to the post office in shot 3b (+z along the right sidewalk), 1.25 m/s */
export const WALK = { t0: 12.2, z0: 36, x: 4.2, v: 1.25 };
export const walkZ = (t: number) => WALK.z0 + WALK.v * Math.max(0, t - WALK.t0);

// ---------------- camera ----------------
export type Cam = { pos: V3; look: V3; fov: number; roll: number };
type Shot = Partial<Cam> & { pos: V3; look: V3 };
type Key = { f: number; dur?: number; cut?: boolean; s: (f: number) => Shot };
export const glide = (u: number) => { const x = clamp01(u); return x * x * x * (x * (6 * x - 15) + 10); };
const mix = (a: Cam, b: Cam, k: number): Cam => ({
  pos: a.pos.map((v, i) => v + (b.pos[i] - v) * k) as V3, look: a.look.map((v, i) => v + (b.look[i] - v) * k) as V3,
  fov: a.fov + (b.fov - a.fov) * k, roll: a.roll + (b.roll - a.roll) * k,
});
const full = (c: Shot): Cam => ({ fov: 40, roll: 0, ...c });
const run = (keys: Key[], f: number) => {
  let cur = full(keys[0].s(f));
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i];
    if (f < k.f) break;
    cur = k.cut ? full(k.s(f)) : mix(cur, full(k.s(f)), glide((f - k.f) / (k.dur ?? 24)));
  }
  return cur;
};
const T = (f: number) => f / FPS;
const F = (t: number) => Math.round(t * FPS);
const pushK = (f: number, f0: number, rate: number, punch = 0, n = 35) => {
  const x = Math.max(0, f - f0);
  let s = rate * x;
  if (punch > rate) for (let i = 0; i < Math.min(x, n); i++) s += (punch - rate) * Math.max(0, Math.min(1, (i + 0.5) / 8, (n - i - 0.5) / 8));
  return Math.exp(-s);
};
const dolly = (pos: V3, look: V3, k: number, rest: Partial<Cam> = {}): Shot =>
  ({ pos: [look[0] + (pos[0] - look[0]) * k, look[1] + (pos[1] - look[1]) * k, look[2] + (pos[2] - look[2]) * k], look, ...rest });
const rolled = (s: (f: number) => Shot, roll: number) => (f: number): Shot => ({ ...s(f), roll });

// shot 1: the family at their door (3/4 from the street), punch in on the girl at "pelo correio"
const S1a = (f: number) => dolly([1.6, 1.7, 4.6], [-4.4, 1.05, 0.1], pushK(f, 0, 0.0022), { fov: 40 });
const S1b = (f: number) => dolly([-1.6, 1.0, 1.5], [-4.25, 0.78, 0.0], pushK(f, F(BEAT.pelocorreio) - 8, 0.002, 0.006, 30), { fov: 38 });
// shot 2: the station price board, then glide to the father's hand with the tiny stamp
const S2a = (f: number) => dolly([0.4, 1.75, 20.4], [5.0, 1.75, 21.8], pushK(f, 165, 0.0025), { fov: 40 });
const S2b = (f: number) => dolly([1.0, 1.45, 26.6], [4.25, 1.3, 25.0], pushK(f, F(BEAT.selos) - 12, 0.0025), { fov: 38 });
// shot 3: stamps on the coat (close), then the family walking up the street toward the post office
const S3a = (f: number) => dolly([1.4, 1.0, 29.0], [4.2, 0.85, 30.2], pushK(f, 297, 0.0025), { fov: 38 });
// (looking down +z, +x is screen LEFT: the camera rides behind the family, a little toward the street centre)
const S3b = (f: number) => { const z = walkZ(T(f)); return { pos: [2.0, 1.7, z - 5.0] as V3, look: [5.2, 1.2, z + 8.0] as V3, fov: 44 }; };
// shot 4: the girl in front of the counter, the clerk behind it (wide), push to his face on "Vocês querem despachar... a criança?"
const S4a = (f: number) => dolly([2.2, 1.6, 59.0], [7.0, 1.25, 60.0], pushK(f, 423, 0.0022), { fov: 42 });
const S4b = (f: number) => dolly([4.7, 1.8, 59.2], [7.45, 1.72, 60.0], pushK(f, F(BEAT.voces), 0.0025, 0.006, 30), { fov: 36 });
// shot 5: tracking beside the moving mail car; closer on "no meio das cartas"
// wide enough to read the painted "U.S. MAIL" (left of the door) and the passing field, then in on the girl
const S5a = (f: number) => { const x = carX(T(f)); return dolly([x - 0.2, 2.0, RAIL_Z - 9.8], [x - 1.0, 2.05, RAIL_Z - 1.2], pushK(f, 561, 0.0025), { fov: 44 }); };
const S5b = (f: number) => { const x = carX(T(f)); return dolly([x + 0.35, 1.75, RAIL_Z - 4.4], [x, 1.62, RAIL_Z - 1.3], pushK(f, F(BEAT.cartas) - 10, 0.002), { fov: 38 }); };
// shot 6 (night): the clerk at the counter -> closer on the rule book -> back on "gente"
const S6a = (f: number) => dolly([2.3, 1.7, 59.3], [7.2, 1.5, 60.0], pushK(f, 675, 0.0025), { fov: 40 });
const S6b = (f: number) => dolly([4.9, 1.6, 59.25], [6.85, 1.45, 59.5], pushK(f, F(BEAT.acontece) - 10, 0.002), { fov: 36 });
const S6c = (f: number) => dolly([3.2, 1.7, 59.4], [7.25, 1.55, 60.0], pushK(f, F(BEAT.ninguem) + 20, 0.0022, 0.006, 30), { fov: 38 });
// shot 7 (golden, six years later): the clerk nails the notice -> push to the notice and the chicken
const S7a = (f: number) => dolly([2.5, 1.6, 60.6], [7.5, 1.4, 62.1], pushK(f, 891, 0.0022), { fov: 42 });
const S7b = (f: number) => dolly([4.3, 1.65, 60.7], [7.3, 1.55, 61.45], pushK(f, F(BEAT.crianca2) - 10, 0.002, 0.005, 30), { fov: 40 });

const CAMS: Record<number, Key[]> = {
  1: [{ f: 0, s: S1a }, { f: F(BEAT.pelocorreio) - 14, dur: 26, s: S1b }, { f: F(BEAT.pelocorreio) - 4, dur: 20, s: rolled(S1b, 0.04) }],
  2: [{ f: 165, s: S2a }, { f: F(BEAT.selos) - 12, dur: 26, s: S2b }],
  3: [{ f: 297, s: S3a }, { f: F(BEAT.levaram), cut: true, s: S3b }],
  4: [{ f: 423, s: S4a }, { f: F(BEAT.voces) - 6, dur: 24, s: S4b }, { f: F(BEAT.crianca) - 4, dur: 18, s: rolled(S4b, -0.04) }],
  5: [{ f: 561, s: S5a }, { f: F(BEAT.cartas) - 10, dur: 26, s: S5b }],
  6: [{ f: 675, s: S6a }, { f: F(BEAT.acontece) - 10, dur: 26, s: S6b }, { f: F(BEAT.ninguem) + 20, dur: 26, s: S6c }],
  7: [{ f: 891, s: S7a }, { f: F(BEAT.crianca2) - 10, dur: 26, s: S7b }],
};

// impact kicks: image offset flips sign every frame, decays to 0 in 7 f
const KICKS: [number, number][] = [[BEAT.crianca + 0.04, 0.8], [BEAT.hits[0], 0.5], [BEAT.hits[1], 0.6]];
export const kickAt = (t: number) => {
  let a = 0;
  for (const [t0, g] of KICKS) {
    const n = Math.floor((t - t0) * FPS + 1e-6);
    if (n >= 0 && n < 7) a += g * (n % 2 ? -1 : 1) * (1 - n / 7) ** 1.5;
  }
  return a;
};
export const camAt = (id: number, f: number): Cam => {
  const c = run(CAMS[id], f), a = kickAt(T(f));
  if (!a) return c;
  const d: V3 = [c.look[0] - c.pos[0], c.look[1] - c.pos[1], c.look[2] - c.pos[2]];
  const L = Math.hypot(...d), h = Math.hypot(d[0], d[2]) || 1;
  const m = (3 / 640) * Math.tan((c.fov * Math.PI) / 360) * L * a;
  return { ...c, look: [c.look[0] - (d[2] / h) * m, c.look[1] + 0.6 * m, c.look[2] + (d[0] / h) * m], roll: c.roll + a * 0.004 };
};

// ---------------- lens ----------------
export type Dof = { f: number; dur?: number; cInf: number; focus?: (f: number) => V3 };
export const DOF: Dof[] = [
  { f: 0, cInf: 12 },                                        // family MS, street soft
  { f: F(BEAT.pelocorreio) - 14, dur: 26, cInf: 15 },        // girl CU
  { f: 165, cInf: 8 },                                       // price board
  { f: F(BEAT.selos) - 12, dur: 26, cInf: 13 },              // father's hand + stamp
  { f: 297, cInf: 14 },                                      // stamps on the coat
  { f: F(BEAT.levaram), cInf: 0 },                           // walking wide (sharp: the post office ahead must read)
  { f: 423, cInf: 8 },                                       // counter wide
  { f: F(BEAT.voces) - 6, dur: 24, cInf: 14 },               // clerk CU
  { f: 561, cInf: 6 },                                       // mail car tracking: field soft
  { f: F(BEAT.cartas) - 10, dur: 26, cInf: 12 },
  { f: 675, cInf: 8 },                                       // night counter
  { f: F(BEAT.acontece) - 10, dur: 26, cInf: 14 },           // rule book
  { f: F(BEAT.ninguem) + 20, dur: 26, cInf: 10 },
  { f: 891, cInf: 7 },                                       // golden: notice wide
  { f: F(BEAT.crianca2) - 10, dur: 26, cInf: 13 },           // notice + chicken
];
export const dofAt = (f: number) => {
  let i = 0; while (i + 1 < DOF.length && f >= DOF[i + 1].f) i++;
  const d = DOF[i], p = DOF[Math.max(0, i - 1)];
  const k = d.dur ? Math.min(1, (f - d.f) / d.dur) : 1;
  return { cInf: p.cInf + (d.cInf - p.cInf) * k, focus: d.focus };
};

/** near framing objects (Kenney props in front of the lens): visible while a <= f < b */
export type Fg = { a: number; b: number; kit: string; pos: V3; s?: number; yaw?: number };
export const FOREGROUND: Fg[] = [
  { a: 0, b: 165, kit: "plant_bushDetailed", pos: [-0.2, 0, 3.6], s: 0.9, yaw: 0.4 },   // shot 1: bush in the bottom-left corner
];
