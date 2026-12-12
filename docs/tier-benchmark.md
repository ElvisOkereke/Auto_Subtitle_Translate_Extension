# Tier ladder benchmark: Opus-like quality for less money

Measured 2026-12-12. Each candidate translation setup (a "rung") translated the
same 411 hand-labelled subtitle lines from 12 benchmark sessions (11 videos;
Korean League of Legends, Chinese, Portuguese, Russian, French, Spanish and
Japanese). Each rung ran in two feeds:

- **read-ahead**: lines arrive about 28 s early, with the lines before and
  after them, as on YouTube today.
- **live**: lines arrive when they appear, with no upcoming lines and no
  batching, as on a live stream.

Claude Opus 5.5 graded every line **blind and side by side**: all rungs'
translations of a line were shown together, shuffled, with identical texts
merged. Each translation got 2/1/0, plus error tags. **Quality** is the mean
score / 2. **Context errors** are the wrong-name/term and missed-context tags
per 100 lines: the "incorrect or not context-aware" problem this benchmark is
about.

All numbers: [tier-benchmark.data.md](tier-benchmark.data.md) (generated).
Method: [the design](superpowers/specs/2026-12-11-tier-ladder-benchmark-design.md).
Total API spend: about $33. That's `e2e/.perf/tiers/ledger.json` (runs) plus
`ledger-judge.json` (judging), plus $4.10 for the first read-ahead judge pass.
Its entries were overwritten before the two ledgers were split; the amount
comes from that run's own log.

![Quality vs. cost per typical hour](tier-benchmark.svg)

## Headline (read-ahead feed)

