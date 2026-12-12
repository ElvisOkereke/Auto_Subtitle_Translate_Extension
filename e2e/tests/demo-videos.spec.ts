import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/extension';
import { CACHE, ROOT } from '../helpers/paths';
import { browserKind } from '../helpers/launch';
import { waitOutAds } from '../helpers/youtube';
import { dragBox, clearTranslationState } from '../helpers/subtitles';
import { recordCaptionsOnEveryLoad, waitForSpeechModel } from '../helpers/captions';
import { astTest } from '../helpers/bridge';
import { PREPARED_MODELS } from '../helpers/builtin';
import { encodeMp4, startScreencast } from '../helpers/screencast';

// Demo videos for posts (opt-in project `demo`): real YouTube in installed
// Chrome, the extension started the way a person does it (popup, box drawn with
// the mouse), recorded from Chrome's own screencast and encoded as 1080p MP4s
// into release/demos/. Premium clips translate through the live service:
//   E2E_BROWSER=chrome DEMO_TOKEN=<sign-in token of a subscribed account> npx playwright test --project=demo
// Each clip is ~30 s of playback (YouTube stops automated playback after ~40 s).

const OUT = path.join(ROOT, 'release', 'demos');
const PLAY_S = Number(process.env.DEMO_SECONDS ?? 30);
const LEAD_S = 8; // starts a little earlier so read-ahead has lines ready
const TOKEN = process.env.DEMO_TOKEN ?? '';
const BOX = { x: 0.2, y: 0.75, w: 0.6, h: 0.14 }; // IRELKING's subtitle area
// The busiest stretch of the hand-labelled timeline (14 lines in 36 s); both Subtitles clips use it, so they compare.
const SUBS = { id: '_zIrbXw-SVs', at: 547 };

test.skip(browserKind() !== 'chrome', 'demos use installed Chrome (E2E_BROWSER=chrome)');
// Headed (YouTube stops playback in headless Chrome), off-screen, and still painting.
const OFFSCREEN = ['--window-position=-2400,-2400', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding'];

async function openVideo(page: Page, id: string, at: number): Promise<void> {
  await page.goto(`https://www.youtube.com/watch?v=${id}&t=${Math.floor(at)}s`);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForSelector('video.html5-main-video', { timeout: 30_000 });
  await waitOutAds(page);
  await page.locator('.ytp-size-button').click({ timeout: 5000 }).catch(() => undefined); // theater mode: a wide player
  await page.evaluate(t => {
    const player = document.getElementById('movie_player') as any;
    player?.unMute?.();
    player?.setPlaybackQualityRange?.('hd1080', 'hd1080');
    const tracks: any[] = player?.getAvailableAudioTracks?.() ?? [];
    const original = tracks.find(tr => Object.values(tr ?? {}).some((x: any) => x && typeof x === 'object' && x.isAutoDubbed === false && /original/i.test(String(x.name ?? ''))));
    if (original) player.setAudioTrack(original);
    const v = document.querySelector('video.html5-main-video') as HTMLVideoElement;
    v.pause();
    v.currentTime = t;
  }, at);
  await page.mouse.move(1590, 890); // YouTube hides its controls when the pointer leaves the player
  await page.waitForTimeout(1500);
}

/** The video's on-screen rectangle (what the clip is cropped to). */
const videoRect = (page: Page) =>
  page.evaluate(() => {
    const r = (document.querySelector('video.html5-main-video') as HTMLVideoElement).getBoundingClientRect();
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    return { x, y, width: Math.min(innerWidth, r.right) - x, height: Math.min(innerHeight, r.bottom) - y };
  });

/** When each shown line first appeared (wall-clock seconds; the clip's frames use the same clock). */
const lineTimes: { text: string; at: number }[] = [];

/** Writes `<clip>.lines.json`: each line with the second it appears in the clip (for trimming and for writing posts). */
function writeLines(clip: string, frames: { t: number }[]): void {
  const t0 = frames[0]?.t ?? 0;
  fs.writeFileSync(clip.replace(/\.mp4$/, '.lines.json'), JSON.stringify(lineTimes.map(l => ({ at: +(l.at - t0).toFixed(1), text: l.text })), null, 1));
  lineTimes.length = 0;
}

/** Plays for `seconds` and returns the distinct lines the extension showed. */
async function playAndCollect(page: Page, seconds: number): Promise<string[]> {
  const t0 = await page.evaluate(() => (document.querySelector('video.html5-main-video') as HTMLVideoElement).currentTime);
  await page.evaluate(() => void (document.querySelector('video.html5-main-video') as HTMLVideoElement).play());
  const shown = new Set<string>();
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const text = await page.evaluate(() =>
      [...document.querySelectorAll('.ast-subtitle-text, #subtitle-overlay-extension .subtitle-text')].map(e => (e as HTMLElement).innerText.trim()).filter(Boolean).join(' / ')
    );
    if (text && !shown.has(text)) lineTimes.push({ text, at: Date.now() / 1000 });
    if (text) shown.add(text);
    await page.waitForTimeout(500);
  }
  const t1 = await page.evaluate(() => {
    const v = document.querySelector('video.html5-main-video') as HTMLVideoElement;
    v.pause();
    return v.currentTime;
  });
  console.log(`played ${(t1 - t0).toFixed(1)} s of video (${t0.toFixed(1)} -> ${t1.toFixed(1)})`);
  return [...shown];
}

