import { AppError } from './types.ts';
import type { Api, Book, BooksProgress, ErrorCode, Found } from './types.ts';

async function post(path: string, body: unknown) {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new AppError('NETWORK');
  }
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { error?: ErrorCode; detail?: string } | null;
    throw new AppError(e?.error ?? 'AI', e?.detail || `http ${r.status}`);
  }
  return r;
}

/** 1行ずつ届く結果を読む。each が値を返したら終わる */
async function stream<T>(path: string, body: unknown, each: (m: any) => T | undefined): Promise<T> {
  const r = await post(path, body);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new AppError('NETWORK');
    });
    buf += value ?? '';
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      const m = JSON.parse(line) as { error?: ErrorCode; detail?: string };
      if (m.error) throw new AppError(m.error, m.detail);
      const v = each(m);
      if (v !== undefined) return v;
    }
    if (done) throw new AppError('NETWORK');
  }
}

export const httpApi: Api = {
  async extract(lines, onFound) {
    await stream('extract', { lines }, (m: { found: Found; done?: boolean }) => {
      onFound(m.found);
      return m.done;
    });
  },
  next: async (dialogue) => (await post('next', { dialogue })).json(),
  echo: async (dialogue, previous, feedback) => (await post('echo', { dialogue, previous, feedback })).json(),
  books: (input, onProgress) =>
    stream('books', input, (m: { progress?: BooksProgress; books?: Book[] }) => {
      if (m.progress) onProgress(m.progress);
      return m.books;
    }),
};
