import { mainTitle, normalize, sameAuthor, sameTitle, toIsbn13 } from './match.ts';
import type { VerifiedBook } from './types.ts';

/** isbn はAIの記憶なので手がかりにしか使わない。書名と著者がデータベースと一致したときだけ採用する */
type Wanted = { title: string; author: string; isbn: string; angle: string; kind: string; scene: string };
type Hit = Omit<VerifiedBook, 'id' | 'angle' | 'kind' | 'scene' | 'sources' | 'covers'> & { cover: string } & { link: string; label: string };
/** down = データベースにつながらなかった。none = つながったが見つからなかった */
type Lookup = { hits: Hit[]; down: boolean; why?: string };
const failed = (e: unknown): Lookup => ({ hits: [], down: true, why: /^\w+ \d+/.test((e as Error).message) ? (e as Error).message : (e as Error).name });

const TIMEOUT = 9000;
const NDL_BUDGET = 12_000;
/** これだけの種類が見つかれば、国会図書館には聞かない */
const ENOUGH = 3;
/** 日本で出た本だけにする。海外で出た翻訳版を拾わないため */
const japanese = (isbn: string) => isbn.startsWith('9784');
const get = (url: string, timeout = TIMEOUT) => fetch(url, { signal: AbortSignal.timeout(timeout), headers: { accept: '*/*' } });

const unescape = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

const tags = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => unescape(m[1]));

/** 国立国会図書館サーチ(OpenSearch) */
export function parseNdl(xml: string): (Hit & { authors: string[] })[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const isbn = [...item.matchAll(/<dc:identifier[^>]*ISBN[^>]*>([^<]+)</g)].map((m) => toIsbn13(m[1])).find(Boolean) ?? '';
    const authors = [...tags(item, 'dc:creator'), ...tags(item, 'author')];
    return {
      title: tags(item, 'dc:title')[0] || tags(item, 'title')[0] || '',
      authors,
      author: tags(item, 'dc:creator').slice(0, 2).map(tidyAuthor).join('、') || tags(item, 'author')[0] || '',
      publisher: tags(item, 'dc:publisher')[0] ?? '',
      year: (tags(item, 'dcterms:issued')[0] || tags(item, 'dc:date')[0] || '').match(/\d{4}/)?.[0] ?? '',
      isbn,
      description: '',
      cover: '',
      link: tags(item, 'link')[0] ?? '',
      label: '国立国会図書館サーチ',
    };
  });
}

/** 「村田, 沙耶香, 1979-」を「村田 沙耶香」にする */
const tidyAuthor = (s: string) => {
  const t = s.replace(/[,、]?\s*\d{4}\s*-\s*(\d{4})?\s*$/, '').trim();
  return /[ァ-ヶ]/.test(t) ? t.split(/,\s*/).reverse().join('・') : t.replace(/,\s*/g, ' ');
};

async function ndl(w: Wanted): Promise<Lookup> {
  const search = async (withAuthor: boolean) => {
    const q = new URLSearchParams({ title: mainTitle(w.title), mediatype: 'books', cnt: '20' });
    if (withAuthor) q.set('creator', w.author);
    const r = await get(`https://ndlsearch.ndl.go.jp/api/opensearch?${q}`, 15_000);
    if (!r.ok) throw new Error(`ndl ${r.status}`);
    return parseNdl(await r.text()).filter((h) => h.isbn && sameTitle(w.title, h.title) && sameAuthor(w.author, h.authors));
  };
  try {
    const first = await search(true);
    return { hits: first.length ? first : await search(false), down: false };
  } catch (e) {
    return failed(e);
  }
}

type GoogleItem = {
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publisher?: string;
    publishedDate?: string;
    description?: string;
    infoLink?: string;
    imageLinks?: { thumbnail?: string };
    industryIdentifiers?: { type: string; identifier: string }[];
  };
};

/** 著者名の表記ゆれで見つからないことがあるので、だめなら書名と著者名をならべてもう一度さがす */
async function google(w: Wanted): Promise<Lookup> {
  const first = await googleBy(w, `intitle:${mainTitle(w.title)} inauthor:${w.author}`);
  return first.down || first.hits.some((h) => japanese(h.isbn)) ? first : googleBy(w, `${mainTitle(w.title)} ${w.author}`);
}

