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

  for (let round = 0; round < 2 && pool.size < 4; round++) {
    if (round > 0 && pool.size >= 3) break;
    onProgress({ stage: 'search', found });
    const { books: wanted }: z.infer<typeof bookCandidates> = await ask(
      bookCandidatesTask(input, tried.filter((x) => !/^\d{13}$/.test(x))),
    );
    tried.push(...wanted.map((w) => w.title));
    onProgress({ stage: 'verify', found });
    const { books, down, why } = await verify(wanted.slice(0, 12), excludeIsbn, () => onProgress({ stage: 'verify', found: ++found }));
    onProgress({ stage: 'verify', found, note: why });
    if (down && !pool.size) throw new AppError('BOOK_SOURCE', why);
    books.forEach((b) => pool.set(b.id, b));
  }
  if (!pool.size) throw new AppError('BOOK_NONE');

  onProgress({ stage: 'choose', found: pool.size });
  const list = [...pool.values()];
  let picks: z.infer<typeof bookPicks>['picks'];
  try {
    ({ picks } = await ask(bookPicksTask(input, list)));
  } catch (e) {
    // 実在を確かめた本はもうあるので、紹介文だけのために止めない
    if (!(e instanceof AppError) || !['AI', 'RATE'].includes(e.code)) throw e;
    return plain(list);
  }
  const chosen = new Map<string, Book>();
  for (const p of picks) {
    // AIには短い番号で答えてもらう。ISBNを書き写させると、1桁の違いで本が見つからなくなる
    const b = list[Number(p.id) - 1];
    if (b) chosen.set(b.id, { ...b, ...p, id: b.id });
  }
  return chosen.size ? [...chosen.values()].slice(0, 3) : plain(list);
}

/** AIが紹介文を書けなかったとき。データベースの紹介文だけを使い、足りないところは空のままにする */
const plain = (list: VerifiedBook[]): Book[] =>
  [...list]
    .sort((a, b) => Number(!!b.description) - Number(!!a.description))
    // 種類がちがう本を前に出す
    .map((b, i, all) => ({ b, again: all.findIndex((x) => x.kind === b.kind) !== i }))
    .sort((x, y) => Number(x.again) - Number(y.again))
    .map((x) => x.b)
    .slice(0, 3)
    .map((b) => ({
      ...b,
      hook: 'この人は、\nどう考えたんだろう',
      overview: b.description.length > 160 ? `${b.description.slice(0, 160)}…` : b.description,
      reason: 'あなたの話をもとに、AIが候補に挙げた本です。いま混み合っていて、くわしい紹介文を用意できませんでした。',
      view: '',
      deepens: '',
      level: '',
      readingTip: '',
    }));
