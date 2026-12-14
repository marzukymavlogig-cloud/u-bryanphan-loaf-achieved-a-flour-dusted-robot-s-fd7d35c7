// Loaf Achieved — a flour-dusted robot hoists its first lopsided sourdough.
// Pure-stdlib software renderer (no deps, no network): SDF-ish primitives
// rasterised at 2x and downsampled, encoded as PNG with node:zlib.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const S = 2;                 // supersampling factor
const W = 1024, H = 1024;
const buf = new Float32Array(W * S * H * S * 3);

type Col = [number, number, number];
const hex = (h: string): Col => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: Col, b: Col, t: number): Col => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v;

// seeded rng for flour speckles / grain so the picture is deterministic
let seed = 123456789;
const rnd = () => { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; return ((seed >>> 0) % 100000) / 100000; };

const WS = W * S, HS = H * S;
function px(x: number, y: number, c: Col, a: number) {
  if (a <= 0) return;
  const X = (x * S + 0.5) | 0, Y = (y * S + 0.5) | 0;
  if (X < 0 || Y < 0 || X >= WS || Y >= HS) return;
  const i = (Y * WS + X) * 3, ia = 1 - a;
  buf[i] = buf[i] * ia + c[0] * a;
  buf[i + 1] = buf[i + 1] * ia + c[1] * a;
  buf[i + 2] = buf[i + 2] * ia + c[2] * a;
}

// filled ellipse, optional rotation (deg), optional vertical/radial shading
function ell(cx: number, cy: number, rx: number, ry: number, c: Col, a = 1, rot = 0,
             shade?: { top: Col; bot: Col } | { hi: Col; edge: Col; hx?: number; hy?: number }) {
  const th = rot * Math.PI / 180, co = Math.cos(th), si = Math.sin(th);
  const R = Math.max(rx, ry) + 2;
  for (let y = cy - R; y <= cy + R; y += 1 / S) {
    for (let x = cx - R; x <= cx + R; x += 1 / S) {
      const dx = x - cx, dy = y - cy;
      const u = (dx * co + dy * si) / rx, v = (-dx * si + dy * co) / ry;
      const d = u * u + v * v;
      if (d > 1) continue;
      let col = c;
      if (shade && "top" in shade) col = mix(shade.top, shade.bot, clamp01((v + 1) / 2));
      else if (shade && "hi" in shade) {
        const hx = shade.hx ?? -0.35, hy = shade.hy ?? -0.4;
        const dd = Math.min(1, Math.hypot(u - hx, v - hy) / 1.5);
        col = mix(shade.hi, shade.edge, Math.pow(dd, 0.8));
      }
      // soft rim light on lower-right, gentle AO on upper-left edge
      const rim = clamp01((u * 0.6 + v * 0.8)) * clamp01((d - 0.72) / 0.28) * 0.16;
      col = mix(col, [255, 244, 220], rim);
      px(x, y, col, a);
    }
  }
}
const circ = (cx: number, cy: number, r: number, c: Col, a = 1, shade?: any) => ell(cx, cy, r, r, c, a, 0, shade);

function rrect(x0: number, y0: number, x1: number, y1: number, r: number, c: Col, a = 1,
               shade?: { top: Col; bot: Col }) {
  for (let y = y0; y <= y1; y += 1 / S) {
    for (let x = x0; x <= x1; x += 1 / S) {
      const qx = Math.max(x0 + r - x, x - (x1 - r), 0);
      const qy = Math.max(y0 + r - y, y - (y1 - r), 0);
      if (qx * qx + qy * qy > r * r && (x < x0 + r || x > x1 - r) && (y < y0 + r || y > y1 - r)) continue;
      const col = shade ? mix(shade.top, shade.bot, clamp01((y - y0) / (y1 - y0))) : c;
      px(x, y, col, a);
    }
  }
}

