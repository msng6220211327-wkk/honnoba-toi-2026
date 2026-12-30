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
  if (r.status === 1) return; // 返事をしないまま固まる
  if (!r.status) return void req.socket.destroy();
  if (req.url!.includes('alt=sse') && r.status === 200) {
    // 1文字ずつではなく、3つに割って流す
    const c = (r.body as any).candidates[0];
    const t: string = c.content.parts[0].text;
    const cut = Math.ceil(t.length / 3);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (let i = 0; i < 3; i++) res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: t.slice(i * cut, (i + 1) * cut) }] }, ...(i === 2 ? { finishReason: c.finishReason } : {}) }] })}\n\n`);
    return res.end();
  }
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
  process.env.GEMINI_WAIT_MS = '10';
  process.env.GEMINI_HEDGE_MS = '150';
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ({ ask } = await import('../lib/ai.ts'));
  tasks = await import('../lib/tasks.ts');
});
beforeEach(() => { sent = []; });
after(() => { server.closeAllConnections(); server.close(); });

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

test('書きかけの文をそのつど渡し、最後に全体を確かめる', async () => {
  const all = { candidates: [{ text: 'a', lines: [1] }, { text: 'b', lines: [2] }] };
  replies = [ok(all)];
  const seen: string[] = [];
  assert.deepEqual(await ask(tasks.extractTask(['一つめの文です', '二つめの文です']), (t) => seen.push(t)), all);
  assert.equal(seen.length, 3);
  assert.ok(seen[0].length < seen[1].length && seen[2] === JSON.stringify(all));
});

test('考える深さの指定を受けつけないモデルでは、指定なしでやり直す', async () => {
  replies = [err(400, 'INVALID_ARGUMENT', 'Thinking level is not supported'), ok(v)];
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  assert.equal(sent[1].body.generationConfig.thinkingConfig, undefined);
  assert.equal(sent[1].model, 'gemini-3.8-flash');
});

test('通信が途中で切れたら、次のモデルで試す', async () => {
  replies = [{ status: 0, body: null }, ok(v)];
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  assert.equal(sent.at(-1)!.model, 'gemini-3.5-flash-lite');
});

test('全モデルが混雑していても、もう一巡して返事をもらう', async () => {
  const busy = err(503, 'UNAVAILABLE');
  replies = [busy, busy, busy, ok(v)];
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  assert.equal(sent.length, 4);
  sent = [];
  replies = [busy];
  await assert.rejects(ask(tasks.nextTask(d)), { code: 'RATE', detail: 'status 503' });
  assert.equal(sent.length, 6);
});

test('固まったモデルを待たずに、次のモデルの返事を使う', async () => {
  replies = [{ status: 1, body: null }, ok(v)];
  const t = Date.now();
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  assert.ok(Date.now() - t < 2000);
  assert.deepEqual(sent.map((s) => s.model), ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
});
