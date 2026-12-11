import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/extension';

// The live deployment, end to end, with Stripe in TEST mode (opt-in project
// `deployed`): E2E_SITE_URL=https://<host> E2E_SITE_TOKEN=<token> npx playwright test --project=deployed
// The token comes from the VM (no inbox needed):
//   gcloud compute ssh ast-proxy --zone us-central1-a --command \
//     'sudo sh -c "docker exec \$(docker ps -qf name=proxy-proxy) node admin.js session <email>"'
// One serial file (tests with different fixtures would run in separate workers,
// in no fixed order): the site, paying with Stripe's test card and the webhook
// activating Premium, one real Claude request through the service, the billing
// portal, the real extension (built with DEFAULT_SERVER_URL = E2E_SITE_URL)
// translating through it, and deleting an account from the account page.
// The subscribed account (E2E_SITE_TOKEN) stays subscribed between runs, so
// later runs skip Checkout (Stripe shows bot checks to repeated automated
// checkouts); deletion uses a second, free account (E2E_SITE_DELETE_TOKEN,
// e.g. from `session deploy-delete@example.com`). Deleting a paying account
// (Stripe customer deleted too) is covered by the server tests.

const site = (process.env.E2E_SITE_URL ?? '').replace(/\/+$/, '');
const token = process.env.E2E_SITE_TOKEN ?? '';
test.skip(!site || !token, 'set E2E_SITE_URL and E2E_SITE_TOKEN');
test.describe.configure({ mode: 'serial' });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', msg => msg.type() === 'error' && errors.push(msg.text()));
  page.on('pageerror', err => errors.push(err.message));
  return errors;
}

const signedIn = async (page: Page) => {
  await page.goto(`${site}/`);
  await page.evaluate(t => localStorage.setItem('translucent.session', t), token);
};

test('the live landing page loads over HTTPS with nothing blocked', async ({ context }) => {
  const page = await context.newPage();
  const errors = collectErrors(page);
  const res = await page.goto(`${site}/`);
  expect(res?.status()).toBe(200);
  expect(res?.headers()['content-security-policy']).toContain("default-src 'self'");
  await expect(page.locator('h1')).toHaveText('Let the meaning shine through.');
  await page.evaluate(() => Promise.all([...document.images].map(img => ((img.loading = 'eager'), img.decode().catch(() => undefined)))));
  expect(await page.evaluate(() => [...document.images].filter(i => !i.naturalWidth).length)).toBe(0);
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
  await page.screenshot({ path: test.info().outputPath('live-home.png'), fullPage: true });
  for (const path of ['/privacy', '/terms']) expect((await page.goto(`${site}${path}`))?.status()).toBe(200);
  expect(errors).toEqual([]);
});

test('subscribe to Premium with the Stripe test card; the webhook activates it', async ({ context }) => {
  test.setTimeout(240_000);
  const page = await context.newPage();
  await signedIn(page);
  await page.goto(`${site}/account?plan=premium`);
  await expect(page.locator('#signedIn')).toBeVisible();
  if ((await page.locator('#planName').textContent()) !== 'Premium') {
    await page.click('[data-plan="premium"]');
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
    // Stripe Checkout renders its form in a frame: find the frame with the card field.
    const card = async () => {
      for (const f of page.frames()) if (await f.getByRole('textbox', { name: 'Card number' }).count()) return f;
      return null;
    };
    await expect.poll(async () => !!(await card()), { timeout: 30_000 }).toBe(true);
    const form = (await card())!;
    await form.getByRole('textbox', { name: 'Card number' }).fill('4242 4242 4242 4242');
    await form.getByRole('textbox', { name: /Expiration/ }).fill('12 / 34');
    await form.getByRole('textbox', { name: 'Security code' }).fill('123');
    await form.getByRole('textbox', { name: 'Name on card' }).fill('Translucent Check');
    await form.getByRole('combobox', { name: /Country/ }).selectOption('US').catch(() => undefined);
    const zip = form.getByRole('textbox', { name: /ZIP|Postal/ });
    if (await zip.count()) await zip.fill('10001');
    await page.screenshot({ path: test.info().outputPath('stripe-checkout.png'), fullPage: true });
    await form.getByRole('button', { name: 'Subscribe' }).click();
    await page.waitForURL(`${site}/billing/done?result=success`, { timeout: 120_000 });
    await expect(page.locator('h1')).toHaveText("You're subscribed");
  }
  // The webhook sets the plan; give it a few seconds.
  await expect
    .poll(async () => {
      await page.goto(`${site}/account`);
      await expect(page.locator('#signedIn')).toBeVisible();
      return page.locator('#planName').textContent();
    }, { timeout: 60_000, intervals: [2_000, 5_000] })
    .toBe('Premium');
  await expect(page.locator('#hours')).toContainText('of 10.7 hours left this month');
  await page.screenshot({ path: test.info().outputPath('live-account-premium.png'), fullPage: true });
});

test('a subscriber gets a Claude translation through the hosted service', async ({ request }) => {
  const res = await request.post(`${site}/v1/translate/batch`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      sourceLang: 'ko',
      targetLang: 'en',
      lines: [{ id: 'L1', text: '우리 팀 또 조합이.. 뽀삐한테 좀 취약하긴 한데!', previous: [], next: [] }],
      video: { videoId: 'check', url: 'https://www.youtube.com/watch?v=check', title: '롤 솔랭', channel: 'stream', description: 'League of Legends solo queue' },
      topic: 'League of Legends solo queue stream',
      glossary: [{ source: '뽀삐', target: 'Poppy', note: 'champion' }],
    },
    timeout: 60_000,
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = await res.json();
  expect(body.translations).toHaveLength(1);
  expect(body.translations[0].text).toMatch(/Poppy/);
  const me = await (await request.get(`${site}/v1/me`, { headers: { authorization: `Bearer ${token}` } })).json();
  expect(me.usageUsd).toBeGreaterThan(0); // metered
});

test('Manage subscription opens the Stripe billing portal', async ({ context }) => {
  const page = await context.newPage();
  await signedIn(page);
  await page.goto(`${site}/account`);
  await page.click('#manage');
  await page.waitForURL(/billing\.stripe\.com/, { timeout: 60_000 });
  await expect(page.locator('body')).toContainText(/Premium/);
  await page.screenshot({ path: test.info().outputPath('stripe-portal.png'), fullPage: true });
});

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

test('an account can be deleted from the live account page; its session stops working', async ({ context, request }) => {
  const deleteToken = process.env.E2E_SITE_DELETE_TOKEN ?? '';
  test.skip(!deleteToken, 'set E2E_SITE_DELETE_TOKEN (a second account) to check deletion');
  const page = await context.newPage();
  await page.goto(`${site}/`);
  await page.evaluate(t => localStorage.setItem('translucent.session', t), deleteToken);
  await page.goto(`${site}/account`);
  await expect(page.locator('#signedIn')).toBeVisible();
  await page.click('#deleteStart');
  await page.click('#deleteYes');
  await expect(page.locator('#status')).toHaveText('Your account was deleted.');
  expect((await request.get(`${site}/v1/me`, { headers: { authorization: `Bearer ${deleteToken}` } })).status()).toBe(401);
});
