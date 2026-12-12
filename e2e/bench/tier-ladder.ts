// Tier ladder: every candidate translation configuration ("rung") translates
// the same hand-labelled benchmark lines, in a read-ahead and a live feed.
// Saves translations + per-model usage for the judge (tier-judge.ts) and the
// report (tier-report.ts). Spec: docs/superpowers/specs/2026-12-11-tier-ladder-benchmark-design.md
//
//   npx tsx e2e/bench/tier-ladder.ts --rung <id|all-node|all> --feed <readahead|live|both> [--only id1,id2] [--speed 4] [--dry] [--force] [--tag name]
// Output: e2e/.perf/tiers/<feed>/<rung>.json; spend in e2e/.perf/tiers/ledger.json (stops at $60).
import fs from 'node:fs';
import path from 'node:path';
import { TranslationService, type TranslationServiceDeps } from '../../src/translation/translationService';
import { GlossaryStore } from '../../src/translation/glossary';
import { ClaudeEngine, type ClaudeConfig } from '../../src/translation/engines/claude';
import { DeepLEngine } from '../../src/translation/engines/deepl';
import { costUsd } from '../../src/translation/costs';
import { DEFAULT_SETTINGS } from '../../src/settings';
import type { ClaudeModel, Usage } from '../../src/translation/types';
import { ROOT, claudeAuth, lineKey, readEnv, workload, type Video } from './tiers/workload';
import { RUNGS, FEEDS, BATCH, feedPlan, isDone, runFileName, type Feed, type RunFile, type RunLine, type RungSpec } from './tiers/rungs';
import { RawClaude, compactEngine, fixOnly, loggingEngine, withTopicFrom, type ClaudeLike, type OnUsage, type RawLike } from './tiers/engines';
import { Ledger, SpendCapError } from './tiers/ledger';
import { deeplUsd } from './tiers/pricing';
import { COMPACT_RULE } from './tiers/compactReply';
import { FIX_RULE } from './tiers/fixReview';

export const TIERS_DIR = path.join(ROOT, 'e2e/.perf/tiers');

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

export interface RunContext {
  dry: boolean;
  speed: number;
  ledger: Ledger;
  env: Record<string, string>;
  claude: (model: ClaudeModel) => ClaudeLike;
  raw: (model: ClaudeModel, effort?: 'low' | 'medium' | 'high') => RawLike;
}

// ---- dry-run stubs (no API calls: checks the harness) --------------------------
const fakeUsage = (model: string, n: number): Usage => ({ model, inputTokens: 100 * n, outputTokens: 20 * n, cacheReadTokens: 500, cacheWriteTokens: 0 });
const linesOf = (text: string) => [...text.matchAll(/<line id="([^"]+)">\n(?:before: [^\n]*\n)?text: ([^\n]*)/g)].map(m => ({ id: m[1], text: m[2] }));

function dryClaude(model: ClaudeModel): ClaudeLike {
  return {
    translateBatch: async req => ({ translations: req.lines.map(l => ({ id: l.id, text: `EN ${l.text}` })), glossaryUpdates: [], usage: fakeUsage(model, req.lines.length) }),
    summarizeTopic: async () => ({ topic: 'dry topic', topicKey: 'dry', glossary: [], usage: fakeUsage(model, 1) }),
  };
}

function dryRaw(model: ClaudeModel): RawLike {
  return {
    model,
    async complete(prompt) {
      const system = prompt.system.map(b => b.text).join('\n');
      const user = JSON.stringify(prompt.messages);
      const ids = linesOf(JSON.parse(user)[0]?.content?.[0]?.text ?? '');
      let text = '{"topic":"dry topic","topicKey":"dry","glossary":[]}';
      if (system.includes(COMPACT_RULE)) text = ids.map(l => `${l.id}\tEN ${l.text}`).join('\n');
      else if (system.includes(FIX_RULE)) text = '{"fixes":[]}';
      return { text, usage: fakeUsage(model, ids.length || 1) };
    },
  };
}

