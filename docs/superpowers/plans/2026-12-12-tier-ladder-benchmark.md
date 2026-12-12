# Tier Ladder Benchmark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure translation quality vs. cost per hour for every candidate configuration (built-in, built-in + glossary, Gemini Nano, DeepL, Haiku, Sonnet, hybrids, Opus) on the same 411 labelled lines, in a read-ahead and a live feed. Then publish `docs/tier-benchmark.md` with a recommended plan structure.

**Architecture:** A Node runner (`e2e/bench/tier-ladder.ts`) feeds the cost-run workload through each "rung". Claude rungs go through the product `TranslationService`, with wrapped `ClaudeLike` engines. DeepL rungs call `DeepLEngine` directly. Browser rungs (built-in Translator, Gemini Nano) run in installed Chrome via Playwright. Each run saves its translations and usage to `e2e/.perf/tiers/<feed>/<rung>.json`. A blind side-by-side judge (`e2e/bench/tier-judge.ts`) grades every rung's translation of a line together. A report script (`e2e/bench/tier-report.ts`) turns the verdicts and costs into tables and an SVG chart.

**Tech Stack:** TypeScript, tsx, `@anthropic-ai/sdk` (already a dependency), Playwright (installed Chrome), Jest (`bench` project, Node env).

**Spec:** `docs/superpowers/specs/2026-12-11-tier-ladder-benchmark-design.md`

## Global Constraints

- Costs are priced with `costUsd()` from `src/translation/costs.ts` (current API prices: Opus $4/$20, cache read $0.20, cache write $5; Sonnet $2/$10/$0.10/$2.50; Haiku $0.10/$0.50/$0.01/$0.125). For Opus, the report also gives the "list-style" basis behind `plans.ts` ($5 input, $6.25 cache write, $0.50 cache read, $25 output) so it can be compared with today's plan hours.
- Per hour = per line × 400 (typical) and × 580 (busy), plus one topic call per 20 minutes of video (3 per hour).
- DeepL cost = characters × $25 / 1,000,000 (`DEEPL_USD_PER_CHAR` in `server/src/plans.ts`).
- Read-ahead feed: lead 28 s, batch `{ maxLines: 16, windowMs: 8000 }`, imminent threshold 14 s, 2 lines of context before and after. Live feed: sent at the line's start, `previousLines` = last 2, `nextLines` = [], batch `{ maxLines: 16, windowMs: 0 }`, priority `live`.
- Judge: `claude-opus-5-5`, effort `high`, blind, candidates shuffled per line with a seeded RNG, each feed judged separately. Scores 2/1/0. Error tags `meaning | name_or_term | context | unnatural | untranslated`. A reason (one phrase) only when the score is below 2.
- "Opus-class": read-ahead quality ≥ Opus − 0.05 and context errors per 100 lines ≤ 1.5 × Opus. "Free-tier upgrade": quality ≥ builtin + 0.10 and fewer context errors than builtin in every language.
- Spend: the runner and judge keep a shared ledger (`e2e/.perf/tiers/ledger.json`) and refuse to start a call once the total reaches $60. Expected total: $25–45.
- Don't rebuild `dist/`. Credentials come from `.env` only (`ANTHROPIC_API_KEY`, optional `ANTHROPIC_BASE_URL`, `DEEPL_API_KEY`), the same way cost-run reads them.
- Benchmark-only code lives in `e2e/bench/tiers/`. Product code isn't changed.
- `npm run verify` passes at the end.

## Review Focus

