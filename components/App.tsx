'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { ERRORS, NONE, PROMPT, STARTS, UNSURE } from '../lib/content.ts';
import { rank, toLines } from '../lib/lines.ts';
import type { PaletteName } from '../lib/moya.ts';
import { palettes } from '../lib/moya.ts';
import { MAX_TURNS } from '../lib/tasks.ts';
import { AppError } from '../lib/types.ts';
import type { Api, Beat, Book, BooksProgress, Dialogue, ErrorCode, Extraction, Found, Seed, Turn } from '../lib/types.ts';
import { Cover } from './Cover.tsx';
import { Share } from './Share.tsx';
import type { ShareEnv } from './Share.tsx';
import { Stage } from './Stage.tsx';
import type { Scene } from './Stage.tsx';
import { Choice, Icon, Rise, Title } from './ui.tsx';

type Screen =
  | 'intro' | 'choose' | 'paste' | 'analyzing' | 'candidates' | 'first' | 'thinking' | 'ask'
  | 'listening' | 'echo' | 'bookWait' | 'gift' | 'book' | 'share';

type State = {
  screen: Screen;
  i: number;
  path: 'A' | 'B';
  start: number;
  pasted: string;
  extraction: Extraction | null;
  seed: Seed;
  turns: Turn[];
  care: boolean;
  /** 来年、触れてみたいこと。共有カードの候補 */
  interest: string;
  beats: Beat[];
  /** 受けとめた言葉に「すこしちがう」と教えてくれたこと。選書にも使う */
  fix: string;
  books: Book[];
  shown: string[];
};

const EMPTY: State = {
  screen: 'intro', i: 0, path: 'B', start: 0, pasted: '', extraction: null, seed: null, turns: [], care: false,
  interest: '', beats: [], fix: '', books: [], shown: [],
};
const KEY = 'toi-2026';
/** AIの返事を待つ画面。再読み込みで戻ってきたときは、直前の画面から始める */
const WAITING: Screen[] = ['analyzing', 'thinking', 'listening', 'bookWait'];

const INTRO = [
  { big: '2026年、\n心がざわついた\nこと。', sub: '' },
  { big: 'どうしても\n納得できなかった\nモヤモヤ。', sub: '' },
  { big: 'その「問い」を、\n何年も\n考え続けてきた\n人たちがいる。', sub: '' },
  { big: '今年出会った\n問いの、続きを。', sub: '年の瀬に、自分だけの頭を抜け出して、圧倒的な他者の思考に触れにいこう。' },
];

const TURN_COLORS: PaletteName[] = ['coral', 'yellow', 'sky', 'green', 'orange', 'coral', 'yellow'];
const BOOK_COLORS: PaletteName[] = ['orange', 'green', 'coral'];
const ECHO_COLORS: PaletteName[] = ['sky', 'coral', 'yellow'];

function sceneOf(s: State, turn: number): Scene {
  const at = (palette: PaletteName, x: number, y: number, r: number, chaos: number, shape = 0, eyes = 0): Scene => ({ palette, x, y, r, chaos, shape, eyes });
  // 答えが重なるほど、モヤの輪郭が落ち着いていく
  const calm = Math.max(0.35, 1.5 - turn * 0.24);
  switch (s.screen) {
    case 'intro':
      return [at('yellow', 0.66, 0.62, 0.42, 1.5, 0, 1), at('coral', 0.42, 0.82, 0.74, 2.1, 0, 1), at('blue', 0.5, 1.02, 0.7, 0.9), at('cream', 0.76, 0.24, 0.26, 0.7, 0.55, 1)][s.i];
    case 'choose': return at('sky', 0.9, 0.06, 0.34, 1.2, 0, 1);
    case 'paste': return at('orange', 0.96, 0.05, 0.3, 1.2);
    case 'analyzing': return at('night', 0.5, 0.28, 0.32, 2, 0, 1);
    case 'candidates': return at('sky', 0.95, 0.07, 0.32, 1.1, 0, 1);
    case 'first': return at('yellow', 0.92, 0.95, 0.5, 1.7, 0, 1);
    case 'thinking': return at(TURN_COLORS[(turn + 1) % 7], 0.5, 0.42, 0.46, calm + 0.5, 0, 1);
    case 'ask': return at(TURN_COLORS[turn % 7], 0.9, 0.96, 0.46, calm, 0, 1);
    case 'listening': return at('sky', 0.5, 0.42, 0.34, 0.6, 0, 1);
    // 話を受けとめるたびに、モヤがそばへ寄ってきて、静かになる
    case 'echo': return at(ECHO_COLORS[s.i % 3], [0.84, 0.3, 0.5][s.i % 3], [0.97, 0.98, 1][s.i % 3], [0.4, 0.5, 0.62][s.i % 3], [0.9, 0.6, 0.3][s.i % 3], 0, 1);
    case 'bookWait': return at('blue', 0.5, 0.45, 0.34, 0.3, 0.75, 1);
    case 'gift': return at('blue', 0.5, 1.3, 0.6, 0.5);
    case 'book': return at(BOOK_COLORS[s.i % 3], 0.5, 0.24, 0.52, 0.4, 0);
    case 'share': return at('cream', 0.02, 0.02, 0.4, 0.8);
  }
}

