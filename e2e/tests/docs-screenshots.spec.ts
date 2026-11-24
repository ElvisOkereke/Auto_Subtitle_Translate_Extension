import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/extension';
import { CACHE, ROOT } from '../helpers/paths';
import { browserKind } from '../helpers/launch';
import { readEnv } from '../helpers/env';
import { clearTranslationState, openFixture, startViaPopup } from '../helpers/subtitles';
import { fakeTranslator, PREPARED_MODELS } from '../helpers/builtin';
import { recordCaptions, waitForSpeechModel } from '../helpers/captions';
import { benchVideos, cutOffset } from '../bench/videos';

// Screenshots of the real extension for the README and the portfolio
// (docs/images/). Real DeepL translates (DEEPL_API_KEY in .env). Opt-in:
//   npx playwright test --project=docs
const key = readEnv('DEEPL_API_KEY');
const OUT = path.join(ROOT, 'docs/images');
test.use({ mockTranslation: false, keepWelcome: true, profileDir: path.join(CACHE, `profile-subtitles-${browserKind()}`) });
test.skip(!key, 'DEEPL_API_KEY not set in .env');
test.describe.configure({ mode: 'serial' });

const shot = async (page: Page, name: string, opts: Parameters<Page['screenshot']>[0] = {}) => {
  fs.mkdirSync(OUT, { recursive: true });
  await page.mouse.move(page.viewportSize()!.width - 1, page.viewportSize()!.height - 1); // no hover states in the picture
  await page.screenshot({ ...opts, path: path.join(OUT, `${name}.png`) });
};

test('subtitles mode on a video, with the popup and the debug panel', async ({ context, fixtureURL, openPopup, configure, sw }) => {
  test.setTimeout(300_000);
  await configure({ translationProvider: 'deepl', deeplApiKey: key, targetLanguage: 'en', subtitleLanguage: 'ko', translationEngineMode: 'fast', theme: 'light' });
  await clearTranslationState(sw);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFixture(page, fixtureURL, 's1');
  const popup = await startViaPopup(page, openPopup);
  // Play into a line ("우리 팀 또 조합이.. 뽀삐한테 좀 취약하긴 한데!", 2.93-5.67 s) and pause on it once its English is up.
  await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).play());
  await page.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement).currentTime >= 4.2, null, { timeout: 60_000 });
  await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).pause());
  const overlay = page.locator('.ast-subtitle-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay).not.toHaveText(/[가-힣]/);
  await page.mouse.move(1279, 1); // no cursor in the picture
  await page.waitForTimeout(600); // fade-in done
  await shot(page, 'subtitles-mode');

  await sw.evaluate(m => chrome.storage.local.set({ setupState: m }), PREPARED_MODELS); // no "Prepare now" hint in the picture
  await popup.setViewportSize({ width: 360, height: 600 });
  await popup.reload();
  await expect(popup.locator('#captionBar')).toContainText(/Korean/i, { timeout: 10_000 });
  await shot(popup, 'popup-light');
  await configure({ theme: 'dark' });
  await popup.reload();
  await expect(popup.locator('html')).toHaveAttribute('data-theme', 'dark');
  await shot(popup, 'popup-dark');

  await sw.evaluate(() => chrome.storage.local.set({ debugPanel: true }));
  await page.bringToFront();
  await page.waitForTimeout(2500); // the panel appears and fills in
  await shot(page, 'debug-panel');
  await sw.evaluate(() => chrome.storage.local.set({ debugPanel: false }));
});