function poly(pts: [number, number][], c: Col, a = 1, shade?: { top: Col; bot: Col }) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  for (let y = y0; y <= y1; y += 1 / S) {
    for (let x = x0; x <= x1; x += 1 / S) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      }
      if (!inside) continue;
      const col = shade ? mix(shade.top, shade.bot, clamp01((y - y0) / Math.max(1, y1 - y0))) : c;
      px(x, y, col, a);
    }
  }
}

// thick line segment with round caps; optional two-tone (light from upper-left)
function capsule(x0: number, y0: number, x1: number, y1: number, r: number, c: Col, a = 1, hi?: Col) {
  const minx = Math.min(x0, x1) - r - 2, maxx = Math.max(x0, x1) + r + 2;
  const miny = Math.min(y0, y1) - r - 2, maxy = Math.max(y0, y1) + r + 2;
  const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
  for (let y = miny; y <= maxy; y += 1 / S) {
    for (let x = minx; x <= maxx; x += 1 / S) {
      const t = clamp01(((x - x0) * dx + (y - y0) * dy) / L2);
      const qx = x0 + dx * t, qy = y0 + dy * t;
      const d = Math.hypot(x - qx, y - qy);
      if (d > r) continue;
      let col = c;
      if (hi) {
        const side = ((x - qx) * -0.7 + (y - qy) * -0.7) / r; // toward light
        col = mix(c, hi, clamp01(0.5 + side * 0.55) * 0.75);
      }
      px(x, y, col, a);
    }
  }
}

// stroked arc / curve through sampled points
function stroke(pts: [number, number][], r: number, c: Col, a = 1) {
  for (let i = 0; i + 1 < pts.length; i++) capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, c, a);
}
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, r: number, c: Col, alpha = 1) {
  const pts: [number, number][] = [];
  const n = Math.max(8, Math.floor(Math.abs(a1 - a0) * 40));
  for (let i = 0; i <= n; i++) {
    const t = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
    pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
  }
  stroke(pts, r, c, alpha);
}
function bez(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], r: number, c: Col, a = 1) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40, u = 1 - t;
    pts.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  stroke(pts, r, c, a);
}
// soft blurred shadow / glow: stacked translucent ellipses
function soft(cx: number, cy: number, rx: number, ry: number, c: Col, a: number, rot = 0) {
  for (let i = 5; i >= 1; i--) ell(cx, cy, rx * (0.55 + i * 0.11), ry * (0.55 + i * 0.11), c, a / 5, rot);
}
function sparkle(cx: number, cy: number, r: number, c: Col, a = 0.9) {
  poly([[cx, cy - r], [cx + r * 0.22, cy - r * 0.22], [cx + r, cy], [cx + r * 0.22, cy + r * 0.22],
        [cx, cy + r], [cx - r * 0.22, cy + r * 0.22], [cx - r, cy], [cx - r * 0.22, cy - r * 0.22]], c, a);
}
function heart(cx: number, cy: number, s: number, c: Col, a = 1) {
  circ(cx - s * 0.42, cy - s * 0.25, s * 0.5, c, a);
  circ(cx + s * 0.42, cy - s * 0.25, s * 0.5, c, a);
  poly([[cx - s * 0.88, cy - s * 0.05], [cx + s * 0.88, cy - s * 0.05], [cx, cy + s * 1.05]], c, a);
}

// ---------- palette ----------
const C = {
  wallTop: hex("#f9e3bd"), wallBot: hex("#edb27e"),
  wood: hex("#a96a3f"), woodD: hex("#7e4a28"), woodL: hex("#c98a52"),
  teal: hex("#2e8b8b"), tealD: hex("#1d5f63"), tealL: hex("#5fc0b8"),
  cream: hex("#fff3dd"), creamD: hex("#ecd9b8"),
  visor: hex("#17393f"), visorL: hex("#26565e"),
  amber: hex("#ffb340"), amberL: hex("#ffe08a"),
  crust: hex("#c97b33"), crustD: hex("#9a551f"), crustL: hex("#eda94f"),
  crumb: hex("#f7dfae"), red: hex("#d94f3d"), pink: hex("#ff9d8a"),
  flour: hex("#ffffff"), ink: hex("#4a2e1c"),
};

