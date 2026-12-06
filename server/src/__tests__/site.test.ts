import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app';
import { loadConfig } from '../config';
import { testDeps } from './helpers';

// The website (web/, built by scripts/build-web.mjs) is served by the same
// server as the API: one domain, one deploy.
let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-site-test-'));
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>home</title>');
  fs.writeFileSync(path.join(dir, 'account.html'), '<!doctype html><title>account</title>');
  fs.writeFileSync(path.join(dir, 'billing-done.html'), '<!doctype html><title>done</title>');
  fs.writeFileSync(path.join(dir, 'site.css'), 'body{}');
  fs.writeFileSync(path.join(dir, 'images', 'shot.webp'), 'RIFF');
  fs.writeFileSync(path.join(os.tmpdir(), 'ast-site-secret.txt'), 'secret');
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(os.tmpdir(), 'ast-site-secret.txt'), { force: true });
});

const appWithSite = () => {
  const deps = testDeps();
  return createApp({ ...deps, config: { ...deps.config, siteDir: dir } });
};

describe('website', () => {
  it('serves the home page at / with a strict content security policy', async () => {
    const res = await appWithSite().request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(await res.text()).toContain('<title>home</title>');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('pages have clean URLs; Stripe returns to /billing/done', async () => {
    const app = appWithSite();
    expect(await (await app.request('/account')).text()).toContain('<title>account</title>');
    expect(await (await app.request('/billing/done?result=success')).text()).toContain('<title>done</title>');
  });

  it('serves assets with their types', async () => {
    const app = appWithSite();
    const css = await app.request('/site.css');
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toMatch(/^text\/css/);
    expect((await app.request('/images/shot.webp')).headers.get('content-type')).toBe('image/webp');
  });

  it('never serves files outside the site folder', async () => {
    const app = appWithSite();
    for (const p of ['/../ast-site-secret.txt', '/%2e%2e/ast-site-secret.txt', '/images/..%2f..%2fast-site-secret.txt', '/..%5cast-site-secret.txt']) {
      const res = await app.request(p);
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain('secret');
    }
  });

  it('missing pages are 404; the API keeps its JSON answers', async () => {
    const app = appWithSite();
    expect((await app.request('/privacy')).status).toBe(404); // not in this test site
    expect((await app.request('/nope.exe')).status).toBe(404);
    const api = await app.request('/v1/nothing-here');
    expect(api.status).toBe(404);
    expect(api.headers.get('content-type') ?? '').not.toMatch(/html/);
    expect(await (await app.request('/health')).json()).toEqual({ ok: true });
  });

  it('without a site folder, /billing/done still answers with a short message', async () => {
    const res = await createApp(testDeps()).request('/billing/done?result=success');
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/close this tab/i);
  });

  it('SITE_DIR configures the folder', () => {
    expect(loadConfig({ SITE_DIR: '/srv/site' }).siteDir).toBe('/srv/site');
    expect(loadConfig({}).siteDir).toBeUndefined();
  });
});
