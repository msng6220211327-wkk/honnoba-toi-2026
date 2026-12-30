import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import type { Dialogue } from '../lib/types.ts';

/** Geminiのかわりに、決めた応答を順に返すサーバー。最後の応答はくり返す */
type Reply = { status: number; body: unknown };
let replies: Reply[] = [];
let sent: { model: string; body: any }[] = [];
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  sent.push({ model: req.url!.match(/models\/([^:]+):/)![1], body: JSON.parse(raw) });
  const r = replies.length > 1 ? replies.shift()! : replies[0];
  res.writeHead(r.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(r.body));
});
const ok = (v: unknown, finishReason = 'STOP'): Reply => ({ status: 200, body: { candidates: [{ finishReason, content: { role: 'model', parts: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] } }] } });
const err = (code: number, status: string, message = 'm'): Reply => ({ status: code, body: { error: { code, status, message } } });

let ask: typeof import('../lib/ai.ts').ask;
let tasks: typeof import('../lib/tasks.ts');
const d: Dialogue = { seed: null, turns: [{ question: 'q', options: ['a'], selected: ['a'], note: '' }] };
const v = { ready: false, question: 'どんな場面？', options: ['朝', '夜'], care: false };
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.GEMINI_API_KEY = 'test';
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ({ ask } = await import('../lib/ai.ts'));
  tasks = await import('../lib/tasks.ts');
});
beforeEach(() => { sent = []; });
after(() => server.close());

test('決めた形を伝えて、その形で受け取る', async () => {
  replies = [ok(v)];
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  const c = sent[0].body.generationConfig;
  assert.equal(c.responseMimeType, 'application/json');
  assert.deepEqual(Object.keys(c.responseJsonSchema.properties), ['ready', 'question', 'options', 'care']);
  assert.equal(c.thinkingConfig.thinkingLevel, 'LOW');
});

test('無料枠の上限や混雑では、次のモデルに切り替える', async () => {
  for (const e of [err(429, 'RESOURCE_EXHAUSTED'), err(503, 'UNAVAILABLE'), err(404, 'NOT_FOUND')]) {
    sent = [];
    replies = [e, ok(v)];
    assert.deepEqual(await ask(tasks.nextTask(d)), v);
    assert.deepEqual(sent.map((s) => s.model), ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  }
});

test('すべて上限なら混雑、キーの誤りは設定の問題として伝える', async () => {
  replies = [err(429, 'RESOURCE_EXHAUSTED')];
  await assert.rejects(ask(tasks.nextTask(d)), { code: 'RATE' });
  for (const e of [err(400, 'INVALID_ARGUMENT', 'API key not valid.'), err(403, 'PERMISSION_DENIED')]) {
    replies = [e];
    await assert.rejects(ask(tasks.nextTask(d)), { code: 'CONFIG' });
  }
});

test('途中で切れた返事はやり直し、安全フィルタで止まったら知らせる', async () => {
  replies = [ok('{"ready":', 'MAX_TOKENS'), ok(v)];
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  replies = [ok('', 'SAFETY')];
  await assert.rejects(ask(tasks.nextTask(d)), { code: 'REFUSED' });
  replies = [{ status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } }];
  await assert.rejects(ask(tasks.nextTask(d)), { code: 'REFUSED' });
});