/** 最後に答えた画面 */
const lastAnswer = (s: State): Partial<State> => {
  const i = s.turns.length - 1;
  return i < 0 ? { screen: 'candidates' } : i === 0 && s.path === 'B' ? { screen: 'first' } : { screen: 'ask', i };
};

const load = (): State => {
  try {
    const raw = sessionStorage.getItem(KEY);
    const s: State = raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY;
    // 候補が届いている途中で読み込み直したら、届いた分だけで続ける
    if (s.extraction) s.extraction = { ...s.extraction, done: true };
    // 前の版で保存された、いまはない画面から戻ってきたとき
    return ['concept', 'question', 'lead'].includes(s.screen) ? { ...s, ...lastAnswer(s) } : s;
  } catch {
    return EMPTY;
  }
};

export function App({ api, env }: { api: Api; env: ShareEnv }) {
  const [s, setS] = useState<State>(EMPTY);
  const [ready, setReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<{ code: ErrorCode; detail?: string; retry: () => void; back: () => void } | null>(null);
  const [progress, setProgress] = useState<BooksProgress>({ stage: 'search', found: 0 });
  const run = useRef(0);
  const timer = useRef(0);
  const booksJob = useRef<{ key: string; job: Promise<Book[]> } | null>(null);
  const restart = useRef<HTMLDialogElement>(null);
  const latest = useRef(s);
  latest.current = s;

  useEffect(() => {
    setS(load());
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready || WAITING.includes(s.screen)) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* 保存できない環境でも、そのまま使える */
    }
  }, [s, ready]);

  /** いまの文字を送り出してから、次の場面へ */
  const go = useCallback((patch: Partial<State>) => {
    clearTimeout(timer.current);
    setLeaving(true);
    timer.current = window.setTimeout(() => {
      setS((p) => ({ ...p, ...patch }));
      setLeaving(false);
      document.querySelector('.scene')?.scrollTo(0, 0);
    }, 200);
  }, []);

  /** AIを呼ぶ。失敗したら、もう一度試すか前にもどるかを選べる */
  const call = useCallback(
    async <T,>(wait: Partial<State>, back: Partial<State>, job: (alive: () => boolean) => Promise<T>, done: (v: T) => Partial<State>) => {
      const id = ++run.current;
      setError(null);
      go(wait);
      const t0 = Date.now();
      try {
        const v = await job(() => id === run.current);
        await new Promise((r) => setTimeout(r, Math.max(0, 1500 - (Date.now() - t0))));
        if (id === run.current) go(done(v));
      } catch (e) {
        if (id !== run.current) return;
        setError({
          code: e instanceof AppError ? e.code : 'AI',
          detail: e instanceof AppError ? e.detail : 'app',
          retry: () => void call(wait, back, job, done),
          back: () => {
            setError(null);
            go(back);
          },
        });
      }
    },
    [go],
  );

  const dialogue = (): Dialogue => ({ seed: s.seed, turns: s.turns });
  const current = s.screen === 'ask' ? s.i : s.turns.length;
  const scene = sceneOf(s, current);
  const ink = palettes[scene.palette].ink;

  /** 文に分けるのは端末の中で、選ぶのはAIで。1つ見つかったらすぐ見せて、残りはあとから足す */
  const analyze = async (pasted: string) => {
    const id = ++run.current;
    const lines = toLines(pasted);
    let shown = false;
    setError(null);
    go({ screen: 'analyzing', pasted, seed: null, turns: [], extraction: null });
    const show = (found: Found, done: boolean) => {
      if (id !== run.current) return;
      const candidates = found.map((f) => ({ question: f.text, basis: f.lines.flatMap((n) => lines[n - 1] ?? []).slice(0, 2).join('」「') }));
      if (shown) return setS((p) => ({ ...p, extraction: { candidates, done } }));
      shown = true;
      go({ screen: 'candidates', extraction: { candidates, done } });
    };
    let last: Found = [];
    try {
      if (!lines.length) return show([], true);
      await api.extract(lines, (found) => show((last = found), false));
      show(last, true);
    } catch (e) {
      if (id !== run.current) return;
      // 途中まで届いていれば、その分で続けられる
      if (last.length) return show(last, true);
      const code = e instanceof AppError ? e.code : 'AI';
      const detail = e instanceof AppError ? e.detail : 'app';
      // AIの返事を使えなくても、本人の文章から手がかりのある文を出して先へ進めるようにする
      if (code === 'AI' || code === 'RATE') return go({ screen: 'candidates', extraction: { candidates: rank(lines).slice(0, 4).map((question) => ({ question, basis: '' })), done: true, plain: detail || 'unknown' } });
      setError({ code, detail, retry: () => void analyze(pasted), back: () => { setError(null); go({ screen: 'paste' }); } });
    }
  };

  /** 裏で本を探しはじめる。同じ話なら、進行中のものを使い回す */
  const startBooks = (d: Dialogue, exclude: string[], fix: string) => {
    const turns = fix ? [...d.turns, { question: '話の受けとめ方で、ちがっていたところは？', options: [], selected: [], note: fix }] : d.turns;
    const input = { dialogue: { seed: d.seed, turns }, exclude };
    const key = JSON.stringify(input);
    if (booksJob.current?.key !== key) {
      setProgress({ stage: 'search', found: 0 });
      const job = api.books(input, (p) => booksJob.current?.key === key && setProgress(p));
      job.catch(() => {
        if (booksJob.current?.key === key) booksJob.current = null;
      });
      booksJob.current = { key, job };
    }
    return booksJob.current.job;
  };

  /** 本を探しながら、2026年の話を受けとめる言葉をつくる */
  const receive = async (d: Dialogue, fix = '', previous?: string): Promise<Partial<State>> => {
    startBooks(d, [], fix).catch(() => {});
    const e = await api.echo(d, previous, fix || undefined);
    const beats = e.beats.filter((b) => b.line.trim()).slice(0, 3);
    if (!beats.length) throw new AppError('AI');
    return { screen: 'echo', i: 0, beats, interest: e.interest, fix, books: [], shown: [] };
  };
  const listen = (d: Dialogue, back: Partial<State>, fix = '', previous?: string) =>
    call({ screen: 'listening', ...d }, back, () => receive(d, fix, previous), (patch) => patch);

  const advance = (turns: Turn[], seed: Seed, back: Partial<State>) => {
    const d = { seed, turns };
    if (turns.length + (seed ? 1 : 0) >= MAX_TURNS) return listen(d, back);
    return call({ screen: 'thinking', ...d }, back, async (alive): Promise<Partial<State>> => {
      const n = await api.next(d);
      const care = s.care || n.care;
      if (!n.ready && n.question && n.options.length)
        return { screen: 'ask', i: turns.length, care, turns: [...turns, { question: n.question, options: n.options.slice(0, 6), selected: [], note: '' }] };
      if (alive()) go({ screen: 'listening' });
      return { ...(await receive(d)), care };
    }, (patch) => patch);
  };

  const toBooks = (exclude: string[], back: Partial<State>) =>
    call({ screen: 'bookWait' }, back, () => startBooks(dialogue(), exclude, s.fix), (books) => ({
      screen: 'gift', i: 0, books, shown: [...s.shown, ...books.flatMap((b) => [b.isbn, b.title])].slice(-40),
    }));

  const reset = () => {
    run.current++;
    booksJob.current = null;
    setError(null);
    restart.current?.close();
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      /* なにもしない */
    }
    go({ ...EMPTY, screen: 'choose' });
  };

  /* ひとつ前へ */
  const back = (): (() => void) | null => {
    switch (s.screen) {
      case 'intro': return s.i ? () => go({ i: s.i - 1 }) : null;
      case 'choose': return () => go({ screen: 'intro', i: 3 });
      case 'paste': case 'first': return () => go({ screen: 'choose' });
      case 'candidates': return () => go({ screen: 'paste' });
      case 'ask': return () => go(s.i ? (s.i === 1 && s.path === 'B' ? { screen: 'first' } : { i: s.i - 1 }) : { screen: 'candidates' });
      case 'echo': return () => go(s.i ? { i: s.i - 1 } : lastAnswer(s));
      case 'gift': return () => go({ screen: 'echo', i: Math.max(0, s.beats.length - 1) });
      case 'book': return () => go(s.i ? { i: s.i - 1 } : { screen: 'gift' });
      case 'share': return () => go({ screen: 'book', i: Math.max(0, s.books.length - 1) });
      default: return null;
    }
  };
  /* 読みものの画面だけ、タップと矢印キーで進める */
  const forward = (): (() => void) | null => {
    if (s.screen === 'intro' && s.i < 3) return () => go({ i: s.i + 1 });
    if (s.screen === 'echo') return () => (s.i < s.beats.length - 1 ? go({ i: s.i + 1 }) : s.books.length ? go({ screen: 'gift', i: 0 }) : void toBooks([], { screen: 'echo' }));
    if (s.screen === 'gift') return () => go({ screen: 'book', i: 0 });
    if (s.screen === 'book') return () => go(s.i < s.books.length - 1 ? { i: s.i + 1 } : { screen: 'share' });
    return null;
  };
  const nav = useRef({ back, forward });
  nav.current = { back, forward };
  const busy = leaving || !!error;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (busyRef.current || (e.target as HTMLElement).closest('input,textarea,dialog,summary') || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === 'ArrowRight') nav.current.forward()?.();
      if (e.key === 'ArrowLeft' && nav.current.forward()) nav.current.back()?.();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const tap = (e: MouseEvent) => {
    if (busy || !(['intro', 'gift'].includes(s.screen) || (s.screen === 'echo' && s.i < s.beats.length - 1))) return;
    if ((e.target as HTMLElement).closest('button,a,summary,details,input,label') || getSelection()?.toString()) return;
    if (e.clientX < innerWidth * 0.28) back()?.();
    else forward()?.();
  };

  const bars = barsOf(s, current);
  const goBack = back();

  if (!ready)
    return (
      <main className="app boot">
        <h1 className="title big">2026年、心がざわついたこと。</h1>
      </main>
    );

  return (
    <div className={`app ink-${ink === '#ffffff' ? 'light' : 'dark'} on-${s.screen}`} onClick={tap}>
      <Stage scene={scene} />
      <header className="top">
        <div className="bars" aria-hidden="true">
          {bars.map((b, k) => (
            <i key={`${s.screen === 'intro' ? 'i' : 'x'}${k}`} className={b}>
              <b onAnimationEnd={() => b === 'auto' && !busyRef.current && nav.current.forward()?.()} />
            </i>
          ))}
        </div>
        <div className="tools">
          {goBack ? (
            <button type="button" className="tool" onClick={() => !busy && goBack()}>
              <Icon name="back" />
              もどる
            </button>
          ) : (
            <span />
          )}
          {s.screen === 'intro' ? (
            s.i < 3 && (
              <button type="button" className="tool" onClick={() => go({ i: 3 })}>
                スキップ
              </button>
            )
          ) : (
            s.screen !== 'choose' && (
              <button type="button" className="tool" onClick={() => restart.current?.showModal()}>
                <Icon name="redo" size={19} />
                最初から
              </button>
            )
          )}
        </div>
      </header>

      <main key={`${s.screen}-${s.i}`} className={`scene ${leaving ? 'leaving' : ''}`} inert={!!error || undefined}>
        {s.screen === 'intro' && <Intro i={s.i} start={() => go({ screen: 'choose' })} asset={env.asset} />}
        {s.screen === 'choose' && <Choose ai={env.ai} note={env.aiNote} pick={(path) => go({ path, screen: path === 'A' ? 'paste' : 'first' })} />}
        {s.screen === 'paste' && (
          <Paste
            ai={env.ai}
            note={env.aiNote}
            initial={s.pasted}
            keep={(pasted) => setS((p) => ({ ...p, pasted }))}
            send={(pasted) => void analyze(pasted)}
          />
        )}
        {s.screen === 'analyzing' && <Reading text={s.pasted} />}
        {s.screen === 'candidates' && s.extraction && (
          <Candidates data={s.extraction} seed={s.seed} pick={(seed) => void advance([], seed, { screen: 'candidates' })} again={() => go({ screen: 'paste' })} />
        )}
        {s.screen === 'first' && (
          <First
            start={s.start}
            turn={s.turns[0]}
            setStart={(start) => setS((p) => ({ ...p, start }))}
            send={(t) => void advance([t], null, { screen: 'first' })}
          />
        )}
        {s.screen === 'thinking' && (
          <Waiting
            title={['モヤの中を、のぞいています', 'すこし、輪郭が見えてきました', 'あなたの話が、つながってきました', 'もうすこしだけ、聞かせてください'][Math.min(3, Math.max(0, s.turns.length - 1))]}
            lines={['あなたの言葉から、次の質問をつくっています', '別の角度をさがしています']}
          />
        )}
        {s.screen === 'ask' && s.turns[s.i] && (
          <Ask
            turn={s.turns[s.i]}
            care={s.care}
            canFinish={s.turns.length + (s.seed ? 1 : 0) >= 2}
            send={(t, finish) => {
              const turns = [...s.turns.slice(0, s.i), t];
              const from = { screen: 'ask' as const, i: s.i, turns };
              void (finish ? listen({ seed: s.seed, turns }, from) : advance(turns, s.seed, from));
            }}
            skip={() => {
              void listen({ seed: s.seed, turns: s.turns.slice(0, s.i) }, { screen: 'ask', i: s.i, turns: s.turns });
            }}
          />
        )}
        {s.screen === 'listening' && <Waiting title={'あなたの2026年を、\n読み返しています'} lines={['選んでくれた答えを、ひとつずつ', '書いてくれた言葉も、もう一度']} />}
        {s.screen === 'echo' && s.beats[s.i] && (
          <Echo
            b={s.beats[s.i]}
            care={s.care && s.i === 0}
            last={s.i === s.beats.length - 1}
            next={forward()!}
            retell={(fix) => void listen(dialogue(), { screen: 'echo' }, fix, s.beats.map((b) => `${b.line} ${b.body}`).join('\n').slice(0, 1500))}
          />
        )}
        {s.screen === 'bookWait' && <BookWait p={progress} />}
        {s.screen === 'gift' && <Gift books={s.books} again={s.shown.length > s.books.length * 2} next={forward()!} />}
        {s.screen === 'book' && s.books[s.i] && (
          <BookCard key={s.books[s.i].id} b={s.books[s.i]} i={s.i} total={s.books.length} next={forward()!} searchUrl={env.shelfUrl} />
        )}
        {s.screen === 'share' && (
          <Share env={env} interest={s.interest} books={s.books} more={() => void toBooks(s.shown, { screen: 'share' })} reset={() => restart.current?.showModal()} />
        )}
      </main>

      {error && (
        <div className="oops" role="alertdialog" aria-labelledby="oops-t" aria-describedby="oops-b">
          <div>
            <h2 id="oops-t">{ERRORS[error.code].title}</h2>
            <p id="oops-b">{ERRORS[error.code].body}</p>
            {error.detail && <p className="why">原因の記号: {error.detail}</p>}
            {!['INPUT', 'REFUSED'].includes(error.code) && (
              <button type="button" className="go" autoFocus onClick={error.retry}>
                もう一度試す
              </button>
            )}
            <button type="button" className="quiet" onClick={error.back}>
              前の画面にもどる
            </button>
          </div>
        </div>
      )}

      <dialog ref={restart} className="ask-reset" onClick={(e) => e.target === e.currentTarget && restart.current?.close()}>
        <h2>最初からやり直しますか？</h2>
        <p>ここまでの回答は消えます。</p>
        <button type="button" className="go" onClick={reset}>
          最初からやり直す
        </button>
        <button type="button" className="quiet" onClick={() => restart.current?.close()}>
          つづける
        </button>
      </dialog>
    </div>
  );
}

