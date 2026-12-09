import { test, expect } from '../helpers/extension';

// The real extension against the live deployment (opt-in project `deployed`;
// same E2E_SITE_URL / E2E_SITE_TOKEN as deployed.spec.ts, run after it so the
// account is subscribed). The build must have DEFAULT_SERVER_URL = E2E_SITE_URL.
const site = (process.env.E2E_SITE_URL ?? '').replace(/\/+$/, '');
const token = process.env.E2E_SITE_TOKEN ?? '';
test.skip(!site || !token, 'set E2E_SITE_URL and E2E_SITE_TOKEN');

test('a subscriber signed in to the extension translates through the live service with Claude', async ({ context, extensionId, fixtureURL, openPopup, configure, sw }) => {
  test.setTimeout(120_000);
  await configure({ translationProvider: 'subscription', claudeAccess: 'subscription', translationEngineMode: 'best', targetLanguage: 'en' });
  await sw.evaluate(t => chrome.storage.local.set({ accountToken: t }), token);

  const page = await context.newPage();
  await page.goto(`${fixtureURL}/screen-translate.html`);
  const popup = await openPopup(page);
  await popup.click('#openSettings');
  await expect(popup.locator('#accountPlan')).toContainText('Premium');
  await expect(popup.locator('#accountUsage')).toContainText('of 10.7 hours left this month');
  await popup.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished))); // the settings view slides in
  await popup.screenshot({ path: test.info().outputPath('live-popup-account.png'), fullPage: true });

  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extensionId}/popup.html`);
  const video = { videoId: 'live-check', url: 'https://www.youtube.com/watch?v=live-check', title: '롤 솔랭 하이라이트', channel: 'stream', description: 'League of Legends solo queue' };
  const r = await ext.evaluate(
    video => chrome.runtime.sendMessage({ type: 'TRANSLATE_SUBTITLE_LINE', tier: 'best', text: '뽀삐 나왔네', sourceLang: 'ko', previousLines: [], nextLines: [], priority: 'live', video }),
    video
  );
  expect(r, JSON.stringify(r)).toMatchObject({ success: true, engine: 'claude' });
  expect(r.translatedText).toMatch(/Poppy/i);
});