| Setup | Quality | Context errors /100 lines | Korean quality | $ / typical hour* | Typical hours for $8 (Standard's budget) |
|---|---|---|---|---|---|
| Chrome built-in (today's free tier) | 0.49 | 23.4 | 0.36 | $0 | – |
| DeepL with neighbouring lines | 0.71 | 19.0 | 0.60 | $0.23 | 35 |
| **Claude Haiku 5.5** | **0.74** | **11.4** | 0.67 | **$0.04** | 224 |
| **Claude Sonnet 5.5** | **0.90** | **6.6** | 0.84 | **$0.54** | 15 |
| Claude Opus 5.5 (today's paid plans) | 0.95 | 3.6 | 0.91 | $1.26 | 6.3 |
| **Opus, compact reply format** | **0.95** | **3.2** | 0.92 | **$1.05** | 7.6 |
| Haiku drafts, Opus fixes | 0.95 | 2.7 | 0.92 | $1.43 | 5.6 |

\* 400 lines/hour plus 3 topic summaries, at current API prices
(`src/translation/costs.ts`). Busy streams (580 lines/hour) cost about 1.45×
as much.

**How steady the costs are:**

- A second run of Haiku, Sonnet, Opus and Opus compact came within $0.03 per
  hour of the first.
- Cost varies by video about 3×, because line length matters. Opus ranged
  from $0.74 per typical hour (Chinese football commentary) to $2.26 (a
  Spanish documentary with long lines). Opus compact ranged from $0.59 to
  $2.05.
- Budgets are enforced in money, not hours, so talkative long-line content
  uses hours faster. The popup's estimate should say so.

## What we learned

1. **Opus can get 17% cheaper at no quality cost.** In the compact reply
   format, Claude answers one `id<TAB>text` line per translation instead of
   JSON that repeats its keys. That cut Opus from $1.26 to $1.05 per typical
   hour. Quality matched under the Opus judge (0.953 vs 0.946). Under the
   Sonnet judge it came out slightly lower (0.89 vs 0.91), which is within
   the repeat-run noise of ±0.024. **Ship it.**
2. **The plans give more hours than the popup says.** The server records
   usage at current API prices (Opus $4/$20 per million tokens). But
   `hoursFor()` in `server/src/plans.ts` divides by $1.54, an hourly cost
   measured at older $5/$25 prices. At the measured $1.26, Standard's $8
   budget buys 6.3 typical hours, not the 5.2 shown. With the compact format
   it buys 7.6 (Premium: 15.7). Updating `LIST_USD_PER_TYPICAL_HOUR` is a
   one-line fix, and it makes the plans look better without spending more.
3. **Sonnet is the natural middle tier.** It reaches 0.90 for 43% of Opus's
   cost, so Standard's budget buys about 15 hours instead of 6. Outside
   Korean it nearly matches Opus: 0.93–1.00 in Portuguese, Russian, French,
   Spanish, Japanese and Chinese. Its gap is Korean gaming talk: 0.84 vs 0.91,
   with twice the context errors.
4. **Haiku beats every free option by a wide margin, for 4¢ an hour.** It
   scores 0.74 against the built-in translator's 0.49. In Korean it scores
   0.67 against 0.36, with half the context errors. It also edges out DeepL,
   which costs six times as much. Ten hours a month of Haiku costs us about
   $0.40.
5. **What didn't help:**
   - **Giving Haiku or Sonnet Opus's topic summary and glossary**: no better,
     within noise.
   - **Enforcing that glossary on the built-in translator** through
     placeholders: same quality (0.49 vs 0.49), with slightly fewer context
     errors (21.9 vs 23.4 per 100). It fixes game terms (궁 becomes "ult"
     instead of "palace" or "archery"). But the translator still moves the
     term to the wrong place in the sentence ("top It could be Camille"). Most
     of its errors are misreadings of whole sentences (slang taken literally,
     wrong subject), which no glossary reaches. The first run matched terms
     inside unrelated words (용 "dragon" inside 용납 "tolerate"). That bug was
     fixed and the run repeated; these are the fixed numbers.
   - **Haiku drafting with Opus fixing**: it costs more than Opus alone,
     because the reviewer reads the full context again. Its Opus score also
     looks like Opus favouring its own edits: the Sonnet judge rated it 0.86
     against plain Opus at 0.91.
6. **Live content needs latency and money more than context.** With no
   upcoming lines and no batching, each rung lost only 0.01–0.04 quality.
   Context errors rose: Opus went from 3.6 to 5.6 per 100 lines, Sonnet from
   6.6 to 10.7. The bigger costs are money and time:
   - Without batching, every Claude rung costs about **50% more**. Opus goes
     from $1.26 to $1.87 per typical hour, compact from $1.05 to $1.55.
   - A Claude translation lands about **1.2 s after the line appears**
     (p90 about 3 s). The built-in translator takes 0.17 s.
   - Twitch keeps only **about 2.5 s** buffered ahead of the playhead
     (measured on a top live channel, default low-latency player).
     Read-ahead has nothing to work with there.

## Recommended plan structure

The prices are your call. These are the two shapes the numbers support. Both
keep today's budget share: about 80% of the price after the Stripe fee and
the fixed share.

**First, regardless of shape:** ship the compact reply format and fix
`hoursFor()`. Today's Standard then shows **7.6 typical hours** instead of
5.2, and Premium **15.7** instead of 10.7, at the same price and margin.

**(a) Same prices, more value: three quality levels**

| Plan | Engine | Quality | Typical hours |
|---|---|---|---|
| Free | Chrome built-in, on the device | 0.49 | unlimited |
| Free account (new) | Haiku through the server, capped at about 10 h/month (≈ $0.40/month per active free user) | 0.74 | 10 |
| Standard $9.99 | Sonnet | 0.90 | about 15 |
| Premium $19.99 | Opus, compact | 0.95 | about 15.7 |

**(b) Lower prices, same hours as today**

| Engine | Price for 5.2 typical hours | Price for 20 typical hours |
|---|---|---|
| Haiku | $0.99 | $1.99 |
| Sonnet | $3.99 | $11.99 |
| Opus, compact | $6.99 | $22.99 |

A refinement of (a): **route by language.** Sonnet for languages where it
already matches Opus, Opus for Korean (and Chinese) gaming content. That would
put most viewers' hours near Sonnet's price at Opus-level quality. Measure it
before promising it.

## For the live-content project

- Quality without upcoming lines is fine (point 6). Live content needs three
  things:
  - hide Claude's ~1.2 s by showing the fast version first, as the
    fast-then-best mode already does;
  - win back batching (the 50%);
  - get enough buffer for speech recognition in Audio mode. Twitch streams
    rarely burn in subtitles, so live content is mostly Audio mode.
- A deliberate delay of a few seconds behind the live edge would cover all
  three. The next design starts there.

## Limitations

- **One judge family.** The judge is Claude. Opus judging Opus may favour it.
  A repeat Opus pass with another shuffle moved no rung by more than 0.024
  (25% sample, rank correlation 0.96).
- **The second judge changed the order at the top.** Sonnet graded the same
  25% sample and kept the overall ladder (rank correlation 0.95):
  free < DeepL ≈ Haiku < Sonnet < Opus. But the top three swapped:

  | Setup | Opus judge | Sonnet judge |
  |---|---|---|
  | Haiku drafts, Opus fixes | 0.96 | 0.86 |
  | Opus | 0.94 | 0.91 |
  | Opus, compact | 0.94 | 0.89 |

  So "Opus compact = Opus" holds under the Opus judge and shows a small dip
  under Sonnet. Sonnet scored its own translations lower than Opus did (0.83
  vs 0.90), so the Sonnet–Opus gap isn't Opus favouring itself.
- **The anchors held in order** (built-in < Sonnet < Opus). The earlier
  figures came from other methods and were close in absolute terms too:
  built-in ~47% before, 0.49 now; Opus 0.91 before, 0.95 now.
- **Gemini Nano wasn't measured.** It is unavailable for Korean, Chinese,
  Portuguese and Russian on the bench machine. For French, Spanish and
  Japanese it needs a multi-GB download, so it was skipped on a nearly full
  drive (`TIER_NANO_DOWNLOAD=1` runs it). It can't serve the Korean main use
  case either way.
- **DeepL latency isn't representative.** The bench sent all of a video's
  lines at once, two at a time with backoff, to stay under DeepL's rate
  limit. Its quality and cost are unaffected.
- **Reading 30 graded lines by hand** (`tier-judge --spot 30`) found the
  judge's calls sound. It catches slang read literally (개 as "dog", 핵 as
  "nuke"), wrong subjects, and League terms ("Blink" for Flash). It is a bit
  strict about leftovers such as "ㅠㅠㅠ" (scored 1) and docks fragments. I saw
  no score that looked wrong; one or two 1-vs-2 calls could go either way.
- **Translation only.** Every rung got the same correct source lines. OCR and
  speech-recognition errors come on top, the same for every rung.
- **Small samples outside Korean** (15–57 lines per language). Treat the
  per-language numbers as directional.

## Reproduce

```bash
npx tsx e2e/bench/tier-ladder.ts --rung all --feed both   # ~2.5 h, ~$15; resumable
npx tsx e2e/bench/tier-judge.ts --feed readahead          # ~$4.70 per feed
npx tsx e2e/bench/tier-judge.ts --feed live
npx tsx e2e/bench/tier-judge.ts --feed readahead --sample 0.25 --seed 2 --out repeat
npx tsx e2e/bench/tier-judge.ts --feed readahead --sample 0.25 --seed 2 --model claude-sonnet-5-5 --out sonnet
npx tsx e2e/bench/tier-judge.ts --feed readahead --spot 30 # read graded lines
npx tsx e2e/bench/tier-report.ts                           # tables + chart
```

Needs `ANTHROPIC_API_KEY` and `DEEPL_API_KEY` in `.env`, and installed Google
Chrome for the built-in rungs. The profile is kept in
`e2e/.cache/chrome-ai-profile`, so language packs download once. Spend stops
at $60 (`e2e/.perf/tiers/ledger*.json`).
