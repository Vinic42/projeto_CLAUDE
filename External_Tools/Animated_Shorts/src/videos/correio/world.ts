// The world of "A menina enviada pelo correio" as one three.js scene: sky, a small 1914 town on one main street
// (family house, station, post office with an outdoor counter), the railway behind the town and the moving mail car,
// plus the cast. update(id, f, camera) poses everything for shot `id` at frame f (pure function of id + f).
// Sky / light rig / two-tone shading / fog are the bridge short's (templates/bridge/world.ts), with a third light preset.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { staticFile } from "remotion";
import { Batch, boxGeo, V, lam, house, prop, Kit, Ray, kitClone, setSight } from "./build";
import { rep, ctex, cobbleHD, grassHD, beam, cloudHD, stoneHD, planksHD, rng } from "./paint";
import { Pen } from "./toon";
import { shopSign, priceBoard, notice } from "./props2d";
import { LIGHTS, LOOK, LightPreset, LightName } from "./lights";
import { makeLamps, interiorShade, LAMP, INTERIOR_SHADE } from "../../look/lamps";
import { TONE, CHAR, twoTone, untone } from "./shade";
import { NOINK } from "./ink";
import { Pool, Actor, Fx, stage } from "./cast";
import { FPS, SHOTS, camAt, V3, FOREGROUND, ShotDef, BOARD, PO, COUNTER, NOTICE, RAIL_Z, CAR, carX } from "./story";

// ---------------- assets ----------------
const KENNEY = ["tree_oak", "tree_default", "tree_detailed", "tree_fat", "tree_cone", "tree-high-round", "tree", "plant_bushLarge", "plant_bushDetailed",
  "plant_bush", "hedge", "flower_redA", "flower_yellowA", "flower_purpleA", "grass_large", "grass", "lantern", "cart", "stall-red",
  "stall-green", "stall-bench", "banner-red", "banner-green", "windmill"];
let kitP: Promise<Kit> | null = null;
export const loadKit = () => {
  if (!kitP) {
    const loader = new GLTFLoader();
    // each model gets 40 s (a stalled fetch once froze a whole still at delayRender); a missing model is only left out
    const load = (n: string) => Promise.race([
      loader.loadAsync(staticFile(`bridge/kenney/${n}.glb`)).then((g) => [n, g.scene] as const),
      new Promise<readonly [string, null]>((res) => setTimeout(() => { console.warn(`kenney ${n}: timeout`); res([n, null] as const); }, 40000)),
    ]).catch(() => [n, null] as const);
    kitP = Promise.all(KENNEY.map(load))
      .then((list) => Object.fromEntries(list.filter((e) => e[1]).map(([n, s]) => [n, s!])) as Kit);
  }
  return kitP;
};

/** every lens position of the film looking at its subject (houses/props there are left out) */
const sightLines = (): Ray[] => {
  const out: Ray[] = [];
  for (const s of SHOTS) for (let f = s.a - 8; f < s.b + 8; f += 2) {
    const c = camAt(s.id, Math.max(0, f)), o = V(...c.pos), look = V(...c.look);
    const fw = look.clone().sub(o), len = fw.length();
    fw.normalize();
    const rt = fw.clone().cross(V(0, 1, 0)).normalize(), up = rt.clone().cross(fw);
    const ty = Math.tan((c.fov * Math.PI) / 360), tx = ty * (9 / 16);
    for (const [sx, sy] of [[0, 0], [-0.6, 0], [0.6, 0], [0, 0.6], [0, -0.4]])
      out.push({ o, d: fw.clone().addScaledVector(rt, sx * tx).addScaledVector(up, sy * ty), len, core: sx === 0 && sy === 0 });
  }
  return out;
};

/** horizontal quad facing up at height y covering x0..x1, z0..z1 */
const quadUp = (x0: number, x1: number, z0: number, z1: number, u: number, v: number, y = 0) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z1, x1, y, z0, x0, y, z0], 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, u, 0, u, v, 0, 0, u, v, 0, v], 2));
  return g;
};

/** painted, unlit sign (bridge round 4: lit signs went grey-blue); its colour follows the light per frame */
const signMesh = (key: string, w: number, h: number, cw: number, ch: number, draw: (p: Pen) => void) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: ctex(key, cw, ch, (g) => draw(new Pen(g))), alphaTest: 0.5, color: 0xe6e6e6 }));
  m.layers.set(NOINK);
  return m;
};
const SIGN_COL: Record<LightName, string> = { day: "#e8e8e8", golden: "#f2c9a0", night: "#5e6f9e" };

