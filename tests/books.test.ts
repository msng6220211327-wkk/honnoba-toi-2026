import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { parseNdl, verifyBooks } from '../lib/books.ts';
import { sameAuthor, sameTitle, toIsbn13 } from '../lib/match.ts';
import { recommend } from '../lib/recommend.ts';
import type { VerifiedBook } from '../lib/types.ts';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('ISBNは検査数字まで確かめ、10桁は13桁に直す', () => {
  assert.equal(toIsbn13('978-4-16-390230-2'), '9784163902302');
  assert.equal(toIsbn13('978-4-16-390230-3'), '');
  assert.equal(toIsbn13('4-10-109205-2'), '9784101092058');
  assert.equal(toIsbn13('4-10-109205-3'), '');
});

test('書名は表記ゆれと副題を許し、別の本は通さない', () => {
  assert.ok(sameTitle('コンビニ人間', 'コンビニ人間'));
  assert.ok(sameTitle('自分ひとりの部屋', '自分ひとりの部屋 (平凡社ライブラリー)'));
  assert.ok(sameTitle('私とは何か――「個人」から「分人」へ', '私とは何か : 「個人」から「分人」へ'));
  assert.ok(!sameTitle('私とは何か', '私とは何かを問う心理学'));
  assert.ok(!sameTitle('こころ', 'こころの処方箋'));
});

test('著者は並び順や生没年のちがいを許し、別人は通さない', () => {
  assert.ok(sameAuthor('村田沙耶香', ['村田, 沙耶香, 1979-']));
  assert.ok(sameAuthor('アーヴィング・ゴッフマン', ['ゴッフマン, アーヴィング, 1922-1982']));
  assert.ok(!sameAuthor('村田沙耶香', ['村上, 春樹, 1949-']));
  assert.ok(!sameAuthor('村田沙耶香', []));
});

const XML = `<rss><channel><item><title>コンビニ人間</title><link>https://ndlsearch.ndl.go.jp/books/R1</link><author>村田沙耶香 著</author>
<dc:title>コンビニ人間</dc:title><dc:creator>村田, 沙耶香, 1979-</dc:creator><dc:publisher>文藝春秋</dc:publisher><dcterms:issued xsi:type="dcterms:W3CDTF">2016</dcterms:issued>
<dc:identifier xsi:type="dcndl:ISBN">978-4-16-390618-8</dc:identifier></item></channel></rss>`;

test('国会図書館サーチの結果を読み取る', () => {
  const [b] = parseNdl(XML);
  assert.equal(b.title, 'コンビニ人間');
  assert.equal(b.author, '村田 沙耶香');
  assert.equal(b.isbn, '9784163906188');
  assert.equal(b.year, '2016');
});

test('データベースで見つかった本だけが残り、書誌はデータベースの値になる', async () => {
  globalThis.fetch = (async (u: string) => {
    if (u.includes('ndlsearch')) return new Response(u.includes(encodeURIComponent('コンビニ人間')) ? XML : '<rss></rss>');
    if (u.includes('openbd')) return Response.json([{ summary: { cover: 'https://cover.example/x.jpg' }, onix: { CollateralDetail: { TextContent: [{ TextType: '03', Text: '紹介文' }] } } }]);
    return new Response('', { status: 429 });
  }) as typeof fetch;
  const r = await verifyBooks([{ title: 'コンビニ人間', author: '村田沙耶香', isbn: '', angle: '物語から', kind: '', scene: '' }, { title: '存在しない本', author: '架空太郎', isbn: '', angle: '', kind: '', scene: '' }], [], () => {});
  assert.equal(r.books.length, 1);
  assert.equal(r.down, false);
  assert.equal(r.books[0].publisher, '文藝春秋');
  assert.equal(r.books[0].description, '紹介文');
  assert.deepEqual(r.books[0].covers, ['https://cover.example/x.jpg']);
});

