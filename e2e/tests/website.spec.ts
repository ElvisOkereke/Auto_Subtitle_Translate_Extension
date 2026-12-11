import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/extension';

// The website (web/), served by the real server code (server/) with the dev
// outbox and a fake Stripe: landing page, pricing to account, sign in with the
// emailed code, subscribe, manage, sign out, and the page Stripe returns to.

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', err => errors.push(err.message));
  return errors;
}

async function signIn(page: Page, email: string, code: () => string) {
  await page.fill('#email', email);
  await page.click('#sendCode');
  await expect(page.locator('#codeForm')).toBeVisible();
  await page.fill('#code', code());
  await page.click('#signIn');
  await expect(page.locator('#signedIn')).toBeVisible();
}

test.describe('Website', () => {
  test('the landing page renders in light, dark and phone width, with nothing blocked', async ({ context, localProxy }) => {
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${localProxy.url}/`);
    await expect(page.locator('h1')).toHaveText('Let the meaning shine through.');
    await expect(page.locator('#pricing .plan')).toHaveCount(3);
    await expect(page.locator('#pricing')).toContainText('$9.99');
    await expect(page.locator('#pricing')).toContainText('$19.99');
    // Every image and the brand font loaded (the content security policy allows only this origin).
    await page.evaluate(() => Promise.all([...document.images].map(img => (img.loading = 'eager', img.decode().catch(() => undefined)))));
    const broken = await page.evaluate(() => [...document.images].filter(img => !img.naturalWidth).map(img => img.src));
    expect(broken).toEqual([]);
    expect(await page.evaluate(async () => (await document.fonts.ready, document.fonts.check('700 16px "Atkinson Hyperlegible"')))).toBe(true);
    // The headline is readable from the first frame (only the caption bar fades in behind it).
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
    await page.screenshot({ path: test.info().outputPath('home-light.png'), fullPage: true });

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: test.info().outputPath('home-dark.png'), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); // no sideways scrolling
    await page.screenshot({ path: test.info().outputPath('home-phone.png'), fullPage: true });

    for (const path of ['/privacy', '/terms']) {
      const res = await page.goto(`${localProxy.url}${path}`);
      expect(res?.status()).toBe(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    await page.screenshot({ path: test.info().outputPath('terms-phone.png'), fullPage: true });
    expect((await page.goto(`${localProxy.url}/no-such-page`))?.status()).toBe(404);
    expect(errors.filter(e => !/404/.test(e))).toEqual([]);
  });

  test('pricing to checkout: pick Premium, sign in with the emailed code, subscribe', async ({ context, localProxy }) => {
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(`${localProxy.url}/#pricing`);
    await page.click('text=Choose Premium');
    await expect(page).toHaveURL(/\/account\?plan=premium$/);
    await expect(page.locator('#signedOut')).toBeVisible();

    // A wrong code is explained, and the right one signs in.
    await page.fill('#email', 'viewer@example.com');
    await page.click('#sendCode');
    await expect(page.locator('#codeHint')).toContainText('viewer@example.com');
    const right = localProxy.lastCode('viewer@example.com');
    await page.fill('#code', right === '000000' ? '111111' : '000000');
    await page.click('#signIn');
    await expect(page.locator('#status')).toContainText('wrong or expired');
    await page.fill('#code', right);
    await page.click('#signIn');
    await expect(page.locator('#signedIn')).toBeVisible();
    await expect(page.locator('#who')).toHaveText('viewer@example.com');
    await expect(page.locator('#planName')).toHaveText('Free');
    await expect(page.locator('#subscribe')).toBeVisible();
    await expect(page.locator('[data-plan="premium"]')).toHaveClass(/primary/);
    await expect(page.locator('[data-plan="standard"]')).not.toHaveClass(/primary/);
    await page.screenshot({ path: test.info().outputPath('account-free.png'), fullPage: true });
    expect(errors.filter(e => !/status of 400/.test(e))).toEqual([]); // the 400 is the wrong code above

    await page.click('[data-plan="premium"]');
    await expect(page).toHaveURL(/fake-stripe-checkout\.html$/);
  });

  test('a subscriber sees hours left, opens the billing portal, and signs out', async ({ context, localProxy }) => {
    localProxy.setPlan('fan@example.com', 'standard');
    const page = await context.newPage();
    await page.goto(`${localProxy.url}/account`);
    await signIn(page, 'fan@example.com', () => localProxy.lastCode('fan@example.com'));
    await expect(page.locator('#planName')).toHaveText('Standard');
    await expect(page.locator('#hours')).toHaveText('About 5.2 of 5.2 hours left this month');
    await expect(page.locator('#subscribe')).toBeHidden();
    await expect(page.locator('#manage')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('account-standard.png'), fullPage: true });

    // The session survives a reload (the token is kept in this site's storage).
    await page.reload();
    await expect(page.locator('#planName')).toHaveText('Standard');

    await page.click('#manage');
    await expect(page).toHaveURL(/fake-stripe-portal\.html$/);
    await page.goto(`${localProxy.url}/account`);
    await page.click('#signOut');
    await expect(page.locator('#signedOut')).toBeVisible();
    await expect(page.locator('#status')).toHaveText('Signed out.');
    await page.reload();
    await expect(page.locator('#signedOut')).toBeVisible();
  });

  test('a subscriber can delete their account from the account page, after confirming', async ({ context, localProxy }) => {
    localProxy.setPlan('leaving@example.com', 'premium');
    const page = await context.newPage();
    await page.goto(`${localProxy.url}/account`);
    await signIn(page, 'leaving@example.com', () => localProxy.lastCode('leaving@example.com'));
    await page.click('#deleteStart');
    await expect(page.locator('#deleteWarning')).toContainText('subscription ends now');
    await page.screenshot({ path: test.info().outputPath('account-delete-confirm.png'), fullPage: true });
    await page.click('#deleteNo'); // changing your mind keeps it
    await expect(page.locator('#deleteConfirm')).toBeHidden();
    expect(localProxy.repo.accountByEmail('leaving@example.com')).not.toBeNull();
    await page.click('#deleteStart');
    await page.click('#deleteYes');
    await expect(page.locator('#signedOut')).toBeVisible();
    await expect(page.locator('#status')).toHaveText('Your account was deleted.');
    expect(localProxy.repo.accountByEmail('leaving@example.com')).toBeNull();
    await page.reload();
    await expect(page.locator('#signedOut')).toBeVisible();
  });

  test('the page Stripe returns to says what happened', async ({ context, localProxy }) => {
    const page = await context.newPage();
    await page.goto(`${localProxy.url}/billing/done?result=success`);
    await expect(page.locator('h1')).toHaveText("You're subscribed");
    await page.screenshot({ path: test.info().outputPath('billing-done.png'), fullPage: true });
    await page.goto(`${localProxy.url}/billing/done?result=cancel`);
    await expect(page.locator('#doneBody')).toContainText('Nothing was charged');
  });
});
