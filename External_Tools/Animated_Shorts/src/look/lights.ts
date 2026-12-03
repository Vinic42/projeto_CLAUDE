// Light presets per time of day. The sun is CAMERA-RELATIVE and frozen per shot (world.ts update()):
// az = degrees from the shot camera's forward axis (0 = sun straight ahead = backlight, +90 = screen right,
// 180 = behind camera), el = elevation. lit/shade/lift are LINEAR RGB multipliers for shade.ts (may exceed 1).
// Field names follow lighting.md 9.1 exactly (the CHAR and POST agents read them); values are tuned on renders.
type C3 = [number, number, number];
export type LightPreset = {
  az: number; el: number;
  lit: C3; shade: C3; lift: C3; lambert: number; sideK: number; term: number;      // world two-tone (shade.ts)
  charTint: C3; charShade: number; charGrad: number; bodyGrad: number; sideTint: C3; // character cards (cast.ts)
  blob: C3; actorShadow: boolean;                                                    // contact blobs / card shadows
  top: string; hor: string; skyCurve: C3; fog: string; fogNear: number; fogFar: number; sunDisc: string; // depth.md 6.5
  sunCol: string; sunI: number; sky: string; ground: string; hemiI: number;         // three lights (unpatched mats only)
  bias: number; normalBias: number;
};
export type LightName = "day" | "golden" | "night";
export const LIGHTS: Record<LightName, LightPreset> = {
  // "night" (correio, 2026-12-03): the explanation beat turns night-blue (style bible §4). Moon = a cool key from above
  // screen-right; lifted blue shade (no crushed blacks), characters keep readable faces under a blue tint.
  night: {
    az: 60, el: 38,
    // round 2: [0.62, 0.74, 1.18] still read as day after the tone map -> much darker reds/greens, blue kept
    // round 3 (ISS-005 "mais filtro e luminosidade azulada da lua"): brighter, bluer moonlight; reds stay low
    lit: [0.34, 0.6, 1.5], shade: [0.1, 0.15, 0.44], lift: [0.05, 0.08, 0.26], lambert: 0.35, sideK: 0.84, term: 0.15,
    charTint: [0.66, 0.8, 1.18], charShade: 0.86, charGrad: 0.08, bodyGrad: 0.22, sideTint: [0.7, 0.8, 1.1],
    blob: [0.7, 0.72, 0.9], actorShadow: false,
    top: "#16204a", hor: "#3e5c9e", skyCurve: [0.0, 0.5, 0.6], fog: "#33497f", fogNear: 25, fogFar: 260, sunDisc: "#000000",
    sunCol: "#a9c2ff", sunI: 2.2, sky: "#5a74b8", ground: "#2c2f4a", hemiI: 0.45,
    bias: -0.00025, normalBias: 0.015,
  },
  day: {
    az: 75, el: 48,
    // correio ISS-006 (director: "filtro alaranjado no dia por causa do sol"): warm orange sun, blue-violet shade
    lit: [1.78, 1.44, 0.98], shade: [0.27, 0.27, 0.43], lift: [0.05, 0.06, 0.14], lambert: 0.35, sideK: 0.84, term: 0.2,
    charTint: [1.04, 0.9, 0.76], charShade: 0.86, charGrad: 0.07, bodyGrad: 0.2, sideTint: [0.86, 0.86, 1.0],
    blob: [0.62, 0.58, 0.58], actorShadow: false,
    top: "#3e7fd2", hor: "#b8d0ec", skyCurve: [0.0, 0.5, 0.6], fog: "#b8d0ec", fogNear: 25, fogFar: 300, sunDisc: "#000000",
    sunCol: "#fff3e0", sunI: 2.8, sky: "#dcecff", ground: "#b49a78", hemiI: 0.55,
    bias: -0.00025, normalBias: 0.015,
  },
  golden: {
    az: 6, el: 7,
    lit: [1.5, 0.68, 0.24], shade: [0.15, 0.15, 0.3], lift: [0.04, 0.06, 0.17], lambert: 0.35, sideK: 0.82, term: 0.07,
    charTint: [1.0, 0.78, 0.56], charShade: 0.88, charGrad: 0.1, bodyGrad: 0.25, sideTint: [0.85, 0.80, 0.95],
    blob: [0.75, 0.74, 0.9], actorShadow: true,
    top: "#6a4f8c", hor: "#ffd08a", skyCurve: [0.05, 0.6, 1.0], fog: "#efb489", fogNear: 50, fogFar: 380, sunDisc: "#ffcf9e",
    sunCol: "#ffab5e", sunI: 5.5, sky: "#d8b0b8", ground: "#8a6a60", hemiI: 0.5,
    bias: -0.0006, normalBias: 0.03,
  },
};

/** world-only look per light (sky stops by elevation in degrees, river colours, cloud palette). All colours are
 *  ON-SCREEN targets under the current PBR-Neutral tone map; world.ts pre-inverts the tone map (shade.ts untone). */
export type WorldLook = {
  sky: { c: string[]; e: number[] };                         // 5 stops: c[i] at elevation e[i] (deg), smoothstep between
  water: { near: string; mid: string; far: string; crest: string; trough: string; glint: string; shade: C3 };
  bounce: C3;                                                 // shade.ts uBounce: albedo x bounce on shaded faces turned to the lens
  sat: number;                                                // shade.ts uSat: world albedo saturation (1 = as painted)
  cloud: { lit: string; mid: string; shade: string };
};
export const LOOK: Record<LightName, WorldLook> = {
  night: {
    sky: { c: ["#4a68a8", "#3a5694", "#2b437c", "#1f3266", "#141f45"], e: [0, 3, 8, 16, 40] },
    water: { near: "#16305e", mid: "#1d3c70", far: "#2a4a80", crest: "#6f8fd0", trough: "#0d1c3c", glint: "#cfe0ff", shade: [0.45, 0.5, 0.75] },
    cloud: { lit: "#8fa6dc", mid: "#5f78b4", shade: "#3c5090" },
    bounce: [0, 0, 0.02],
    sat: 1.0,
  },
  day: {
    // depth.md 2.2: horizon #9fb6e6 just above the skyline, upper sky #5e93d9 at ~20 deg (grade: frame top #5997e2)
    sky: { c: ["#b8d0ec", "#9cbfea", "#6a9fe0", "#4f8cdb", "#3373cc"], e: [0, 3, 8, 16, 40] },
    water: { near: "#22a7b6", mid: "#167fb2", far: "#1a5596", crest: "#7ddfe8", trough: "#0e4a80", glint: "#ffffff", shade: [0.5, 0.56, 0.72] },
    cloud: { lit: "#fbf8f1", mid: "#e1e5f3", shade: "#c3cbe9" },
    bounce: [0, 0, 0],
    sat: 1.08,
  },
  golden: {
    // sunset, not dusk: #ffd08a horizon, peach/orange through ~10 deg, warm rose at 20, muted warm mauve only near the top
    // (the golden grade adds ~+11/255 blue to shadows/mids, so these lean warm)
    sky: { c: ["#ffc47c", "#f7ae78", "#e8967c", "#c4848e", "#8a6f8a"], e: [0, 4, 10, 20, 40] },
    water: { near: "#1e3a6e", mid: "#355f96", far: "#d4a48e", crest: "#d9a088", trough: "#16294f", glint: "#ffe2b0", shade: [0.42, 0.46, 0.72] },
    cloud: { lit: "#ffd2a8", mid: "#f2a08f", shade: "#a98fc4" },
    bounce: [0.04, 0.02, 0.0],
    sat: 1.1,
  },
};