test('ほかが止まっていても、openBDで書名と著者が一致すれば残る。ISBNが別の本なら落とす', async () => {
  const bd: Record<string, object> = {
    '9784780801958': { summary: { title: 'まるわかり幼稚園ライフ', author: '西東桂子／著', publisher: 'ポット出版', pubdate: '2013-01', cover: 'https://cover.example/a.jpg' } },
    '9784101035413': { summary: { title: '暇と退屈の倫理学', author: '國分,功一郎,1974-', publisher: '新潮社', pubdate: '2022-01', cover: '' } },
  };
  globalThis.fetch = (async (u: string) => {
    if (!u.includes('openbd')) return new Response('', { status: 503 });
    return Response.json(new URL(u).searchParams.get('isbn')!.split(',').map((i) => bd[i] ?? null));
  }) as typeof fetch;
  const r = await verifyBooks(
    [
      { title: 'まるわかり幼稚園ライフ', author: '西東桂子', isbn: '978-4-7808-0195-8', angle: '', kind: '', scene: '' },
      { title: '暇と退屈の倫理学', author: '國分功一郎', isbn: '9784101035413', angle: '', kind: '', scene: '' },
      { title: 'まったく別の本', author: '國分功一郎', isbn: '9784101035413', angle: '', kind: '', scene: '' },
    ], [], () => {});
  assert.deepEqual(r.books.map((b) => [b.title, b.author, b.year]), [['まるわかり幼稚園ライフ', '西東桂子', '2013'], ['暇と退屈の倫理学', '國分 功一郎', '2022']]);
  assert.deepEqual(r.books.map((b) => b.covers.length), [1, 0]);
});

test('版がいくつかあれば、表紙のある版を選ぶ', async () => {
  const item = (isbn: string, year: string, img: boolean) => ({ volumeInfo: { title: 'コンビニ人間', authors: ['村田沙耶香'], publishedDate: year, imageLinks: img ? { thumbnail: `http://books.google.com/x?id=${isbn}&edge=curl` } : undefined, industryIdentifiers: [{ type: 'ISBN_13', identifier: isbn }] } });
  globalThis.fetch = (async (u: string) => {
    if (u.includes('googleapis')) return Response.json({ items: [item('9784167911300', '2018', false), item('9784163906188', '2016', true)] });
    if (u.includes('openbd')) return Response.json([null, null]);
    return new Response('', { status: 503 });
  }) as typeof fetch;
  const r = await verifyBooks([{ title: 'コンビニ人間', author: '村田沙耶香', isbn: '', angle: '', kind: '', scene: '' }], [], () => {});
  assert.equal(r.books[0].isbn, '9784163906188');
  assert.deepEqual(r.books[0].covers, ['https://books.google.com/x?id=9784163906188&fife=w480', 'https://books.google.com/x?id=9784163906188']);
});

test('データベースが全部止まっていたら、本を出さずにエラーにする', async () => {
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  const ask = (async () => ({ books: [{ title: 'コンビニ人間', author: '村田沙耶香', isbn: '', angle: '', kind: '', scene: '' }] })) as never;
  await assert.rejects(
    recommend({ dialogue: { seed: null, turns: [] }, exclude: [] }, ask, verifyBooks, () => {}),
    { code: 'BOOK_SOURCE' },
  );
});

test('AIが一覧にない本を選んでも、結果に入らない', async () => {
  const book = (id: string): VerifiedBook => ({ id, title: `本${id}`, author: 'a', publisher: '', year: '', isbn: id, description: '', covers: [], sources: [], angle: '', kind: '', scene: '' });
  let n = 0;
  const ask = (async () => (n++ ? { picks: [{ id: '1' }, { id: 'にせもの' }, { id: '2' }] } : { books: [{ title: 'x', author: 'y', isbn: '', angle: '', kind: '', scene: '' }] })) as never;
  const verify = async () => ({ books: ['1', '2', '3', '4', '5'].map(book), down: false });
  const got = await recommend({ dialogue: { seed: null, turns: [] }, exclude: [] }, ask, verify, () => {});
  assert.deepEqual(got.map((b) => b.id), ['1', '2']);
});
