import { AppError } from './types.ts';
import type { Api, Book, BooksProgress, ErrorCode } from './types.ts';

async function post(path: string, body: unknown) {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new AppError('NETWORK');
  }
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { error?: ErrorCode } | null;
    throw new AppError(e?.error ?? 'AI');
  }
  return r;
}

export const httpApi: Api = {
  extract: async (text) => (await post('extract', { text })).json(),
  next: async (dialogue) => (await post('next', { dialogue })).json(),
  echo: async (dialogue, previous, feedback) => (await post('echo', { dialogue, previous, feedback })).json(),
  async books(input, onProgress) {
    const r = await post('books', input);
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
        const m = JSON.parse(line) as { progress?: BooksProgress; books?: Book[]; error?: ErrorCode };
        if (m.error) throw new AppError(m.error);
        if (m.progress) onProgress(m.progress);
        if (m.books) return m.books;
      }
      if (done) throw new AppError('NETWORK');
    }
  },
};
