import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Dialogue } from '../lib/types.ts';

/** OpenAIのかわりに、決めた応答を返すサーバー */
let reply: { status: number; body: unknown } = { status: 200, body: {} };
let sent: Record<string, any> = {};
let calls = 0;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  sent = JSON.parse(raw);
  calls++;
  res.writeHead(reply.status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
  res.end(JSON.stringify(reply.body));
});
const message = (content: unknown[], status = 'completed', reason?: string) => ({
  status: 200,
  body: { id: 'r', object: 'response', status, incomplete_details: reason ? { reason } : null, output: [{ type: 'reasoning', id: 'x', summary: [] }, { type: 'message', id: 'm', role: 'assistant', status, content }] },
});
const text = (v: unknown) => [{ type: 'output_text', annotations: [], text: typeof v === 'string' ? v : JSON.stringify(v) }];

let ask: typeof import('../lib/ai.ts').ask;
let tasks: typeof import('../lib/tasks.ts');
const d: Dialogue = { seed: null, turns: [{ question: 'q', options: ['a'], selected: ['a'], note: '' }] };
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.OPENAI_API_KEY = 'test';
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  ({ ask } = await import('../lib/ai.ts'));
  tasks = await import('../lib/tasks.ts');
});
after(() => server.close());

test('決めた形で受け取り、OpenAIに応答を保存させない', async () => {
  const v = { ready: false, question: 'どんな場面？', options: ['朝', '夜'], care: false };
  reply = message(text(v));
  assert.deepEqual(await ask(tasks.nextTask(d)), v);
  assert.equal(sent.store, false);
  assert.equal(sent.text.format.type, 'json_schema');
  assert.equal(sent.text.format.strict, true);
});

test('すべての指示の形が、OpenAIの厳密な形式の条件を満たす', async () => {
  const strict = (s: any, at: string): void => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false, at);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), at);
      for (const [k, p] of Object.entries(s.properties)) strict(p, `${at}.${k}`);
    }
    if (s.items) strict(s.items, `${at}[]`);
  };
  reply = message([{ type: 'refusal', refusal: 'x' }]);
  const input = { dialogue: d, exclude: [] };
  for (const t of [tasks.extractTask('t'), tasks.nextTask(d), tasks.echoTask(d), tasks.bookCandidatesTask(input, []), tasks.bookPicksTask(input, [])]) {
    await assert.rejects(ask(t as never), { code: 'REFUSED' });
    strict(sent.text.format.schema, 'root');
  }
});

test('途中で切れたら1回だけやり直し、だめならエラーにする', async () => {
  reply = message(text('{"ready":'), 'incomplete', 'max_output_tokens');
  calls = 0;
  await assert.rejects(ask(tasks.nextTask(d)), { code: 'AI' });
  assert.equal(calls, 2);
});

test('残高不足とキーの誤りは設定の問題、混雑は混雑として伝える', async () => {
  const err = (status: number, code: string) => ({ status, body: { error: { message: 'm', type: 't', code } } });
  for (const [r, code] of [[err(429, 'insufficient_quota'), 'CONFIG'], [err(401, 'invalid_api_key'), 'CONFIG'], [err(404, 'model_not_found'), 'CONFIG'], [err(429, 'rate_limit_exceeded'), 'RATE'], [err(500, 'server_error'), 'AI']] as const) {
    reply = r;
    await assert.rejects(ask(tasks.nextTask(d)), { code });
  }
});