// Audio mode on a real Japanese football commentary clip (MediaSource, like YouTube), real Whisper
// and real DeepL. The captions profile has the speech model cached.
const AUDIO_VIDEO = benchVideos.find(v => v.id === '5INsXNUaRdE')!;
test.describe('audio', () => {
  test.use({ profileDir: path.join(CACHE, `profile-captions-${browserKind()}`) });

  test('audio mode on a video, with the popup', async ({ context, fixtureURL, openPopup, configure }) => {
    test.skip(!fs.existsSync(path.join(CACHE, 'videos', `${AUDIO_VIDEO.id}.b.audio.webm`)), 'local copy missing: npm run fixtures:video');
    test.setTimeout(420_000);
    await configure({ translationProvider: 'deepl', deeplApiKey: key, sourceLanguage: 'ja', targetLanguage: 'en', translationEngineMode: 'fast', theme: 'dark' });
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${fixtureURL}/video-subs.html?v=${AUDIO_VIDEO.id}&file=${AUDIO_VIDEO.id}&stretch=b&container=webm`);
    await page.waitForFunction(() => (window as any).__fixture.video.readyState >= 1);
    await recordCaptions(page); // also reports "speech model ready"
    const from = AUDIO_VIDEO.start - cutOffset(AUDIO_VIDEO);
    await page.evaluate(t => {
      const v = document.querySelector('video')!;
      v.muted = false; // a muted tab captures silence
      v.volume = 1;
      v.pause();
      v.currentTime = t;
    }, from);
    const popup = await openPopup(page);
    await popup.click('#toggleButton');
    await expect(popup.locator('#toggleButton')).toHaveText('Stop live captions');
    await waitForSpeechModel(page);
    const overlay = page.locator('#subtitle-overlay-extension');
    await expect(overlay).toHaveAttribute('data-path', 'read-ahead', { timeout: 120_000 });
    await expect.poll(async () => Number(await overlay.getAttribute('data-ra-scheduled')), { timeout: 240_000 }).toBeGreaterThanOrEqual(3);
    await page.evaluate(() => document.querySelector('video')!.play());
    // Pause, a few seconds in, the moment exactly one full caption line is up (pausing in the page so the frame matches).
    await page.waitForFunction(t => {
      const v = document.querySelector('video')!;
      const lines = [...document.querySelectorAll('#subtitle-overlay-extension .subtitle-text')].map(e => e.textContent ?? '');
      if (v.currentTime < t || lines.length !== 1 || lines[0].length < 60 || !/[.,!?]$/.test(lines[0].trim())) return false;
      v.pause();
      return true;
    }, from + 6, { timeout: 90_000, polling: 100 });
    await page.mouse.move(1279, 1);
    await page.waitForTimeout(400);
    await shot(page, 'audio-mode');

    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.reload();
    await expect(popup.locator('#captionBar')).toContainText(/Live captions on/i, { timeout: 10_000 });
    await shot(popup, 'popup-audio');
    await popup.click('#toggleButton');
  });
});

test('the setup page', async ({ context, extensionId, configure }) => {
  await configure({ theme: 'light', speechModel: 'turbo', subtitleLanguage: 'ko', targetLanguage: 'en' });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1100, height: 1000 });
  await page.goto(`chrome-extension://${extensionId}/welcome.html`);
  await expect(page.locator('#gpuStatus')).not.toHaveText('Checking your graphics card…');
  await shot(page, 'setup-page');
});

test('the setup page, all prepared (store listing)', async ({ context, extensionId, configure, sw }) => {
  await configure({ theme: 'light', speechModel: 'turbo', subtitleLanguage: 'ko', sourceLanguage: 'auto', targetLanguage: 'en' });
  await sw.evaluate(m => chrome.storage.local.set({ setupState: m }), PREPARED_MODELS);
  const page = await context.newPage();
  await fakeTranslator(page, 'available'); // as after "Download and prepare" in Chrome
  await page.setViewportSize({ width: 1100, height: 1000 });
  await page.goto(`chrome-extension://${extensionId}/welcome.html`);
  await expect(page.locator('#allSet')).toBeVisible();
  await page.waitForTimeout(600); // progress bars finish filling
  await page.locator('.step').nth(1).screenshot({ path: path.join(OUT, 'setup-ready.png') }); // "Download and prepare", all ready
});
