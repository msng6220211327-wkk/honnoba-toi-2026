import * as z from 'zod';
import { verifyBooks } from '@/lib/books';
import { ask } from '@/lib/ai';
import { dialogueInput, fail, ndjson, read } from '@/lib/guard';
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
  return ndjson(async (send) => {
    const books = await recommend(input, ask, verifyBooks, (progress) => send({ progress }));
    send({ books });
  });
}