async function googleBy(w: Wanted, query: string): Promise<Lookup> {
  const q = new URLSearchParams({ q: query, maxResults: '20', country: 'JP' });
  if (process.env.GOOGLE_BOOKS_API_KEY) q.set('key', process.env.GOOGLE_BOOKS_API_KEY);
  try {
    const r = await get(`https://www.googleapis.com/books/v1/volumes?${q}`);
    if (!r.ok) {
      const e = (await r.json().catch(() => null)) as { error?: { errors?: { reason?: string }[]; details?: { reason?: string }[] } } | null;
      throw new Error(`google ${r.status} ${e?.error?.details?.find((d) => d.reason)?.reason ?? e?.error?.errors?.[0]?.reason ?? ''}`.trim());
    }
    const items = ((await r.json()) as { items?: GoogleItem[] }).items ?? [];
    const hits = items.flatMap(({ volumeInfo: v }) => {
      const isbn = (v?.industryIdentifiers ?? []).map((x) => toIsbn13(x.identifier)).find(Boolean);
      if (!v?.title || !isbn || !sameTitle(w.title, v.title) || !sameAuthor(w.author, v.authors ?? [])) return [];
      return [
        {
          title: v.title,
          author: (v.authors ?? []).slice(0, 2).join('、'),
          publisher: v.publisher ?? '',
          year: v.publishedDate?.slice(0, 4) ?? '',
          isbn,
          description: v.description ?? '',
          cover: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:').replace('&edge=curl', '') ?? '',
          link: `https://books.google.co.jp/books?vid=ISBN${isbn}`,
          label: 'Google ブックス',
        },
      ];
    });
    return { hits, down: false };
  } catch (e) {
    return failed(e);
  }
}

type OpenBd = {
  summary?: { title?: string; author?: string; publisher?: string; pubdate?: string; cover?: string };
  onix?: { CollateralDetail?: { TextContent?: { TextType?: string; Text?: string }[] } };
} | null;

/** openBD: 紹介文と表紙で補う。ISBNの手がかりがあれば実在確認にも使う */
async function openBd(isbns: string[]): Promise<Map<string, Hit & { authors: string[] }>> {
  const map = new Map<string, Hit & { authors: string[] }>();
  if (!isbns.length) return map;
  try {
    const r = await get(`https://api.openbd.jp/v1/get?isbn=${isbns.join(',')}`);
    if (!r.ok) return map;
    ((await r.json()) as OpenBd[]).forEach((b, i) => {
      if (!b) return;
      const texts = b.onix?.CollateralDetail?.TextContent ?? [];
      const text = texts.find((t) => t.TextType === '03') ?? texts.find((t) => t.TextType === '02');
      // 「岸見,一郎,1956- 古賀,史健,1973-」「西東桂子／著」の2通りの書き方がある
      const authors = (b.summary?.author ?? '').split(/(?<=\d{4}-(?:\d{4})?)\s+/).map((a) => a.replace(/[／/].*$/, '').trim()).filter(Boolean);
      map.set(isbns[i], {
        title: b.summary?.title ?? '',
        authors,
        author: authors.slice(0, 2).map(tidyAuthor).join('、'),
        publisher: b.summary?.publisher ?? '',
        year: b.summary?.pubdate?.match(/\d{4}/)?.[0] ?? '',
        isbn: isbns[i],
        description: unescape(text?.Text ?? ''),
        cover: b.summary?.cover ?? '',
        link: `https://www.hanmoto.com/bd/isbn/${isbns[i]}`,
        label: '版元ドットコム',
      });
    });
  } catch {
    /* つながらなければ、ほかのデータベースの結果だけで続ける */
  }
  return map;
}

/** Google ブックスの画像は初期値だと幅128pxなので、大きいものを頼む */
const sharp = (u: string) => (u.includes('books.google.') ? `${u}&fife=w480` : u);

