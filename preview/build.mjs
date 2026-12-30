import { build } from 'esbuild';
import { cp, mkdir, writeFile, readFile } from 'node:fs/promises';

const out = new URL('./dist/', import.meta.url).pathname;
await mkdir(out, { recursive: true });
await build({
  entryPoints: [new URL('./entry.tsx', import.meta.url).pathname],
  bundle: true, format: 'esm', target: 'es2022', jsx: 'automatic', charset: 'utf8', minifySyntax: true, minifyWhitespace: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: `${out}app.js`,
});
await cp(new URL('../public/img/', import.meta.url), `${out}img/`, { recursive: true });
await cp(new URL('../app/globals.css', import.meta.url), `${out}app.css`);
const fonts = (await readFile(new URL('../app/layout.tsx', import.meta.url), 'utf8')).match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/)[0];
await writeFile(`${out}index.html`, `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>問いの続き 2026</title>
<meta name="claude:search" content="ホンノバの年末特別企画のプレビュー。今年心に残ったことをAIとの対話で振り返り、話を受けとめてもらったうえで、同じことを考え続けてきた人の本3冊に出会う全画面のストーリー形式のページ。黄色や珊瑚色の画面に、輪郭のゆれるキャラクターが動く。年間まとめ、選書、振り返り診断。">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="${fonts.replace(/&/g, '&amp;')}">
<link rel="stylesheet" href="./app.css">
</head>
<body>
<div id="root"><main class="app boot"><h1 class="title big">2026年、心がざわついたこと。</h1></main></div>
<script type="module" src="./app.js"></script>
</body>
</html>
`);