// ---------- kitchen backdrop ----------
{
  const edge = hex("#c97e4a");
  for (let Y = 0; Y < HS; Y++) {
    const y = Y / S, base = mix(C.wallTop, C.wallBot, Math.pow(y / H, 0.85));
    for (let X = 0; X < WS; X++) {
      const x = X / S;
      const vig = Math.hypot(x - 512, y - 470) / 760;
      const c = mix(base, edge, clamp01((vig - 0.62) * 0.55));
      const i = (Y * WS + X) * 3;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
    }
  }
}
// wall tiles, faint
for (let gx = 0; gx <= W; gx += 128) capsule(gx, 0, gx, 850, 1.2, hex("#e0a26c"), 0.35);
for (let gy = 64; gy <= 850; gy += 128) capsule(0, gy, W, gy, 1.2, hex("#e0a26c"), 0.3);

// arched window, morning light (left)
soft(215, 330, 150, 235, hex("#fff0c0"), 0.5);
rrect(88, 205, 342, 560, 26, hex("#8a5a33"));
ell(215, 208, 127, 118, hex("#8a5a33"));
rrect(106, 222, 324, 542, 18, hex("#ffd98f"), 1, { top: hex("#fff3c4"), bot: hex("#ffb877") });
ell(215, 222, 109, 100, hex("#ffe9ae"), 1, 0, { top: hex("#fff8d8"), bot: hex("#ffd98f") });
circ(158, 238, 40, hex("#fff6cf")); circ(158, 238, 58, hex("#ffedb0"), 0.45);
ell(180, 528, 78, 34, hex("#e8a05c"), 0.8);             // distant hill, kept inside the glass
ell(282, 536, 52, 26, hex("#d98d4e"), 0.8);
capsule(215, 118, 215, 542, 7, hex("#8a5a33"));
capsule(106, 360, 324, 360, 7, hex("#8a5a33"));
rrect(74, 548, 356, 578, 12, hex("#9c6538"), 1, { top: C.woodL, bot: C.woodD });
circ(140, 532, 17, C.tealD); ell(140, 505, 12, 24, hex("#5d9c59"), 1, -18); ell(158, 508, 11, 21, hex("#74b06a"), 1, 20);
poly([[320, 300], [760, 560], [760, 760], [330, 520]], hex("#ffedb8"), 0.16); // light shaft

// small shelf with jars (right, below the drooping loaf so it stays readable)
rrect(792, 512, 986, 532, 8, C.wood, 1, { top: C.woodL, bot: C.woodD });
const jar = (x: number, h: number, body: Col, lid: Col) => {
  rrect(x, 512 - h, x + 46, 512, 11, body, 0.95, { top: mix(body, C.cream, 0.45), bot: body });
  rrect(x + 4, 512 - h - 13, x + 42, 512 - h + 4, 6, lid);
  rrect(x + 7, 512 - h + 13, x + 16, 500, 5, hex("#ffffff"), 0.35);
};
jar(812, 78, hex("#f3e2c2"), C.red); jar(872, 60, hex("#e9b872"), C.tealD); jar(928, 88, hex("#f7ecd4"), C.woodD);
capsule(818, 532, 818, 560, 5, C.woodD); capsule(960, 532, 960, 560, 5, C.woodD);
// string of bunting across the top
bez([30, 46], [340, 128], [690, 128], [994, 40], 3, hex("#8a5a33"), 0.8);
const buntCols = [C.red, C.amber, C.teal, hex("#f2e3c6"), hex("#e87a5d")];
for (let i = 0; i < 11; i++) {
  const t = 0.04 + i * 0.092, u = 1 - t;
  const x = u * u * u * 30 + 3 * u * u * t * 340 + 3 * u * t * t * 690 + t * t * t * 994;
  const y = u * u * u * 46 + 3 * u * u * t * 128 + 3 * u * t * t * 128 + t * t * t * 40;
  poly([[x - 24, y], [x + 24, y], [x, y + 46]], buntCols[i % 5], 0.95);
}

