'use client';
import { useMemo } from 'react';
import { httpApi } from '../lib/http-api.ts';
import { App } from './App.tsx';
import type { ShareEnv } from './Share.tsx';

export function Client({ site }: { site: string }) {
  const env = useMemo<ShareEnv>(
    () => ({
      asset: '/img/',
      ai: 'ChatGPTをつくるOpenAI社のAI',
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
    [site],
  );
  return <App api={httpApi} env={env} />;
}