function barsOf(s: State, turn: number): string[] {
  const fill = (n: number, at: number, now = 'on') => Array.from({ length: n }, (_, k) => (k < at ? 'done' : k === at ? now : ''));
  if (s.screen === 'intro') return fill(4, s.i, s.i < 3 ? 'auto' : 'on');
  const beats = Math.max(1, s.beats.length);
  const books = Math.max(1, s.books.length || 3);
  const total = beats + 1 + books + 1;
  if (s.screen === 'echo') return fill(total, s.i);
  if (s.screen === 'bookWait' || s.screen === 'gift') return fill(total, beats);
  if (s.screen === 'book') return fill(total, beats + 1 + s.i);
  if (s.screen === 'share') return fill(total, total - 1);
  if (['choose', 'paste', 'analyzing', 'candidates'].includes(s.screen)) return fill(MAX_TURNS, 0);
  if (['first', 'thinking', 'ask'].includes(s.screen)) return fill(MAX_TURNS, Math.min(MAX_TURNS - 1, turn + (s.seed ? 1 : 0)));
  return fill(MAX_TURNS, MAX_TURNS);
}

const Next = ({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: string }) => (
  <button type="button" className="go rise late" onClick={onClick} disabled={disabled}>
    {children}
    <Icon name="next" size={24} />
  </button>
);

