// Flat 2D props of "A menina enviada pelo correio", drawn with the cast's Pen (same plum ink, same flat colours):
// stamps, painted signs, the price board, the rule book, the notice, the chicken in its crate, mail sacks, letters.
import { Pen, INK } from "./toon";

type P2 = [number, number];
const rad = (d: number) => (d * Math.PI) / 180;
const rrect = (x0: number, y0: number, x1: number, y1: number, r: number, n = 6): P2[] => {
  const pts: P2[] = [];
  for (const [cx, cy, a] of [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]])
    for (let i = 0; i <= n; i++) pts.push([cx + r * Math.cos(rad(a + (90 * i) / n)), cy + r * Math.sin(rad(a + (90 * i) / n))]);
  return pts;
};
const text = (p: Pen, s: string, x: number, y: number, size: number, col: string, outline = 0, weight = 900, font = "Arial Black, Arial, sans-serif") => {
  const g = p.g;
  g.font = `${weight} ${size}px ${font}`; g.textAlign = "center"; g.textBaseline = "middle";
  if (outline) { g.lineWidth = outline; g.strokeStyle = INK; g.lineJoin = "round"; g.strokeText(s, x, y); }
  g.fillStyle = col; g.fillText(s, x, y);
};
const RED = "#d23a35", GREEN = "#2f9a4f", CREAM = "#f6ecd2", NAVY = "#24386a";

/** postage stamp, 200 x 240: perforated edge, coloured frame, little portrait, value */
export const stamp = (p: Pen, v = 0) => {
  const col = ["#c8423b", "#2f6fb5", "#3d8a4f"][v % 3];
  const pts: P2[] = [];
  const edge = (x0: number, y0: number, x1: number, y1: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const u = i / n, x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u, nx = -(y1 - y0), ny = x1 - x0, l = Math.hypot(nx, ny);
      pts.push([x, y]);
      const um = (i + 0.5) / n;
      pts.push([x0 + (x1 - x0) * um + (nx / l) * 9, y0 + (y1 - y0) * um + (ny / l) * 9]);
    }
  };
  edge(14, 14, 186, 14, 7); edge(186, 14, 186, 226, 9); edge(186, 226, 14, 226, 7); edge(14, 226, 14, 14, 9);
  p.poly(pts, "#fbf6ea", 6);
  p.poly(rrect(32, 32, 168, 208, 6), col, 5);
  p.ell(100, 105, 44, 52, "#fbf6ea", 5);
  p.ell(100, 92, 20, 22, "#e9d6b8", 3); // tiny portrait
  p.poly([[66, 150], [134, 150], [126, 124], [74, 124]], "#3a3550", 3);
  text(p, "2¢", 100, 186, 34, "#fbf6ea");
};

/** painted shop sign (facade), 900 x 220 */
export const shopSign = (p: Pen, label: string, bg = NAVY, fg = CREAM) => {
  p.poly(rrect(10, 10, 890, 210, 24), bg, 12);
  p.poly(rrect(34, 32, 866, 188, 14), null, 5);
  text(p, label, 450, 116, 112, fg, 0, 900, "Georgia, 'Times New Roman', serif");
};

/** station price board on a post, 700 x 560: train, "PASSAGEM", a big expensive "$$$" */
export const priceBoard = (p: Pen) => {
  p.poly(rrect(14, 14, 686, 546, 34), "#efe0bd", 14);
  p.poly(rrect(14, 14, 686, 150, 34), "#7a4a2e", 14);
  text(p, "PASSAGEM", 350, 86, 84, CREAM, 0, 900, "Georgia, 'Times New Roman', serif");
  // little locomotive (ISS-002: lowered so the chimney and smoke stay below the title band, which ends at y 150)
  const y = 375;
  p.poly(rrect(120, y - 60, 330, y + 50, 14), "#3c4a6e", 10);
  p.poly(rrect(250, y - 120, 330, y - 50, 8), "#3c4a6e", 10);
  p.poly([[150, y - 60], [140, y - 140], [190, y - 140], [180, y - 60]], "#2e2a36", 8);
  p.poly([[330, y + 10], [372, y + 50], [330, y + 50]], RED, 8);
  for (const x of [160, 235, 300]) { p.ell(x, y + 62, 30, 30, "#2e2a36", 8); p.dot(x, y + 62, 9, "#c9ccd2"); }
  p.ell(118, y - 162, 24, 16, "#d9d6de", 0); p.ell(92, y - 186, 22, 15, "#e6e3ea", 0); // smoke drifts left, under the band
  text(p, "$$$", 530, 300, 150, RED, 14);
  text(p, "CARO!", 530, 460, 66, INK, 0, 900);
};

