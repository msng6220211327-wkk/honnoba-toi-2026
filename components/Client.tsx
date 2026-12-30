'use client';
import { useMemo } from 'react';
import { httpApi } from '../lib/http-api.ts';
import { App } from './App.tsx';
import type { ShareEnv } from './Share.tsx';

export function Client({ site, paid }: { site: string; paid: boolean }) {
  const env = useMemo<ShareEnv>(
    () => ({
      asset: '/img/',
      ai: 'Google社のGemini',
      aiNote: paid ? '' : '無料枠を使っているため、Googleのサービス改善に使われ、担当者が読む場合があります。',
      siteUrl: site || (typeof location === 'undefined' ? '' : location.origin),
      shelfUrl: 'https://kamiyama.honnoba.jp/search',
      native: typeof navigator !== 'undefined' && !!navigator.share && matchMedia('(pointer: coarse)').matches,
      async save(blob, filename) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      },
    }),
    [site, paid],
  );
  return <App api={httpApi} env={env} />;
}