// counter
poly([[0, 852], [1024, 852], [1024, 1024], [0, 1024]], C.wood, 1, { top: hex("#c0834e"), bot: hex("#7e4a28") });
capsule(0, 852, 1024, 852, 5, hex("#e0aa6e"));
for (let i = 0; i < 5; i++) capsule(0, 892 + i * 34, 1024, 892 + i * 34, 2, C.woodD, 0.45);
for (let i = 0; i < 90; i++) { // wood grain
  const y = 862 + rnd() * 150, x = rnd() * 1024;
  capsule(x, y, x + 40 + rnd() * 90, y + (rnd() - 0.5) * 4, 1.1, C.woodD, 0.22);
}
soft(512, 884, 300, 42, hex("#5d3418"), 0.55); // robot ground shadow

// ---------- robot body (behind board/loaf, arms raised) ----------
// legs + boots
capsule(452, 800, 446, 856, 30, C.tealD, 1, C.teal);
capsule(572, 800, 578, 856, 30, C.tealD, 1, C.teal);
ell(438, 866, 58, 24, C.red, 1, 0, { top: hex("#ef7a5f"), bot: hex("#b23a2a") });
ell(586, 866, 58, 24, C.red, 1, 0, { top: hex("#ef7a5f"), bot: hex("#b23a2a") });
capsule(392, 858, 484, 858, 6, C.cream, 0.9); capsule(540, 858, 632, 858, 6, C.cream, 0.9);
// torso: rounded barrel
ell(512, 716, 168, 148, C.teal, 1, 0, { hi: C.tealL, edge: C.tealD, hx: -0.45, hy: -0.5 });
rrect(344, 612, 680, 838, 90, C.teal, 1, { top: C.tealL, bot: C.tealD });
ell(512, 640, 168, 60, C.tealL, 0.55);
// belly panel rivets
for (const [rx2, ry2] of [[372, 660], [652, 660], [372, 800], [652, 800]] as [number, number][])
  circ(rx2, ry2, 8, hex("#cfe8e2"), 0.9, { hi: hex("#ffffff"), edge: hex("#7fa8a2") });

// apron (flour-dusted) over torso
poly([[428, 618], [596, 618], [648, 836], [376, 836]], C.cream, 1, { top: hex("#fffaf0"), bot: C.creamD });
capsule(428, 618, 376, 836, 4, hex("#d9c096")); capsule(596, 618, 648, 836, 4, hex("#d9c096"));
capsule(392, 820, 632, 820, 4, hex("#d9c096"), 0.8);
poly([[452, 618], [512, 700], [572, 618], [596, 618], [512, 742], [428, 618]], C.red, 0.0); // (kept flat; scarf drawn later)
capsule(428, 626, 596, 626, 7, hex("#e8d3ac"));       // apron top hem
// apron pocket + heart
rrect(452, 742, 572, 826, 16, hex("#f7ead0"), 1, { top: hex("#fffaf0"), bot: hex("#e6d2ab") });
capsule(452, 758, 572, 758, 3.5, hex("#d9c096"));
heart(512, 782, 26, C.red, 0.92);
// flour handprint on apron
ell(448, 708, 23, 27, hex("#e9dcc0"), 0.9, -12);
ell(448, 708, 19, 23, C.flour, 0.75, -12);
for (let i = 0; i < 4; i++) ell(426 + i * 15, 672 - (i === 1 || i === 2 ? 8 : 0), 6.5, 15, C.flour, 0.75, -14 + i * 9);
ell(476, 716, 7, 14, C.flour, 0.75, 52);
// flour smears on apron
ell(590, 700, 44, 20, C.flour, 0.5, 18); ell(430, 792, 52, 18, C.flour, 0.45, -10);
ell(560, 648, 34, 14, C.flour, 0.55, -16);

