/**
 * 貼り付けた文章を、端末の中だけで文に分け、心が動いた手がかりのある文を選ぶ。
 * AIには番号つきの文を渡し、番号で答えてもらう。書き写させないので速く、根拠は必ず元の文のままになる。
 */
const MAX_LINES = 70;
const MAX_CHARS = 160;

const CLUES: [RegExp, number][] = [
  [/モヤ|もやもや|違和感|引っかか|ひっかか|納得(でき|が)|腑に落ち|割り切れ/, 5],
  [/悩|迷|葛藤|矛盾|不安|怖|悔し|苦し|つら|辛|疲れ|寂し|さみし|孤独|怒|焦|罪悪感|後悔/, 4],
  [/感動|夢中|好き|楽し|嬉し|うれし|わくわく|ワクワク|面白|没頭|憧れ|誇ら/, 4],
  [/なぜ|どうして|とは何|不思議|疑問|問い|知りた|気にな|関心|興味/, 4],
  [/繰り返|くり返|何度も|一貫|共通|ずっと|いつも|根底|背後|本当は/, 3],
  [/大切|大事|価値観|こだわ|求め|願|らしさ|意味/, 2],
];

export const toLines = (text: string): string[] => {
  const all = [
    ...new Set(
      text
        .replace(/^\s*#.*$/gm, '')
        .split(/\n+|(?<=[。！？!?])/)
        // 箇条書きなどの記号を落とす
        .map((l) => l.replace(/^[\s>*・•\-–—]+|^\s*\d+[.)．、]\s*/g, '').replace(/\*\*|__|`/g, '').trim())
        .filter((l) => l.length >= 8 && !/[:：]$/.test(l) && !/^https?:/.test(l))
        .map((l) => (l.length > MAX_CHARS ? `${l.slice(0, MAX_CHARS - 1)}…` : l)),
    ),
  ];
  if (all.length <= MAX_LINES) return all;
  const keep = new Set(rank(all).slice(0, MAX_LINES));
  return all.filter((l) => keep.has(l));
};

const score = (l: string) => CLUES.reduce((n, [re, w]) => n + (re.test(l) ? w : 0), 0) + (l.length >= 18 && l.length <= 90 ? 1 : 0);

/** 手がかりの多い順。同点なら文章に出てきた順 */
export const rank = (lines: string[]): string[] => lines.map((l, i) => ({ l, i, s: score(l) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.l);

/** 書きかけのJSONから、書き終わった候補だけを取り出す */
export function finished(text: string, count: number): { text: string; lines: number[] }[] {
  return (text.match(/\{[^{}]*\}/g) ?? []).flatMap((m) => {
    try {
      const v = JSON.parse(m) as { text?: unknown; lines?: unknown };
      if (typeof v.text !== 'string' || !v.text.trim() || !Array.isArray(v.lines)) return [];
      return [{ text: v.text.trim(), lines: v.lines.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= count).slice(0, 2) }];
    } catch {
      return [];
    }
  });
}
