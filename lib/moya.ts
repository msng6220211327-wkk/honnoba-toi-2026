/**
 * モヤ。ホンノバの「ホンノコ」をもとにした、輪郭のさだまらない生きもの。
 * shape 0 = もやもや、1 = 本のかたち。深掘りが進むほど chaos が下がる。
 */
export type Palette = { bg: string; ink: string; layers: string[] };
export type Pose = { x: number; y: number; r: number; chaos: number; shape: number; eyes: number };

const INK = '#26221d';
export const palettes = {
  yellow: { bg: '#f5e929', ink: INK, layers: ['#feb145', '#fffdf5', '#e68c87', '#feb145', '#fffdf5', '#e68c87'] },
  coral: { bg: '#e68c87', ink: INK, layers: ['#f9e0df', '#f5e929', '#feb145', '#f9e0df', '#f5e929', '#feb145'] },
  blue: { bg: '#0c69af', ink: '#ffffff', layers: ['#084b7f', '#e68c87', '#f5e929', '#3bb001', '#fffdf5', '#e68c87'] },
  green: { bg: '#3bb001', ink: INK, layers: ['#dfecd8', '#f5e929', '#fffdf5', '#dfecd8', '#f5e929', '#fffdf5'] },
  orange: { bg: '#feb145', ink: INK, layers: ['#f5e929', '#e68c87', '#fffdf5', '#f5e929', '#e68c87', '#fffdf5'] },
  sky: { bg: '#d6eaf6', ink: INK, layers: ['#8fc6ea', '#f5e929', '#e68c87', '#fffdf5', '#8fc6ea', '#f5e929'] },
  cream: { bg: '#fffdf5', ink: INK, layers: ['#dfecd8', '#f5e929', '#feb145', '#e68c87', '#d6eaf6', '#fffdf5'] },
  night: { bg: '#26221d', ink: '#ffffff', layers: ['#0c69af', '#3bb001', '#f5e929', '#feb145', '#e68c87', '#fffdf5'] },
} satisfies Record<string, Palette>;
export type PaletteName = keyof typeof palettes;

const POINTS = 96;
const RATIO = 0.74; // 本の縦横比

function outline(c: CanvasRenderingContext2D, p: Pose, R: number, layer: number, t: number) {
  const f = layer * 0.55;
  c.beginPath();
  for (let i = 0; i <= POINTS; i++) {
    const a = (i / POINTS) * Math.PI * 2;
    const wave =
      0.17 * Math.sin(2 * a + t * 0.45 + f) +
      0.13 * Math.sin(3 * a - t * 0.6 + f * 1.4) +
      0.09 * Math.sin(5 * a + t * 0.8 - f) +
      0.045 * Math.sin(8 * a - t + f * 2);
    const blob = 1 + p.chaos * wave;
    const book = Math.min(RATIO / Math.max(1e-3, Math.abs(Math.cos(a))), 1 / Math.max(1e-3, Math.abs(Math.sin(a))));
    const r = R * (blob * (1 - p.shape) + book * p.shape);
    const x = r * Math.cos(a);
    const y = r * Math.sin(a);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.closePath();
}

export function drawMoya(
  c: CanvasRenderingContext2D,
  p: Pose,
  pal: Palette,
  w: number,
  h: number,
  t: number,
  look: { x: number; y: number; blink: number } = { x: 0, y: 0, blink: 1 },
) {
  const R = p.r * Math.min(w, h * 0.8);
  if (R < 1) return;
  c.save();
  c.translate(p.x * w, p.y * h);
  c.lineJoin = 'round';
  const n = pal.layers.length;
  for (let i = 0; i < n; i++) {
    outline(c, p, R * (1 - i / (n + 0.6)), i, t);
    c.fillStyle = pal.layers[i];
    c.fill();
  }
  if (p.eyes > 0.02) {
    const s = R * 0.036 * p.eyes;
    const gap = R * 0.075;
    c.fillStyle = INK;
    for (const side of [-1, 1]) {
      c.beginPath();
      c.ellipse(side * gap + look.x * R * 0.035, look.y * R * 0.035 + side * R * 0.004, s * 0.85, Math.max(0.6, s * look.blink), 0, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.restore();
}
