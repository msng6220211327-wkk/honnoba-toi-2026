import type { z } from 'zod';
import type { bookPicks, echo, extraction, nextStep } from './tasks.ts';

/** 1問ぶんの問いかけと、それに対する本人の回答 */
export type Turn = {
  question: string;
  options: string[];
  selected: string[];
  note: string;
};

/** 本人が「これを深掘りしたい」と確認したことだけを持つ。貼り付け原文は含めない */
export type Seed = { question: string; basis: string } | null;

export type Dialogue = { seed: Seed; turns: Turn[] };

/** basis は貼り付けた文章からの抜き書き。done になるまで候補が増えていく */
export type Candidate = { question: string; basis: string };
/** plain は、AIを使えず文章からそのまま抜き出したときの原因の記号 */
export type Extraction = { candidates: Candidate[]; done: boolean; plain?: string };
export type Found = z.infer<typeof extraction>['candidates'];
export type NextStep = z.infer<typeof nextStep>;
export type Echoed = z.infer<typeof echo>;
export type Beat = Echoed['beats'][number];
export type BookNote = z.infer<typeof bookPicks>['picks'][number];

export type Source = { label: string; url: string };

/** 書誌情報は、必ず外部の書籍データベース由来の値を入れる(AIの出力は使わない) */
export type VerifiedBook = {
  id: string;
  title: string;
  author: string;
  publisher: string;
  year: string;
  isbn: string;
  description: string;
  /** 表紙画像のURL。先頭から順に試し、どれも出なければ書名入りの仮の表紙を描く */
  covers: string[];
  sources: Source[];
  /** 候補を出した時点での、AIによる視点のメモ */
  angle: string;
  /** 本の種類と、話のどこに響き合うか。どちらもAIのメモ */
  kind: string;
  scene: string;
};

export type Book = VerifiedBook & Omit<BookNote, 'id' | 'level'> & { level: BookNote['level'] | '' };
export type BooksInput = { dialogue: Dialogue; exclude: string[] };
export type BooksProgress = { stage: 'search' | 'verify' | 'choose'; found: number; note?: string };

/** 画面とAIの間の約束。本番(HTTP)とプレビューで差し替える */
export type Api = {
  /** 候補が書き上がるたびに、それまでの全部を onFound に渡す */
  extract(lines: string[], onFound: (found: Found) => void): Promise<void>;
  next(d: Dialogue): Promise<NextStep>;
  /** 2026年の話を受けとめて返す言葉 */
  echo(d: Dialogue, previous?: string, feedback?: string): Promise<Echoed>;
  books(input: BooksInput, onProgress: (p: BooksProgress) => void): Promise<Book[]>;
};

export type ErrorCode = 'RATE' | 'INPUT' | 'CONFIG' | 'AI' | 'REFUSED' | 'BOOK_SOURCE' | 'BOOK_NONE' | 'NETWORK';

export class AppError extends Error {
  code: ErrorCode;
  /** 原因を調べるための短い記号。会話の内容は入れない */
  detail: string;
  constructor(code: ErrorCode, detail = '') {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}