const ledgerFile = (dry: boolean, who: 'runner' | 'judge') => path.join(TIERS_DIR, `${who === 'runner' ? 'ledger' : 'ledger-judge'}${dry ? '-dry' : ''}.json`);

/** `who`: which spend file this process writes; the runner's and judge's files count against one cap. */
export function makeContext(dry: boolean, speed: number, who: 'runner' | 'judge' = 'runner'): RunContext {
  const env = readEnv();
  const { baseURL, auth } = claudeAuth(env, dry);
  const cfg = (model: ClaudeModel): ClaudeConfig => ({ model, baseURL, auth, timeoutMs: 60_000 });
  return {
    dry,
    speed,
    env,
    ledger: new Ledger(ledgerFile(dry, who), 60, [ledgerFile(dry, who === 'runner' ? 'judge' : 'runner')]),
    claude: model => (dry ? dryClaude(model) : new ClaudeEngine(cfg(model))),
    raw: (model, effort = 'low') => (dry ? dryRaw(model) : new RawClaude(cfg(model), effort)),
  };
}

// ---- shared bookkeeping ----------------------------------------------------------
export function newRun(rung: string, feed: Feed): RunFile {
  return { rung, feed, complete: false, started: new Date().toISOString(), finished: '', lines: [], usage: [], deeplChars: 0, unavailable: [] };
}

export function usageLogger(run: RunFile, ctx: RunContext, videoOf: () => string | undefined = () => undefined): OnUsage {
  return (u, kind, ms) => {
    run.usage.push({ kind, model: u.model, usage: u, ms, video: videoOf() });
    ctx.ledger.add(`${run.rung}:${run.feed}`, costUsd(u));
  };
}

export function saveRun(run: RunFile, dry: boolean, tag = ''): string {
  run.finished = new Date().toISOString();
  const dir = path.join(TIERS_DIR, dry ? 'dry' : '', tag, run.feed);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, runFileName(run.rung));
  fs.writeFileSync(file, JSON.stringify(run, null, 1));
  return file;
}

/**
 * Replays one video's lines on a simulated clock (`speed` times real time;
 * Infinity = no waiting): each line is handed to `translate` at its feed's send time.
 */
export async function replay(
  v: Video,
  feed: Feed,
  speed: number,
  ledger: Ledger,
  translate: (p: ReturnType<typeof feedPlan>[number]) => Promise<string | null>
): Promise<{ lines: RunLine[]; capped: boolean; errors: number }> {
  const t0 = v.lines[0].start;
  const startedAt = Date.now();
  const sim = () => t0 + ((Date.now() - startedAt) / 1000) * speed;
  const out: RunLine[] = [];
  const pending: Promise<void>[] = [];
  let capped = false;
  let errors = 0;
  for (const p of feedPlan(v, feed)) {
    if (Number.isFinite(speed)) {
      const wait = ((p.sendAt - sim()) / speed) * 1000;
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
    }
    try {
      ledger.assertRoom();
    } catch (e) {
      if (!(e instanceof SpendCapError)) throw e;
      capped = true;
      break;
    }
    const line = v.lines[p.i];
    const sent = Date.now();
    const record: RunLine = { key: lineKey(v, p.i), video: v.id, lang: v.lang, source: line.text, previous: p.previous, next: p.next, translation: null, ms: 0, lateBy: null };
    out.push(record);
    pending.push(
      translate(p)
        .catch(e => {
          errors++;
          console.warn(`  ${record.key}: ${e instanceof Error ? e.message : e}`);
          return null;
        })
        .then(text => {
          record.ms = Date.now() - sent;
          record.translation = text?.trim() ? text.trim() : null;
          // Real request time from the scheduled hand-off (the replay keeps to the schedule): API latency is not sped up.
          record.lateBy = record.translation ? Math.round((Math.max(p.sendAt, t0) + record.ms / 1000 - line.start) * 10) / 10 : null;
        })
    );
  }
  await Promise.all(pending);
  return { lines: out, capped, errors };
}

