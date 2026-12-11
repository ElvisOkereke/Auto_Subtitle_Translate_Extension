# Tier ladder benchmark: Opus-like quality for less money

## Intent

The owner only uses the top tier (Claude Opus on every line) on YouTube. The
free tier's translations are often wrong, or miss the context: names, game
terms, slang, ambiguous lines. Opus fixes that, but it costs $1.54–2.21 per
hour of video. So the plans buy few hours ($9.99 for about 5 typical hours).

The goal is to find configurations that get **most of Opus's
context-awareness for a fraction of the cost**. The free tier should get
better too, and paid plans can be cheaper or include more hours. This project
measures the options and recommends a plan structure. It changes no product
behaviour; a winning configuration ships as a follow-up through the normal
process.

What matters most (owner, 2026-12-11): **incorrect or not context-aware
translations**. Latency and cost come second. The pipeline already hides
latency with read-ahead.

A second project follows this one: captions on **live content with no
read-ahead buffer** (YouTube Live, Twitch). This benchmark also measures every
configuration in a "live" feed (no upcoming lines, no batching window). That
shows how much quality is lost without a buffer, which tells project 2 what to
build. Project 2 gets its own design.

## Goals

- One table, one workload, one judge: **quality vs. $ per typical and busy
  hour** for every candidate configuration (a "rung"), in both feeds
  (read-ahead and live).
- Quality scores that track what the owner complains about: meaning errors
  and context errors (names, terms, ambiguity) are counted separately.
- A recommendation in `docs/tier-benchmark.md`: which rung for Free, which for
  a cheaper paid plan, what Opus-only is still worth, and what it means for
  `server/src/plans.ts` budgets and hours.
- Repeatable: one command per rung, raw results kept, re-runnable when models
  or prompts change.

## Non-goals

- Changing plans, prices, defaults or prompts in the product (follow-up work).
- OCR / Whisper accuracy. Every rung gets the same hand-labelled source
  lines, so differences come from translation alone.
- Non-Anthropic LLM providers (Gemini API, OpenAI). The service is built on
  Claude.

## Anti-goals

- A judge that rewards Opus for being Opus. Grading is blind and
  side-by-side, and the judge's verdicts get a sanity check (below).
- A recommendation that looks cheap on the 411-line set but falls apart on
  busy streams. Cost is reported at both 400 and 580 lines per hour, and the
  per-video spread is shown, not just the mean.

## Workload

The same 411 hand-labelled lines `e2e/bench/cost-run.ts` uses: 11 videos,
5 languages (Korean League ×4+, Spanish football, Chinese, Russian, French,
Portuguese) plus the 3 audio videos, with real video context (title, channel,
description via the cached yt-dlp metadata).

Two feeds per rung:

- **read-ahead**: as cost-run feeds them (lines ~28 s early, product batching
  of 8 s / 16 lines, 2 neighbouring lines before and after).
