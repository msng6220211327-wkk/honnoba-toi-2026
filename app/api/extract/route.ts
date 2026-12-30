import * as z from 'zod';
import { ask } from '@/lib/ai';
import { fail, ndjson, read } from '@/lib/guard';
import { finished } from '@/lib/lines';
import { extractTask } from '@/lib/tasks';

export const maxDuration = 120;
const body = z.object({ lines: z.array(z.string().min(1).max(200)).min(1).max(80) });

/** 候補が1つ書き上がるたびに返す */
export async function POST(req: Request) {
  let lines: string[];
  try {
    ({ lines } = await read(req, body));
  } catch (e) {
    return fail(e);
  }
  return ndjson(async (send) => {
    let n = 0;
    const { candidates } = await ask(extractTask(lines), (text) => {
      const found = finished(text, lines.length);
      if (found.length > n) send({ found });
      n = found.length;
    });
    send({ found: candidates, done: true });
  });
}