// ---- service rungs (Claude through the product TranslationService) ---------------
function engineFor(spec: RungSpec, ctx: RunContext, onUsage: OnUsage): ClaudeLike {
  const model = spec.model!;
  const logged = (m: ClaudeModel) => loggingEngine(ctx.claude(m), onUsage);
  const base = spec.variant === 'compact' ? compactEngine(ctx.raw(model), onUsage) : logged(model);
  const withTopic = spec.topicModel ? withTopicFrom(base, logged(spec.topicModel)) : base;
  return spec.variant === 'fix' ? fixOnly(withTopic, ctx.raw(spec.topicModel ?? 'claude-opus-5-5'), onUsage) : withTopic;
}

function memoryArea() {
  const memory = new Map<string, any>();
  return {
    get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => memory.has(k)).map(k => [k, memory.get(k)])),
    set: async (items: Record<string, any>) => void Object.entries(items).forEach(([k, v]) => memory.set(k, v)),
    remove: async (keys: string | string[]) => void (Array.isArray(keys) ? keys : [keys]).forEach(k => memory.delete(k)),
  };
}

async function runService(spec: RungSpec, feed: Feed, videos: Video[], ctx: RunContext): Promise<RunFile> {
  const run = newRun(spec.id, feed);
  let current: string | undefined;
  const engine = engineFor(spec, ctx, usageLogger(run, ctx, () => current));
  const deps: TranslationServiceDeps = {
    settings: async () => ({ ...DEFAULT_SETTINGS, translationEngineMode: 'best', claudeModel: spec.model!, claudeAccess: 'key', targetLanguage: 'en' }),
    secrets: async () => ({ deeplApiKey: '', googleTranslateApiKey: '', anthropicApiKey: 'bench', claudeGatewayToken: '', accountToken: '' }),
    overrides: async () => ({ anthropic: 'https://bench.invalid' }),
    glossary: new GlossaryStore(memoryArea()),
    usage: { record: async () => undefined, totals: async () => ({}) as any },
    makeClaude: () => engine,
    makeFast: () => ({ translateOne: async () => Promise.reject(new Error('fast tier not used')) }),
    batch: { maxLines: BATCH[feed].maxLines, windowMs: BATCH[feed].windowMs / ctx.speed },
    reportClaudeError: async e => {
      if (e) console.warn(`  claude: ${e.status ?? ''} ${e.message}`);
    },
  };
  const service = new TranslationService(deps);
  for (const v of videos) {
    current = v.id;
    void service.prepare(v.context, v.lang); // as subtitle mode does: topic summary at once
    const r = await replay(v, feed, ctx.speed, ctx.ledger, async p => {
      const res = await service.translateLine({ tier: 'best', text: v.lines[p.i].text, sourceLang: v.lang, previousLines: p.previous, nextLines: p.next, priority: p.priority, video: v.context, noFallback: true });
      return res.success && res.quality === 'better' ? res.translatedText ?? null : null;
    });
    run.lines.push(...r.lines);
    run.errors = (run.errors ?? 0) + r.errors;
    console.log(`  ${v.id} ${v.part} (${v.lang}): ${r.lines.filter(l => l.translation).length}/${v.lines.length}`);
    if (r.capped) return { ...run, error: 'spend cap reached' };
  }
  return { ...run, complete: true };
}