// neckerchief
poly([[438, 596], [586, 596], [512, 694]], C.red, 1, { top: hex("#ef7a5f"), bot: hex("#b23a2a") });
circ(512, 606, 20, hex("#c24332"), 1, { hi: hex("#ef8a6f"), edge: hex("#93301f") });
capsule(452, 604, 500, 668, 3, hex("#ffffff"), 0.35); capsule(572, 604, 524, 668, 3, hex("#ffffff"), 0.35);

// arms raised, straining proudly (drawn before board so hands grip under it)
capsule(356, 668, 258, 486, 33, C.tealD, 1, C.tealL);
capsule(258, 486, 316, 338, 28, C.teal, 1, C.tealL);
capsule(668, 668, 766, 472, 33, C.tealD, 1, C.tealL);
capsule(766, 472, 710, 326, 28, C.teal, 1, C.tealL);
circ(258, 486, 34, hex("#cfe8e2"), 1, { hi: hex("#ffffff"), edge: hex("#7fa8a2") }); // elbow joints
circ(766, 472, 34, hex("#cfe8e2"), 1, { hi: hex("#ffffff"), edge: hex("#7fa8a2") });
ell(258, 470, 26, 13, C.flour, 0.7, -24); ell(766, 456, 26, 13, C.flour, 0.7, 24);   // floury elbows
circ(356, 668, 30, C.tealD, 1, { hi: C.teal, edge: hex("#143f42") });                 // shoulder joints
circ(668, 668, 30, C.tealD, 1, { hi: C.teal, edge: hex("#143f42") });
circ(356, 668, 11, hex("#cfe8e2")); circ(668, 668, 11, hex("#cfe8e2"));

// ---------- head ----------
soft(512, 636, 170, 34, hex("#143f42"), 0.35);
rrect(322, 368, 702, 622, 118, C.teal, 1, { top: hex("#7fd0c4"), bot: C.tealD });
ell(512, 402, 180, 52, hex("#a8e6da"), 0.32);                      // enamel sheen
// ear caps
circ(322, 500, 42, C.red, 1, { hi: hex("#ef8a6f"), edge: hex("#93301f") });
circ(702, 500, 42, C.red, 1, { hi: hex("#ef8a6f"), edge: hex("#93301f") });
circ(322, 500, 19, hex("#f2c14e"), 1, { hi: hex("#ffe08a"), edge: hex("#c98f2a") });
circ(702, 500, 19, hex("#f2c14e"), 1, { hi: hex("#ffe08a"), edge: hex("#c98f2a") });
// (no antenna: the hoisted board would hide it — ear caps carry the silhouette)
// visor face
rrect(366, 410, 658, 586, 88, C.visor, 1, { top: C.visorL, bot: hex("#0e272c") });
ell(452, 442, 110, 30, hex("#ffffff"), 0.13, -8);                  // glass glint
// ONE glowing eye, squinting with pride (happy ^ shape, amber)
soft(512, 484, 98, 66, C.amber, 0.5);
ell(512, 484, 74, 54, hex("#fff3d0"), 1, 0, { hi: hex("#fffbe8"), edge: hex("#ffd98a") });
ell(512, 492, 52, 40, C.amber, 1, 0, { hi: C.amberL, edge: hex("#e08a14") });
circ(512, 498, 20, hex("#5a3410"));
circ(498, 484, 9, hex("#ffffff")); circ(526, 510, 5, hex("#ffffff"), 0.85);
// proud squint: upper lid lowered in a happy ∩ curve, eye still glowing beneath it
{
  const lid: [number, number][] = [[430, 420], [594, 420], [594, 486]];
  for (let i = 0; i <= 24; i++) { const t = Math.PI * i / 24; lid.push([512 + Math.cos(t) * 82, 486 - Math.sin(t) * 34]); }
  lid.push([430, 486]);
  poly(lid, C.visor, 1, { top: C.visorL, bot: C.visor });
}
arc(512, 486, 82, 34, 180, 360, 8, hex("#0e272c"));            // lid edge arched ∩ — a happy squint
arc(512, 482, 82, 34, 190, 350, 3.5, hex("#ffd98a"), 0.9);     // glowing lid rim
arc(512, 424, 88, 42, 210, 330, 7, hex("#a8e6da"), 0.55);      // raised brow highlight
// rosy cheeks + tiny open smile of triumph
ell(410, 540, 30, 17, C.pink, 0.75, -8); ell(614, 540, 30, 17, C.pink, 0.75, 8);
arc(512, 532, 42, 30, 20, 160, 9, hex("#ffe9c4"));
ell(512, 554, 22, 13, hex("#7a3b2a"), 0.95);                       // open mouth
ell(512, 560, 14, 6, C.pink, 0.9);
// flour splat across visor corner + face dusting
ell(628, 438, 34, 20, C.flour, 0.85, 24); ell(602, 460, 19, 12, C.flour, 0.75, -14);
ell(646, 468, 11, 17, C.flour, 0.7, 10);
ell(400, 452, 22, 13, C.flour, 0.65, -24);
ell(470, 386, 80, 16, C.flour, 0.55, -5);                          // flour dusting on head
ell(410, 400, 40, 13, C.flour, 0.5, -14); ell(588, 392, 42, 12, C.flour, 0.45, 12);
ell(348, 560, 30, 44, C.flour, 0.55, 8); ell(680, 548, 26, 40, C.flour, 0.5, -8);