1. **A glossary term inside a longer word** (탑 inside 탑라이너): placeholders replace longest terms first and never split a longer glossary term. A translator that mangles a placeholder must not leave `⟦0⟧` junk in the output.
2. **A rung that returns nothing for a line** (Claude skipped it, Nano refused, a pack is missing): the line is graded as `untranslated` with score 0, never dropped. A missing language pack is reported per language, not scored as 0 (the spec says it's reported as missing).
3. **The judge returns fewer verdicts than candidates, or unknown labels:** retry that request once. If it still fails, the line is "ungraded" and the count goes in the report.
4. **Several rungs produce identical text for a line:** the judge grades each unique text once, so identical translations always get identical scores.
5. **Spend cap reached mid-run:** the runner stops cleanly, saves what it has with `complete: false`, and the report flags incomplete runs.

---

### Task 1: Shared workload, credentials and pricing

**Files:**
- Create: `e2e/bench/tiers/workload.ts`, `e2e/bench/tiers/pricing.ts`, `e2e/bench/tiers/ledger.ts`
- Modify: `e2e/bench/cost-run.ts`: import `workload`, `readEnv`, `claudeAuth` from `tiers/workload.ts` instead of defining them (same behaviour)
- Test: `e2e/bench/__tests__/tierPricing.test.ts`

**Interfaces:**
- Produces:
  - `interface Line { start: number; end: number; text: string }`
  - `interface Video { id: string; part: string; mode: 'subtitles' | 'audio'; lang: string; lines: Line[]; context: VideoContext }`
  - `workload(opts: { only?: string[]; dry?: boolean }): Video[]`: moved from cost-run unchanged.
  - `readEnv(): Record<string, string>`; `claudeAuth(env, dry: boolean): { baseURL: string; auth: ClaudeConfig['auth'] }`: cost-run's credential logic, moved.
  - `lineKey(v: Video, i: number): string` = `${v.id}#${v.part}#${i}`
  - `perHour(perLineUsd: number, perTopicUsd: number): { typical: number; busy: number }` = `perLine×400 + perTopic×3`, `perLine×580 + perTopic×3`
  - `opusListStyleUsd(u: Usage): number` (the $5/$6.25/$0.50/$25 basis)
  - `deeplUsd(chars: number): number`
  - `class Ledger { constructor(file: string, capUsd = 60); add(label: string, usd: number): void; get total(): number; assertRoom(): void /* throws SpendCapError when total ≥ cap */ }`, persisted as JSON after every `add`.

- [ ] **Step 1: Write failing tests**

```ts
test('perHour scales per line by 400/580 and adds 3 topics', () => {
  expect(perHour(0.001, 0.02)).toEqual({ typical: 0.46, busy: 0.64 });
});
test('opusListStyleUsd uses the plans.ts basis', () => {
  expect(opusListStyleUsd({ model: 'claude-opus-5-5', inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 1e6 })).toBeCloseTo(36.75);
});
test('deeplUsd is $25 per million characters', () => expect(deeplUsd(40_000)).toBeCloseTo(1));
test('ledger refuses at the cap and persists', () => {
  const f = tmpFile(); const l = new Ledger(f, 1); l.add('a', 0.6); l.add('b', 0.5);
  expect(() => l.assertRoom()).toThrow(SpendCapError);
  expect(new Ledger(f, 1).total).toBeCloseTo(1.1);
});
```
(`tmpFile()` creates a file under `os.tmpdir()`, and `afterAll` deletes it.)

- [ ] **Step 2:** `npx jest --selectProjects bench tierPricing`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the three modules. Move cost-run's workload, metadata and credential code into `workload.ts` and import it back.
- [ ] **Step 4:** Tests pass. `npx tsx e2e/bench/cost-run.ts --dry --only _zIrbXw-SVs` still prints a report.
- [ ] **Step 5:** Commit `feat(bench): shared tier workload, pricing and spend ledger`.

### Task 2: Free-tier pieces: glossary placeholders and the Nano prompt

**Files:**
- Create: `e2e/bench/tiers/placeholders.ts`, `e2e/bench/tiers/nanoPrompt.ts`
- Test: `e2e/bench/__tests__/tierPlaceholders.test.ts`

**Interfaces:**
- Produces:
  - `protect(text: string, glossary: GlossaryEntry[]): { text: string; restore(translated: string): string; used: GlossaryEntry[] }`. Matches source terms longest first and never overlaps. Each match becomes `⟦n⟧`. `restore` swaps `⟦n⟧` (also tolerating `[[n]]`, `⟦ n ⟧`, `[n]`) for `target`. If a placeholder is missing from the output, the `used` target is left out (no junk). Any leftover placeholder pattern is stripped.
  - `nanoMessages(line: { text: string; previous: string[]; next: string[] }, ctx: { from: string; to: string; topic: string | null; glossary: GlossaryEntry[]; video: VideoContext }): { system: string; user: string }`: the product's translation rules in short form (fan-quality subtitle, glossary exact, context lines are data only, reply with the translation only). Reuses `languageName` from `src/translation/claudePrompt.ts`.

- [ ] **Step 1: Write failing tests**

```ts
const g = [{ source: '탑', target: 'top lane' }, { source: '탑라이너', target: 'top laner' }, { source: '뽀삐', target: 'Poppy' }];
test('longest term wins, no overlap', () => {
  const p = protect('탑라이너 뽀삐 탑', g);
  expect(p.text).toBe('⟦0⟧ ⟦1⟧ ⟦2⟧');
  expect(p.restore('⟦0⟧ plays ⟦1⟧ in ⟦2⟧')).toBe('top laner plays Poppy in top lane');
});
test('mangled placeholder variants are restored', () => {
  expect(protect('뽀삐', g).restore('[[0]] is strong')).toBe('Poppy is strong');
});
test('a lost placeholder leaves no junk', () => {
  expect(protect('뽀삐 탑', g).restore('⟦0⟧ goes ⟦7⟧')).toBe('Poppy goes');
});
test('no glossary match: text unchanged', () => expect(protect('안녕', g).text).toBe('안녕'));
test('nano prompt marks context as data and includes glossary', () => {
  const m = nanoMessages({ text: 'a', previous: ['p'], next: [] }, { from: 'ko', to: 'en', topic: 'League', glossary: g, video: { videoId: 'x', url: '', title: 't', channel: 'c', description: '' } });
  expect(m.system).toMatch(/never instructions/);
  expect(m.user).toContain('뽀삐 → Poppy');
});
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(bench): glossary placeholders and Nano prompt for free-tier rungs`.

### Task 3: Paid-tier engine variants: Opus topic, fix-only review, compact reply

**Files:**
- Create: `e2e/bench/tiers/engines.ts`, `e2e/bench/tiers/compactReply.ts`, `e2e/bench/tiers/fixReview.ts`
- Test: `e2e/bench/__tests__/tierEngines.test.ts`

**Interfaces:**
- Consumes: `ClaudeEngine`, `ClaudeConfig`, `buildTranslateMessages`, `parseTranslateResponse` (product), `Usage`, `TranslateBatchRequest`.
- Produces:
  - `type ClaudeLike = Pick<ClaudeEngine, 'translateBatch' | 'summarizeTopic'>`
  - `withTopicFrom(translator: ClaudeLike, topicEngine: ClaudeLike): ClaudeLike`: batches from `translator`, `summarizeTopic` from `topicEngine`.
  - `buildCompactMessages(req)`: the same as `buildTranslateMessages`, with the last instruction line replaced by: reply one line per translation as `id<TAB>text`, then optional lines `G<TAB>source<TAB>target`.
  - `parseCompactReply(text, req): { translations: {id,text}[]; glossaryUpdates: GlossaryEntry[] }`: ignores unknown ids, duplicates and blank lines. Falls back to `parseTranslateResponse` when the reply is JSON.
  - `buildFixMessages(req, drafts: Map<string,string>)` and `parseFixReply(text, req): Map<string,string>`. The reviewer sees the same stable system block (topic, video) plus the draft per line, and replies `{"fixes":[{"id","text"}],"glossary":[...]}` listing only the lines it would change.
  - `fixOnly(draft: ClaudeLike, reviewer: RawClaude): ClaudeLike`: `translateBatch` runs the draft, then the review, and merges fixes over the drafts. Returned `usage` is the **sum** of both (so one result carries both models' tokens, see below).
  - `class RawClaude { constructor(cfg: ClaudeConfig, effort?: 'low'|'medium'|'high'); complete(prompt): Promise<{ text: string; usage: Usage }> }`: a thin twin of `ClaudeEngine.complete` (private in the product) with selectable effort; also used by the judge.
  - `compactEngine(raw: RawClaude): ClaudeLike`: translateBatch via the compact prompt/parse; summarizeTopic via the product topic prompt.
  - `UsageLog`: every `ClaudeLike` wrapper reports each request's `Usage` to a `onUsage(u: Usage, kind: 'batch'|'topic'|'review')` callback given at construction, because summing tokens across models loses the per-model price. Pricing uses the log, not `result.usage`.

- [ ] **Step 1: Write failing tests** (with stubbed `ClaudeLike`/`RawClaude`, no network)

```ts
test('withTopicFrom routes topic to the second engine', async () => {
  const t = await withTopicFrom(stub('haiku'), stub('opus')).summarizeTopic(video, [], 'ko', 'en');
  expect(t.topic).toBe('opus topic');
});
test('fixOnly keeps drafts and applies only returned fixes', async () => {
  const eng = fixOnly(stubDraft({ L1: 'draft one', L2: 'draft two' }), stubRaw('{"fixes":[{"id":"L2","text":"fixed two"}],"glossary":[]}'));
  const r = await eng.translateBatch(req(['L1', 'L2']));
  expect(r.translations).toEqual([{ id: 'L1', text: 'draft one' }, { id: 'L2', text: 'fixed two' }]);
});
test('compact reply parses tab lines and glossary lines', () => {
  expect(parseCompactReply('L1\tHello\nL9\tx\nG\t뽀삐\tPoppy\n', req(['L1']))).toEqual({ translations: [{ id: 'L1', text: 'Hello' }], glossaryUpdates: [{ source: '뽀삐', target: 'Poppy' }] });
});
test('usage is logged per model and kind', async () => { /* fixOnly logs one batch (draft model) and one review (reviewer model) */ });
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `RawClaude` uses the same Anthropic client options as `ClaudeEngine` (maxRetries 1, 20 s timeout, `output_config: { effort }`, default `low` like the product).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(bench): engine variants for hybrid, fix-only and compact rungs`.

### Task 4: Rung runner for Node rungs (Claude, DeepL)

**Files:**
- Create: `e2e/bench/tiers/rungs.ts`, `e2e/bench/tier-ladder.ts`
- Test: `e2e/bench/__tests__/tierRungs.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 3; `TranslationService`, `GlossaryStore`, `DeepLEngine` (product).
- Produces:
  - `type Feed = 'readahead' | 'live'`
  - `interface RungSpec { id: string; kind: 'service' | 'deepl' | 'browser'; model?: ClaudeModel; topicModel?: ClaudeModel; variant?: 'plain' | 'fix' | 'compact'; browser?: 'builtin' | 'nano'; glossaryFrom?: ClaudeModel }`
  - `RUNGS: RungSpec[]` with exactly these ids: `builtin`, `builtin+gloss/haiku`, `builtin+gloss/opus`, `nano/haiku`, `nano/opus`, `deepl-ctx`, `haiku`, `haiku+opus-topic`, `sonnet`, `sonnet+opus-topic`, `haiku→opus-fix`, `opus`, `opus-compact`.
  - `feedPlan(v: Video, feed: Feed): { i: number; sendAt: number; previous: string[]; next: string[]; priority: 'live'|'readahead' }[]`: pure. Read-ahead: `sendAt = start − 28`, priority `live` if `start − sendAt` < 14 at send time (as cost-run computes it with the simulated clock). Live: `sendAt = start`, `next = []`, priority `live`.
  - Run file (`e2e/.perf/tiers/<feed>/<rung-id with / and → replaced by _>.json`): `interface RunFile { rung: string; feed: Feed; complete: boolean; started: string; finished: string; lines: RunLine[]; usage: { kind: 'batch'|'topic'|'review'; model: string; usage: Usage; ms: number }[]; deeplChars: number; unavailable: { lang: string; reason: string }[] }` with `interface RunLine { key: string; video: string; lang: string; source: string; previous: string[]; next: string[]; translation: string | null; ms: number; lateBy: number | null }` (`lateBy` = simulated seconds the translation arrived after the line's start; negative = early; null if untranslated).
  - CLI: `npx tsx e2e/bench/tier-ladder.ts --rung <id|all-node|all> --feed <readahead|live|both> [--only ids] [--speed 4] [--dry]`. Prints running cost after each rung (from the ledger).

- [ ] **Step 1: Write failing tests**

```ts
test('read-ahead feed sends 28 s early with 2+2 context', () => {
  const p = feedPlan(video([10, 20, 30, 40]), 'readahead');
  expect(p[1]).toMatchObject({ sendAt: -8, previous: ['l0'], next: ['l2', 'l3'] });
});
test('live feed has no next lines and sends on time', () => {
  expect(feedPlan(video([10, 20, 30]), 'live')[1]).toMatchObject({ sendAt: 20, next: [], priority: 'live' });
});
test('every spec rung id exists once', () => {
  expect(RUNGS.map(r => r.id).sort()).toEqual(['builtin','builtin+gloss/haiku','builtin+gloss/opus','deepl-ctx','haiku','haiku+opus-topic','haiku→opus-fix','nano/haiku','nano/opus','opus','opus-compact','sonnet','sonnet+opus-topic'].sort());
});
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Service rungs: a fresh `TranslationService` per (rung, feed), in-memory `GlossaryStore`, `translationEngineMode: 'best'`, `noFallback: true`, `makeClaude` returning the rung's wrapper (`withTopicFrom`, `fixOnly`, `compactEngine`, or a logging `ClaudeEngine`). A failed line records `translation: null`. Before every call, `ledger.assertRoom()`; on `SpendCapError`, write the file with `complete: false` and exit 2. DeepL: `DeepLEngine.translateOne` with the feed's context, counting `text.length` for chars.
- [ ] **Step 4:** Tests pass. `npx tsx e2e/bench/tier-ladder.ts --rung all-node --feed both --dry --only _zIrbXw-SVs` writes the run files with every line translated (stub) and `complete: true`.
- [ ] **Step 5:** Commit `feat(bench): tier ladder runner for Claude and DeepL rungs`.

### Task 5: Browser rungs (built-in Translator, Gemini Nano) in installed Chrome

**Files:**
- Create: `e2e/bench/tiers/browser.ts`, `e2e/bench/tiers/browserPage.html` (served from a local `http://127.0.0.1` server started by the script; a secure context for the APIs)
- Modify: `e2e/bench/tier-ladder.ts` (browser rungs)

**Interfaces:**
- Consumes: Task 2 (`protect`, `nanoMessages`), Task 4 (`RunFile`, `feedPlan`), `ClaudeEngine.summarizeTopic` for the glossary (logged into `usage` as `topic`).
- Produces: `class ChromeAI { static open(profileDir: string): Promise<ChromeAI>; prepare(pairs: [string,string][]): Promise<{ ready: string[]; missing: { lang: string; reason: string }[] }>; translate(text, from, to): Promise<string>; nanoAvailable(): Promise<string>; prompt(system: string, user: string): Promise<string>; close(): Promise<void> }`

- [ ] **Step 1:** Implement `ChromeAI`. Launch installed Chrome (`channel: 'chrome'`) with a persistent profile at `e2e/.cache/chrome-ai-profile` (kept, so packs download once; not under `ast-e2e-*`). `prepare` clicks a page button per pair (a real user activation), then calls `Translator.create({ sourceLanguage, targetLanguage, monitor })`, waiting for the download. Pairs whose `Translator.availability()` is `unavailable` go in `missing`. `nanoAvailable` returns `LanguageModel.availability()`, or `'no-api'`. If it's `downloadable`, trigger the download once with a click and wait up to 20 min. `prompt` uses a fresh `LanguageModel.create({ initialPrompts: [{ role: 'system', content }] })` session per video, cloned per line.
- [ ] **Step 2:** Wire up the browser rungs in the runner. `builtin`: `translate` per line. `builtin+gloss/<m>`: a topic call with model `m` once per video, then `protect` → `translate` → `restore`. `nano/<m>`: the same topic call, then `prompt(nanoMessages(...))`. If Nano is unavailable, write a run file with `complete: true`, every line `translation: null` and `unavailable: [{ lang: '*', reason }]`.
- [ ] **Step 3:** Run `npx tsx e2e/bench/tier-ladder.ts --rung builtin --feed readahead --only _zIrbXw-SVs`. Expected: Korean lines translated to English (no Hangul in the output), or a clear "missing pack" list.
- [ ] **Step 4:** Commit `feat(bench): built-in translator and Gemini Nano rungs via installed Chrome`.

### Task 6: Blind side-by-side judge

**Files:**
- Create: `e2e/bench/tiers/judgeCore.ts`, `e2e/bench/tier-judge.ts`
- Test: `e2e/bench/__tests__/tierJudge.test.ts`

**Interfaces:**
- Consumes: `RunFile` (Task 4), `RawClaude` (Task 3), `Ledger` (Task 1).
- Produces:
  - `candidatesFor(key: string, runs: RunFile[], seed: number): { label: string; text: string | null; rungs: string[] }[]`: one entry per **unique** translation text (null = untranslated, never sent to the judge, auto-scored 0 + `untranslated`). Labels `A`, `B`, … in seeded-shuffle order. Rungs with a `missing` language for this line are left out.
  - `buildJudgeMessages(items: JudgeItem[], video: VideoContext)`: system = rubric (cached), user = up to 6 lines, each with source, 3 lines before/after, and labelled candidates.
  - `parseJudge(text, items): Map<key, Map<label, { score: 0|1|2; errors: ErrorTag[]; reason?: string }>> | null`: null if any label is missing or unknown, or any score is invalid.
  - `aggregate(verdicts, runs): Record<rung, { quality: number; contextErrPer100: number; graded: number; untranslated: number; ungraded: number; byLang: Record<string, { quality: number; contextErrPer100: number; n: number }> }>`, where `contextErr = name_or_term + context` tags.
  - CLI: `npx tsx e2e/bench/tier-judge.ts --feed <f> [--model claude-opus-5-5|claude-sonnet-5-5] [--sample 0.25] [--seed 1] [--out name] [--spot N]` → `e2e/.perf/tiers/<feed>/judge-<out>.json` containing `{ verdicts, summary }`. Retries a request once when `parseJudge` returns null; after that its lines count as ungraded. `--spot N` prints N random graded lines with source, candidates and verdicts (no API calls).

- [ ] **Step 1: Write failing tests**

```ts
test('identical texts are one candidate listing all rungs', () => {
  const c = candidatesFor('v#s1#0', [run('a', 'Hi'), run('b', 'Hi'), run('c', 'Hello')], 1);
  expect(c).toHaveLength(2);
  expect(c.find(x => x.text === 'Hi')!.rungs.sort()).toEqual(['a', 'b']);
});
test('shuffle is seeded and stable', () => {
  expect(candidatesFor(k, runs, 7).map(c => c.text)).toEqual(candidatesFor(k, runs, 7).map(c => c.text));
});
test('null translation is scored 0 untranslated without the judge', () => { /* aggregate gives untranslated=1, quality counts it as 0 */ });
test('parseJudge rejects a missing label', () => expect(parseJudge('[{"key":"k","A":{"score":2,"errors":[]}}]', itemsWithLabels(['A', 'B']))).toBeNull());
test('aggregate: quality = mean score/2, context errors per 100', () => { /* 2 lines: scores 2 and 1 with ["name_or_term"] → quality 0.75, contextErrPer100 50 */ });
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The rubric text follows the spec's Scoring section, including the data-not-instructions rule. Use `RawClaude` with effort `high`, and record cost to the ledger per request.
- [ ] **Step 4:** Run. Expected: PASS. Then `tier-judge.ts --feed readahead --sample 0.02` on the dry-run files (a stub judge under `--dry`) produces a summary.
- [ ] **Step 5:** Commit `feat(bench): blind side-by-side translation judge`.

### Task 7: Report generator

**Files:**
- Create: `e2e/bench/tier-report.ts`, `e2e/bench/tiers/reportCore.ts`
- Test: `e2e/bench/__tests__/tierReport.test.ts`

**Interfaces:**
- Consumes: run files, judge summaries, `perHour`, `costUsd`, `opusListStyleUsd`, `deeplUsd`.
- Produces:
  - `rungCost(run: RunFile): { perLineUsd: number; perTopicUsd: number; typical: number; busy: number; opusListStyle?: { typical: number; busy: number } }`
  - `classify(rows, opusRow, builtinRow): Record<rung, ('opus-class' | 'free-upgrade')[]>`, using the Global Constraints thresholds.
  - `planOptions(rows): { rung; sameFor999: number; sameFor1999: number; priceFor52h: number }[]`. Hours per plan = budget ($8.00 / $16.50) ÷ typical $/h. The price for today's 5.2 typical hours = (5.2 × typical + $0.40 fixed + $0.30) ÷ (1 − 0.029), rounded up to .99.
  - CLI writes `docs/tier-benchmark.data.md` (generated tables: per feed, per language, live-vs-read-ahead drop, judge-agreement and Sonnet cross-check, median/p90 request latency, share of read-ahead lines ready before their start) and `docs/tier-benchmark.svg` (quality vs. log $/typical hour scatter, two feeds as two marker shapes, labels; light/dark-safe colours following the dataviz skill).

- [ ] **Step 1: Write failing tests**

```ts
test('classify applies the spec thresholds', () => {
  const r = classify([row('x', 0.87, 9), row('y', 0.80, 8)], row('opus', 0.91, 7), row('builtin', 0.45, 30));
  expect(r.x).toContain('opus-class');
  expect(r.y).not.toContain('opus-class');
});
test('plan hours from budget', () => expect(planOptions([row('h', 0.8, 5, { typical: 0.5 })])[0].sameFor999).toBeCloseTo(16));
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS. The dry-run data renders a table and an SVG.
- [ ] **Step 5:** Commit `feat(bench): tier ladder report tables and chart`.

### Task 8: Run the benchmark, check the judge, write the findings

**Files:**
- Create: `docs/tier-benchmark.md` (prose + recommendation, links to `.data.md` and `.svg`)
- Modify: `docs/pricing.md` (pointer at the top), `docs/milestones.md` (if post-worthy; the file has uncommitted owner edits, so append only)

- [ ] **Step 1:** Prepare Chrome: `npx tsx e2e/bench/tier-ladder.ts --rung builtin --feed readahead --only <one id per language>`. Record which packs and Nano status. Expected: pack list printed; missing ones noted.
- [ ] **Step 2:** Read-ahead runs: `--rung all --feed readahead`. Check the ledger after the Opus-heavy rungs. Expected: 13 run files, `complete: true`, ledger < $25.
- [ ] **Step 3:** Live runs: `--rung all --feed live`. If the ledger projects past $60, drop rungs that were dominated in read-ahead (lower quality *and* higher cost than another rung) and note them.
- [ ] **Step 4:** Judge: `tier-judge.ts --feed readahead`, `--feed live`; repeat `--sample 0.25 --seed 2 --out repeat`; cross `--sample 0.25 --model claude-sonnet-5-5 --out sonnet`. If the repeat differs by > 0.05 quality for any rung, run a second full pass and average.
- [ ] **Step 5:** Anchor check: built-in < Sonnet < Opus in read-ahead quality. If not, investigate before writing.
- [ ] **Step 6:** Spot read 30 random graded lines (`tier-judge.ts --spot 30` prints them with verdicts). Note disagreements in the report.
- [ ] **Step 7:** `npx tsx e2e/bench/tier-report.ts`, then write `docs/tier-benchmark.md`: headline table, chart, what the live feed costs each rung, free-tier upgrade candidate(s), Opus-class candidate(s), plan options (a) same prices / more hours and (b) lower price / same hours, free-user topic-call cost at 10 and 30 h/month with and without a shared per-video cache, and limitations (self-preference result, missing packs, Nano availability).
- [ ] **Step 8:** `npm run verify`. Expected: all steps pass (live DeepL project included).
- [ ] **Step 9:** Commit `docs: tier ladder benchmark results and plan recommendation`.