/** open rule book, 900 x 640. page 0..3: forbidden things with a red X; page 4: "PESSOAS" with nothing written */
export const ruleBook = (p: Pen, page: number) => {
  const g = p.g;
  p.poly([[40, 70], [450, 40], [450, 610], [40, 600]], "#7a2f36", 12);           // cover edge left
  p.poly([[860, 70], [450, 40], [450, 610], [860, 600]], "#7a2f36", 12);          // cover edge right
  p.poly([[62, 80], [450, 56], [450, 590], [62, 584]], "#fbf3df", 8);
  p.poly([[838, 80], [450, 56], [450, 590], [838, 584]], "#fbf3df", 8);
  p.stroke([[450, 56], [450, 590]], 8);
  for (let i = 0; i < 6; i++) { p.stroke([[100, 380 + i * 30], [410, 372 + i * 30]], 5, "#c9bca0"); }
  text(p, "PROIBIDO", 255, 140, 58, RED, 0, 900);
  const item = (cx: number, cy: number, k: number) => {
    if (k === 0) { // dynamite
      for (const dx of [-30, 0, 30]) p.poly(rrect(cx + dx - 14, cy - 60, cx + dx + 14, cy + 60, 6), "#d4483f", 6);
      p.stroke([[cx, cy - 60], [cx + 16, cy - 100]], 6); p.ell(cx + 20, cy - 108, 12, 12, "#ffd25a", 4);
    } else if (k === 1) { // snake
      const pts: P2[] = []; for (let i = 0; i <= 20; i++) pts.push([cx - 80 + i * 8, cy + 26 * Math.sin(i * 0.8)]);
      p.line(pts, "#5aa83c", 22); p.dot(cx + 82, cy + 4, 5);
    } else if (k === 2) { // bottle
      p.poly([[cx - 26, cy + 70], [cx + 26, cy + 70], [cx + 26, cy - 10], [cx + 10, cy - 34], [cx + 10, cy - 76], [cx - 10, cy - 76], [cx - 10, cy - 34], [cx - 26, cy - 10]], "#3d8a6a", 7);
      p.poly(rrect(cx - 18, cy + 4, cx + 18, cy + 44, 4), CREAM, 4);
    } else { // cat
      p.ell(cx, cy + 20, 56, 46, "#e8a24a", 7);
      p.poly([[cx - 44, cy - 8], [cx - 36, cy - 56], [cx - 12, cy - 22]], "#e8a24a", 7);
      p.poly([[cx + 44, cy - 8], [cx + 36, cy - 56], [cx + 12, cy - 22]], "#e8a24a", 7);
      p.dot(cx - 18, cy + 10, 6); p.dot(cx + 18, cy + 10, 6);
    }
  };
  const X = (cx: number, cy: number) => { p.stroke([[cx - 70, cy - 70], [cx + 70, cy + 70]], 22, RED); p.stroke([[cx + 70, cy - 70], [cx - 70, cy + 70]], 22, RED); };
  // left page: what came before (stacked), right page: the current item
  item(255, 260, Math.max(0, Math.min(3, page - 1))); X(255, 260);
  if (page < 4) {
    text(p, ["EXPLOSIVOS", "COBRAS", "BEBIDAS", "GATOS"][page], 645, 140, 50, INK, 0, 900);
    item(645, 330, page); X(645, 330);
  } else {
    text(p, "PESSOAS", 645, 140, 58, INK, 0, 900);
    // nothing written: an empty dotted line and a question mark
    g.setLineDash([14, 14]); p.stroke([[520, 340], [780, 340]], 6, "#b9ab8e"); g.setLineDash([]);
    text(p, "?", 645, 460, 150, "#b9ab8e", 0, 900);
  }
};

/** the 1920 notice nailed on the post office, 700 x 600: chicken allowed, child forbidden */
export const notice = (p: Pen) => {
  p.poly(rrect(14, 14, 686, 586, 18), "#f7f0dc", 12);
  text(p, "AVISO", 350, 84, 86, INK, 0, 900, "Georgia, 'Times New Roman', serif");
  p.stroke([[70, 140], [630, 140]], 6);
  // left: chicken + green check
  chickenIcon(p, 190, 330, 1.0);
  p.stroke([[120, 470], [170, 520], [270, 410]], 26, GREEN);
  // right: child + red X
  p.ell(510, 260, 46, 44, "#ffe2c2", 7);
  p.poly(rrect(470, 304, 550, 420, 26), "#d94f5c", 7);
  p.stroke([[490, 420], [490, 470]], 12); p.stroke([[530, 420], [530, 470]], 12);
  p.stroke([[430, 230], [600, 470]], 24, RED); p.stroke([[600, 230], [430, 470]], 24, RED);
};