// ---------- board + the lopsided loaf (the punchline) ----------
soft(530, 352, 300, 30, hex("#8a5a33"), 0.4, -4);
// hands gripping board underside
circ(322, 336, 34, hex("#cfe8e2"), 1, { hi: hex("#ffffff"), edge: hex("#7fa8a2") });
circ(706, 324, 34, hex("#cfe8e2"), 1, { hi: hex("#ffffff"), edge: hex("#7fa8a2") });
// tilted wooden board
poly([[212, 318], [826, 244], [846, 306], [232, 382]], C.wood, 1, { top: hex("#e0a868"), bot: hex("#8a5527") });
capsule(226, 340, 834, 268, 3.5, C.woodD, 0.55); capsule(238, 362, 840, 290, 3.5, C.woodD, 0.5);
capsule(220, 322, 832, 248, 5, hex("#f0cd96"), 0.85);
ell(330, 330, 46, 10, C.flour, 0.75, -7); ell(640, 292, 60, 11, C.flour, 0.7, -7); // flour on board
// fingers curling over board front edge
for (const fx of [296, 322, 348]) capsule(fx, 344, fx + 4, 316, 11, hex("#e8f4f0"), 1, hex("#ffffff"));
for (const fx of [680, 706, 732]) capsule(fx, 332, fx + 4, 304, 11, hex("#e8f4f0"), 1, hex("#ffffff"));

