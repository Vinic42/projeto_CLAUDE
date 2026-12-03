// Cast of "A menina enviada pelo correio" as lit flat cards in the 3D world (infrastructure from the bridge short:
// canvas pool, cardShade() cards, contact blobs, blinks; see templates/bridge/cast.ts). stage(id, t, cam) returns every
// character card and every effect card for shot `id` at time t (pure function of id + t).
import * as THREE from "three";
import { Pen, bodyFront, bodySide, townsfolk, fxBurst, fxShadow, fxContact, Outfit, Expr, FrontOpts, SideOpts } from "./toon";
import { stamp, chickenCrate, sack, letters, ruleBook } from "./props2d";
import { FPS, SHOTS, BEAT, HOME, CLERK, COUNTER, RAIL_Z, CAR, carX, walkZ, WALK, smooth, clamp01, V3 } from "./story";
import type { LightName } from "./lights";
import { NOINK } from "./ink";
import { cardShade, blobMaterial, CARD_K } from "./cardshade";

// ---------------- canvas pool ----------------
type Entry = { cv: HTMLCanvasElement; tex: THREE.CanvasTexture; w: number; h: number };
export type Req = { key: string; w: number; h: number; k: number; draw: (p: Pen) => void; tex?: THREE.CanvasTexture };
const makeEntry = (w: number, h: number): Entry => {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { cv, tex, w, h };
};
export class Pool {
  private live = new Map<string, Entry>();
  private free: Entry[] = [];
  private reqs: Req[] = [];
  req(key: string, w: number, h: number, k: number, draw: (p: Pen) => void) {
    const r: Req = { key: `${w}x${h}|${key}`, w, h, k, draw };
    this.reqs.push(r);
    return r;
  }
  flush() {
    const want = new Map<string, Req[]>();
    for (const r of this.reqs) { const l = want.get(r.key); if (l) l.push(r); else want.set(r.key, [r]); }
    for (const [key, e] of this.live) if (!want.has(key)) { this.live.delete(key); this.free.push(e); }
    for (const [key, rs] of want) {
      let e = this.live.get(key);
      if (!e) {
        const r = rs[0], i = this.free.findIndex((x) => x.w === r.w && x.h === r.h);
        e = i >= 0 ? this.free.splice(i, 1)[0] : makeEntry(r.w, r.h);
        const g = e.cv.getContext("2d")!;
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, e.w, e.h); g.setTransform(r.k, 0, 0, r.k, 0, 0);
        r.draw(new Pen(g));
        e.tex.needsUpdate = true;
        this.live.set(key, e);
      }
      for (const r of rs) r.tex = e.tex;
    }
    this.reqs = [];
  }
}

// ---------------- sprite meshes ----------------
const blank = (() => { const c = document.createElement("canvas"); c.width = c.height = 2; return new THREE.CanvasTexture(c); })();
export const SU = 0.00216; // metres per design unit: 1000 units = 2.16 m
const BODY = (() => { const g = new THREE.PlaneGeometry(600 * SU, 1000 * SU); g.translate(0, (975 - 500) * SU, 0); return g; })();
const CARD = new THREE.PlaneGeometry(1, 1);

