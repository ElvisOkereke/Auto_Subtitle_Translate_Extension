import { RUNGS, feedPlan, isDone, runFileName } from '../tiers/rungs';
import type { Video } from '../tiers/workload';

const video = (starts: number[]): Video => ({
  id: 'v',
  part: 's1',
  mode: 'subtitles',
  lang: 'ko',
  lines: starts.map((s, i) => ({ start: s, end: s + 2, text: `l${i}` })),
  context: { videoId: 'v', url: '', title: '', channel: '', description: '' },
});

test('read-ahead feed sends 28 s early with 2+2 context', () => {
  const p = feedPlan(video([10, 20, 30, 40, 50]), 'readahead');
  expect(p[1]).toMatchObject({ i: 1, sendAt: -8, previous: ['l0'], next: ['l2', 'l3'] });
  expect(p[3].previous).toEqual(['l1', 'l2']);
});

test('read-ahead: lines due within 14 s of the session start go out live, later ones as read-ahead', () => {
  const p = feedPlan(video([10, 20, 30, 60]), 'readahead');
  expect(p.map(x => x.priority)).toEqual(['live', 'live', 'readahead', 'readahead']);
});

test('live feed has no next lines and sends on time', () => {
  const p = feedPlan(video([10, 20, 30]), 'live');
  expect(p[1]).toMatchObject({ sendAt: 20, previous: ['l0'], next: [], priority: 'live' });
  expect(p[2].previous).toEqual(['l0', 'l1']);
});

test('every spec rung id exists once', () => {
  expect(RUNGS.map(r => r.id).sort()).toEqual(
    ['builtin', 'builtin+gloss/haiku', 'builtin+gloss/opus', 'deepl-ctx', 'haiku', 'haiku+opus-topic', 'haiku→opus-fix', 'nano/haiku', 'nano/opus', 'opus', 'opus-compact', 'sonnet', 'sonnet+opus-topic'].sort()
  );
});

test('a run is done only if complete and no request threw', () => {
  const base = { rung: 'x', feed: 'readahead' as const, started: '', finished: '', lines: [], usage: [], deeplChars: 0, unavailable: [] };
  expect(isDone({ ...base, complete: true })).toBe(true);
  expect(isDone({ ...base, complete: true, errors: 3 })).toBe(false);
  expect(isDone({ ...base, complete: false })).toBe(false);
});

test('run file names are filesystem-safe', () => {
  expect(runFileName('haiku→opus-fix')).toBe('haiku_opus-fix.json');
  expect(runFileName('builtin+gloss/opus')).toBe('builtin+gloss_opus.json');
});