async function startSubtitles(page: Page, openPopup: (p: Page) => Promise<Page>, popupShot?: string): Promise<void> {
  const popup = await openPopup(page);
  await popup.click('#modeSubtitles');
  await popup.selectOption('#subtitleLanguage', 'ko');
  await popup.click('#drawSubtitleBox');
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.body.style.cursor), { timeout: 15_000 }).toBe('crosshair');
  await page.waitForTimeout(600);
  await dragBox(page, BOX);
  await expect.poll(async () => (await astTest<{ state: string }>(page, 'mode.stats')).state, { timeout: 180_000 }).toBe('running');
  if (popupShot) await popup.screenshot({ path: popupShot }).catch(() => undefined);
  await popup.close().catch(() => undefined);
  await page.bringToFront();
}

const premium = async (configure: (s: Record<string, unknown>) => Promise<void>, sw: any) => {
  await configure({ translationProvider: 'subscription', claudeAccess: 'subscription', translationEngineMode: 'best', sourceLanguage: 'ko', subtitleLanguage: 'ko', targetLanguage: 'en' });
  await sw.evaluate((t: string) => chrome.storage.local.set({ accountToken: t }), TOKEN);
  await clearTranslationState(sw);
};

test.describe('Premium (live service)', () => {
  test.use({ mockTranslation: false, profileDir: path.join(CACHE, 'profile-youtube'), headed: true, extraArgs: OFFSCREEN });
  test.skip(!TOKEN, 'set DEMO_TOKEN (a subscribed account on the live service)');

  test('demo: burned-in Korean subtitles, translated in place', async ({ context, openPopup, configure, sw }) => {
    test.setTimeout(600_000);
    fs.mkdirSync(OUT, { recursive: true });
    await premium(configure, sw);
    const page = await context.newPage();
    await openVideo(page, SUBS.id, SUBS.at - LEAD_S);
    const cast = await startScreencast(page);
    await startSubtitles(page, openPopup, path.join(OUT, 'popup-subtitles.png'));
    const lines = await playAndCollect(page, PLAY_S + LEAD_S);
    const frames = await cast.stop();
    console.log(`${frames.length} frames; lines: ${JSON.stringify(lines)}`);
    encodeMp4(frames, path.join(OUT, 'translucent-subtitles-premium.mp4'), {
      crop: await videoRect(page),
      title: 'Korean subtitles burned into the video, translated in place  |  Translucent Premium',
    });
    writeLines(path.join(OUT, 'translucent-subtitles-premium.mp4'), frames);
    expect(lines.length, 'translations shown').toBeGreaterThan(4);
    expect(lines.join(' ')).not.toMatch(/[가-힣]{4}/); // English, not the Korean
  });

  test('demo: Korean esports commentary, live captions from the audio', async ({ context, openPopup, configure, sw }) => {
    test.setTimeout(1_500_000);
    fs.mkdirSync(OUT, { recursive: true });
    await premium(configure, sw);
    await recordCaptionsOnEveryLoad(context);
    const page = await context.newPage();
    await openVideo(page, 'PKf7Dzxeshs', 821 - LEAD_S);
    const popup = await openPopup(page);
    await popup.click('#modeAudio');
    await popup.click('#toggleButton');
    await expect(popup.locator('#toggleButton')).toHaveText('Stop live captions', { timeout: 60_000 });
    await popup.screenshot({ path: path.join(OUT, 'popup-audio.png') }).catch(() => undefined);
    await popup.close();
    await page.bringToFront();
    await waitForSpeechModel(page, 1_200_000);
    const cast = await startScreencast(page);
    const lines = await playAndCollect(page, PLAY_S + LEAD_S);
    const frames = await cast.stop();
    console.log(`${frames.length} frames; lines: ${JSON.stringify(lines)}`);
    encodeMp4(frames, path.join(OUT, 'translucent-audio-premium.mp4'), {
      crop: await videoRect(page),
      title: 'Korean esports commentary, captioned in English as it is spoken  |  Translucent Premium',
    });
    writeLines(path.join(OUT, 'translucent-audio-premium.mp4'), frames);
    expect(lines.length, 'captions shown').toBeGreaterThan(3);
  });
});