- **live**: each line sent at its own start time, previous lines only (the
  next lines don't exist yet), no batching window (imminent priority).

## Rungs

| id | what | who pays | why it's a candidate |
|---|---|---|---|
| `builtin` | Chrome built-in Translator, line by line | free (today's free tier) | the baseline to beat |
| `builtin+gloss` | built-in, with the video's glossary enforced: glossary terms swapped for placeholders before translation and restored after | free on device + one topic call per video | names and terms are most of the context errors |
| `nano` | Chrome's on-device Prompt API (Gemini Nano) with neighbour lines + topic + glossary in the prompt | free on device + one topic call per video | a context-aware LLM at zero per-line cost, if quality holds; skipped (reported as "unavailable") if the API or model isn't available on this machine |
| `deepl-ctx` | DeepL with the `context` parameter (neighbour lines) | ~$0.29/busy hour | the old fast tier |
| `haiku` | Haiku 5.5 through the full product pipeline (topic, glossary, batching, caching) | cheap | ~65× cheaper than Opus; measured at 0.45 before the topic/glossary pipeline existed |
| `haiku+opus-topic` | Haiku translates; the topic summary and starting glossary come from Opus | cheap + one Opus call per video | the context Haiku lacks might come from one expensive call |
| `sonnet` | Sonnet 5.5, full pipeline | middle | was 0.72 / $1.57 before the caching and batching fixes; never re-measured |
| `sonnet+opus-topic` | as above with Sonnet | middle | |
| `haiku→opus-fix` | Haiku translates; Opus reviews each batch and returns corrections only for lines it would change | cheap output, full Opus input | output is about a third of Opus cost; corrections should be rare |
| `opus` | today's paid plan | $1.54 / $2.21 | the ceiling |
| `opus-compact` | Opus with a compact reply format (one `id<TAB>text` line per translation, glossary lines after) | less output | cost-analysis.md item 4; checks it costs no quality |

**Topic calls for the free rungs (my call).** Today the free tier makes no
server calls. A per-video topic call would be the first, so the benchmark
measures what it buys. Each of `builtin+gloss` and `nano` runs twice: once
with a topic and glossary from **Haiku** (~$0.001 per video) and once from
**Opus** (~$0.02 per video). The report gives the cost per free user per month
at 10 and 30 hours, with and without a shared per-video topic cache on the
server. Whether free users may make that call at all is decided in the
follow-up, with these numbers in hand. The variants are named
`builtin+gloss/haiku`, `builtin+gloss/opus`, `nano/haiku` and `nano/opus`.

Rungs reuse the product code (`TranslationService`, `ClaudeEngine`,
`claudePrompt.ts`, `GlossaryStore`) wherever the product has the piece. New
pieces (placeholder glossary, Opus-topic-for-cheaper-model, fix-only review,
compact reply, Nano prompt) live in the benchmark first. Product code changes
only if a piece is small and generic, such as a model option for the topic
call. The browser rungs (`builtin`, `builtin+gloss`, `nano`) run in installed
Google Chrome through Playwright, like the opt-in `chrome` project
(`free-tier-chrome`), on a profile where the language packs are already
downloaded. Everything else runs in Node like cost-run.

## Scoring

**Judge:** Claude Opus 5.5, high effort, blind. For each source line, the judge
sees the video context, the 3 lines before and after, and every rung's
translation for that line, anonymized and shuffled per line. **Each feed is
judged on its own** (about 13 candidates per line, not 26). The judge gives a
one-phrase reason only for scores below 2, which keeps output small. For each
translation it returns:

- `score`: 2 = right meaning and context; 1 = understandable but with a slip;
  0 = wrong or misleading;
- `errors`: zero or more of `meaning`, `name_or_term`, `context` (ambiguity
  resolved wrongly, wrong referent, lost slang), `unnatural`, `untranslated`.

Grading all rungs side by side keeps the scale the same across rungs. The
headline number is **quality = mean score / 2** (0–1), plus the **context
error rate** (`name_or_term` + `context` per 100 lines), the number the
owner cares about.

**Sanity checks on the judge:**
1. **Repeatability:** a second judge pass with a different shuffle on a 25%
   sample. Report agreement. If quality scores differ by more than 0.05,
   average two full passes.
2. **Self-preference:** Opus judging Opus output may favour itself. Sonnet
   grades the same 25% sample as a second judge. If the rung ranking flips,
   the report says so and gives both rankings.
3. **Anchors:** the earlier numbers came from other methods: built-in ~47%
   from 36 Korean lines against references, Opus ~0.91 from another judge on
   29 lines. The new scale may land elsewhere. Only the **order** must hold
   (built-in clearly below Opus, Sonnet between them). Absolute differences
   are recorded in the report and don't block anything. If the order flips,
   investigate before publishing.
4. **Spot read:** the builder reads 30 random graded lines (non-Latin
   languages through the judge's own explanation field) and notes anything
   that looks wrong in the report.

**Cost:** tokens per kind for every request (as cost-run records them),
priced at the list prices `docs/cost-analysis.md` uses, given per line, per
typical hour (400 lines) and per busy hour (580). Per-video topic calls are
included. For DeepL, characters × $25/M. Browser rungs cost $0 apart from
their topic call.

**Experience extras (secondary):** median and p90 latency per request, and in
the read-ahead feed, the share of lines translated before they're due.

## What counts as "close to Opus" (my call, for the recommendation)

A rung is **Opus-class** if, in the read-ahead feed, its quality is within
0.05 of Opus and its context errors per 100 lines are at most 1.5× Opus's.
A rung is a **free-tier upgrade** if it clearly beats `builtin`: at least
+0.10 quality, and fewer context errors in every language.

Plan options are shown both ways, without picking prices for the owner:
(a) **same prices, more hours**; (b) **lower price, same hours**. Both keep
today's budget share (budget ≈ 80% of price after the Stripe fee and fixed
share, as in `plans.ts`). Prices are the owner's decision; the report gives
the numbers to make it.

## Spend

Estimated at **$25–45** in API cost overall:
- rung runs: Opus-heavy rungs × 2 feeds ≈ $15;
- judge: 2 feeds ≈ $8–12;
- repeat and Sonnet samples ≈ $5.

Hard stop at **$60**. If a pass is heading past that, drop dominated rungs
from the live feed first, then cut the repeat pass to a 15% sample. The
report says what was dropped. The runner prints the running cost after each
rung.

## Output

- `e2e/bench/tier-ladder.ts` (rung runner: `--rung <id> --feed readahead|live`,
  `--only`, `--dry`) and `e2e/bench/tier-judge.ts` (side-by-side judge over
  saved runs). The browser rungs run through a small Playwright script or an
  opt-in project spec (builder's call).
- Raw results in `e2e/.perf/tiers/` (translations, usage, judge verdicts).
- `docs/tier-benchmark.md`: a table per feed (rung, quality, context errors
  per 100 lines, $/typical hour, $/busy hour, latency); a quality-vs-cost
  chart (static SVG or an HTML page next to `docs/cost-calculator.html`); a
  per-language breakdown; what "live" costs each rung in quality; and a
  recommended plan structure with the hours each price would buy.
- A short entry in `docs/milestones.md` if the numbers are post-worthy.

## Approaches considered

1. **Offline text harness + blind side-by-side judge (chosen).** Every rung
   gets the same source lines, so the only difference is the translation,
   which is what the owner complains about. It's cheap (an Opus pass over 411
   lines costs about $1.60; the whole benchmark, see Spend), fast and
   repeatable. It builds on cost-run.ts.
2. **End to end in the browser for every rung** (bench:youtube style). Closest
   to what a viewer sees, but OCR/Whisper errors and YouTube's 40 s cutoff
   swamp the translation differences, and runs are slow. It's kept as a
   confirmation step: the recommended rung gets one `bench:local` run to show
   it holds up end to end.
3. **Gold reference translations + automatic metrics** (BLEU/COMET). Most
   objective, but it needs 411 human references in 5 languages. Opus-written
   references would make the comparison circular. Not now.

## Constraints

- Credentials: `ANTHROPIC_API_KEY` (gateway) and `DEEPL_API_KEY` from `.env`,
  as cost-run and the `live` project use them.
- Don't rebuild `dist/` (the owner loads it in Chrome). If the browser rungs
  need a build, use `BUILD_OUT`/`E2E_DIST`.
- Installed Chrome with Korean/Chinese/Russian/French/Spanish/Portuguese
  → English packs for the built-in rungs. If a pack can't be downloaded
  without a click, the harness says which, and those languages are reported
  as missing for that rung, not as failures.
- `npm run verify` must still pass (new unit tests for the pure pieces:
  placeholder glossary, compact reply parser, judge scoring).

## Left to the builder

- The prompt wording for the Nano, fix-only and compact rungs (keep the
  product's data-not-instructions rule).
- How to run the browser rungs (Playwright script vs. project spec).
- Chart format.
- Whether to drop a rung that's clearly dominated after the first pass, to
  save judge cost. Say so in the report if you do.
