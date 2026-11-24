/**
 * Renders the brand images from their sources, so they can be regenerated:
 *   icons/icon.svg            -> icons/icon{16,32,48,128}.png
 *   HTML below + docs shots   -> store/promo-440x280.png, store/screenshot-*.png
 *   docs/images/*.png         -> docs/images/*.webp (the README's images; the PNGs are removed)
 *
 * Run `npx playwright test --project=docs` first (it writes docs/images/*.png
 * from the real extension), then: npx tsx scripts/brand-assets.ts
 * With no docs PNGs only the icons and the promo tile are rendered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(__dirname, '..');
const at = (...p: string[]) => path.join(ROOT, ...p);
const url = (...p: string[]) => pathToFileURL(at(...p)).href;
const WORK = at('e2e/.cache/brand');
const DOCS = at('docs/images');

const NAME = 'Translucent';
const TAGLINE = 'Let the meaning shine through.';

async function icons(): Promise<void> {
  const svg = fs.readFileSync(at('icons/icon.svg'));
  for (const size of [16, 32, 48, 128]) {
    await sharp(svg, { density: 72 * (size / 128) * 8 }).resize(size, size).png().toFile(at(`icons/icon${size}.png`));
  }
}

const fonts = `
@font-face { font-family: 'Atkinson'; font-weight: 400; src: url('${url('node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2')}'); }
@font-face { font-family: 'Atkinson'; font-weight: 700; src: url('${url('node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2')}'); }
* { box-sizing: border-box; margin: 0; }
body { font-family: 'Atkinson', system-ui, sans-serif; -webkit-font-smoothing: antialiased; overflow: hidden; }
.dark { background: radial-gradient(ellipse at 30% 0%, #262b36 0%, #14161c 70%); color: #eceef2; }
.light { background: #f3f4f7; color: #171a21; }
h1 { font-weight: 700; font-size: 46px; letter-spacing: -0.01em; text-align: center; }
.dark h1 { color: #ffd23f; }
.sub { font-size: 23px; text-align: center; margin-top: 8px; opacity: 0.78; }
.head { padding-top: 50px; }
.icon { width: 34px; height: 34px; }
`;

const promo = `<body class="dark" style="width:440px;height:280px;display:flex;flex-direction:column;justify-content:center;padding:0 36px">
  <div style="display:flex;align-items:center;gap:18px">
    <img src="${url('icons/icon.svg')}" style="width:96px;height:96px">
    <div style="font-weight:700;font-size:44px;letter-spacing:-0.01em">${NAME}</div>
  </div>
  <div style="margin-top:22px;align-self:flex-start;background:rgba(16,18,24,.92);color:#ffd23f;font-weight:700;font-size:21px;padding:8px 16px;border-radius:8px;border:1px solid rgba(255,255,255,.08)">${TAGLINE}</div>
  <div style="margin-top:12px;font-size:16px;opacity:.75">Translated audio and subtitles for any video</div>
</body>`;

/** The popup screenshot cut below its last row (the popup page is taller than its content). */
const popupImg = (src: string, width: number, shadow = '0 10px 30px rgba(0,0,0,.5)') =>
  `<div style="width:${width}px;height:${Math.round(width * (600 / 360) * 0.79)}px;overflow:hidden;border-radius:12px;box-shadow:${shadow}"><img src="${src}" style="display:block;width:100%"></div>`;

/** A browser window around a page screenshot, the extension's icon in the toolbar and its popup open. */
const browserWindow = (shot: string, popup: string, w: number) => `
  <div style="position:relative;width:${w}px;margin:34px auto 0;border-radius:12px;overflow:hidden;background:#202329;box-shadow:0 24px 60px rgba(0,0,0,.45)">
    <div style="height:34px;display:flex;align-items:center;gap:7px;padding:0 12px">
      <i style="width:11px;height:11px;border-radius:50%;background:#ff5f57"></i><i style="width:11px;height:11px;border-radius:50%;background:#febc2e"></i><i style="width:11px;height:11px;border-radius:50%;background:#28c840"></i>
      <span style="flex:1;height:20px;margin:0 14px;border-radius:10px;background:#2c3038"></span>
      <span style="width:26px;height:26px;border-radius:6px;background:#3a3f49;display:grid;place-items:center"><img src="${url('icons/icon.svg')}" style="width:22px"></span>
    </div>
    <img src="${shot}" style="display:block;width:100%">
    <div style="position:absolute;top:40px;right:14px">${popupImg(popup, 250)}</div>
  </div>`;

const doc = (name: string) => url('docs/images', `${name}.png`);

/** Store screenshots (1280x800) and the docs screenshots each one needs. */
const screenshots: { name: string; needs: string[]; body: () => string }[] = [
  {
    name: 'screenshot-1-subtitles',
    needs: ['subtitles-mode', 'popup-light'],
    body: () => `<body class="dark" style="width:1280px;height:800px"><div class="head">
      <h1>Translate subtitles burned into any video</h1>
      <p class="sub">Korean, Japanese, Chinese, Spanish and more, translated in place as you watch</p></div>
      ${browserWindow(doc('subtitles-mode'), doc('popup-light'), 950)}</body>`,
  },
  {
    name: 'screenshot-2-audio',
    needs: ['audio-mode', 'popup-audio'],
    body: () => `<body class="dark" style="width:1280px;height:800px"><div class="head">
      <h1>Understand what's said, as it's said</h1>
      <p class="sub">Audio mode captions the speech in the tab. On YouTube each line lands on its words.</p></div>
      ${browserWindow(doc('audio-mode'), doc('popup-audio'), 950)}</body>`,
  },
  {
    name: 'screenshot-3-setup',
    needs: ['setup-ready'],
    body: () => `<body class="light" style="width:1280px;height:800px"><div class="head">
      <h1>Free translation, set up in one click</h1>
      <p class="sub">Chrome's built-in translator and on-device models: nothing to pay, nothing to sign up for</p></div>
      <div style="width:820px;margin:44px auto 0;border-radius:14px;overflow:hidden;box-shadow:0 18px 50px rgba(23,26,33,.18);background:#fff">
        <img src="${doc('setup-ready')}" style="display:block;width:100%"></div></body>`,
  },
];

async function render(name: string, body: string, out: string, size: { width: number; height: number }): Promise<void> {
  const file = path.join(WORK, `${name}.html`);
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${fonts}</style>${body}`);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: size });
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: out });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(WORK, { recursive: true });
  await icons();
  await render('promo', promo, at('store/promo-440x280.png'), { width: 440, height: 280 });

  const have = (n: string) => fs.existsSync(path.join(DOCS, `${n}.png`));
  const ready = screenshots.filter(sc => sc.needs.every(have));
  if (ready.length < screenshots.length) {
    console.log('Some docs/images/*.png are missing: run `npx playwright test --project=docs` for every store screenshot.');
  }
  for (const sc of ready) await render(sc.name, sc.body(), at(`store/${sc.name}.png`), { width: 1280, height: 800 });
  if (!ready.length) return;
  // README images: WebP, the PNGs removed (setup-ready and popup-audio are only used by the store screenshots).
  for (const png of fs.readdirSync(DOCS).filter(f => f.endsWith('.png'))) {
    const src = path.join(DOCS, png);
    if (!['setup-ready.png', 'popup-audio.png'].includes(png)) await sharp(src).webp({ quality: 88 }).toFile(src.replace(/\.png$/, '.webp'));
    fs.rmSync(src);
  }
  console.log('Rendered icons, promo tile, store screenshots and README images.');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
