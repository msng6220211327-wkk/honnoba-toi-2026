import { bookCandidatesTask, bookPicksTask } from './tasks.ts';
import type { bookCandidates, bookPicks, Task } from './tasks.ts';
import { AppError } from './types.ts';
import type { Book, BooksInput, BooksProgress, VerifiedBook } from './types.ts';
import type { verifyBooks } from './books.ts';
import type * as z from 'zod';

type Ask = <S extends z.ZodType>(task: Task<S>) => Promise<z.infer<S>>;

/**
 * AIが候補を出す → データベースで実在を確かめる → 確かめられた本の中からAIが3冊を選ぶ。
 * 書名・著者・ISBN・リンクはデータベースの値だけを使う。
 */
export async function recommend(
  input: BooksInput,
  ask: Ask,
  verify: typeof verifyBooks,
  onProgress: (p: BooksProgress) => void,
): Promise<Book[]> {
  const pool = new Map<string, VerifiedBook>();
  const tried = [...input.exclude];
  const excludeIsbn = input.exclude.filter((x) => /^\d{13}$/.test(x));
  let found = 0;

  for (let round = 0; round < 2 && pool.size < 5; round++) {
    if (round > 0 && pool.size >= 3) break;
    onProgress({ stage: 'search', found });
    const { books: wanted }: z.infer<typeof bookCandidates> = await ask(
      bookCandidatesTask(input, tried.filter((x) => !/^\d{13}$/.test(x))),
    );
    tried.push(...wanted.map((w) => w.title));
    onProgress({ stage: 'verify', found });
    const { books, down } = await verify(wanted.slice(0, 12), excludeIsbn, () => onProgress({ stage: 'verify', found: ++found }));
    if (down && !pool.size) throw new AppError('BOOK_SOURCE');
    books.forEach((b) => pool.set(b.id, b));
  }
  if (!pool.size) throw new AppError('BOOK_NONE');

  onProgress({ stage: 'choose', found: pool.size });
  const { picks }: z.infer<typeof bookPicks> = await ask(bookPicksTask(input, [...pool.values()]));
  const chosen = new Map<string, Book>();
  for (const p of picks) {
    const b = pool.get(p.id);
    if (b) chosen.set(b.id, { ...b, ...p });
  }
  if (!chosen.size) throw new AppError('AI');
  return [...chosen.values()].slice(0, 3);
}