// ---- DeepL with neighbouring lines as context --------------------------------------
async function runDeepL(spec: RungSpec, feed: Feed, videos: Video[], ctx: RunContext): Promise<RunFile> {
  const run = newRun(spec.id, feed);
  const key = ctx.env.DEEPL_API_KEY ?? '';
  if (!key && !ctx.dry) return { ...run, complete: true, error: 'DEEPL_API_KEY not set', unavailable: [{ lang: '*', reason: 'no DeepL key' }] };
  const engine = new DeepLEngine({ apiKey: key });
  // At most 2 requests in flight (the product's fast lane allows 4): all of a video's lines at once draw 429s.
  let inFlight = 0;
  const waiters: (() => void)[] = [];
  const limited = async <T>(fn: () => Promise<T>): Promise<T> => {
    while (inFlight >= 2) await new Promise<void>(r => waiters.push(r));
    inFlight++;
    try {
      return await fn();
    } finally {
      inFlight--;
      waiters.shift()?.();
    }
  };
  const withBackoff = async (fn: () => Promise<string>): Promise<string> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if ((e as { status?: number }).status !== 429 || attempt >= 5) throw e;
        await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
  };
  for (const v of videos) {
    // No batching: timing only matters for the context each line gets, so no need to wait.
    const r = await replay(v, feed, Infinity, ctx.ledger, async p => {
      const text = v.lines[p.i].text;
      run.deeplChars += text.length;
      ctx.ledger.add(`${run.rung}:${run.feed}`, deeplUsd(text.length));
      if (ctx.dry) return `EN ${text}`;
      return limited(() => withBackoff(async () => (await engine.translateOne(text, v.lang, 'en', { previousLines: p.previous, nextLines: p.next })).text));
    });
    run.lines.push(...r.lines);
    run.errors = (run.errors ?? 0) + r.errors;
    console.log(`  ${v.id} ${v.part} (${v.lang}): ${r.lines.filter(l => l.translation).length}/${v.lines.length}`);
    if (r.capped) return { ...run, error: 'spend cap reached' };
  }
  return { ...run, complete: true };
}

// ---- main -------------------------------------------------------------------------
async function main() {
  const dry = args.includes('--dry');
  const speed = Number(arg('speed', '4'));
  const only = arg('only', '').split(',').filter(Boolean);
  const which = arg('rung', 'all-node');
  // --tag spread: a second run kept apart from the judged runs (e.g. for cost spread and run-to-run variation).
  const tag = arg('tag', '');
  const feeds: Feed[] = arg('feed', 'both') === 'both' ? FEEDS : [arg('feed', 'readahead') as Feed];
  const rungs = which === 'all' ? RUNGS : which === 'all-node' ? RUNGS.filter(r => r.kind !== 'browser') : RUNGS.filter(r => which.split(',').includes(r.id));
  if (!rungs.length) throw new Error(`unknown rung ${which}; ids: ${RUNGS.map(r => r.id).join(', ')}`);
  const ctx = makeContext(dry, speed);
  const videos = workload({ only, dry });
  console.log(`${videos.length} videos, ${videos.reduce((a, v) => a + v.lines.length, 0)} lines; spent so far $${ctx.ledger.total.toFixed(2)}`);
  let browser: { run(spec: RungSpec, feed: Feed, videos: Video[], ctx: RunContext): Promise<RunFile>; close(): Promise<void> } | null = null;
  try {
    for (const feed of feeds) {
      for (const spec of rungs) {
        const target = path.join(TIERS_DIR, dry ? 'dry' : '', tag, feed, runFileName(spec.id));
        if (!args.includes('--force') && !only.length && fs.existsSync(target) && isDone(JSON.parse(fs.readFileSync(target, 'utf8')))) {
          console.log(`${spec.id} [${feed}]: already complete (use --force to redo)`);
          continue;
        }
        console.log(`${spec.id} [${feed}]`);
        let run: RunFile;
        if (spec.kind === 'service') run = await runService(spec, feed, videos, ctx);
        else if (spec.kind === 'deepl') run = await runDeepL(spec, feed, videos, ctx);
        else {
          browser ??= await (await import('./tiers/browserRungs')).openBrowserRunner(dry);
          run = await browser.run(spec, feed, videos, ctx);
        }
        const file = saveRun(run, dry, tag);
        const got = run.lines.filter(l => l.translation).length;
        console.log(`  → ${path.relative(ROOT, file)}: ${got}/${run.lines.length} translated${run.complete ? '' : ' (INCOMPLETE)'}; total spent $${ctx.ledger.total.toFixed(2)}`);
        if (!run.complete && run.error === 'spend cap reached') process.exit(2);
      }
    }
  } finally {
    await browser?.close();
  }
}

if (require.main === module) {
  main().catch(e => {
    console.error(e);
    process.exit(1);
  });
}
