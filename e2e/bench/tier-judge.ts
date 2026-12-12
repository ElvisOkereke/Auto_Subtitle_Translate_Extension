// Blind side-by-side judge over the tier-ladder runs of one feed. Every rung's
// translation of a line is graded together (identical texts once), so the
// scale is the same for every rung. Resumable: lines already judged are kept.
//
//   npx tsx e2e/bench/tier-judge.ts --feed readahead|live [--model claude-opus-5-5|claude-sonnet-5-5] [--sample 0.25] [--seed 1] [--out main] [--dry] [--spot N]
// Output: e2e/.perf/tiers/<feed>/judge-<out>.json ({ items, verdicts, summary }).
import fs from 'node:fs';
import path from 'node:path';
import { costUsd } from '../../src/translation/costs';
import type { ClaudeModel, VideoContext } from '../../src/translation/types';
import { TIERS_DIR, makeContext } from './tier-ladder';
import { aggregate, buildJudgeMessages, candidatesFor, parseJudge, ungradedKeys, type Candidate, type JudgeItem, type Verdict } from './tiers/judgeCore';
import type { Feed, RunFile } from './tiers/rungs';
import { lineKey, workload } from './tiers/workload';
import { SpendCapError } from './tiers/ledger';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BATCH = 6;
const CONTEXT = 3;

export interface JudgeFile {
  feed: Feed;
  model: string;
  seed: number;
  sample: number;
  started: string;
  items: { key: string; candidates: Candidate[] }[];
  verdicts: Record<string, Record<string, Verdict>>;
  ungraded: string[];
  /** false when the judge stopped early (spend cap): the report flags it. */
  complete?: boolean;
  summary: ReturnType<typeof aggregate>;
}

export function loadRuns(dir: string): RunFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.json') && !f.startsWith('judge-'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as RunFile);
}

