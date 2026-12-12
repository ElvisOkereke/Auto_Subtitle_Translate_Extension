import type { RunFile } from '../tiers/rungs';
import { classify, perVideoSpread, planOptions, priceFor, rungCost, type Row } from '../tiers/reportCore';

const row = (rung: string, quality: number, ctx: number, cost: { typical: number; busy?: number } = { typical: 1 }, byLang: Row['byLang'] = {}): Row => ({
  rung,
  quality,
  contextErrPer100: ctx,
  typical: cost.typical,
  busy: cost.busy ?? cost.typical * 1.45,
  byLang,
});

test('classify applies the spec thresholds', () => {
  const r = classify([row('x', 0.87, 9), row('y', 0.8, 8), row('z', 0.9, 11)], row('opus', 0.91, 7), row('builtin', 0.45, 30));
  expect(r.x).toContain('opus-class');
  expect(r.y).not.toContain('opus-class'); // more than 0.05 below Opus
  expect(r.z).not.toContain('opus-class'); // 11 > 1.5 × 7
  expect(r.y).toContain('free-upgrade');
});

test('free-upgrade needs fewer context errors in every language', () => {
  const builtin = row('builtin', 0.45, 30, { typical: 0 }, { ko: { quality: 0.4, contextErrPer100: 40, n: 10 }, es: { quality: 0.6, contextErrPer100: 10, n: 5 } });
  const better = row('g', 0.6, 20, { typical: 0 }, { ko: { quality: 0.6, contextErrPer100: 20, n: 10 }, es: { quality: 0.6, contextErrPer100: 12, n: 5 } });
  expect(classify([better], row('opus', 0.91, 7), builtin).g).not.toContain('free-upgrade');
});

test('plan hours from budget', () => {
  const [p] = planOptions([row('h', 0.8, 5, { typical: 0.5 })]);
  expect(p.sameFor999).toBeCloseTo(16);
  expect(p.sameFor1999).toBeCloseTo(33);
});

test('price for 5.2 typical hours covers cost, fixed share and Stripe, rounded up to .99', () => {
  expect(priceFor(5.2, 1.54)).toBe(8.99); // (8.008 + 0.40 + 0.30) / 0.971 = 8.97
  expect(priceFor(5.2, 0.1)).toBe(1.99); // (0.52 + 0.70) / 0.971 = 1.26
});

test('per-video cost spread: cheapest and dearest video, per typical hour of lines', () => {
  const line = (video: string, i: number) => ({ key: `${video}#p#${i}`, video, lang: 'ko', source: 's', previous: [], next: [], translation: 't', ms: 1, lateBy: 0 });
  const out = (outputTokens: number) => ({ model: 'claude-opus-5-5', inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 });
  const run: RunFile = {
    rung: 'opus',
    feed: 'readahead',
    complete: true,
    started: '',
    finished: '',
    deeplChars: 0,
    unavailable: [],
    lines: [line('a', 0), line('a', 1), line('b', 0)],
    usage: [
      { kind: 'batch', model: 'claude-opus-5-5', usage: out(1000), ms: 1, video: 'a' }, // $0.02 over 2 lines
      { kind: 'batch', model: 'claude-opus-5-5', usage: out(1000), ms: 1, video: 'b' }, // $0.02 over 1 line
    ],
  };
  const s = perVideoSpread(run)!;
  expect(s.min).toBeCloseTo(0.01 * 400);
  expect(s.max).toBeCloseTo(0.02 * 400);
  expect(s.maxVideo).toBe('b');
});

test('per-video spread is null when usage has no video attribution', () => {
  const run = { rung: 'x', feed: 'readahead', complete: true, started: '', finished: '', deeplChars: 0, unavailable: [], lines: [], usage: [] } as RunFile;
  expect(perVideoSpread(run)).toBeNull();
});

test('rungCost splits per-line and per-topic cost and scales to hours', () => {
  const u = (model: string, outputTokens: number) => ({ model, inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 });
  const run: RunFile = {
    rung: 'opus',
    feed: 'readahead',
    complete: true,
    started: '',
    finished: '',
    deeplChars: 0,
    unavailable: [],
    lines: Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, video: 'v', lang: 'ko', source: 's', previous: [], next: [], translation: 't', ms: 1, lateBy: -1 })),
    usage: [
      { kind: 'batch', model: 'claude-opus-5-5', usage: u('claude-opus-5-5', 5000), ms: 1 }, // $0.10
      { kind: 'topic', model: 'claude-opus-5-5', usage: u('claude-opus-5-5', 1000), ms: 1 }, // $0.02
    ],
  };
  const c = rungCost(run);
  expect(c.perLineUsd).toBeCloseTo(0.01);
  expect(c.perTopicUsd).toBeCloseTo(0.02);
  expect(c.typical).toBeCloseTo(4.06);
  expect(c.opusListStyle!.typical).toBeCloseTo(0.0125 * 400 + 0.025 * 3);
});