// loaf shadow on board
soft(540, 300, 260, 26, hex("#6d3f1c"), 0.5, -6);
// main loaf body: big, leaning, uneven
ell(500, 210, 248, 132, C.crust, 1, -7, { hi: C.crustL, edge: C.crustD, hx: -0.4, hy: -0.55 });
ell(336, 232, 112, 92, C.crust, 1, -16, { hi: C.crustL, edge: C.crustD, hx: -0.4, hy: -0.5 }); // left shoulder
ell(452, 128, 150, 62, hex("#f2b45e"), 0.3, -8);                    // baked crown sheen
// sagging droop lobe spilling over the right edge of the board
ell(748, 272, 104, 108, C.crust, 1, 18, { hi: hex("#f2b45e"), edge: hex("#8a4a18"), hx: -0.3, hy: -0.6 });
ell(782, 348, 58, 66, hex("#b96f2a"), 1, 12, { hi: C.crustL, edge: hex("#7e4212"), hx: -0.3, hy: -0.6 }); // drip tip
arc(700, 300, 66, 70, -40, 130, 7, hex("#7e4212"), 0.55);          // crease where it folds
// pale scored slashes opening on top
for (const [sx, sy, sr] of [[380, 168, -30], [492, 140, -20], [600, 150, -10]] as [number, number, number][]) {
  ell(sx, sy, 54, 11, hex("#a86428"), 0.85, sr);                    // toasted score lip
  ell(sx, sy - 3, 48, 8, hex("#eec98f"), 0.98, sr);
  ell(sx, sy - 5, 32, 4.5, hex("#f7dfae"), 0.95, sr);
}
// flour dusting on crust (light, patchy — not icing)
soft(430, 106, 84, 19, C.flour, 0.55, -8); soft(606, 114, 64, 16, C.flour, 0.48, -2);
soft(322, 184, 48, 18, C.flour, 0.5, -20); soft(738, 202, 46, 20, C.flour, 0.45, 16);
soft(516, 218, 72, 20, C.flour, 0.3, -6);
// crust crackle + toasted freckles
for (let i = 0; i < 130; i++) {
  const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 0.92;
  const x = 512 + Math.cos(a) * 252 * rr, y = 218 + Math.sin(a) * 118 * rr - (x - 512) * 0.12;
  circ(x, y, 2 + rnd() * 4, rnd() > 0.5 ? hex("#8a4a18") : hex("#f2c078"), 0.35);
}
// steam curls of fresh-baked pride
for (const [sx, ph] of [[408, 0], [512, 1.4], [618, 2.6]] as [number, number][]) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    pts.push([sx + Math.sin(t * 5.2 + ph) * 20 * (0.4 + t), 96 - t * 74]);
  }
  stroke(pts, 7, hex("#ffffff"), 0.5);
  stroke(pts, 3.5, hex("#ffffff"), 0.65);
}