/** 冒頭で棚に落ちてくる4冊。数字、表紙の色、文字の色、高さ、傾き */
const YEAR_BOOKS = [
  ['2', '#0c69af', '#fffdf5', 1, '0deg'],
  ['0', '#e68c87', '#26221d', 0.84, '0deg'],
  ['2', '#3bb001', '#26221d', 0.94, '0deg'],
  ['6', '#fffdf5', '#26221d', 0.88, '4deg'],
] as const;

function Intro({ i, start, asset }: { i: number; start: () => void; asset: string }) {
  const { big, sub } = INTRO[i];
  return (
    <div className={`fill top-text intro-${i}`}>
      {i === 0 && (
        <p className="years" aria-hidden="true">
          {YEAR_BOOKS.map(([n, c, t, h, r], k) => (
            <span key={k} style={{ '--k': k, '--c': c, '--t': t, '--h': h, '--r': r } as React.CSSProperties}>{n}</span>
          ))}
        </p>
      )}
      {i === 3 && <img className="logo rise" src={`${asset}logo.webp`} alt="ホンノバ" width={176} height={76} />}
      <Title big text={big} />
      {sub && <Rise i={5} className="lead">{sub}</Rise>}
      {i === 2 && <img className="meadow" src={`${asset}meadow.webp`} alt="" />}
      {i === 3 && (
        <>
          <Next onClick={start}>今年を振り返る</Next>
          <Rise i={9} className="fine">
            5分ほどで、あなたのための3冊の本に出会えます。登録はいりません。
          </Rise>
        </>
      )}
    </div>
  );
}