export class Actor {
  mesh: THREE.Mesh; mat: THREE.MeshLambertMaterial; dmat: THREE.MeshDepthMaterial; r: Req | null = null;
  constructor(parent: THREE.Object3D, geo: THREE.BufferGeometry = BODY) {
    this.mat = cardShade(new THREE.MeshLambertMaterial({ map: blank, alphaTest: 0.5, side: THREE.DoubleSide }));
    this.mat.alphaToCoverage = false;
    this.dmat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: blank, alphaTest: 0.5, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.customDepthMaterial = this.dmat;
    this.mesh.onBeforeRender = (r) => { const rt = r.getRenderTarget(); CARD_K.uPx.value = (rt ? rt.height : r.domElement.height) / 1920; };
    this.mesh.castShadow = false; this.mesh.receiveShadow = true; this.mesh.visible = false;
    this.mesh.rotation.order = "YXZ"; this.mesh.renderOrder = 1; this.mesh.layers.set(NOINK);
    parent.add(this.mesh);
  }
  bind() { const t = this.r?.tex; if (t) { this.mat.map = t; this.dmat.map = t; } }
}
export class Fx {
  mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; soft: THREE.MeshBasicMaterial; blob: THREE.MeshBasicMaterial; r: Req | null = null;
  constructor(parent: THREE.Object3D) {
    this.mat = new THREE.MeshBasicMaterial({ map: blank, alphaTest: 0.5, side: THREE.DoubleSide });
    this.mat.alphaToCoverage = false;
    this.soft = new THREE.MeshBasicMaterial({ map: blank, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.blob = blobMaterial(blank);
    this.mesh = new THREE.Mesh(CARD, this.mat);
    this.mesh.visible = false; this.mesh.layers.set(NOINK);
    parent.add(this.mesh);
  }
  use(soft: boolean) { this.mesh.material = soft ? this.soft : this.mat; }
  bind() {
    const t = this.r?.tex;
    if (!t) return;
    if (this.r!.key.includes("|blob|")) {
      if (t.generateMipmaps) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
      this.blob.map = t; this.mesh.material = this.blob; this.mesh.renderOrder = 0.5;
    } else { this.mat.map = t; this.soft.map = t; this.mesh.renderOrder = 0; }
  }
}

// ---------------- placements ----------------
export type Place = {
  key: string; draw: (p: Pen) => void; x: number; y: number; z: number;
  scale?: number; mirror?: boolean; yaw?: number; roll?: number; size?: [number, number, number];
  /** correio: lit prop card (sacks, chicken crate, rule book) instead of a person: its own size in metres */
  card?: [number, number];
};
/** tint = multiply the effect colour (night/golden effects stay in the scene's light) */
export type FxPlace = { key: string; cw: number; ch: number; draw: (p: Pen) => void; x: number; y: number; z: number; w: number; h: number; flat?: boolean; rot?: number; soft?: boolean };
export type CamInfo = { pos: THREE.Vector3; right: THREE.Vector3; sun: THREE.Vector3 };
export type Stage = { places: Place[]; fx: FxPlace[] };

const hh = (i: number, s = 0) => { const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
const q = (v: number, n = 120) => Math.round(v * n) / n;
const tier = (d: number): [number, number, number] =>
  d < 3.2 ? [1800, 3000, 3.0] : d < 6.5 ? [1080, 1800, 1.8] : d < 16 ? [480, 800, 0.8] : [240, 400, 0.4];
const tmp = new THREE.Vector3();
let SUN = new THREE.Vector3(0.5, 0.75, -0.4).normalize();
let LNAME: LightName = "day";
const light2D = (cam: CamInfo, mirror: boolean) => {
  const sx = SUN.dot(cam.right) * (mirror ? -1 : 1), sy = -SUN.y;
  return Math.round(Math.atan2(sy, sx) / (Math.PI / 4)) * (Math.PI / 4);
};
const viewOf = (cam: CamInfo, x: number, z: number, dx: number, dz: number) => {
  const tx = cam.pos.x - x, tz = cam.pos.z - z, tl = Math.hypot(tx, tz) || 1;
  const c = (tx * dx + tz * dz) / tl;
  return { side: c < 0.57, mirror: dx * cam.right.x + dz * cam.right.z < 0, fs: Math.round(Math.sqrt(Math.max(0, 1 - c * c)) * 20) / 20 };
};

// ---------------- life ----------------
const LEAD = 2 / FPS;
const LID = [0.5, 1, 1, 0.5];
const lidAt = (t: number, i: number, swaps: number[] = []) => {
  const f = Math.round(t * FPS);
  for (const ts of swaps) { const k = f - Math.round((ts - LEAD) * FPS) + 1; if (k >= 0 && k < 4) return LID[k]; }
  let s = Math.round(-60 * hh(i, 9));
  for (let n = 0; s <= f && n < 400; n++) {
    const k = f - s;
    if (k >= 0 && k < 4) return LID[k];
    s += Math.round(15 + 54 * hh(i * 31 + n, 13));
  }
  return 0;
};
const fkey = (o: object) => JSON.stringify(o, (_k, v) => (typeof v === "number" ? q(v) : v));
/** expression switch that lands LEAD before the word */
const at = (t: number, word: number) => t >= word - LEAD;

type Who = { i: number; o: Outfit; okey: string };
const person = (cam: CamInfo, who: Who, x: number, y: number, z: number, view: { side: boolean; mirror: boolean }, fo: FrontOpts, so: SideOpts, scale = 1): Place => {
  const d = cam.pos.distanceTo(tmp.set(x, y + 1.2, z)) / scale;
  const [w, h, k] = tier(d);
  const mirror = view.side && view.mirror, light = light2D(cam, mirror), seed = (who.i * 5 + 3) % 7 + 1;
  const f2: FrontOpts = { ...fo, light, seed }, s2: SideOpts = { ...so, light, seed };
  const key = view.side ? `S|${who.okey}|${fkey(s2)}` : `F|${who.okey}|${fkey(f2)}`;
  return { key, x, y, z, scale, mirror, draw: (p) => (view.side ? bodySide(p, who.o, s2) : bodyFront(p, who.o, f2)), size: [w, h, k] };
};

// ground shadows (same recipe as the bridge short), three light presets
const CONTACT: Record<LightName, [number, number, number]> = { day: [0.2, 0.21, 0.33], golden: [0.24, 0.2, 0.33], night: [0.22, 0.24, 0.4] };
const TAIL: [number, number, number] = [0.42, 0.44, 0.62];
const toSrgb = (v: number) => { const c = clamp01(v); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; };
const hexOf = (c: [number, number, number], k: number) => "#" + c.map((v) => Math.round(255 * toSrgb(1 - (1 - v) * k)).toString(16).padStart(2, "0")).join("");
const blob = (out: Stage, x: number, y: number, z: number, sc = 1, k = 1) => {
  const hl = Math.hypot(SUN.x, SUN.z) || 1, ox = -SUN.x / hl, oz = -SUN.z / hl, rot = Math.atan2(-ox, -oz);
  if (LNAME === "day") {
    const el = Math.asin(Math.min(0.99, Math.max(0.1, SUN.y)));
    const len = Math.min(2.4, Math.max(0.5, 1.6 / Math.tan(el))) * sc, h = len + 0.55 * sc, c = 0.3 * h;
    const tc = hexOf(TAIL, k);
    out.fx.push({ key: `blob|shadow|${tc}`, cw: 128, ch: 256, draw: (p) => fxShadow(p, tc), x: x + ox * c, y: y + 0.018, z: z + oz * c, w: 0.72 * sc, h, flat: true, rot });
  }
  const cc = hexOf(CONTACT[LNAME], k);
  out.fx.push({ key: `blob|contact|${cc}`, cw: 128, ch: 128, draw: (p) => fxContact(p, cc), x: x + ox * 0.03 * sc, y: y + 0.022, z: z + oz * 0.03 * sc, w: 0.52 * sc, h: 0.4 * sc, flat: true, rot });
};

// ---------------- our cast ----------------
const GIRL: Outfit = { jacket: "#e0545e", pants: "#3b3f52", boots: "#5a3b2a", hat: "hair", hair: "#7a4a2a", dress: "#e0545e", build: "kid", skin: "#ffe2c2" };
const MOM: Outfit = { ...townsfolk(1), jacket: "#5a8fc2", dress: "#3f6fb5", hat: "bonnet" };
const DAD: Outfit = { ...townsfolk(0), jacket: "#6b4a3a", hat: "tophat", moustache: "#4a3020" };
const CLERKO: Outfit = { jacket: "#2f4a7a", pants: "#2e3346", boots: "#2a2230", hat: "cap", cap: "#24365e", moustache: "#5a3b2a", buttons: "#e8c45a", build: "stout", skin: "#f5c9a0" };
const KID_SCALE = 0.72;

/** stamps stuck on the girl's coat: n visible (0..3), as small flat cards just in front of her body */
const coatStamps = (out: Stage, cam: CamInfo, x: number, y: number, z: number, n: number, sc = KID_SCALE, drop = 0) => {
  const spots: [number, number, number][] = [[-0.07, 0.86, -0.18], [0.08, 0.78, 0.12], [-0.02, 0.66, 0.05]];
  for (let i = 0; i < n; i++) {
    const [dx, dy, r] = spots[i], toCam = tmp.copy(cam.pos).sub(new THREE.Vector3(x, y, z)).setY(0).normalize();
    out.fx.push({ key: `stamp${i}`, cw: 200, ch: 240, draw: (p) => stamp(p, i), x: x + cam.right.x * dx * sc + toCam.x * 0.06, y: y + (dy - drop) * sc, z: z + cam.right.z * dx * sc + toCam.z * 0.06,
      w: 0.075, h: 0.09, rot: r });
  }
};

const stampsAt = (t: number) => BEAT.stamps.filter((s) => t >= s).length;

/** shot 1: parents + girl at their door */
const family = (cam: CamInfo, t: number, out: Stage) => {
  const [x, , z] = HOME;
  const punch = at(t, BEAT.pelocorreio);
  out.places.push(person(cam, { i: 1, o: DAD, okey: "dad" }, x - 0.2, 0, z - 0.95, { side: false, mirror: false }, { mode: "stand", expr: punch ? "grin" : "smile", blink: lidAt(t, 1, [BEAT.pelocorreio]), facing: 1 }, {}));
  out.places.push(person(cam, { i: 2, o: MOM, okey: "mom" }, x - 0.2, 0, z + 0.95, { side: false, mirror: false }, { mode: "stand", expr: "smile_closed", blink: lidAt(t, 2), facing: -1, wave: punch ? q(Math.sin(t * 9), 20) : undefined }, {}));
  out.places.push(person(cam, { i: 3, o: GIRL, okey: "girl" }, x + 0.35, 0, z, { side: false, mirror: false }, { mode: "stand", expr: punch ? "shock" : "smile", look: punch ? 1 : 0, blink: lidAt(t, 3, [BEAT.pelocorreio]) }, {}, KID_SCALE));
  for (const [dx, dz, s] of [[-0.2, -0.95, 1], [-0.2, 0.95, 1], [0.35, 0, KID_SCALE]] as const) blob(out, x + dx, 0, z + dz, s);
};

/** shot 2: the father at the station holding up one tiny stamp */
const station = (cam: CamInfo, t: number, out: Stage) => {
  const fo: FrontOpts = { mode: "stand", expr: at(t, BEAT.selos + 0.6) ? "grin" : "smile", prop: "stamp", blink: lidAt(t, 1, [BEAT.selos]), facing: -1 };
  out.places.push(person(cam, { i: 1, o: DAD, okey: "dad" }, 4.25, 0, 25.0, { side: false, mirror: false }, fo, {}));
  blob(out, 4.25, 0, 25.0);
};

/** shot 3a: the mother sticks stamps on the girl's coat; 3b: the family walks up the street */
const stamping = (cam: CamInfo, t: number, out: Stage) => {
  const n = stampsAt(t);
  out.places.push(person(cam, { i: 3, o: GIRL, okey: "girl" }, 4.0, 0, 30.1, { side: false, mirror: false }, { mode: "stand", expr: n >= 2 ? "grin" : "smile", look: -1, blink: lidAt(t, 3, BEAT.stamps) }, {}, KID_SCALE));
  out.places.push(person(cam, { i: 2, o: MOM, okey: "mom" }, 4.55, 0, 30.95, { side: false, mirror: false }, { mode: "stand", expr: "smile_closed", blink: lidAt(t, 2), facing: -1, prop: n < 3 ? "stamp" : null }, {}));
  coatStamps(out, cam, 4.0, 0, 30.1, n);
  blob(out, 4.0, 0, 30.1, KID_SCALE); blob(out, 4.55, 0, 30.95);
};
const walking = (cam: CamInfo, t: number, out: Stage) => {
  const z = walkZ(t), ph = q(((t - WALK.t0) * WALK.v) / 1.4 % 1, 120);
  const who: [Who, number, number, number][] = [[{ i: 1, o: DAD, okey: "dad" }, 0.55, 0.3, 1], [{ i: 3, o: GIRL, okey: "girl" }, 0, 0, KID_SCALE], [{ i: 2, o: MOM, okey: "mom" }, -0.55, -0.25, 1]];
  for (const [w, dx, dz, s] of who) {
    const x = WALK.x + dx, zz = z + dz, view = viewOf(cam, x, zz, 0, 1);
    const fo: FrontOpts = { mode: "stroll", phase: ph, expr: "smile", blink: lidAt(t, w.i) };
    const so: SideOpts = { mode: "march", phase: ph, expr: "smile", stomp: 0.5, stride: 0.8 * view.fs };
    out.places.push(person(cam, w, x, 0, zz, view, fo, so, s));
    blob(out, x, 0, zz, s);
  }
  coatStamps(out, cam, WALK.x, 0, z, 3);
};

/** shots 4, 6, 7: the clerk behind the counter (and the family in front of it in shot 4) */
const clerk = (cam: CamInfo, t: number, out: Stage, id: number) => {
  let fo: FrontOpts;
  if (id === 4) {
    const look = at(t, BEAT.olhaSelos) ? 1 : at(t, BEAT.olhaMenina) ? -1 : 0;
    const expr: Expr = at(t, BEAT.crianca) ? "shock" : at(t, BEAT.voces) ? "nervous" : "neutral";
    fo = { mode: "stand", expr, look, blink: lidAt(t, 9, [BEAT.olhaMenina, BEAT.olhaSelos, BEAT.crianca]), facing: -1 };
  } else if (id === 6) {
    const expr: Expr = at(t, BEAT.gente) ? "nervous" : at(t, BEAT.acontece) ? "neutral" : "nervous";
    fo = { mode: "stand", expr, look: at(t, BEAT.ninguem) ? 0 : 1, blink: lidAt(t, 9, [BEAT.acontece, BEAT.gente]), facing: -1, headTilt: at(t, BEAT.gente) ? 6 : 0 };
  } else {
    let k = 1;
    for (const th of BEAT.hits) { const n = (t - th) * FPS; if (n >= -11 && n < -7) k = Math.min(k, 1 - smooth((n + 11) / 4)); else if (n >= -7 && n < 0) k = 0; }
    const done = t > BEAT.hits[1] + 0.4;
    fo = { mode: "stand", expr: done ? "smile" : "stern", prop: done ? null : ["hammer", q(k, 30)], blink: lidAt(t, 9), facing: 1 };
  }
  const [x, , z] = id === 7 ? [7.35, 0, 62.55] : id === 6 ? [CLERK[0], 0, 60.35] : CLERK;
  out.places.push(person(cam, { i: 9, o: CLERKO, okey: "clerk" }, x, 0, z, { side: false, mirror: false }, fo, {}));
  if (id === 7) {
    blob(out, x, 0, z, 1.05);
    for (const th of BEAT.hits) if (t >= th && t < th + 5 / FPS) {
      const u = (t - th) / (5 / FPS);
      out.fx.push({ key: `burst${q(u, 30)}`, cw: 500, ch: 500, draw: (p) => fxBurst(p, q(u, 30)), x: 7.85, y: 1.85, z: 62.2, w: 0.7, h: 0.7 });
    }
  }
  if (id === 4) {
    // only the girl in front of the counter (a vertical frame holds two faces, not four): she stands under the clerk's eyes
    out.places.push(person(cam, { i: 3, o: GIRL, okey: "girl" }, 5.5, 0, 59.35, { side: false, mirror: false }, { mode: "stand", expr: at(t, BEAT.crianca) ? "grin" : "smile", look: -1, blink: lidAt(t, 3) }, {}, KID_SCALE));
    blob(out, 5.5, 0, 59.35, KID_SCALE);
    coatStamps(out, cam, 5.5, 0, 59.35, 3);
  }
  if (id === 6) {
    // the rule book open on the counter, left of the clerk, pages turning on the beats
    const page = at(t, BEAT.ninguem) ? 4 : BEAT.pages.filter((p) => at(t, p)).length;
    out.places.push({ key: `book${page}`, card: [0.92, 0.66], x: COUNTER.x0 + 0.2, y: COUNTER.h + 0.02, z: 59.45, draw: (p) => ruleBook(p, page), size: [900, 640, 1] });
  }
};

/** shot 5: the mail car interior seen through its open door, moving with the car */
const mailCar = (cam: CamInfo, t: number, out: Stage) => {
  const x = carX(t), zf = RAIL_Z - CAR.w / 2 + 0.25, y = CAR.floor + 0.18, swing = q(Math.sin(t * 6), 20);
  out.places.push(person(cam, { i: 3, o: GIRL, okey: "girl" }, x, y - 0.25, zf + 0.1, { side: false, mirror: false },
    { mode: "sit", expr: at(t, BEAT.cartas) ? "grin" : "smile_closed", look: swing > 0 ? 1 : 0, blink: lidAt(t, 3) }, {}, KID_SCALE));
  coatStamps(out, cam, x, y - 0.25, zf + 0.1, 3, KID_SCALE, 0.36); // sitting: the torso is ~0.36 m (design) lower
  const props: [number, number, number, number, number][] = [[-0.75, 0.0, 0.5, 0, 0.62], [0.72, 0.05, 0.6, 1, 0.58], [-1.25, 0.0, 0.9, 2, 0.66], [1.2, 0.0, 0.85, 0, 0.6]];
  for (const [dx, dy, dz, v, s] of props) out.places.push({ key: `sack${v}`, card: [s, s], x: x + dx, y: y + dy - 0.18, z: zf + dz, draw: (p) => sack(p, v), size: [320, 320, 1] });
  out.places.push({ key: "letters0", card: [0.55, 0.37], x: x + 0.38, y: y - 0.17, z: zf - 0.05, draw: (p) => letters(p, 0), size: [300, 200, 1] });
  out.places.push({ key: "letters1", card: [0.5, 0.33], x: x - 0.45, y: y - 0.17, z: zf - 0.02, draw: (p) => letters(p, 1), size: [300, 200, 1] });
};

/** shot 7: the chicken in its crate, in the foreground by the notice */
const chicken = (cam: CamInfo, t: number, out: Stage) => {
  const peck = Math.max(0, Math.sin(t * 5.3)) > 0.92 ? 1 : 0, look = at(t, BEAT.animal);
  // on the counter top, next to the notice: both read at eye level in the final push-in
  out.places.push({ key: `crate${look ? 0 : peck}${lidAt(t, 11) >= 1 ? 1 : 0}`, card: [0.62, 0.62], x: 6.62, y: COUNTER.h + 0.02, z: 61.05,
    draw: (p) => chickenCrate(p, lidAt(t, 11) >= 1 ? 1 : 0, look ? 0 : peck), size: [420, 420, 1] });
};

/** everything with a face in shot `id` at time t */
export const stage = (id: number, t: number, cam: CamInfo): Stage => {
  const out: Stage = { places: [], fx: [] };
  LNAME = SHOTS[id - 1].light;
  SUN = cam.sun.clone().normalize();
  if (id === 1) family(cam, t, out);
  if (id === 2) station(cam, t, out);
  if (id === 3) (t < BEAT.levaram ? stamping : walking)(cam, t, out);
  if (id === 4 || id === 6 || id === 7) clerk(cam, t, out, id);
  if (id === 5) mailCar(cam, t, out);
  if (id === 7) chicken(cam, t, out);
  return out;
};
export type { V3 };
