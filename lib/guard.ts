import * as z from 'zod';
import { AppError } from './types.ts';
import type { ErrorCode } from './types.ts';

const short = (n: number) => z.string().max(n);
export const dialogueInput = z.object({
  seed: z.object({ question: short(200), basis: short(400) }).nullable(),
  turns: z
    .array(z.object({ question: short(200), options: z.array(short(120)).max(14), selected: z.array(short(120)).max(14), note: short(1000) }))
    .max(8),
});

const STATUS: Record<ErrorCode, number> = {
  RATE: 429, INPUT: 400, CONFIG: 503, AI: 502, REFUSED: 422, BOOK_SOURCE: 502, BOOK_NONE: 404, NETWORK: 502,
};

const detailOf = (e: unknown) => (e instanceof AppError ? e.detail : 'server');

export const codeOf = (e: unknown): ErrorCode => {
  if (e instanceof AppError) return e.code;
  console.error('[api] 想定外のエラー', (e as Error)?.name);
  return 'AI';
};
export const fail = (e: unknown) => {
  const error = codeOf(e);
  return Response.json({ error, detail: detailOf(e) }, { status: STATUS[error], headers: { 'cache-control': 'no-store' } });
};

/* 1つのIPから10分間に受け付ける回数。サーバーのメモリ内だけで数える簡易版 */
const WINDOW = 10 * 60_000;
const LIMIT = Number(process.env.RATE_LIMIT_PER_10MIN) || 60;
const seen = new Map<string, { n: number; until: number }>();

function limit(req: Request) {
  const now = Date.now();
  if (seen.size > 5000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
  const ip = req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  const s = seen.get(ip);
  if (!s || s.until < now) seen.set(ip, { n: 1, until: now + WINDOW });
  else if (++s.n > LIMIT) throw new AppError('RATE');
}

/** 同じサイトからの、大きすぎない、正しい形のリクエストだけを通す */
export async function read<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && URL.canParse(origin) && new URL(origin).host !== host) throw new AppError('INPUT');
  limit(req);
  const raw = await req.text();
  if (raw.length > 40_000) throw new AppError('INPUT');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AppError('INPUT');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new AppError('INPUT');
  return parsed.data;
}

export const handle =
  <S extends z.ZodType>(schema: S, run: (body: z.infer<S>) => Promise<unknown>) =>
  async (req: Request) => {
    try {
      return Response.json(await run(await read(req, schema)), { headers: { 'cache-control': 'no-store' } });
    } catch (e) {
      return fail(e);
    }
  };

/** 結果を1行ずつ(NDJSON)返す。失敗したら最後の行で伝える */
export function ndjson(job: (send: (v: unknown) => void) => Promise<void>) {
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
      await job(send).catch((e) => send({ error: codeOf(e), detail: detailOf(e) }));
      try {
        c.close();
      } catch {
        /* すでに閉じている */
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}