function Choose({ ai, note, pick }: { ai: string; note: string; pick: (p: 'A' | 'B') => void }) {
  return (
    <div className="fill">
      <Title text={'どうやって\n振り返る？'} />
      <div className="doors">
        <button type="button" className="door talk rise" style={{ '--i': 3 } as React.CSSProperties} onClick={() => pick('B')}>
          <strong>質問に答える</strong>
          <span>選ぶだけで進めます。ふだんAIを使わない人にも。</span>
          <Icon name="next" size={30} />
        </button>
        <button type="button" className="door bring rise" style={{ '--i': 4 } as React.CSSProperties} onClick={() => pick('A')}>
          <strong>いつものAIに聞く</strong>
          <span>ChatGPTなどに一年を振り返ってもらい、その文章を使います。</span>
          <Icon name="next" size={30} />
        </button>
      </div>
      <Rise i={6} className="fine">
        書いた内容は、AI({ai})に送ります。{note}名前や連絡先、人に知られたくないことは書かないでください。
      </Rise>
      <details className="privacy rise" style={{ '--i': 7 } as React.CSSProperties}>
        <summary>あなたの言葉の扱いについて</summary>
        <ul>
          <li>書いた内容は、ホンノバのサーバーには保存しません。誰かに公開されることもありません。</li>
          <li>質問や本の紹介をつくるため、AI({ai})に送ります。{note || '安全確認のため、同社にしばらく残る場合があります。'}</li>
          <li>途中の回答は、このタブを閉じるまで、お使いの端末の中にだけ残ります。「最初から」を押すと消えます。</li>
          <li>名前、連絡先、学校や会社の名前は書かないでください。</li>
        </ul>
      </details>
    </div>
  );
}

