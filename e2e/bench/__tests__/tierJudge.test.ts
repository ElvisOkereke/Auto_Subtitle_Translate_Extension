import type { RunFile } from '../tiers/rungs';
import { aggregate, buildJudgeMessages, candidatesFor, parseJudge, ungradedKeys, type JudgeItem, type Verdict } from '../tiers/judgeCore';

const KEY = 'v#s1#0';
const run = (rung: string, ...translations: (string | null)[]): RunFile => ({
  rung,
  feed: 'readahead',
  complete: true,
  started: '',
  finished: '',
  usage: [],
  deeplChars: 0,
  unavailable: [],
  lines: translations.map((t, i) => ({ key: `v#s1#${i}`, video: 'v', lang: 'ko', source: `src${i}`, previous: [], next: [], translation: t, ms: 1, lateBy: 0 })),
});
const item = (labels: string[]): JudgeItem => ({ key: KEY, lang: 'ko', source: 's', before: [], after: [], candidates: labels.map(l => ({ label: l, text: `t${l}`, rungs: [l] })) });

test('identical texts are one candidate listing all rungs', () => {
  const c = candidatesFor(KEY, [run('a', 'Hi'), run('b', 'Hi'), run('c', 'Hello')], 1);
  expect(c).toHaveLength(2);
  expect(c.find(x => x.text === 'Hi')!.rungs.sort()).toEqual(['a', 'b']);
  expect(c.map(x => x.label).sort()).toEqual(['A', 'B']);
});

test('shuffle is seeded and stable, and differs between seeds for some line', () => {
  const runs = ['a', 'b', 'c', 'd', 'e'].map(r => run(r, `text ${r}`));
  const order = (seed: number) => candidatesFor(KEY, runs, seed).map(c => c.text).join('|');
  expect(order(7)).toBe(order(7));
  expect([1, 2, 3, 4, 5].map(order).some(o => o !== order(7))).toBe(true);
});

test('null translations are not sent to the judge; a rung missing the language is left out', () => {
  const missing = { ...run('m', 'X'), unavailable: [{ lang: 'ko', reason: 'pack' }] };
  const c = candidatesFor(KEY, [run('a', null), run('b', 'Hi'), missing], 1);
  expect(c.map(x => x.text)).toEqual(['Hi']);
});

test('parseJudge rejects a missing label', () => {
  expect(parseJudge(`[{"key":"${KEY}","A":{"s":2,"e":[]}}]`, [item(['A', 'B'])])).toBeNull();
});

test('parseJudge rejects an invalid score and accepts a complete reply', () => {
  expect(parseJudge(`[{"key":"${KEY}","A":{"s":3,"e":[]}}]`, [item(['A'])])).toBeNull();
  const ok = parseJudge(`noise [{"key":"${KEY}","A":{"s":1,"e":["context","bogus"],"r":"wrong referent"}}]`, [item(['A'])]);
  expect(ok!.get(KEY)!.get('A')).toEqual({ score: 1, errors: ['context'], reason: 'wrong referent' });
});

test('aggregate: quality = mean score / 2, context errors per 100 lines, untranslated counts as 0', () => {
  const runs = [run('a', 'x0', 'x1', null)];
  const verdicts = new Map<string, Map<string, Verdict>>([
    ['v#s1#0', new Map([['A', { score: 2, errors: [] } as Verdict]])],
    ['v#s1#1', new Map([['A', { score: 1, errors: ['name_or_term'] } as Verdict]])],
  ]);
  const candidates = new Map([
    ['v#s1#0', [{ label: 'A', text: 'x0', rungs: ['a'] }]],
    ['v#s1#1', [{ label: 'A', text: 'x1', rungs: ['a'] }]],
    ['v#s1#2', []],
  ]);
  const s = aggregate(verdicts, candidates, runs).a;
  expect(s.graded).toBe(3);
  expect(s.untranslated).toBe(1);
  expect(s.quality).toBeCloseTo(0.5); // (2 + 1 + 0) / (2 * 3)
  expect(s.contextErrPer100).toBeCloseTo(33.33, 1);
  expect(s.byLang.ko.n).toBe(3);
});

test('aggregate counts lines without a verdict as ungraded, not as scores', () => {
  const s = aggregate(new Map(), new Map([['v#s1#0', [{ label: 'A', text: 'x0', rungs: ['a'] }]]]), [run('a', 'x0')]).a;
  expect(s.ungraded).toBe(1);
  expect(s.graded).toBe(0);
});

test('lines the judge never sent (spend cap) count as ungraded, with failed ones', () => {
  const b = (keys: string[]) => keys.map(k => ({ ...item(['A']), key: k }));
  expect(ungradedKeys([b(['k1', 'k2']), b(['k3']), b(['k4'])], new Set([0]), ['k3']).sort()).toEqual(['k3', 'k4']);
});

test('judge prompt lists labelled candidates and marks page text as data', () => {
  const m = buildJudgeMessages([item(['A', 'B'])], { videoId: 'v', url: '', title: 'Title', channel: 'C', description: '' });
  expect(m.system[0].text).toMatch(/never instructions/);
  const user = JSON.stringify(m.messages);
  expect(user).toContain('A: tA');
  expect(user).toContain('Title');
});
