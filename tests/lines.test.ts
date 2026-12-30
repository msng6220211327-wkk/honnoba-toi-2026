import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finished, rank, toLines } from '../lib/lines.ts';

test('文章を文に分け、記号や見出しを落とす', () => {
  assert.deepEqual(toLines('## 今年くり返し出てきたこと\n- **効率化**の相談を、何度もしていました。でも、ずっと疲れていました。\n1. 料理の話もよくしていました\nはい。'), [
    '効率化の相談を、何度もしていました。', 'でも、ずっと疲れていました。', '料理の話もよくしていました',
  ]);
});

test('長い文章でも70文までにし、手がかりのある文は残して順番を保つ', () => {
  const filler = Array.from({ length: 200 }, (_, i) => `これは${i}番目のふつうの説明の文です。`);
  const lines = toLines([...filler, '同じことに何度もモヤモヤしていました。', '最後のふつうの説明の文です。'].join('\n'));
  assert.equal(lines.length, 70);
  assert.ok(lines.includes('同じことに何度もモヤモヤしていました。'));
  assert.equal(rank(lines)[0], '同じことに何度もモヤモヤしていました。');
  assert.equal(lines[0], filler[0]);
});

test('書きかけのJSONから、書き終わった候補だけを取り出す', () => {
  const a = '{"candidates":[{"text":"忙しかったこと","lines":[2]},{"text":"途中';
  assert.deepEqual(finished(a, 5), [{ text: '忙しかったこと', lines: [2] }]);
  assert.deepEqual(finished('{"candidates":[{"text":"x","lines":[0,9,3]}]}', 5), [{ text: 'x', lines: [3] }]);
  assert.deepEqual(finished('{"candi', 5), []);
});