export async function verifyBooks(
  wanted: Wanted[],
  excludeIsbn: string[],
  onFound: () => void,
): Promise<{ books: VerifiedBook[]; down: boolean; why?: string }> {
  const usable = (l: Lookup) => l.hits.filter((h) => japanese(h.isbn) && !excludeIsbn.includes(h.isbn));
  const fromGoogle = await Promise.all(
    wanted.map(async (w) => {
      const l = await google(w);
      if (usable(l).length) onFound();
      return l;
    }),
  );
  // 国会図書館は返事が遅いので、Googleで足りないときだけ、見つからなかった本を一度に3件ずつ聞く
  const fromNdl: Lookup[] = [];
  const waiting = [...wanted.keys()].filter((k) => !usable(fromGoogle[k]).length);
  const kinds = new Set(wanted.flatMap((w, k) => (usable(fromGoogle[k]).length ? [w.kind || k] : [])));
  if (kinds.size < ENOUGH) {
    const until = Date.now() + NDL_BUDGET;
    let misses = 0;
    const worker = async () => {
      while (waiting.length && misses < 3 && Date.now() < until) {
        const k = waiting.shift()!;
        const l = await ndl(wanted[k]);
        fromNdl[k] = l;
        misses = l.down ? misses + 1 : 0;
        if (usable(l).length) onFound();
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all([worker(), worker(), worker()]), new Promise((r) => { timer = setTimeout(r, NDL_BUDGET); })]);
    clearTimeout(timer);
  }
  const looked = wanted.map((w, k) => {
    const g = fromGoogle[k];
    const n: Lookup = fromNdl[k] ?? { hits: [], down: true };
    return { w, hits: [...usable(n), ...usable(g)], down: n.down && g.down };
  });
  const count = (l: Lookup[]) => `${l.filter((x) => x && usable(x).length).length}/${l.filter(Boolean).length}`;
  const why = `google ${count(fromGoogle)}, ndl ${count(fromNdl)} ${[...new Set([...fromGoogle, ...fromNdl].flatMap((l) => l?.why ?? []))].join(', ')}`.trim();
  const hints = wanted.map((w) => toIsbn13(w.isbn)).filter((x) => japanese(x) && !excludeIsbn.includes(x));
  const bd = await openBd([...new Set([...looked.flatMap((l) => l.hits.map((h) => h.isbn)), ...hints])]);

  const books = new Map<string, VerifiedBook>();
  for (const { w, hits: found } of looked) {
    const hint = bd.get(toIsbn13(w.isbn));
    const hintOk = hint && sameTitle(w.title, hint.title) && sameAuthor(w.author, hint.authors);
    const hits = hintOk ? [...found, hint] : found;
    if (!hits.length) continue;
    if (!found.length) onFound();
    // 版が違えば表紙も違うので、画像は必ず同じISBNのものだけを使う
    const covers = (isbn: string) => [
      ...new Set([bd.get(isbn)?.cover, ...hits.filter((h) => h.isbn === isbn).flatMap((h) => [sharp(h.cover), h.cover])].filter((u): u is string => !!u?.startsWith('https://'))),
    ];
    // 書名がそのまま一致する版、表紙のある版、新しい版(手に入りやすい)の順に選ぶ
    const exact = (h: Hit) => Number(normalize(h.title) === normalize(w.title));
    const best = [...hits].sort((a, b) => exact(b) - exact(a) || Number(covers(b.isbn).length > 0) - Number(covers(a.isbn).length > 0) || b.year.localeCompare(a.year))[0];
    const same = [...hits.filter((h) => h.isbn === best.isbn), ...(bd.has(best.isbn) ? [bd.get(best.isbn)!] : [])];
    const images = covers(best.isbn);
    if (process.env.NDL_COVERS === '1') images.push(`https://ndlsearch.ndl.go.jp/thumbnail/${best.isbn}.jpg`);
    books.set(best.isbn, {
      id: best.isbn,
      title: best.title,
      // 著者の照合は済んでいるので、ローマ字だけの表記は日本語の名前に置きかえる
      author: /[ぁ-んァ-ヶ一-龠]/.test(best.author) ? best.author : w.author,
      publisher: same.find((h) => h.publisher)?.publisher ?? '',
      year: best.year,
      isbn: best.isbn,
      description: [...same].reverse().find((h) => h.description)?.description ?? hits.find((h) => h.description)?.description ?? '',
      covers: images,
      angle: w.angle,
      kind: w.kind,
      scene: w.scene,
      sources: [
        ...new Map(same.filter((h) => h.link.startsWith('https://') && (h.label !== '版元ドットコム' || same.length === 1 || h === best)).map((h) => [h.label, { label: h.label, url: h.link }])).values(),
        { label: '近くの図書館で探す(カーリル)', url: `https://calil.jp/book/${best.isbn}` },
      ],
    });
  }
  return { books: [...books.values()], down: !books.size && looked.length > 0 && looked.every((l) => l.down), why };
}
