'use client';
import { useEffect, useRef } from 'react';
import { drawMoya, palettes } from '../lib/moya.ts';
import type { PaletteName, Pose } from '../lib/moya.ts';

export type Scene = Pose & { palette: PaletteName };

const KEYS = ['x', 'y', 'r', 'chaos', 'shape', 'eyes'] as const;
const WIPE = 900;

/** 全画面の背景。場面が変わると、最後に触れた場所から次の色が広がる */
export function Stage({ scene }: { scene: Scene }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(scene);
  const wipe = useRef({ from: scene.palette as PaletteName, to: scene.palette as PaletteName, at: -WIPE, x: 0.5, y: 1 });
  const pointer = useRef({ x: 0.5, y: 1, t: 0 });
  const still = useRef<() => void>(() => {});

  useEffect(() => {
    if (scene.palette !== wipe.current.to) {
      const p = pointer.current;
      const fresh = performance.now() - p.t < 6000;
      wipe.current = { from: wipe.current.to, to: scene.palette, at: performance.now(), x: fresh ? p.x : 0.5, y: fresh ? p.y : 1 };
    }
    target.current = scene;
    still.current();
  }, [scene]);

  useEffect(() => {
    const cv = ref.current!;
    const c = cv.getContext('2d')!;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const now: Pose = { ...target.current };
    const vel: Record<string, number> = {};
    let w = 0;
    let h = 0;
    let raf = 0;
    let last = performance.now();
    const look = { x: 0, y: 0 };

    const size = () => {
      const d = Math.min(devicePixelRatio || 1, 2);
      w = cv.clientWidth;
      h = cv.clientHeight;
      cv.width = Math.round(w * d);
      cv.height = Math.round(h * d);
      c.setTransform(d, 0, 0, d, 0, 0);
      if (mq.matches) paint(performance.now());
    };
    const layer = (name: PaletteName, t: number, blink: number) => {
      const pal = palettes[name];
      c.fillStyle = pal.bg;
      c.fillRect(0, 0, w, h);
      drawMoya(c, now, pal, w, h, t, { ...look, blink });
    };
    const paint = (ms: number) => {
      const k = mq.matches ? 1 : Math.max(0, Math.min(1, (ms - wipe.current.at) / WIPE));
      const t = mq.matches ? 2 : ms / 1000;
      const b = t % 4.3;
      const blink = b < 0.16 ? Math.abs(b - 0.08) / 0.08 : 1;
      if (k >= 1) return layer(wipe.current.to, t, blink);
      const { x, y, from, to } = wipe.current;
      layer(from, t, blink);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      c.save();
      c.beginPath();
      c.arc(x * w, y * h, e * Math.hypot(Math.max(x, 1 - x) * w, Math.max(y, 1 - y) * h), 0, Math.PI * 2);
      c.clip();
      layer(to, t, blink);
      c.restore();
    };
    const frame = (ms: number) => {
      const dt = Math.min(0.033, (ms - last) / 1000);
      last = ms;
      for (const key of KEYS) {
        // 少しだけ行き過ぎて戻る、ばねの動き
        vel[key] = ((vel[key] ?? 0) + (target.current[key] - now[key]) * 46 * dt) * Math.exp(-8.5 * dt);
        now[key] += vel[key] * dt * 1.6;
      }
      const p = pointer.current;
      const recent = ms - p.t < 2500;
      look.x += ((recent ? Math.max(-1, Math.min(1, (p.x - now.x) * 2)) : Math.sin(ms / 1700) * 0.5) - look.x) * 0.06;
      look.y += ((recent ? Math.max(-1, Math.min(1, (p.y - now.y) * 2)) : 0) - look.y) * 0.06;
      raf = requestAnimationFrame(frame);
      paint(ms);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      if (!mq.matches) raf = requestAnimationFrame(frame);
      else still.current();
    };
    still.current = () => {
      if (!mq.matches) return;
      Object.assign(now, target.current);
      paint(performance.now());
    };
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX / w, y: e.clientY / h, t: performance.now() };
    };
    const ro = new ResizeObserver(size);
    ro.observe(cv);
    size();
    run();
    mq.addEventListener('change', run);
    addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerdown', move, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mq.removeEventListener('change', run);
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', move);
    };
  }, []);

  return <canvas ref={ref} className="stage" aria-hidden="true" />;
}
