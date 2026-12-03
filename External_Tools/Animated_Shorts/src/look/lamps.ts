// Look aprovado v1 (Testes/Episode_001, aprovado pelo diretor em 2026-12-03): luzes práticas quentes que brilham na
// noite azul, e a sombra azulada de interiores sem sol direto. Valores e motivo em LOOK.md.
import * as THREE from "three";

/** NOINK layer of the ink pass (ink.ts): glow cards must never get world ink lines */
const NOINK = 3;

/** soft radial halo texture (white, alpha falloff), shared by every lamp */
let haloTex: THREE.CanvasTexture | null = null;
const halo = () => {
  if (haloTex) return haloTex;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const g = cv.getContext("2d")!;
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.18, "rgba(255,255,255,0.55)"); gr.addColorStop(0.5, "rgba(255,255,255,0.14)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  haloTex = new THREE.CanvasTexture(cv);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  return haloTex;
};

/** approved lamp values (v1). bulb = HDR core the bloom picks up (threshold 1.0); glow = soft additive pool */
export const LAMP = {
  bulb: { rgb: [6.0, 3.6, 1.5] as const, size: 0.32 },
  glow: { rgb: [1.25, 0.78, 0.33] as const, size: 1.9 },
  /** put the card ~0.5 m in FRONT of the lantern body (inside it, the model hides the glow) */
  forward: 0.5,
};

/** [x, y, z, strength] of each lamp (strength scales colour and size: ~1 for a wall lantern, 0.8 for street lamps) */
export type LampSpot = [number, number, number, number];

/**
 * Camera-facing additive glow cards (bulb + halo) for every spot. Planes, not THREE.Sprite: sprites did not show through
 * this post chain. Call update() every frame: on = show (the look turns them on at night), cam = to face the lens.
 */
export const makeLamps = (root: THREE.Object3D, spots: LampSpot[]) => {
  const cards: THREE.Mesh[] = [];
  const card = (rgb: readonly number[], k: number, size: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
      map: halo(), color: new THREE.Color(rgb[0], rgb[1], rgb[2]).multiplyScalar(k), fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
    }));
    m.renderOrder = 6; m.layers.set(NOINK); m.visible = false;
    return m;
  };
  for (const [x, y, z, k] of spots) {
    for (const m of [card(LAMP.bulb.rgb, k, LAMP.bulb.size * k), card(LAMP.glow.rgb, k, LAMP.glow.size * k)]) { m.position.set(x, y, z); cards.push(m); root.add(m); }
  }
  return {
    cards,
    update(on: boolean, cam: THREE.Camera) { for (const m of cards) { m.visible = on; m.quaternion.copy(cam.quaternion); } },
  };
};

/**
 * Interiors with no direct sun (inside a car, a room seen through a door): everything in blue shade.
 * - world materials: paint them in their shade colour (albedos below);
 * - character / prop cards: set these card tints for that shot (only the interior's cards are in frame).
 */
export const INTERIOR_SHADE = {
  charTint: [0.56, 0.64, 1.0] as const,
  sideTint: [0.7, 0.76, 1.05] as const,
  albedo: { wall: "#8a84bc", trim: "#5e5a86", floor: "#a29cd0" },
  /** a high sun (el >= 60) so the roof shades the inside; light only reaches the floor by the opening */
  sunEl: 62,
};
type V3U = { value: THREE.Vector3 };
/** apply INTERIOR_SHADE to the card uniforms (shade.ts CHAR) after the light preset has been written for the shot */
export const interiorShade = (CHAR: { uCharTint: V3U; uSideTint: V3U }) => {
  CHAR.uCharTint.value.set(...INTERIOR_SHADE.charTint);
  CHAR.uSideTint.value.set(...INTERIOR_SHADE.sideTint);
};
