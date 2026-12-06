// Builds the website (web/ + src/site/*.ts) into server/dist/site, which the
// hosted server serves at / (server/src/site.ts). Usage: node scripts/build-web.mjs [outDir]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, process.argv[2] ?? 'server/dist/site');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
fs.mkdirSync(path.join(out, 'images'), { recursive: true });

await build({
  entryPoints: { account: path.join(root, 'src/site/account.ts'), 'billing-done': path.join(root, 'src/site/billingDone.ts') },
  outdir: out,
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  logLevel: 'warning',
});

const copy = (from, to) => fs.copyFileSync(path.join(root, from), path.join(out, to));
for (const file of fs.readdirSync(path.join(root, 'web'))) {
  if (/\.(html|css)$/.test(file)) copy(`web/${file}`, file);
}
copy('icons/icon.svg', 'icon.svg');
copy('icons/icon128.png', 'icon128.png');
for (const image of ['subtitles-mode.webp', 'audio-mode.webp', 'popup-light.webp']) copy(`docs/images/${image}`, `images/${image}`);
for (const image of fs.readdirSync(path.join(root, 'web/images'))) copy(`web/images/${image}`, `images/${image}`);
const fonts = 'node_modules/@fontsource/atkinson-hyperlegible/files';
copy(`${fonts}/atkinson-hyperlegible-latin-400-normal.woff2`, 'fonts/atkinson-400.woff2');
copy(`${fonts}/atkinson-hyperlegible-latin-700-normal.woff2`, 'fonts/atkinson-700.woff2');
console.log(`website built in ${path.relative(root, out)}`);
