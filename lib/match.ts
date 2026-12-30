/** 書籍データベースの検索結果が、探している本と同じものかを判定する */

export const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\p{P}\p{S}\s]/gu, '')
    .replace(/ー/g, '');

/** 副題・巻次・版表示を落とした主書名 */
export const mainTitle = (s: string) => s.normalize('NFKC').split(/\s*[:;=/]\s*|\s+[-―—〜~]|[(\[〔【―—]/)[0].trim() || s;

export function sameTitle(wanted: string, found: string): boolean {
  const w = normalize(mainTitle(wanted));
  const f = normalize(mainTitle(found));
  if (!w || !f) return false;
  if (w === f || w === normalize(found) || normalize(wanted) === f) return true;
  // 副題が区切りなしで続く表記だけを許す。短い書名の前方一致は別の本を拾うので認めない
  return w.length >= 6 && normalize(found).startsWith(w);
}

const cleanAuthor = (s: string) =>
  s.replace(/[,、]?\s*\d{4}\s*-\s*(\d{4})?/g, '').replace(/\s*(著|編著|編|訳|作|文|監修|共著|原作|\[.*?\]|〔.*?〕)\s*$/g, '');

export function sameAuthor(wanted: string, found: string[]): boolean {
  const all = found.map((f) => normalize(cleanAuthor(f))).filter(Boolean);
  if (!all.length) return false;
  const full = normalize(cleanAuthor(wanted));
  if (full.length >= 2 && all.some((f) => f.includes(full) || (f.length >= 3 && full.includes(f)))) return true;
  // 翻訳書は「姓, 名」と「名・姓」が入れ替わるため、3文字以上の部分がすべて含まれるかを見る
  const parts = wanted.split(/[・\s=,.、]+/).map(normalize).filter((p) => p.length >= 3);
  return parts.length > 0 && all.some((f) => parts.every((p) => f.includes(p)));
}

export function toIsbn13(raw: string): string {
  const s = raw.normalize('NFKC').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (/^97[89]\d{10}$/.test(s)) return check13(s.slice(0, 12)) === s[12] ? s : '';
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((a, c, i) => a + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    return sum % 11 === 0 ? `978${s.slice(0, 9)}${check13(`978${s.slice(0, 9)}`)}` : '';
  }
  return '';
}

const check13 = (d: string) => String((10 - ([...d].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
