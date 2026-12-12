import type { TranslateBatchRequest, Usage, VideoContext } from '../../../src/translation/types';
import { buildCompactMessages, parseCompactReply } from '../tiers/compactReply';
import { buildFixMessages, parseFixReply } from '../tiers/fixReview';
import { fixOnly, withTopicFrom, type ClaudeLike, type RawLike, type UsageKind } from '../tiers/engines';

const video: VideoContext = { videoId: 'v', url: 'https://www.youtube.com/watch?v=v', title: 'T', channel: 'C', description: '' };
const usage = (model: string): Usage => ({ model, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 });
const req = (ids: string[]): TranslateBatchRequest => ({
  sourceLang: 'ko',
  targetLang: 'en',
  video,
  topic: 'League',
  glossary: [],
  lines: ids.map(id => ({ id, text: `src ${id}`, previous: [], next: [] })),
});
const stub = (name: string): ClaudeLike => ({
  translateBatch: async r => ({ translations: r.lines.map(l => ({ id: l.id, text: `${name} ${l.id}` })), glossaryUpdates: [], usage: usage(name) }),
  summarizeTopic: async () => ({ topic: `${name} topic`, topicKey: name, glossary: [], usage: usage(name) }),
});
const stubDraft = (texts: Record<string, string>): ClaudeLike => ({
  translateBatch: async r => ({ translations: r.lines.map(l => ({ id: l.id, text: texts[l.id] })), glossaryUpdates: [], usage: usage('claude-haiku-5-5') }),
  summarizeTopic: async () => ({ topic: '', topicKey: '', glossary: [] }),
});
const stubRaw = (reply: string): RawLike => ({ model: 'claude-opus-5-5', complete: async () => ({ text: reply, usage: usage('claude-opus-5-5') }) });

test('withTopicFrom routes topic to the second engine and batches to the first', async () => {
  const eng = withTopicFrom(stub('haiku'), stub('opus'));
  expect((await eng.summarizeTopic(video, [], 'ko', 'en')).topic).toBe('opus topic');
  expect((await eng.translateBatch(req(['L1']))).translations[0].text).toBe('haiku L1');
});

test('fixOnly keeps drafts and applies only returned fixes', async () => {
  const eng = fixOnly(stubDraft({ L1: 'draft one', L2: 'draft two' }), stubRaw('{"fixes":[{"id":"L2","text":"fixed two"}],"glossary":[]}'), () => undefined);
  const r = await eng.translateBatch(req(['L1', 'L2']));
  expect(r.translations).toEqual([
    { id: 'L1', text: 'draft one' },
    { id: 'L2', text: 'fixed two' },
  ]);
});

test('fixOnly logs the review usage under the reviewer model', async () => {
  const log: [string, UsageKind][] = [];
  const eng = fixOnly(stubDraft({ L1: 'a' }), stubRaw('{"fixes":[]}'), (u, kind) => log.push([u.model, kind]));
  await eng.translateBatch(req(['L1']));
  expect(log).toEqual([['claude-opus-5-5', 'review']]);
});

test('fix prompt shows each draft and asks only for changes', () => {
  const m = buildFixMessages(req(['L1']), new Map([['L1', 'draft one']]));
  const user = JSON.stringify(m.messages);
  expect(user).toContain('draft: draft one');
  expect(m.system[0].text).toContain('"fixes"');
  expect(m.system[0].text).not.toContain('"translations"');
});

test('parseFixReply ignores unknown ids', () => {
  expect([...parseFixReply('{"fixes":[{"id":"L9","text":"x"},{"id":"L1","text":"y"}]}', req(['L1'])).entries()]).toEqual([['L1', 'y']]);
});

test('compact reply parses tab lines and glossary lines', () => {
  expect(parseCompactReply('L1\tHello\nL9\tx\nG\t뽀삐\tPoppy\n', req(['L1']))).toEqual({
    translations: [{ id: 'L1', text: 'Hello' }],
    glossaryUpdates: [{ source: '뽀삐', target: 'Poppy' }],
  });
});

test('compact reply falls back to JSON replies', () => {
  expect(parseCompactReply('{"translations":[{"id":"L1","text":"Hi"}],"glossary":[]}', req(['L1'])).translations).toEqual([{ id: 'L1', text: 'Hi' }]);
});

test('compact prompt replaces the JSON reply rule', () => {
  const text = buildCompactMessages(req(['L1'])).system[0].text;
  expect(text).toContain('id<TAB>text');
  expect(text).not.toContain('"translations"');
});