// ---------- flour chaos: tipped bag, spill, puffs, props ----------
// tipped flour bag (left, on counter)
soft(178, 872, 120, 20, hex("#5d3418"), 0.5);
poly([[104, 852], [150, 742], [252, 730], [268, 852]], hex("#e8d9b8"), 1, { top: hex("#f7ecd2"), bot: hex("#cdb287") });
poly([[150, 742], [252, 730], [246, 766], [156, 778]], hex("#d9c096"));
ell(202, 742, 52, 17, C.flour, 0.98, -6);                          // flour heaped at mouth
heart(186, 812, 20, C.red, 0.85);
capsule(128, 792, 244, 782, 3, hex("#b89a68"), 0.7);
// spill puddle + footprints
ell(292, 874, 78, 16, C.flour, 0.9); ell(378, 888, 44, 11, C.flour, 0.75);
ell(116, 888, 54, 12, C.flour, 0.8);
ell(452, 896, 26, 9, C.flour, 0.65, -8); ell(566, 898, 26, 9, C.flour, 0.65, 8);
// mixing bowl + spoon (right)
soft(856, 874, 108, 19, hex("#5d3418"), 0.5);
poly([[762, 796], [950, 796], [912, 868], [800, 868]], C.teal, 1, { top: C.tealL, bot: C.tealD });
ell(856, 796, 94, 22, hex("#eaf6f2")); ell(856, 794, 80, 17, hex("#f3e2c2")); // dough in bowl
capsule(886, 788, 946, 716, 9, C.woodL, 1, hex("#e8bc84")); ell(952, 706, 17, 24, C.woodL, 1, 32);
capsule(782, 824, 930, 824, 4, hex("#ffffff"), 0.35);
// rolling pin front-left, dusted
capsule(96, 946, 300, 922, 21, hex("#d9a866"), 1, hex("#f0cd96"));
capsule(58, 950, 98, 946, 10, C.woodD); capsule(298, 922, 338, 918, 10, C.woodD);
ell(190, 928, 70, 12, C.flour, 0.75, -5);
// wheat sprigs front-right
for (let i = 0; i < 3; i++) {
  const bx = 806 + i * 44;
  bez([bx, 972], [bx + 8, 920], [bx + 26, 892], [bx + 40, 862], 3.5, hex("#c98f2a"), 0.95);
  for (let g = 0; g < 5; g++) {
    const t = g / 5, gx = bx + 22 + t * 20, gy = 908 - t * 44;
    ell(gx - 9, gy, 7, 15, hex("#e8b84e"), 0.95, -32); ell(gx + 11, gy - 6, 7, 15, hex("#f2c86a"), 0.95, 32);
  }
}
// flour puffs drifting around the hero
const puff = (cx: number, cy: number, r: number, a: number) => {
  soft(cx, cy, r, r * 0.72, C.flour, a);
  circ(cx - r * 0.4, cy + r * 0.1, r * 0.42, C.flour, a * 0.8);
  circ(cx + r * 0.42, cy + r * 0.08, r * 0.38, C.flour, a * 0.8);
};
puff(226, 430, 46, 0.42); puff(806, 478, 42, 0.4); puff(288, 650, 34, 0.36);
puff(738, 660, 36, 0.36); puff(188, 292, 30, 0.4); puff(864, 316, 28, 0.34);
// airborne flour speckles everywhere near centre
for (let i = 0; i < 420; i++) {
  const a = rnd() * Math.PI * 2, rr = Math.pow(rnd(), 0.6) * 430;
  const x = 512 + Math.cos(a) * rr, y = 500 + Math.sin(a) * rr * 0.92;
  circ(x, y, 1 + rnd() * 3.2, C.flour, 0.25 + rnd() * 0.6);
}
// sparkles + tiny hearts of triumph
sparkle(238, 196, 26, hex("#fff0b8")); sparkle(836, 168, 21, hex("#fff0b8"));
sparkle(884, 560, 17, hex("#ffe9c4"), 0.85); sparkle(150, 640, 16, hex("#ffe9c4"), 0.8);
heart(812, 596, 17, C.pink, 0.9); heart(206, 540, 14, C.pink, 0.85); heart(690, 150, 13, C.pink, 0.8);
// warm glow centre-stage
soft(512, 470, 430, 400, hex("#ffdf9e"), 0.16);

// ---------- downsample + PNG encode ----------
const out = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let r = 0, g = 0, b = 0;
  for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
    const i = ((y * S + dy) * W * S + x * S + dx) * 3;
    r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
  }
  const o = (y * W + x) * 3, n = S * S;
  out[o] = Math.max(0, Math.min(255, Math.round(r / n)));
  out[o + 1] = Math.max(0, Math.min(255, Math.round(g / n)));
  out[o + 2] = Math.max(0, Math.min(255, Math.round(b / n)));
}
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
const crc32 = (data: Uint8Array) => {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array): Uint8Array {
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, data.length);
  const td = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
  td.set(data, 4);
  const crc = new Uint8Array(4); new DataView(crc.buffer).setUint32(0, crc32(td));
  const all = new Uint8Array(4 + td.length + 4);
  all.set(len, 0); all.set(td, 4); all.set(crc, 4 + td.length);
  return all;
}
const ihdr = new Uint8Array(13);
const dv = new DataView(ihdr.buffer);
dv.setUint32(0, W); dv.setUint32(4, H);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const raw = new Uint8Array(H * (1 + W * 3));
for (let y = 0; y < H; y++) raw.set(out.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
const pngParts = [
  new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
];
const png = Buffer.concat(pngParts.map(p => Buffer.from(p)));
const dir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "entry.png"), png);
console.log(`entry.png ${W}x${H} ${png.length} bytes`);
