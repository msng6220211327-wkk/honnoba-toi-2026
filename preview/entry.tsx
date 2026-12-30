/**
 * Claude上で動くプレビュー版の入口。画面と指示文は本番と同じものを使う。
 * 違いは2つ: AIは閲覧者自身のClaudeで動く。本の実在確認は書籍データベースの代わりにWeb検索で行う。
 */
import { createRoot } from 'react-dom/client';
import * as z from 'zod';
import { App } from '../components/App.tsx';
import type { ShareEnv } from '../components/Share.tsx';
import { finished } from '../lib/lines.ts';
import { sameTitle, toIsbn13 } from '../lib/match.ts';
import { recommend } from '../lib/recommend.ts';
import * as tasks from '../lib/tasks.ts';
import type { Task } from '../lib/tasks.ts';
import { AppError } from '../lib/types.ts';
import type { Api, VerifiedBook } from '../lib/types.ts';

type Sample = {
  (input: string, opts?: { onText?: (e: { text: string }) => void }): Promise<{ text: string }>;
  json(input: string, opts?: { webSearch?: boolean }): Promise<unknown>;
  limits(): Promise<{ webSearch?: boolean }>;
};
type Downloads = { save(f: { filename: string; data: Blob }): Promise<unknown> };
declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}

const use = async <T,>(name: string) => ((await window.claude?.use(name).catch(() => null)) ?? null) as T | null;
const sampling = use<Sample>('sample');

const streamed = async (sample: Sample, prompt: string, onText: (text: string) => void): Promise<unknown> => {
  const { text } = await sample(prompt, { onText: (e) => onText(e.text) });
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
};

async function call<S extends z.ZodType>(prompt: string, schema: S, webSearch = false, onText?: (text: string) => void): Promise<z.infer<S>> {
  const sample = await sampling;
  if (!sample) throw new AppError('CONFIG');
  const text = `${prompt}\n\n次のJSON Schemaに合うJSONだけを返してください。\n${JSON.stringify(z.toJSONSchema(schema))}`;
  for (let i = 0; i < 2; i++) {
    try {
      const r = schema.safeParse(onText ? await streamed(sample, text, onText) : await sample.json(text, webSearch ? { webSearch: true } : undefined));
      if (r.success) return r.data;
    } catch (e) {
      const code = (e as { code?: string })?.code ?? '';
      if (code === 'rate_limited') throw new AppError('RATE');
      if (code === 'not_granted') throw new AppError('CONFIG');
      if (i) throw new AppError('AI');
    }
  }
  throw new AppError('AI');
}

const ask = <S extends z.ZodType>(t: Task<S>) => call(`${t.system}\n\n${t.user}`, t.schema);

const checked = z.object({
  books: z.array(
    z.object({
      title: z.string(),
      author: z.string(),
      publisher: z.string(),
      year: z.string(),
      isbn: z.string().describe('ページに書かれていたISBN-13。書かれていなければ空文字'),
      about: z.string().describe('ページの紹介文の要点。120字以内'),
      url: z.string().describe('確認したページのURL(https)。出版社、国立国会図書館、書店、図書館など'),
    }),
  ),
});

const api: Api = {
  async extract(lines, onFound) {
    const t = tasks.extractTask(lines);
    const r = await call(`${t.system}\n\n${t.user}`, t.schema, false, (text) => {
      const found = finished(text, lines.length);
      if (found.length) onFound(found);
    });
    onFound(r.candidates);
  },
  next: (d) => ask(tasks.nextTask(d)),
  echo: (d, p, f) => ask(tasks.echoTask(d, p, f)),
  books: (input, onProgress) =>
    recommend(
      input,
      ask,
      async (wanted, exclude, onFound) => {
        const sample = await sampling;
        if (!(await sample?.limits().catch(() => null))?.webSearch) return { books: [], down: true };
        // 検索に送るのは書名と著者名だけ。対話の内容は含めない
        const { books } = await call(
          `次の日本語の本が実在するか、Web検索で確かめてください。書名と著者がともに一致するページを実際に見つけた本だけを返します。見つからない本は入れず、記憶で補わないでください。最大6冊見つかれば十分です。\n${JSON.stringify(wanted.map(({ title, author }) => ({ title, author })))}`,
          checked,
          true,
        );
        const out: VerifiedBook[] = [];
        for (const b of books) {
          const w = wanted.find((x) => sameTitle(x.title, b.title));
          const isbn = toIsbn13(b.isbn);
          if (!w || !b.url.startsWith('https://') || !isbn || exclude.includes(isbn) || out.some((o) => o.isbn === isbn)) continue;
          out.push({
            id: isbn, isbn, title: b.title, author: b.author, publisher: b.publisher, year: b.year.match(/\d{4}/)?.[0] ?? '', description: b.about, covers: [], angle: w.angle,
            sources: [
              { label: `確認したページ(${new URL(b.url).hostname.replace(/^www\./, '')})`, url: b.url },
              { label: '近くの図書館で探す(カーリル)', url: `https://calil.jp/book/${isbn}` },
            ],
          });
          onFound();
        }
        return { books: out, down: false };
      },
      onProgress,
    ),
};

const env: ShareEnv = {
  ai: 'Anthropic社のClaude',
  aiNote: '',
  asset: './img/',
  siteUrl: 'https://www.honnoba.jp/',
  shelfUrl: 'https://kamiyama.honnoba.jp/search',
  native: false,
  async save(blob, filename) {
    const d = await use<Downloads>('downloads');
    if (!d) throw new Error('unavailable');
    await d.save({ filename, data: blob });
  },
};

createRoot(document.getElementById('root')!).render(<App api={api} env={env} />);
