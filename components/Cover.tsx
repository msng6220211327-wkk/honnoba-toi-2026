import { useState } from 'react';
import type { Book } from '../lib/types.ts';

const COVERS = ['#0c69af', '#b9504a', '#1f6400'];

export function Cover({ b, i, small }: { b: Book; i: number; small?: boolean }) {
  const [k, setK] = useState(0);
  const src = b.covers?.[k];
  return src ? (
    <img key={src} className={small ? 'mini' : 'cover'} src={src} alt={small ? '' : `『${b.title}』の表紙`} referrerPolicy="no-referrer" onError={() => setK(k + 1)} />
  ) : small ? null : (
    <div className="cover drawn" style={{ background: COVERS[i % 3] }} aria-hidden="true">
      <strong>{b.title}</strong>
      <span>{b.author}</span>
    </div>
  );
}