const chickenIcon = (p: Pen, cx: number, cy: number, s: number) => {
  p.ell(cx, cy + 20 * s, 70 * s, 56 * s, "#fbf8f1", 7 * s);
  p.ell(cx + 52 * s, cy - 36 * s, 34 * s, 34 * s, "#fbf8f1", 7 * s);
  p.poly([[cx + 80 * s, cy - 40 * s], [cx + 108 * s, cy - 30 * s], [cx + 80 * s, cy - 22 * s]], "#f2b23a", 5 * s);
  p.poly([[cx + 40 * s, cy - 66 * s], [cx + 50 * s, cy - 84 * s], [cx + 60 * s, cy - 68 * s], [cx + 70 * s, cy - 82 * s], [cx + 72 * s, cy - 62 * s]], RED, 5 * s);
  p.dot(cx + 60 * s, cy - 40 * s, 6 * s);
  p.stroke([[cx - 10 * s, cy + 74 * s], [cx - 10 * s, cy + 100 * s]], 7 * s, "#f2b23a");
  p.stroke([[cx + 20 * s, cy + 74 * s], [cx + 20 * s, cy + 100 * s]], 7 * s, "#f2b23a");
};

/** chicken in a wooden crate with a stamp on it, 420 x 420. blink 0/1, peck 0..1 (head dip) */
export const chickenCrate = (p: Pen, blink = 0, peck = 0) => {
  const cx = 210, cy = 210 + 26 * peck;
  // chicken behind the slats
  p.ell(200, 250, 110, 84, "#fbf8f1", 10);
  p.ell(cx + 70, cy - 70, 52, 50, "#fbf8f1", 10);
  p.poly([[cx + 114, cy - 78], [cx + 156, cy - 62], [cx + 114, cy - 48]], "#f2b23a", 8);
  p.poly([[cx + 52, cy - 114], [cx + 64, cy - 142], [cx + 80, cy - 118], [cx + 94, cy - 140], [cx + 100, cy - 108]], RED, 8);
  p.ell(cx + 108, cy - 30, 12, 18, RED, 6);
  if (blink) p.stroke([[cx + 76, cy - 74], [cx + 98, cy - 74]], 8); else p.ell(cx + 88, cy - 76, 8, 11, INK, 0);
  // crate: frame + slats
  const wood = "#c08a52";
  p.poly(rrect(30, 200, 390, 400, 10), null, 10);
  for (const x of [30, 120, 210, 300]) p.poly(rrect(x, 200, x + 60, 400, 6), null, 0);
  for (const x of [40, 130, 220, 310]) p.poly(rrect(x, 196, x + 40, 404, 6), wood, 8);
  p.poly(rrect(20, 190, 400, 226, 8), wood, 8); p.poly(rrect(20, 380, 400, 414, 8), wood, 8);
  // the stamp on the crate
  p.g.save(); p.g.translate(250, 260); p.g.rotate(0.12); p.g.scale(0.42, 0.42); p.g.translate(-100, -120); stamp(p, 0); p.g.restore();
};

/** burlap mail sack, 320 x 320 */
export const sack = (p: Pen, v = 0) => {
  const col = ["#c9a46a", "#bd9a5c", "#d3b07a"][v % 3];
  p.poly([[60, 300], [260, 300], [292, 190], [246, 80], [196, 52], [124, 52], [74, 80], [28, 190]], col, 10);
  p.poly([[120, 58], [200, 58], [214, 22], [106, 22]], col, 8);
  p.stroke([[110, 58], [210, 58]], 12, "#7a4a2e");
  text(p, "MAIL", 160, 200, 62, "#5a3b2a", 0, 900);
};

/** a small pile of letters, 300 x 200 */
export const letters = (p: Pen, v = 0) => {
  const off = [[40, 90, -0.2], [110, 70, 0.15], [150, 100, -0.05], [80, 120, 0.3]];
  off.forEach(([x, y, a], i) => {
    p.g.save(); p.g.translate(x + 50, y + 34); p.g.rotate(a + 0.1 * v);
    p.poly(rrect(-50, -34, 50, 34, 4), ["#fbf6ea", "#f1e6c8", "#e9f0fb", "#fbf6ea"][i], 5);
    p.stroke([[-50, -34], [0, 4], [50, -34]], 4);
    p.g.restore();
  });
};
