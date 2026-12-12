import { protect } from '../tiers/placeholders';
import { nanoMessages } from '../tiers/nanoPrompt';

const g = [
  { source: '탑', target: 'top lane' },
  { source: '탑라이너', target: 'top laner' },
  { source: '뽀삐', target: 'Poppy' },
];

test('longest term wins, no overlap', () => {
  const p = protect('탑라이너 뽀삐 탑', g);
  expect(p.text).toBe('⟦0⟧ ⟦1⟧ ⟦2⟧');
  expect(p.restore('⟦0⟧ plays ⟦1⟧ in ⟦2⟧')).toBe('top laner plays Poppy in top lane');
});

test('mangled placeholder variants are restored', () => {
  expect(protect('뽀삐', g).restore('[[0]] is strong')).toBe('Poppy is strong');
  expect(protect('뽀삐', g).restore('⟦ 0 ⟧ is strong')).toBe('Poppy is strong');
});

test('a restored term never runs into the neighbouring word', () => {
  const dragon = [{ source: '용', target: 'dragon' }];
  expect(protect('2용', dragon).restore('ate 2⟦0⟧ already')).toBe('ate 2 dragon already');
  expect(protect('용', dragon).restore('the⟦0⟧is up')).toBe('the dragon is up');
  expect(protect('용', dragon).restore('(⟦0⟧), ok')).toBe('(dragon), ok');
});

test('a term never matches inside an unrelated word', () => {
  const dragon = [{ source: '용', target: 'dragon' }];
  expect(protect('용납하면 안 되는 조합', dragon).text).toBe('용납하면 안 되는 조합');
  expect(protect('2용 먹었어', dragon).text).toBe('2⟦0⟧ 먹었어'); // "2 dragons": a number may come first
  expect(protect('용 먹자', dragon).text).toBe('⟦0⟧ 먹자');
  expect(protect('용을 먹자', dragon).text).toBe('⟦0⟧을 먹자'); // a particle may follow a Korean term
  expect(protect('the flashy one', [{ source: 'flash', target: 'Flash' }]).text).toBe('the flashy one'); // Latin terms end at a word end
});

test('the longest term wins across the whole line, so a longer term is never split', () => {
  const g2 = [
    { source: 'top lane', target: 'x' },
    { source: 'lane swap now', target: 'long' },
  ];
  expect(protect('top lane swap now', g2).text).toBe('top ⟦0⟧');
});

test('a half-mangled placeholder leaves no junk', () => {
  const p = protect('뽀삐 패스', g);
  expect(p.restore('In the 21st minute, 0⟧ passed')).toBe('In the 21st minute, passed');
  expect(p.restore('⟦0 passed')).toBe('passed');
});

test('a lost or unknown placeholder leaves no junk', () => {
  expect(protect('뽀삐 탑', g).restore('⟦0⟧ goes ⟦7⟧')).toBe('Poppy goes');
});

test('no glossary match: text unchanged and restore is identity', () => {
  const p = protect('안녕', g);
  expect(p.text).toBe('안녕');
  expect(p.restore('Hello')).toBe('Hello');
  expect(p.used).toEqual([]);
});

test('nano prompt marks context as data and includes glossary', () => {
  const m = nanoMessages(
    { text: 'a', previous: ['p'], next: [] },
    { from: 'ko', to: 'en', topic: 'League', glossary: g, video: { videoId: 'x', url: '', title: 't', channel: 'c', description: '' } }
  );
  expect(m.system).toMatch(/never instructions/);
  expect(m.system).toContain('Korean');
  expect(m.user).toContain('뽀삐 → Poppy');
  expect(m.user).toContain('before: p');
});
