// The website (web/, built into SITE_DIR by scripts/build-web.mjs), served by the
// same server as the API: pages at clean URLs, a fixed set of asset types, and a
// strict content security policy (the account page only talks to this origin).
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth';

const PAGES: Record<string, string> = {
  '/': 'index.html',
  '/account': 'account.html',
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/billing/done': 'billing-done.html',
};

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  webp: 'image/webp',
  png: 'image/png',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};

/** One optional folder, then a name of letters, digits, '-', '_' and single dots: no '..', no '%', no '\'. */
const ASSET = /^\/(?:(?:fonts|images)\/)?[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\.(css|js|webp|png|svg|woff2)$/i;

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const headers = (type: string, cache: string) => ({
  'content-type': type,
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': cache,
});

const NOT_FOUND = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found: Translucent</title><link rel="stylesheet" href="/site.css"><main class="wrap narrow done"><h1>This page doesn\'t exist</h1><p><a href="/">Go to the Translucent home page</a></p></main>';

const DONE_FALLBACK = '<!doctype html><meta charset="utf-8"><title>Translucent</title><p style="font:16px system-ui;margin:3em">Done - you can close this tab and reopen the extension popup.</p>';

export function mountSite(app: Hono<AuthEnv>, siteDir: string | undefined): void {
  const root = siteDir ? path.resolve(siteDir) : null;

  async function read(file: string): Promise<Buffer | null> {
    const full = path.resolve(root!, file);
    if (!full.startsWith(root! + path.sep)) return null;
    return fs.readFile(full).catch(() => null);
  }

  app.get('*', async (c, next) => {
    const p = c.req.path;
    if (p.startsWith('/v1/') || p.startsWith('/dev/') || p === '/health') return next();
    if (!root) {
      return p === '/billing/done' ? c.html(DONE_FALLBACK) : next();
    }
    const page = PAGES[p];
    if (page) {
      const body = await read(page);
      if (body) return c.body(new Uint8Array(body), 200, headers(TYPES.html, 'no-cache'));
    } else {
      const asset = ASSET.exec(p);
      const body = asset ? await read(p.slice(1)) : null;
      if (asset && body) return c.body(new Uint8Array(body), 200, headers(TYPES[asset[1].toLowerCase()], 'public, max-age=3600'));
    }
    return c.body(NOT_FOUND, 404, headers(TYPES.html, 'no-cache'));
  });
}
