// Chrome's on-device AI from Node: installed Google Chrome (the only browser
// with the built-in Translator's language packs and Gemini Nano), driven over
// CDP on a local http page (a secure context). The profile is kept in
// e2e/.cache/chrome-ai-profile so packs and the model download once.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from '@playwright/test';
import { ROOT } from './workload';

const CHROME_PATHS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const PAGE = `<!doctype html><meta charset="utf-8"><title>tier ladder</title>
<button id="go" style="font-size:40px">go</button>
<script>
  // A Playwright click is a real user activation: downloads (packs, Nano) need one.
  window.__translators = new Map();
  window.__sessions = new Map();
  const io = (s) => ({ expectedInputs: [{ type: 'text', languages: [s, 'en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
  window.__tasks = {
    async translator([s, t]) { window.__translators.set(s + '>' + t, await Translator.create({ sourceLanguage: s, targetLanguage: t })); return true; },
    async nano(s) { (await LanguageModel.create(io(s))).destroy(); return true; },
  };
  document.getElementById('go').addEventListener('click', () => { window.__result = window.__tasks[window.__task.name](window.__task.arg); });
</script>`;

export class ChromeAI {
  private constructor(
    private readonly proc: ChildProcess,
    private readonly server: http.Server,
    private readonly browser: Browser,
    private readonly page: Page
  ) {}

  static async open(profileDir = path.join(ROOT, 'e2e/.cache/chrome-ai-profile')): Promise<ChromeAI> {
    const exe = process.env.CHROME_PATH ?? CHROME_PATHS.find(p => fs.existsSync(p));
    if (!exe) throw new Error('Google Chrome not found; set CHROME_PATH');
    const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE));
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    fs.mkdirSync(profileDir, { recursive: true });
    fs.rmSync(path.join(profileDir, 'DevToolsActivePort'), { force: true });
    const proc = spawn(
      exe,
      [...(process.env.HEADED === '1' ? [] : ['--headless=new']), `--user-data-dir=${profileDir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', 'about:blank'],
      { stdio: 'ignore' }
    );
    let port: string | undefined;
    for (let i = 0; i < 150 && !port; i++) {
      await new Promise(r => setTimeout(r, 100));
      try {
        port = fs.readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      } catch {
        // not yet
      }
    }
    if (!port) throw new Error('Chrome did not start (DevToolsActivePort missing)');
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];
    const page = await context.newPage();
    await page.goto(url);
    return new ChromeAI(proc, server, browser, page);
  }

  /** Runs one of the page's tasks (PAGE: window.__tasks) inside a real click, and waits for its result. */
  private async withActivation<T>(name: 'translator' | 'nano', arg: unknown, timeoutMs: number): Promise<T> {
    await this.page.evaluate(task => ((window as any).__task = task), { name, arg });
    await this.page.click('#go');
    return this.page.evaluate(ms => Promise.race([(window as any).__result, new Promise((_r, j) => setTimeout(() => j(new Error('timed out')), ms))]), timeoutMs) as Promise<T>;
  }

  /** Makes sure a translator exists for each pair (downloading packs with a click); lists the ones that can't. */
  async prepare(pairs: [string, string][]): Promise<{ ready: string[]; missing: { lang: string; reason: string }[] }> {
    const ready: string[] = [];
    const missing: { lang: string; reason: string }[] = [];
    for (const [from, to] of pairs) {
      const availability = await this.page.evaluate(
        async ([s, t]) => ((globalThis as any).Translator ? (globalThis as any).Translator.availability({ sourceLanguage: s, targetLanguage: t }) : 'no-api'),
        [from, to] as const
      );
      if (availability === 'unavailable' || availability === 'no-api') {
        missing.push({ lang: from, reason: `translator ${availability}` });
        continue;
      }
      try {
        await this.withActivation('translator', [from, to], 15 * 60_000);
        ready.push(from);
      } catch (e) {
        missing.push({ lang: from, reason: `download failed: ${e instanceof Error ? e.message : e}` });
      }
    }
    return { ready, missing };
  }

  async translate(text: string, from: string, to: string): Promise<string> {
    // Installing another language pack restarts Chrome's translation service, which breaks
    // translators created before it ("Other generic failures"): make a new one and retry once.
    return this.page.evaluate(
      async ([t, s, d]) => {
        const w = window as any;
        const key = `${s}>${d}`;
        try {
          return await w.__translators.get(key).translate(t);
        } catch {
          w.__translators.set(key, await w.Translator.create({ sourceLanguage: s, targetLanguage: d }));
          return w.__translators.get(key).translate(t);
        }
      },
      [text, from, to] as const
    );
  }

  /** LanguageModel availability for `from` → English text, or 'no-api'. */
  async nanoAvailability(from: string): Promise<string> {
    return this.page.evaluate(async s => {
      const LM = (globalThis as any).LanguageModel;
      if (!LM) return 'no-api';
      try {
        return await LM.availability({ expectedInputs: [{ type: 'text', languages: [s, 'en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
      } catch (e) {
        return `error: ${e instanceof Error ? e.message : e}`;
      }
    }, from);
  }

  /** Downloads Gemini Nano with a click if needed (up to 20 min). */
  async prepareNano(from: string): Promise<string> {
    const a = await this.nanoAvailability(from);
    if (a !== 'downloadable' && a !== 'downloading') return a;
    try {
      await this.withActivation('nano', from, 20 * 60_000);
    } catch (e) {
      return `download failed: ${e instanceof Error ? e.message : e}`;
    }
    return this.nanoAvailability(from);
  }

  /** One prompt in a fresh clone of a base session holding `system` (base sessions are kept per system text). */
  async prompt(system: string, user: string, from: string): Promise<string> {
    return this.page.evaluate(
      async ([sys, u, s]) => {
        const w = window as any;
        let base = w.__sessions.get(sys);
        if (!base) {
          base = await w.LanguageModel.create({
            initialPrompts: [{ role: 'system', content: sys }],
            expectedInputs: [{ type: 'text', languages: [s, 'en'] }],
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          });
          w.__sessions.set(sys, base);
        }
        const clone = await base.clone();
        try {
          return await clone.prompt(u);
        } finally {
          clone.destroy();
        }
      },
      [system, user, from] as const
    );
  }

  async close(): Promise<void> {
    await this.browser.close().catch(() => undefined);
    this.proc.kill();
    this.server.close();
  }
}
