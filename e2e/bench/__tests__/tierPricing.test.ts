import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deeplUsd, opusListStyleUsd, perHour } from '../tiers/pricing';
import { Ledger, SpendCapError } from '../tiers/ledger';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-e2e-ledger-'));
const tmpFile = () => path.join(dir, `${Math.random().toString(36).slice(2)}.json`);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test('perHour scales per line by 400/580 and adds 3 topics', () => {
  const h = perHour(0.001, 0.02);
  expect(h.typical).toBeCloseTo(0.46);
  expect(h.busy).toBeCloseTo(0.64);
});

test('opusListStyleUsd uses the plans.ts basis', () => {
  expect(opusListStyleUsd({ model: 'claude-opus-5-5', inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 1e6 })).toBeCloseTo(36.75);
});

test('deeplUsd is $25 per million characters', () => expect(deeplUsd(40_000)).toBeCloseTo(1));

test('two processes adding to one ledger file lose nothing', () => {
  const f = tmpFile();
  const a = new Ledger(f, 10);
  const b = new Ledger(f, 10);
  a.add('runner', 1);
  b.add('judge', 2);
  a.add('runner', 3);
  expect(new Ledger(f, 10).total).toBeCloseTo(6);
  expect(a.total).toBeCloseTo(6);
});

test('the cap counts sibling ledgers (runner and judge files)', () => {
  const runner = tmpFile();
  const judge = tmpFile();
  new Ledger(runner, 1).add('runner', 0.7);
  const j = new Ledger(judge, 1, [runner]);
  j.add('judge', 0.2);
  expect(() => j.assertRoom()).not.toThrow();
  new Ledger(runner, 1).add('runner', 0.2);
  expect(() => j.assertRoom()).toThrow(SpendCapError);
  expect(j.grandTotal).toBeCloseTo(1.1);
});

test('ledger refuses at the cap and persists', () => {
  const f = tmpFile();
  const l = new Ledger(f, 1);
  l.add('a', 0.6);
  expect(() => l.assertRoom()).not.toThrow();
  l.add('b', 0.5);
  expect(() => l.assertRoom()).toThrow(SpendCapError);
  expect(new Ledger(f, 1).total).toBeCloseTo(1.1);
});