/** Deterministic sample of keys: about `fraction` of them, chosen by hash. */
function sampled(key: string, fraction: number, seed: number): boolean {
  if (fraction >= 1) return true;
  let h = 2166136261 ^ seed;
  for (const ch of `sample:${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 10000 < fraction;
}

function spot(file: JudgeFile, n: number, runsByKey: Map<string, { source: string }>) {
  const keys = Object.keys(file.verdicts);
  for (let i = 0; i < Math.min(n, keys.length); i++) {
    const key = keys[Math.floor((i * 7919 + 13) % keys.length)];
    const item = file.items.find(it => it.key === key)!;
    console.log(`\n${key}  SOURCE: ${runsByKey.get(key)?.source}`);
    for (const c of item.candidates) {
      const v = file.verdicts[key][c.label];
      console.log(`  ${c.label} [${v?.score ?? '?'}${v?.errors.length ? ' ' + v.errors.join(',') : ''}${v?.reason ? ' — ' + v.reason : ''}] ${c.text}   (${c.rungs.join(', ')})`);
    }
  }
}

async function main() {
  const feed = arg('feed', 'readahead') as Feed;
  const model = arg('model', 'claude-opus-5-5') as ClaudeModel;
  const sample = Number(arg('sample', '1'));
  const seed = Number(arg('seed', '1'));
  const out = arg('out', 'main');
  const dry = args.includes('--dry');
  const ctx = makeContext(dry, 1, 'judge');
  const dir = path.join(TIERS_DIR, dry ? 'dry' : '', feed);
  const file = path.join(dir, `judge-${out}.json`);
  const runs = loadRuns(dir);
  if (!runs.length) throw new Error(`no runs in ${dir}`);
  const incomplete = runs.filter(r => !r.complete).map(r => r.rung);
  if (incomplete.length) console.warn(`incomplete runs (judged as they are): ${incomplete.join(', ')}`);

  const videos = workload({ dry });
  const lineInfo = new Map<string, { source: string; lang: string; before: string[]; after: string[]; video: VideoContext }>();
  for (const v of videos) v.lines.forEach((l, i) => lineInfo.set(lineKey(v, i), { source: l.text, lang: v.lang, before: v.lines.slice(Math.max(0, i - CONTEXT), i).map(x => x.text), after: v.lines.slice(i + 1, i + 1 + CONTEXT).map(x => x.text), video: v.context }));

  const prev: JudgeFile | null = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (args.includes('--spot')) {
    if (!prev) throw new Error(`no ${file}`);
    spot(prev, Number(arg('spot', '30')), lineInfo);
    return;
  }

  const items: JudgeItem[] = [];
  const candidates = new Map<string, Candidate[]>();
  for (const [key, info] of lineInfo) {
    if (!sampled(key, sample, seed)) continue;
    const c = candidatesFor(key, runs, seed);
    candidates.set(key, c);
    if (c.length) items.push({ key, lang: info.lang, source: info.source, before: info.before, after: info.after, candidates: c });
  }
  // Resume: keep verdicts for lines whose candidates haven't changed.
  const verdicts = new Map<string, Map<string, Verdict>>();
  if (prev && prev.seed === seed && prev.model === model) {
    for (const it of prev.items) {
      const now = candidates.get(it.key);
      if (now && JSON.stringify(now) === JSON.stringify(it.candidates) && prev.verdicts[it.key]) verdicts.set(it.key, new Map(Object.entries(prev.verdicts[it.key])));
    }
  }
  const todo = items.filter(it => !verdicts.has(it.key));
  const batches: JudgeItem[][] = [];
  for (const vid of new Set(todo.map(it => lineInfo.get(it.key)!.video.videoId))) {
    const mine = todo.filter(it => lineInfo.get(it.key)!.video.videoId === vid);
    for (let i = 0; i < mine.length; i += BATCH) batches.push(mine.slice(i, i + BATCH));
  }
  console.log(`${feed}: ${items.length} lines to grade (${verdicts.size} kept), ${batches.length} requests, judge ${model}; spent so far $${ctx.ledger.grandTotal.toFixed(2)}`);

  const raw = dry
    ? {
        model,
        complete: async (p: ReturnType<typeof buildJudgeMessages>) => {
          const text = JSON.stringify(
            [...JSON.stringify(p.messages).matchAll(/<line key=\\"([^\\]+)\\"/g)].map(m => ({ key: m[1], ...Object.fromEntries('ABCDEFGHIJKLMNOP'.split('').map(l => [l, { s: 2, e: [] }])) }))
          );
          return { text, usage: { model, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 } };
        },
      }
    : ctx.raw(model, 'high');
  const failed: string[] = [];
  const sent = new Set<number>();
  let ungraded: string[] = [];
  const save = (complete = false) => {
    const summary = aggregate(verdicts, candidates, runs);
    ungraded = ungradedKeys(batches, sent, failed);
    const data: JudgeFile = { feed, model, seed, sample, complete, started: prev?.started ?? new Date().toISOString(), items: items.map(it => ({ key: it.key, candidates: it.candidates })), verdicts: Object.fromEntries([...verdicts].map(([k, m]) => [k, Object.fromEntries(m)])), ungraded, summary };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 1));
    return summary;
  };

  let next = 0;
  let done = 0;
  let capped = false;
  const worker = async () => {
    while (next < batches.length && !capped) {
      const index = next++;
      const batch = batches[index];
      const video = lineInfo.get(batch[0].key)!.video;
      let parsed: Map<string, Map<string, Verdict>> | null = null;
      for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
        try {
          ctx.ledger.assertRoom();
        } catch (e) {
          if (e instanceof SpendCapError) {
            capped = true;
            return;
          }
          throw e;
        }
        try {
          const { text, usage } = await raw.complete(buildJudgeMessages(batch, video), 16000);
          ctx.ledger.add(`judge-${out}:${feed}`, costUsd(usage));
          parsed = parseJudge(text, batch);
        } catch (e) {
          console.warn(`  judge request failed: ${e instanceof Error ? e.message : e}`);
        }
      }
      sent.add(index);
      if (parsed) for (const [k, m] of parsed) verdicts.set(k, m);
      else failed.push(...batch.map(b => b.key));
      done++;
      if (done % 5 === 0 || done === batches.length) {
        save();
        console.log(`  ${done}/${batches.length} requests; spent $${ctx.ledger.grandTotal.toFixed(2)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  const summary = save(!capped);
  if (capped) console.warn('SPEND CAP REACHED: judge stopped early (unsent lines count as ungraded)');
  console.log(`ungraded lines: ${ungraded.length}`);
  for (const [rung, s] of Object.entries(summary).sort((a, b) => b[1].quality - a[1].quality)) {
    console.log(`  ${rung.padEnd(22)} quality ${s.quality.toFixed(3)}  ctx-err/100 ${s.contextErrPer100.toFixed(1).padStart(5)}  graded ${s.graded} untranslated ${s.untranslated} ungraded ${s.ungraded}`);
  }
  console.log(`→ ${path.relative(process.cwd(), file)}`);
  if (capped) process.exit(2);
}

if (require.main === module) {
  main().catch(e => {
    console.error(e);
    process.exit(1);
  });
}