function Paste({ ai, note, initial, keep, send }: { ai: string; note: string; initial: string; keep: (t: string) => void; send: (t: string) => void }) {
  const [text, setText] = useState(initial);
  const [ok, setOk] = useState(false);
  const [copied, setCopied] = useState<'' | 'ok' | 'ng'>('');
  const n = text.trim().length;
  const problem = n > 12_000 ? '長すぎます。12,000字までに短くしてください。' : n > 0 && n < 80 ? 'もうすこし長い文章を貼り付けてください(80字以上)。' : '';
  return (
    <div className="fill">
      <Title text={'いつものAIに、\n聞いてみよう'} />
      <Rise i={3} className="sheet">
        <h2>1. この文をAIに送る</h2>
        <details className="prompt" open={copied === 'ng' || undefined}>
          <summary>送る文を見る</summary>
          <pre>{PROMPT}</pre>
        </details>
        <button
          type="button"
          className="go"
          onClick={() => navigator.clipboard.writeText(PROMPT).then(() => setCopied('ok'), () => setCopied('ng'))}
        >
          <Icon name={copied === 'ok' ? 'check' : 'copy'} />
          {copied === 'ok' ? 'コピーしました' : 'コピーする'}
        </button>
        <p role="status" className="hint">
          {copied === 'ok' ? 'ChatGPTなどに貼り付けて送り、返ってきた文章をコピーして、ここにもどってください。' : copied === 'ng' ? 'コピーできませんでした。上の文を長押しで選んでコピーしてください。' : ''}
        </p>
      </Rise>
      <Rise i={4} className="sheet">
        <h2>
          <label htmlFor="pasted">2. 返ってきた文章を貼る</label>
        </h2>
        <textarea
          id="pasted"
          rows={8}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            keep(e.target.value);
          }}
          placeholder="ここに貼り付け。ちがうと思うところは、消したり直したりしてください。"
        />
        <p className="count" role="status">{problem || `${n.toLocaleString()}字`}</p>
        <label className="agree" htmlFor="agree">
          <input id="agree" type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          <span>名前や連絡先が入っていないことを確かめました。この文章をAI({ai})に送ることに同意します。{note}</span>
        </label>
        <button type="button" className="go" disabled={!ok || !n || !!problem} onClick={() => send(text.trim())}>
          心に残ったことをさがす
          <Icon name="next" />
        </button>
      </Rise>
    </div>
  );
}

function Candidates({ data, seed, pick, again }: { data: Extraction; seed: Seed; pick: (s: NonNullable<Seed>) => void; again: () => void }) {
  const list = data.candidates;
  const [at, setAt] = useState(() => list.findIndex((c) => c.question === seed?.question));
  const [own, setOwn] = useState(seed && !list.some((c) => c.question === seed.question) ? seed.question : '');
  if (!list.length && data.done)
    return (
      <div className="fill">
        <Title text={'この文章からは、\n見つけられ\nませんでした'} />
        <Rise i={4} className="lead">一年を振り返った文章かどうか、確かめてみてください。</Rise>
        <Next onClick={again}>貼り直す</Next>
      </div>
    );
  return (
    <div className="fill">
      <Title text={'いま、いちばん\n気になるのは？'} />
      {data.plain ? (
        <>
          <Rise i={3} className="lead">AIの読み取りがうまくいかなかったので、文章からそのまま抜き出しました。近いものを選ぶか、自分の言葉で書いてください。</Rise>
          <p className="why">原因の記号: {data.plain}</p>
        </>
      ) : (
        <Rise i={3} className="lead">AIの読み取りなので、まちがいもあります。しっくりくるものだけ選んでください。</Rise>
      )}
      <div className="cands">
        {list.map((c, k) => (
          <button key={k} type="button" className="cand rise" style={{ '--i': k ? 0 : 4 } as React.CSSProperties} aria-pressed={at === k} onClick={() => { setAt(at === k ? -1 : k); setOwn(''); }}>
            <strong>{c.question}</strong>
            {c.basis && <span>「{c.basis}」から</span>}
          </button>
        ))}
        {!data.done && <p className="more" role="status">ほかにも、さがしています</p>}
        <label className="own" htmlFor="own-q">
          <span>どれもちがうなら、自分の言葉で</span>
          <textarea id="own-q" rows={2} maxLength={150} value={own} placeholder="例: 便利になったのに、ずっと忙しかったこと" onChange={(e) => { setOwn(e.target.value); setAt(-1); }} />
        </label>
      </div>
      <Next disabled={at < 0 && own.trim().length < 4} onClick={() => pick(at >= 0 ? { question: list[at].question, basis: list[at].basis ? `「${list[at].basis.slice(0, 380)}」` : '振り返りの文章から' } : { question: own.trim(), basis: '本人が自分の言葉で書いたこと' })}>
        これについて話す
      </Next>
    </div>
  );
}