/** mail car painted side: dark red planks, "U.S. MAIL" in cream */
const carSideTex = () => ctex("mailcarSide", 1536, 400, (g, r) => {
  g.fillStyle = "#9a2f2a"; g.fillRect(0, 0, 1536, 400);
  for (let x = 0; x < 1536; x += 48) { g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.05})`; g.fillRect(x, 0, 3, 400); g.fillStyle = `rgba(255,220,200,${0.03 + r() * 0.04})`; g.fillRect(x + 4, 0, 10, 400); }
  g.fillStyle = "#6e1f1d"; g.fillRect(0, 0, 1536, 26); g.fillRect(0, 374, 1536, 26);
  g.font = "900 120px Georgia, 'Times New Roman', serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 12; g.strokeStyle = "#3a1414"; g.strokeText("U.S. MAIL", 1536 * 0.27, 200); g.fillStyle = "#f3e2b8"; g.fillText("U.S. MAIL", 1536 * 0.27, 200);
  g.strokeText("U.S. MAIL", 1536 * 0.79, 200); g.fillText("U.S. MAIL", 1536 * 0.79, 200);
});

type Mats = Record<string, THREE.Material>;

export class World {
  root = new THREE.Group();
  private pool = new Pool();
  private actors: Actor[] = [];
  private cards: Actor[] = [];
  private fxs: Fx[] = [];
  private hemi: THREE.HemisphereLight; private sun: THREE.DirectionalLight;
  private sky: THREE.Mesh; private skyMat: THREE.ShaderMaterial;
  private fog = new THREE.Fog("#bccbec", 25, 420);
  private sunCache = new Map<number, THREE.Vector3>();
  private cloudMaps: Record<LightName, THREE.Texture[]>;
  private clouds: THREE.Mesh[] = [];
  private fgs: { o: THREE.Object3D; a: number; b: number }[] = [];
  private signs: THREE.Mesh[] = [];
  private noticeM: THREE.Mesh;
  private lamps!: ReturnType<typeof makeLamps>;
  private car = new THREE.Group();
  private frustum = new THREE.Frustum();
  private m4 = new THREE.Matrix4(); private v = new THREE.Vector3(); private sph = new THREE.Sphere();

  constructor(kit: Kit) {
    const R = this.root, M: Mats = {};
    // ---- sky + light (bridge rig) ----
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { c0: { value: new THREE.Color() }, c1: { value: new THREE.Color() }, c2: { value: new THREE.Color() },
        c3: { value: new THREE.Color() }, c4: { value: new THREE.Color() }, e: { value: new THREE.Vector4() } },
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `uniform vec3 c0, c1, c2, c3, c4; uniform vec4 e; varying vec3 vP;
        void main(){ float el = asin(clamp(normalize(vP).y, -1.0, 1.0));
          vec3 c = mix(c0, c1, smoothstep(0.0, e.x, el));
          c = mix(c, c2, smoothstep(e.x, e.y, el));
          c = mix(c, c3, smoothstep(e.y, e.z, el));
          c = mix(c, c4, smoothstep(e.z, e.w, el));
          gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1100, 48, 24), this.skyMat);
    this.sky.renderOrder = -1; this.sky.frustumCulled = false; this.sky.layers.set(NOINK);
    R.add(this.sky);
    this.hemi = new THREE.HemisphereLight("#cfe6ff", "#6c5c8c", 1.1);
    this.sun = new THREE.DirectionalLight("#fff0d6", 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    R.add(this.hemi, this.sun, this.sun.target);
    this.cloudMaps = {
      day: [0, 1, 2, 3].map((k) => cloudHD(k, LOOK.day.cloud)), golden: [0, 1, 2, 3].map((k) => cloudHD(k, LOOK.golden.cloud)),
      night: [0, 1, 2, 3].map((k) => cloudHD(k + 4, LOOK.night.cloud)),
    };
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3, d = 620 + (i % 3) * 60;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.cloudMaps.day[i % 4], color: new THREE.Color(1.1, 1.1, 1.1), transparent: true, depthWrite: false, fog: false }));
      const w = 130 + (i % 4) * 30;
      m.position.set(Math.cos(a) * d, 120 + (i % 4) * 38, Math.sin(a) * d); m.scale.set(w, w / 2, 1);
      m.layers.set(NOINK);
      this.clouds.push(m); R.add(m);
    }

    // ---- ground, street, railway (static batch) ----
    setSight(sightLines());
    const b = new Batch(), r = rng(23);
    M.grass = lam("grassHD", () => ({ map: grassHD() }));
    M.cobble = lam("cobbleHD", () => ({ map: cobbleHD() }));
    M.stone = lam("copeHD", () => ({ map: stoneHD("copeHD", ["#e6dccd", "#ddd3c3", "#ece4d6", "#d6cbba"], "#aea293") }));
    M.wood = lam("wood", () => ({ map: beam() }));
    M.plank = lam("planksHD", () => ({ map: planksHD() }));
    M.iron = twoTone(new THREE.MeshPhongMaterial({ color: "#3d414c", specular: "#8a8a8a", shininess: 60 }), 0.15);
    M.ballast = lam("ballast", () => ({ color: "#a8957c" }));
    b.add(quadUp(-900, 900, -900, 900, 450, 450), M.grass);
    b.add(quadUp(-5, 5, -48, 170, 2.5, 54.5, 0.012), M.cobble);
    // sidewalk curbs + the little plaza in front of the post office
    for (const s of [-1, 1]) b.add(boxGeo(V(s < 0 ? -5.6 : 5, 0, -48), V(s < 0 ? -5 : 5.6, 0.12, 170), 2), M.stone);
    b.add(quadUp(5.6, 8, 54.5, 65.5, 1.2, 2.75, 0.015), M.cobble);
    // railway: ballast bed, sleepers, two rails along x at RAIL_Z
    b.add(boxGeo(V(-400, 0, RAIL_Z - 1.8), V(500, 0.18, RAIL_Z + 1.8), 4), M.ballast);
    for (let x = -400; x < 500; x += 0.9) b.add(boxGeo(V(x - 0.13, 0.18, RAIL_Z - 1.3), V(x + 0.13, 0.3, RAIL_Z + 1.3)), M.wood);
    for (const s of [-1, 1]) b.add(boxGeo(V(-400, 0.3, RAIL_Z + s * 0.72 - 0.04), V(500, 0.42, RAIL_Z + s * 0.72 + 0.04)), M.iron);
    // telegraph poles along the track, behind it (they slide past the moving car)
    for (let x = -300; x < 400; x += 28) {
      b.add(boxGeo(V(x - 0.1, 0, RAIL_Z + 5.9), V(x + 0.1, 7.5, RAIL_Z + 6.1)), M.wood);
      b.add(boxGeo(V(x - 0.9, 6.9, RAIL_Z + 5.92), V(x + 0.9, 7.05, RAIL_Z + 6.08)), M.wood);
    }

    // ---- the town ----
    // story buildings (forced: never left out by the sight lines)
    house(b, -10, 0, Math.PI / 2, 9, 8, 7, 0, 0, true);          // family house, door at z 0
    house(b, 10, 24, -Math.PI / 2, 9, 8, 8.4, 5, 0, true);       // station
    house(b, 12, 60, -Math.PI / 2, 9, 8, 8.4, 7, 0, true);       // post office (set back: facade x 8)
    // the rest of the street (left out where they block a lens)
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length) % a.length];
    for (const sx of [-1, 1]) {
      let z = -46;
      while (z < 165) {
        const w = pick([7, 9]), h = pick([7, 8.4, 9.8]), zc = z + w / 2;
        const free = sx < 0 ? Math.abs(zc) > 4.5 + w / 2 + 0.4 : Math.abs(zc - 24) > 4.5 + w / 2 + 0.4 && Math.abs(zc - 60) > 4.5 + w / 2 + 0.4;
        if (free) house(b, sx * 10, zc, sx < 0 ? Math.PI / 2 : -Math.PI / 2, w, 8, h, Math.floor(r() * 8));
        z += w + (r() < 0.2 ? 3 : 0.3);
      }
      // a back row behind each side
      for (let z2 = -40; z2 < 160; z2 += 11 + r() * 5) if (r() > 0.25) house(b, sx * (26 + r() * 3), z2, sx < 0 ? Math.PI / 2 : -Math.PI / 2, pick([7, 9]), 8, pick([7, 8.4, 9.8]), Math.floor(r() * 8));
    }
    // hills, trees (fields behind the town and along the railway)
    const hill = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    const hm = [lam("hillA", () => ({ color: "#78b257" })), lam("hillB", () => ({ color: "#6aa24e" })), lam("hillC", () => ({ color: "#8bbf63" }))];
    ([[-360, 250, 190, 52, 120], [140, 380, 240, 64, 140], [430, 150, 170, 48, 130], [-440, -130, 190, 44, 150], [-90, -390, 250, 58, 140],
      [320, -330, 210, 54, 130], [520, -60, 160, 40, 120], [-560, 60, 200, 46, 140]] as const).forEach(([x, z, sx, sy, sz], i) =>
      b.add(hill, hm[i % 3], new THREE.Matrix4().compose(V(x, -2, z), new THREE.Quaternion(), V(sx, sy, sz))));
    const trees = ["tree_oak", "tree_default", "tree_detailed", "tree_fat", "tree-high-round", "tree"];
    for (let i = 0; i < 160; i++) {
      const x = (r() - 0.5) * 600, z = -260 + r() * 520;
      if (Math.abs(x) < 34 && z > -55 && z < 175) continue;           // the town
      if (Math.abs(z - RAIL_Z) < 9) continue;                          // the track
      if (z < RAIL_Z && z > RAIL_Z - 40 && Math.abs(x) < 120) continue; // in front of the train cameras
      prop(b, kit, pick(trees), x, 0, z, 7 + r() * 4, r() * 6);
    }
    for (let x = -260; x < 360; x += 9 + r() * 14) prop(b, kit, pick(trees), x, 0, RAIL_Z + 13 + r() * 14, 6 + r() * 4, r() * 6); // passing behind the car
    // street furniture
    for (let z = -40; z < 160; z += 14) for (const sx of [-1, 1]) prop(b, kit, "lantern", sx * 5.3, 0, z + (sx > 0 ? 7 : 0), 2.8);
    prop(b, kit, "cart", -3.2, 0, 44, 2.0, 0.4);
    prop(b, kit, "stall-green", -4.2, 0, 70, 3.2, Math.PI / 2);
    prop(b, kit, "plant_bushLarge", -5.3, 0, 6.2, 1.2);
    prop(b, kit, "flower_redA", -5.4, 0, -2.6, 0.5);
    prop(b, kit, "flower_yellowA", -5.4, 0, 2.8, 0.5);
    // the post office counter (outdoor service counter, facing the street)
    const C = COUNTER;
    b.add(boxGeo(V(C.x0, 0, C.z0), V(C.x1, C.h - 0.06, C.z1), 1), M.plank);
    b.add(boxGeo(V(C.x0 - 0.12, C.h - 0.06, C.z0 - 0.12), V(C.x1 + 0.08, C.h + 0.02, C.z1 + 0.12), 1), M.wood);
    b.build(R);

    // ---- signs ----
    const st = signMesh("signEstacao", 3.2, 0.78, 900, 220, (p) => shopSign(p, "ESTAÇÃO", "#6b3a2a"));
    st.position.set(5.94, 3.05, 24); st.rotation.y = -Math.PI / 2;
    const po = signMesh("signCorreio", 3.2, 0.78, 900, 220, (p) => shopSign(p, "CORREIO"));
    po.position.set(PO.x - 0.06, 3.05, PO.z); po.rotation.y = -Math.PI / 2;
    const board = signMesh("priceBoard", 1.25, 1.0, 700, 560, priceBoard);
    board.position.set(BOARD[0], 1.75, BOARD[2]); board.rotation.y = -Math.PI / 2;
    this.noticeM = signMesh("notice1920", 0.9, 0.77, 700, 600, notice);
    this.noticeM.position.set(...NOTICE); this.noticeM.rotation.y = -Math.PI / 2;
    for (const s of [st, po, board, this.noticeM]) { this.signs.push(s); R.add(s); }
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.3, 0.12), M.wood);
    post.position.set(BOARD[0] + 0.08, 1.15, BOARD[2]); post.castShadow = true; R.add(post);
    const backing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.04, 1.29), M.wood);
    backing.position.set(BOARD[0] + 0.04, 1.75, BOARD[2]); backing.castShadow = true; R.add(backing);

    // ---- lamps (ISS-005, director's sheet: warm practical lights glowing in the blue night) ----
    // two wall lanterns flank the post office door (always there); at night every nearby lamp gets an HDR bulb that the
    // bloom picks up (threshold 1.0) plus a soft additive halo
    for (const z of [58.95, 59.7, 61.1]) { // 59.7: the lamp over the counter, between the book and the clerk (in frame)
      const o = kitClone(kit, "lantern", 0.62);
      if (o) { o.position.set(PO.x - 0.18, 2.0, z); R.add(o); }
    }
    // glow cards from the approved look (src/look/lamps.ts); post office bulbs sit 0.5 m in front of the lantern glass
    this.lamps = makeLamps(R, [[PO.x - LAMP.forward, 2.3, 58.95, 1.0], [PO.x - LAMP.forward, 2.3, 59.7, 1.15], [PO.x - LAMP.forward, 2.3, 61.1, 1.0],
      [5.3, 2.62, 51, 0.8], [5.3, 2.62, 65, 0.8], [-5.3, 2.62, 58, 0.8], [-5.3, 2.62, 72, 0.8]]);

    // ---- the mail car (moves along x in shot 5) ----
    this.buildCar(M);
    R.add(this.car);

    // ---- foreground framing objects ----
    for (const fg of FOREGROUND) {
      const o = kitClone(kit, fg.kit, fg.s ?? 1);
      if (!o) continue;
      o.position.set(...fg.pos); o.rotation.y = fg.yaw ?? 0; o.visible = false;
      this.fgs.push({ o, a: fg.a, b: fg.b }); R.add(o);
    }
  }

  /** box car with an open sliding door on the camera side (-z): painted sides, dark interior, roof, wheels */
  private buildCar(M: Mats) {
    const { len, w, h, floor } = CAR, L = len / 2, W = w / 2, top = floor + h, dh = floor + 2.25, dw = 1.15;
    const side = lam("mailSide", () => ({ map: carSideTex() }));
    // ISS-004: interior painted in its shade colour (blue-violet over the wood) so it reads as shadow even where sun leaks in
    const inner = lam("mailInner", () => ({ color: INTERIOR_SHADE.albedo.trim })), innerD = lam("mailInnerDark", () => ({ map: rep(planksHD(), 3, 1), color: INTERIOR_SHADE.albedo.wall }));
    const roof = lam("mailRoof", () => ({ color: "#4a3a3a" })), frame = M.iron;
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const mesh = new THREE.Mesh(g, m); mesh.castShadow = true; mesh.receiveShadow = true; this.car.add(mesh); };
    // camera-side wall (z = -W) with the door opening x -dw..dw, y floor..dh; uv = slice of the painted side
    const wallPart = (x0: number, x1: number, y0: number, y1: number, z: number, nz: number) => {
      const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
      if (nz < 0) g.rotateY(Math.PI);
      g.translate(0, 0, z);
      const uv = g.attributes.uv as THREE.BufferAttribute, pos = g.attributes.position as THREE.BufferAttribute;
      // u runs toward screen right for the viewer of that face (from -z, screen right is -x): the text reads, not mirrored
      for (let i = 0; i < uv.count; i++) uv.setXY(i, nz < 0 ? (L - pos.getX(i)) / len : (pos.getX(i) + L) / len, (pos.getY(i) - floor) / h);
      return g;
    };
    add(wallPart(-L, -dw, floor, top, -W, -1), side);
    add(wallPart(dw, L, floor, top, -W, -1), side);
    add(wallPart(-dw, dw, dh, top, -W, -1), side);
    add(wallPart(-L, L, floor, top, W, 1), side);                                  // far side
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.06, h, w).translate(s * L, floor + h / 2, 0), side); // ends
    // interior: back wall, floor, ceiling, side thickness of the door frame
    add(new THREE.PlaneGeometry(len - 0.1, h - 0.05).rotateY(Math.PI).translate(0, floor + h / 2, W - 0.04), innerD); // faces the door (-z)
    add(new THREE.BoxGeometry(len, 0.08, w).translate(0, floor - 0.04, 0), lam("mailFloor", () => ({ map: rep(planksHD(), 2, 1), color: INTERIOR_SHADE.albedo.floor })));
    add(new THREE.PlaneGeometry(len, w).rotateX(Math.PI / 2).translate(0, top - 0.02, 0), inner);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.08, dh - floor, 0.2).translate(s * dw, (floor + dh) / 2, -W + 0.06), inner);
    // sliding door, pushed open to the right of the opening
    add(new THREE.BoxGeometry(2.35, 2.3, 0.07).translate(dw + 1.2, floor + 1.15, -W - 0.09), side);
    add(new THREE.BoxGeometry(4.8, 0.08, 0.1).translate(dw + 1.2, dh + 0.12, -W - 0.12), frame);
    // roof (slightly arched: two slopes), underframe, wheels
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(len + 0.3, 0.08, W + 0.2).rotateX(s * -0.12).translate(0, top + 0.12, s * (W / 2 + 0.05)), roof);
    add(new THREE.BoxGeometry(len - 0.6, 0.35, w - 0.6).translate(0, floor - 0.25, 0), frame);
    const wheel = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 18).rotateX(Math.PI / 2);
    for (const x of [-L + 1.4, -L + 2.6, L - 2.6, L - 1.4]) for (const s of [-1, 1]) add(wheel.clone().translate(x, 0.84, s * 0.72), frame);
    this.car.position.set(0, 0, RAIL_Z);
    this.car.visible = false;
  }

  /** camera-relative sun, frozen per shot */
  private shotSun(id: number, s: ShotDef, L: LightPreset) {
    let v = this.sunCache.get(id);
    if (v) return v;
    let fx = 0, fz = 0;
    for (let f = s.a; f < s.b; f += 3) {
      const c = camAt(id, f), x = c.look[0] - c.pos[0], z = c.look[2] - c.pos[2], n = Math.hypot(x, z) || 1;
      fx += x / n; fz += z / n;
    }
    const n = Math.hypot(fx, fz) || 1; fx /= n; fz /= n;
    const az = THREE.MathUtils.degToRad(s.sunAz ?? L.az), el = THREE.MathUtils.degToRad(s.sunEl ?? L.el);
    const hx = fx * Math.cos(az) - fz * Math.sin(az), hz = fz * Math.cos(az) + fx * Math.sin(az);
    v = new THREE.Vector3(hx * Math.cos(el), Math.sin(el), hz * Math.cos(el)).normalize();
    this.sunCache.set(id, v);
    return v;
  }

  private actor(i: number) { while (this.actors.length <= i) this.actors.push(new Actor(this.root)); return this.actors[i]; }
  private card(i: number) { while (this.cards.length <= i) this.cards.push(new Actor(this.root, CARDGEO)); return this.cards[i]; }
  private fx(i: number) { while (this.fxs.length <= i) this.fxs.push(new Fx(this.root)); return this.fxs[i]; }

  update(id: number, f: number, cam: THREE.PerspectiveCamera, scene: THREE.Scene) {
    const t = f / FPS, s = SHOTS[id - 1], L = LIGHTS[s.light];
    // ---- camera ----
    const c = camAt(id, f);
    cam.position.set(...c.pos); cam.up.set(0, 1, 0); cam.lookAt(...c.look); cam.rotateZ(c.roll);
    cam.fov = c.fov; cam.near = 0.15; cam.far = 1500; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const focus = V(...c.look), dist = cam.position.distanceTo(focus);
    cam.layers.enable(NOINK);
    // ---- light rig ----
    const K = LOOK[s.light], sunDir = this.shotSun(id, s, L);
    this.hemi.color.set(L.sky); this.hemi.groundColor.set(L.ground); this.hemi.intensity = L.hemiI;
    this.sun.color.set(L.sunCol); this.sun.intensity = L.sunI;
    let Rr = THREE.MathUtils.clamp(dist * 1.15 + 7, 12, 95);
    if (s.light === "golden") Rr = Math.max(Rr, 30);
    this.sun.position.copy(focus).addScaledVector(sunDir, 220); this.sun.target.position.copy(focus);
    const sc = this.sun.shadow.camera;
    sc.left = -Rr; sc.right = Rr; sc.top = Rr; sc.bottom = -Rr; sc.near = 20; sc.far = 480; sc.updateProjectionMatrix();
    this.sun.shadow.bias = L.bias; this.sun.shadow.normalBias = L.normalBias * (Rr / 12);
    TONE.uLitCol.value.set(...L.lit); TONE.uShadeCol.value.set(...L.shade); TONE.uShadeLift.value.set(...L.lift);
    TONE.uLambert.value = L.lambert; TONE.uSideK.value = L.sideK; TONE.uTerm.value = L.term; TONE.uBounce.value.set(...K.bounce); TONE.uSat.value = K.sat;
    CHAR.uCharTint.value.set(...L.charTint); CHAR.uCharShade.value = L.charShade; CHAR.uGrad.value = L.charGrad;
    CHAR.uBodyGrad.value = L.bodyGrad; CHAR.uSideTint.value.set(...L.sideTint);
    // ---- sky, fog, clouds, signs ----
    const su = this.skyMat.uniforms;
    K.sky.c.forEach((h, i) => untone(h, su["c" + i].value));
    const e = K.sky.e.map((deg) => THREE.MathUtils.degToRad(deg));
    su.e.value.set(e[1], e[2], e[3], e[4]);
    this.sky.position.copy(cam.position);
    untone(L.fog, this.fog.color); this.fog.near = L.fogNear; this.fog.far = L.fogFar;
    scene.fog = this.fog; scene.background = null;
    for (let i = 0; i < this.clouds.length; i++) {
      const m = this.clouds[i], mat = m.material as THREE.MeshBasicMaterial;
      m.lookAt(cam.position.x, m.position.y, cam.position.z);
      mat.map = this.cloudMaps[s.light][i % 4];
    }
    for (const sg of this.signs) (sg.material as THREE.MeshBasicMaterial).color.set(SIGN_COL[s.light]);
    this.noticeM.visible = id === 7;
    this.lamps.update(s.light === "night", cam);
    // ISS-004: inside the mail car everything sits in the roof's blue shade, the girl and the sacks too (they are the
    // only cards in shot 5, so the card tint of this shot is the interior shade)
    if (id === 5) interiorShade(CHAR);
    for (const g of this.fgs) g.o.visible = f >= g.a && f < g.b && g.a < s.b && g.b > s.a;
    // ---- the mail car ----
    this.car.visible = id === 5;
    if (id === 5) this.car.position.set(carX(t), 0.03 * Math.sin(t * 13), RAIL_Z);
    // ---- cast + effects ----
    const right = V(0, 0, 0).setFromMatrixColumn(cam.matrixWorld, 0);
    const st = stage(id, t, { pos: cam.position, right, sun: sunDir });
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let ai = 0, ci = 0;
    const used: Actor[] = [];
    for (const p of st.places) {
      const sc2 = p.scale ?? 1;
      if (!this.frustum.intersectsSphere(this.sph.set(this.v.set(p.x, p.y + 1.1 * sc2, p.z), 3.5))) continue;
      const a = p.card ? this.card(ci++) : this.actor(ai++);
      const [w, h, k] = p.size ?? [300, 500, 0.5];
      a.r = this.pool.req(p.key, w, h, k, p.draw);
      a.mesh.visible = true;
      a.mesh.position.set(p.x, p.y, p.z);
      a.mesh.rotation.set(0, p.yaw ?? Math.atan2(cam.position.x - p.x, cam.position.z - p.z), p.roll ?? 0);
      if (p.card) a.mesh.scale.set(p.card[0], p.card[1], 1);
      else a.mesh.scale.set(p.mirror ? -sc2 : sc2, sc2, sc2);
      a.mesh.castShadow = L.actorShadow;
      used.push(a);
    }
    for (let i = ai; i < this.actors.length; i++) this.actors[i].mesh.visible = false;
    for (let i = ci; i < this.cards.length; i++) this.cards[i].mesh.visible = false;
    let fi = 0;
    const fused: Fx[] = [];
    for (const p of st.fx) {
      if (!this.frustum.intersectsSphere(this.sph.set(this.v.set(p.x, p.y, p.z), Math.max(p.w, p.h)))) continue;
      const e2 = this.fx(fi++);
      e2.r = this.pool.req(p.key, p.cw, p.ch, 1, p.draw);
      e2.use(!!p.soft);
      e2.mesh.visible = true;
      e2.mesh.position.set(p.x, p.y, p.z);
      if (p.flat) e2.mesh.rotation.set(-Math.PI / 2, 0, p.rot ?? 0);
      else { e2.mesh.quaternion.copy(cam.quaternion); e2.mesh.rotateZ(p.rot ?? 0); }
      e2.mesh.scale.set(p.w, p.h, 1);
      fused.push(e2);
    }
    for (let i = fi; i < this.fxs.length; i++) this.fxs[i].mesh.visible = false;
    this.pool.flush();
    for (const a of used) a.bind();
    for (const e3 of fused) e3.bind();
    return focus;
  }
}

/** lit prop card: unit plane with its base on the origin (scaled per card to its size in metres) */
const CARDGEO = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
export type { V3 };
