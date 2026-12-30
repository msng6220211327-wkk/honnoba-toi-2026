'use client';
import { useEffect, useRef, useState } from 'react';
import { drawMoya, palettes } from '../lib/moya.ts';
import { phrases } from '../lib/phrase.ts';
import type { Book } from '../lib/types.ts';
import { Cover } from './Cover.tsx';
import { Icon, Rise, Title } from './ui.tsx';

export type ShareEnv = {
  /** 言葉の送り先として画面に出す名前 */
  ai: string;
  /** 送った内容の使われ方で、先に伝えておくこと */
  aiNote: string;
  asset: string;
  siteUrl: string;
  shelfUrl: string;
  /** 端末の共有メニューを使えるか */
  native: boolean;
  save(blob: Blob, filename: string): Promise<void>;
};

const W = 1080;
const H = 1350;
type Item = { label: string; text: string; size: number };

function wrap(c: CanvasRenderingContext2D, text: string, max: number) {
  const lines = [''];
  const add = (p: string) => {
    if (c.measureText(lines.at(-1) + p).width <= max) lines[lines.length - 1] += p;
    else if (c.measureText(p).width <= max) lines.push(p);
    else [...p].forEach((ch) => (c.measureText(lines.at(-1) + ch).width <= max ? (lines[lines.length - 1] += ch) : lines.push(ch)));
  };
  phrases(text).forEach(add);
  return lines.filter(Boolean);
}