/** 選択肢・補足・「わからない」をまとめた回答欄 */
function useAnswer(options: string[], init?: Turn) {
  const [selected, setSelected] = useState<string[]>(init?.selected ?? []);
  const [note, setNote] = useState(init?.note ?? '');
  const toggle = (o: string) =>
    setSelected((p) => {
      if (p.includes(o)) return p.filter((x) => x !== o);
      if (o === NONE || o === UNSURE) return [o];
      return [...p.filter((x) => x !== NONE && x !== UNSURE), o];
    });
  const ok = selected.length > 0 || note.trim().length > 0;
  const field = (placeholder: string) => (
    <label className="own" htmlFor="note">
      <span>自分の言葉で書く(なくても大丈夫)</span>
      <textarea id="note" rows={2} maxLength={800} value={note} placeholder={placeholder} onChange={(e) => setNote(e.target.value)} />
    </label>
  );
  const choices = (extra: string[]) => (
    <div className="choices" role="group" aria-label="答えを選ぶ(いくつでも)">
      {[...options, ...extra].map((o, k) => (
        <Choice key={o} i={3 + k} on={selected.includes(o)} onClick={() => toggle(o)}>
          {o}
        </Choice>
      ))}
    </div>
  );
  return { selected, setSelected, note, ok, field, choices };
}

function First({ start, turn, setStart, send }: { start: number; turn?: Turn; setStart: (n: number) => void; send: (t: Turn) => void }) {
  const q = STARTS[start];
  const a = useAnswer(q.options, turn?.question === q.question ? turn : undefined);
  return (
    <div className="fill">
      <Title text={q.question} />
      <Rise i={2} className="lead">いくつ選んでも大丈夫。</Rise>
      <nav className="tabs" aria-label="振り返る方向">
        {STARTS.map((x, k) => (
          <button key={x.tab} type="button" aria-pressed={k === start} onClick={() => { setStart(k); a.setSelected([]); }}>
            {x.tab}
          </button>
        ))}
      </nav>
      {a.choices(['その他'])}
      {a.field('例: 部活のミーティングで、言いたいことを飲みこんだ')}
      <Next disabled={!a.ok} onClick={() => send({ question: q.question, options: q.options, selected: a.selected, note: a.note.trim() })}>
        つぎへ
      </Next>
    </div>
  );
}

const Care = () => (
  <p className="care" role="note">
    つらい気持ちが続いているときは、人に話すこともできます。
    <a href="https://www.mhlw.go.jp/mamorouyokokoro/" target="_blank" rel="noreferrer">相談先をさがす(厚生労働省)</a>
    <span>よりそいホットライン 0120-279-338(24時間・無料)</span>
  </p>
);

function Ask({ turn, care, canFinish, send, skip }: { turn: Turn; care: boolean; canFinish: boolean; send: (t: Turn, finish: boolean) => void; skip: () => void }) {
  const a = useAnswer(turn.options, turn);
  const done = (finish: boolean) => send({ ...turn, selected: a.selected, note: a.note.trim() }, finish);
  return (
    <div className="fill">
      {care && <Care />}
      <Title text={turn.question} />
      {a.choices([NONE, UNSURE])}
      {a.field('ひとことだけでも')}
      <Next disabled={!a.ok} onClick={() => done(false)}>
        つぎへ
      </Next>
      {canFinish && (
        <button type="button" className="quiet rise late" onClick={() => (a.ok ? done(true) : skip())}>
          ここまでで、本をえらんでもらう
        </button>
      )}
    </div>
  );
}

function Waiting({ title, lines }: { title: string; lines: string[] }) {
  const [k, setK] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setK((n) => n + 1), 3200);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="fill wait">
      <Title text={title} />
      <p role="status" key={k} className="swap">{lines[k % lines.length]}</p>
    </div>
  );
}

/** 待っているあいだ、貼り付けた文章から手がかりのある文を拾って見せる。端末の中だけで選んでいる */
function Reading({ text }: { text: string }) {
  const lines = useMemo(() => rank(toLines(text)).slice(0, 12), [text]);
  const [k, setK] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setK((n) => n + 1), 1300);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="fill wait">
      <Title text={'一年を、\n読んでいます'} />
      <p role="status" className="lead">心が動いていそうなところを、さがしています</p>
      {lines.length > 0 && (
        <p key={k} className="pick" aria-hidden="true">
          <mark>{lines[k % lines.length].slice(0, 70)}</mark>
        </p>
      )}
    </div>
  );
}

