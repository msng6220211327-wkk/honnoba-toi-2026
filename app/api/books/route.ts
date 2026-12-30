import * as z from 'zod';
import { verifyBooks } from '@/lib/books';
import { ask } from '@/lib/claude';
import { codeOf, dialogueInput, fail, read } from '@/lib/guard';
import { recommend } from '@/lib/recommend';

export const maxDuration = 300;
const body = z.object({
  dialogue: dialogueInput,
  exclude: z.array(z.string().max(200)).max(40),
});

/** 進み具合を1行ずつ(NDJSON)返す */
export async function POST(req: Request) {
  let input: z.infer<typeof body>;
  try {
    input = await read(req, body);
  } catch (e) {
    return fail(e);
  }
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      const send = (v: unknown) => {
        try {
          c.enqueue(enc.encode(`${JSON.stringify(v)}\n`));
        } catch {
          /* 利用者がページを閉じた */
        }
      };
      try {
        const books = await recommend(input, ask, verifyBooks, (progress) => send({ progress }));
        send({ books });
      } catch (e) {
        send({ error: codeOf(e) });
      }
      try {
        c.close();
      } catch {
        /* すでに閉じている */
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}
