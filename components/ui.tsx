'use client';
import { useEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { phrases } from '../lib/phrase.ts';

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  check: 'M5 12.5l4.500 4.500L19 7.500',
  redo: 'M4 12a8 8 0 1 0 2.600-5.900M4 4v5h5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  pen: 'M4 20l1-4L16 5l3 3L8 19zM13.500 7.500l3 3',
  book: 'M12 6c-2-1.700-5-2-9-2v14c4 0 7 .3 9 2 2-1.700 5-2 9-2V4c-4 0-7 .3-9 2zM12 6v14',
  close: 'M6 6l12 12M18 6L6 18',
  save: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  share: 'M12 15V4M8 7.500L12 3.500l4 4M6 11H5v9h14v-9h-1',
  out: 'M9 5h10v10M19 5L6 18',
};

export const Icon = ({ name, size = 22 }: { name: keyof typeof PATHS; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);

/** 文節ごとに、下からせり上がる大きな文字 */
export function Kinetic({ text, from = 0 }: { text: string; from?: number }) {
  const parts = useMemo(() => text.split('\n').map(phrases), [text]);
  let i = from;
  return (
    <>
      {parts.map((line, l) => (
        <span className="kin-line" key={l}>
          {line.map((p, k) => (
            <span className="kin" key={k}>
              <span style={{ '--i': i++ } as CSSProperties}>{p}</span>
            </span>
          ))}
        </span>
      ))}
    </>
  );
}

/** 文字数に応じて大きさを変える見出し。場面が変わると読み上げの起点になる */
export function Title({ text, big = false, focus = true, children }: { text: string; big?: boolean; focus?: boolean; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true });
  }, [focus, text]);
  const n = text.replace(/\n/g, '').length;
  // いちばん長い文節が1行に収まる大きさまでにする
  const widest = Math.max(...text.split('\n').flatMap(phrases).map((p) => p.length), 6);
  return (
    <h1 ref={ref} tabIndex={-1} className={`title ${big ? 'big' : ''}`} style={{ '--n': Math.max(big ? 14 : 12, Math.min(n, 44)), '--w': widest } as CSSProperties}>
      <Kinetic text={text} />
      {children}
    </h1>
  );
}

export const Rise = ({ i = 0, className = '', children }: { i?: number; className?: string; children: ReactNode }) => (
  <div className={`rise ${className}`} style={{ '--i': i } as CSSProperties}>
    {children}
  </div>
);

export function Choice({ on, onClick, children, i = 0 }: { on: boolean; onClick: () => void; children: ReactNode; i?: number }) {
  return (
    <button type="button" className="choice rise" aria-pressed={on} onClick={onClick} style={{ '--i': i } as CSSProperties}>
      <span className="tick">{on && <Icon name="check" size={17} />}</span>
      <span>{children}</span>
    </button>
  );
}