function BookWait({ p }: { p: BooksProgress }) {
  const line = { search: '長く考えてきた著者を、さがしています', verify: '実在する本か、一冊ずつ確かめています', choose: 'とっておきの3冊に、しぼっています' }[p.stage];
  return (
    <div className="fill wait">
      <Title text={'あなたに\n手渡したい本を、\nえらんでいます'} />
      <div role="status">
        <p key={p.stage} className="swap">{line}</p>
        {p.found > 0 && (
          <p className="found">
            <b key={p.found}>{p.found}</b>冊を確認
          </p>
        )}
      </div>
    </div>
  );
}

/** 2026年の話を受けとめて返す。ちがっていたら、本人の言葉で直せる */
function Echo({ b, care, last, next, retell }: { b: Beat; care: boolean; last: boolean; next: () => void; retell: (f: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState('');
  return (
    <div className="fill echo">
      {care && <Care />}
      <Title big text={b.line} />
      <Rise i={7} className="plain">{b.body}</Rise>
      {!last ? (
        <Next onClick={next}>Next</Next>
      ) : !edit ? (
        <div className="stack">
          <Next onClick={next}>Next</Next>
          <button type="button" className="quiet rise late" onClick={() => setEdit(true)}>
            すこしちがうかも
          </button>
        </div>
      ) : (
        <div className="sheet">
          <label htmlFor="fix">
            <h2>どこがちがったか、教えてください</h2>
          </label>
          <textarea id="fix" rows={3} maxLength={400} autoFocus value={text} placeholder="例: 怒っていたというより、さみしかった" onChange={(e) => setText(e.target.value)} />
          <button type="button" className="go" disabled={text.trim().length < 2} onClick={() => retell(text.trim())}>
            もう一度、聞いてもらう
          </button>
          <button type="button" className="quiet" onClick={() => setEdit(false)}>
            とじる
          </button>
        </div>
      )}
    </div>
  );
}

const WRAPS = ['#feb145', '#3bb001', '#e68c87'];

/** 包まれた本が届く。帯には、どこから話に近づく本かだけを見せる */
function Gift({ books, again, next }: { books: Book[]; again: boolean; next: () => void }) {
  return (
    <div className="fill gift">
      <Title big text={again ? `もう${books.length}冊、\n用意したよ。` : `そんなあなたに、\nとっておきの${books.length}冊を\n用意したよ。`} />
      <div className="wraps" aria-hidden="true">
        {books.map((b, k) => (
          <span key={b.id} className="wrap" style={{ '--k': k, '--c': WRAPS[k % 3], '--r': `${(k - (books.length - 1) / 2) * 6}deg` } as React.CSSProperties}>
            <b>{b.angle}</b>
          </span>
        ))}
      </div>
      <Next onClick={next}>ひらいてみる</Next>
    </div>
  );
}

function BookCard({ b, i, total, next, searchUrl }: { b: Book; i: number; total: number; next: () => void; searchUrl: string }) {
  const meta = [b.publisher, b.year && `${b.year}年`, `ISBN ${b.isbn}`].filter(Boolean).join(' / ');
  return (
    <article className="fill book">
      <div className="hero">
        <div className="cover3d"><Cover b={b} i={i} /></div>
      </div>
      <div className="about">
        <Rise i={2} className="angle">{[b.kind, b.angle].filter(Boolean).join('  /  ')}</Rise>
        <Title text={b.hook} />
        <Rise i={5} className="name">
          <strong>『{b.title}』</strong>
          <span>{b.author}</span>
        </Rise>
        <Rise i={6} className="sheet">
          <h2>この本を選んだわけ</h2>
          <p>{b.reason}</p>
          {b.overview && <><h2>どんな本？</h2><p>{b.overview}</p></>}
          {b.view && <><h2>出会える視点</h2><p>{b.view}</p></>}
          {b.deepens && <><h2>この本で深まる問い</h2><p>{b.deepens}</p></>}
          {b.level && (
            <>
              <h2>読みやすさ</h2>
              <p>
                <b className="level">{b.level}</b>
                {b.readingTip}
              </p>
            </>
          )}
          <p className="meta">{meta}</p>
          <ul className="links">
            {b.sources.map((x) => (
              <li key={x.url}>
                <a href={x.url} target="_blank" rel="noreferrer">{x.label}<Icon name="out" size={17} /></a>
              </li>
            ))}
            <li>
              <a href={searchUrl} target="_blank" rel="noreferrer">神山町の本棚で探す(ホンノバ)<Icon name="out" size={17} /></a>
            </li>
          </ul>
        </Rise>
        <Next onClick={next}>{i < total - 1 ? 'つぎの一冊' : 'わたしの2026年をのこす'}</Next>
      </div>
    </article>
  );
}