function paint(cv: HTMLCanvasElement, items: Item[], logo: HTMLImageElement | null, url: string) {
  const c = cv.getContext('2d')!;
  const display = '"Kaisei Tokumin","Hiragino Mincho ProN",serif';
  c.fillStyle = palettes.yellow.bg;
  c.fillRect(0, 0, W, H);
  drawMoya(c, { x: 0.86, y: 0.1, r: 0.36, chaos: 1, shape: 0, eyes: 1 }, palettes.yellow, W, H, 2);
  c.fillStyle = '#26221d';
  c.textBaseline = 'top';
  c.font = `800 64px ${display}`;
  c.fillText('わたしの2026年', 72, 84);

  // 選ばれた項目が必ず収まる大きさまで縮める
  let scale = 1.12;
  let blocks: { it: Item; lines: string[]; fs: number }[] = [];
  let height = 0;
  const room = H - 330 - 190;
  do {
    scale -= 0.04;
    blocks = items.map((it) => {
      const fs = it.size * scale;
      c.font = `800 ${fs}px ${display}`;
      return { it, fs, lines: wrap(c, it.text, W - 144 - 88) };
    });
    height = blocks.reduce((a, b) => a + b.lines.length * b.fs * 1.32 + 62 + 76, 0) + (blocks.length - 1) * 22;
  } while (height > room && scale > 0.4);

  let y = 330 + Math.max(0, (room - height) / 2);
  blocks.forEach(({ it, lines, fs }) => {
    const h = lines.length * fs * 1.32 + 62 + 76;
    c.fillStyle = '#fffdf5';
    c.beginPath();
    c.roundRect(72, y, W - 144, h, 44);
    c.fill();
    c.fillStyle = '#57534e';
    c.font = '700 30px "Noto Sans JP",sans-serif';
    c.fillText(it.label, 116, y + 36);
    c.fillStyle = '#26221d';
    c.font = `800 ${fs}px ${display}`;
    lines.forEach((l, k) => c.fillText(l, 116, y + 92 + k * fs * 1.32));
    y += h + 22;
  });
  if (!items.length) {
    c.font = '700 40px "Noto Sans JP",sans-serif';
    c.fillText('のせるものを、下から選んでください', 72, 640);
  }
  if (logo) {
    // ロゴの黄色が背景に溶けないように、白い札にのせる
    c.fillStyle = '#fffdf5';
    c.beginPath();
    c.roundRect(72, H - 158, 264, 114, 36);
    c.fill();
    c.drawImage(logo, 100, H - 146, 208, 90);
  }
  c.fillStyle = '#26221d';
  c.font = '700 30px "Noto Sans JP",sans-serif';
  c.textAlign = 'right';
  c.fillText(url.replace(/^https?:\/\//, '').replace(/\/$/, ''), W - 72, H - 112);
  c.textAlign = 'left';
}

export function Share({ env, interest, books, more, reset }: { env: ShareEnv; interest: string; books: Book[]; more: () => void; reset: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [fonts, setFonts] = useState(0);
  // 最初は何も選ばれていない。のせるものは本人が決める
  const [on, setOn] = useState(false);
  const [word, setWord] = useState('');
  const [book, setBook] = useState(-1);
  const [msg, setMsg] = useState('');

  const items: Item[] = [
    ...(word.trim() ? [{ label: '2026年をひとことで', text: word.trim(), size: 72 }] : []),
    ...(on && interest ? [{ label: '来年、もっと触れたいこと', text: interest, size: 54 }] : []),
    ...(books[book] ? [{ label: '出会った一冊', text: `『${books[book].title}』${books[book].author}`, size: 44 }] : []),
  ];
  const none = !items.length;
  const text = [...items.map((x) => `${x.label}\n${x.text}`), '#ホンノバ #問いの続き'].join('\n\n');

  useEffect(() => {
    const img = new Image();
    img.onload = () => setLogo(img);
    img.src = `${env.asset}logo.webp`;
  }, [env.asset]);
  const all = word + interest + books.map((b) => b.title + b.author).join('');
  useEffect(() => {
    // 使う文字のフォントが届いてから描き直す
    void document.fonts.load('800 60px "Kaisei Tokumin"', `わたしの2026年『』${all}`).then(() => setFonts((n) => n + 1), () => {});
  }, [all]);
  useEffect(() => {
    if (cv.current) paint(cv.current, items, logo, env.siteUrl);
  });
  void fonts;

  const blob = () => new Promise<Blob>((ok, ng) => cv.current!.toBlob((b) => (b ? ok(b) : ng(new Error('blob'))), 'image/png'));
  const attempt = (f: () => Promise<unknown>, done: string) => async () => {
    try {
      await f();
      setMsg(done);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setMsg('うまくいきませんでした。もう一度試すか、別の方法を使ってください。');
    }
  };
  const native = attempt(async () => {
    const file = new File([await blob()], 'toi-2026.png', { type: 'image/png' });
    const base = { text, url: env.siteUrl };
    await navigator.share(navigator.canShare?.({ files: [file] }) ? { ...base, files: [file] } : base);
  }, '共有しました');

  return (
    <div className="fill share">
      <div className="card-wrap">
        <canvas ref={cv} width={W} height={H} className="card" role="img" aria-label={none ? '共有する画像の見本。まだ何も選ばれていません' : `共有する画像。${items.map((x) => `${x.label}、${x.text}`).join('。')}`} />
      </div>
      <div className="controls">
        <Title text={'わたしの2026年を、\n持ち帰ろう'} />
        <Rise i={3} className="sheet">
          <h2>カードにのせるもの</h2>
          <p className="hint">選んだものだけがのります。対話の内容はのりません。</p>
          <div className="toggles">
            <label className="own" htmlFor="word">
              <span>2026年をひとことで(なくても大丈夫)</span>
              <textarea id="word" rows={2} maxLength={60} value={word} placeholder="例: 言えなかったことを、ちゃんと考えた年" onChange={(e) => setWord(e.target.value)} />
            </label>
            {interest && (
              <button type="button" className="choice" aria-pressed={on} onClick={() => setOn(!on)}>
                <span className="tick">{on && <Icon name="check" size={17} />}</span><span>来年、もっと触れたいこと: {interest}</span>
              </button>
            )}
            {books.map((b, k) => (
              <button key={b.id} type="button" className="choice" aria-pressed={book === k} onClick={() => setBook(book === k ? -1 : k)}>
                <span className="tick">{book === k && <Icon name="check" size={17} />}</span><Cover b={b} i={k} small /><span>『{b.title}』</span>
              </button>
            ))}
          </div>
          <div className="acts">
            {env.native && (
              <button type="button" className="go" disabled={none} onClick={native}><Icon name="share" />共有する</button>
            )}
            <button type="button" className={env.native ? 'soft' : 'go'} disabled={none} onClick={attempt(async () => env.save(await blob(), 'toi-2026.png'), '画像を保存しました')}><Icon name="save" />画像を保存</button>
            <button type="button" className="soft" disabled={none} onClick={attempt(() => navigator.clipboard.writeText(`${text}\n${env.siteUrl}`), '文をコピーしました')}><Icon name="copy" />文をコピー</button>
            {!none && (
              <a className="soft" href={`https://x.com/intent/post?${new URLSearchParams({ text, url: env.siteUrl })}`} target="_blank" rel="noreferrer">Xに投稿<Icon name="out" size={18} /></a>
            )}
          </div>
          <p role="status" className="hint">{msg}</p>
        </Rise>
        <div className="stack">
          <button type="button" className="quiet" onClick={more}>ほかの3冊に会う</button>
          <button type="button" className="quiet" onClick={reset}>もう一度、振り返る</button>
        </div>
      </div>
    </div>
  );
}
