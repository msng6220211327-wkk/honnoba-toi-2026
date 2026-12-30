/** 日本語を、文節に近いまとまりに分ける。単語の途中で改行させないために使う */
export function phrases(text: string): string[] {
  if (!('Segmenter' in Intl)) return [...text];
  const out: string[] = [];
  let join = false;
  for (const { segment: s } of new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)) {
    const tail = /^[ぁ-んー、。?？!！」』)）…・]+$/.test(s);
    const prev = out[out.length - 1];
    const unit = prev !== undefined && /[0-9０-９]$/.test(prev) && /^[年月日回冊人歳]/.test(s);
    const closed = prev !== undefined && /[、。?？!！]$/.test(prev) && !/^[、。?？!！」』)）…]/.test(s);
    if (prev !== undefined && !closed && (join || unit || (tail && prev.length + s.length <= 12))) out[out.length - 1] += s;
    else out.push(s);
    join = /^[「『(（]$/.test(s);
  }
  return out;
}
