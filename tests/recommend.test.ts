import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recommend } from '../lib/recommend.ts';
import { AppError } from '../lib/types.ts';
import type { VerifiedBook } from '../lib/types.ts';

const book = (n: number): VerifiedBook => ({ id: `978000000000${n}`, title: `本${n}`, author: 'a', publisher: '', year: '', isbn: `978000000000${n}`, description: n > 2 ? `紹介${n}` : '', covers: [], angle: '', kind: '', scene: '', sources: [] });
const input = { dialogue: { seed: null, turns: [] }, exclude: [] };
const verify = async () => ({ books: [1, 2, 3, 4, 5].map(book), down: false });
const run = (picks: () => unknown) => {
  let n = 0;
  return recommend(input, (async () => (n++ ? picks() : { books: [] })) as never, verify, () => {});
};

test('AIが答えた番号の本を選び、IDはISBNに戻す', async () => {
  const r = await run(() => ({ picks: ['5', '1', '9'].map((id) => ({ id, hook: 'h' })) }));
  assert.deepEqual(r.map((b) => b.id), [book(5).id, book(1).id]);
});

test('紹介文を書けなくても、確かめた本を3冊返す', async () => {
  const r = await run(() => { throw new AppError('RATE'); });
  assert.deepEqual(r.map((b) => b.title), ['本3', '本4', '本5']);
  assert.equal(r[0].overview, '紹介3');
  await assert.rejects(run(() => { throw new AppError('CONFIG'); }), { code: 'CONFIG' });
});