test.describe('Free (Chrome built-in translator)', () => {
  test.use({ mockTranslation: false, keepWelcome: true, headed: true, extraArgs: OFFSCREEN });

  test('demo: the free tier, no account or key', async ({ context, extensionId, openPopup, configure, sw }) => {
    test.setTimeout(900_000);
    fs.mkdirSync(OUT, { recursive: true });
    await configure({ translationProvider: 'builtin', translationEngineMode: 'fast', sourceLanguage: 'ko', subtitleLanguage: 'ko', targetLanguage: 'en' });
    await sw.evaluate((m: unknown) => chrome.storage.local.set({ setupState: m }), PREPARED_MODELS);
    const setup = await context.newPage();
    await setup.goto(`chrome-extension://${extensionId}/welcome.html`);
    await expect(setup.locator('#translatorState')).toHaveText('Not prepared', { timeout: 30_000 }); // the page has checked the translator
    await setup.click('#prepare'); // downloads the Korean language pack (a user click, as Chrome requires)
    await expect(setup.locator('#translatorState')).toHaveText('Ready', { timeout: 300_000 });
    await setup.close();

    const page = await context.newPage();
    await openVideo(page, SUBS.id, SUBS.at - LEAD_S);
    const cast = await startScreencast(page);
    await startSubtitles(page, openPopup, path.join(OUT, 'popup-free.png'));
    const lines = await playAndCollect(page, PLAY_S + LEAD_S);
    const frames = await cast.stop();
    console.log(`${frames.length} frames; lines: ${JSON.stringify(lines)}`);
    encodeMp4(frames, path.join(OUT, 'translucent-subtitles-free.mp4'), {
      crop: await videoRect(page),
      title: 'Free: Chrome built-in translator, on your computer, no account or key',
    });
    writeLines(path.join(OUT, 'translucent-subtitles-free.mp4'), frames);
    expect(lines.length, 'translations shown').toBeGreaterThan(4);
    expect(lines.join(' ')).not.toMatch(/^\[/); // not a stub
  });
});
