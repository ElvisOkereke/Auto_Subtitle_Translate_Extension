# Pricing analysis — hosted translation subscription

> **Update 2026-12-12:** [tier-benchmark.md](tier-benchmark.md) compares every
> engine on quality and cost (Haiku 0.74 at $0.04, Sonnet 0.90 at $0.54, Opus
> 0.95 at $1.26 per typical hour at current API prices). It also finds that
> `hoursFor()` still uses the older $1.54/hour basis, so the plans show fewer
> hours than they buy.
>
> **Update 2026-11-21:** re-measured in [cost-analysis.md](cost-analysis.md)
> (token counts, your own prices in `docs/cost-calculator.html`). Fixing prompt
> caching and batching read-ahead lines cut Claude Opus from ~$3.79 to
> **~$2.21 per busy hour** (list-style prices). The plans below are the current
> ones: two tiers, both Best only (Claude Opus 5.5 for every line). The cost
> tables further down are the earlier measurements, kept for comparison.

What it costs us to translate an hour of video through the hosted proxy, and
what the subscription must cost to cover that. The prices and budgets below are
enforced by `server/src/plans.ts`. Inputs are measured
(`docs/performance.md`, automated runs) or list prices as of 2026-11; change
the budgets in `server/src/plans.ts` if prices move.

## Cost per hour of video

**Lines per hour.** The League test stream has 580 subtitle lines/hour (a
talkative streamer; measured on two 3-minute stretches: 580 and 566).
Calmer videos have fewer; we use **580 (busy)** and **400 (typical)**.

**Claude (best tier)**, measured cost per line incl. topic summary, glossary,
prompt caching and retries (real Claude runs, Chromium):

| Model | $/line | $/hour busy (580) | $/hour typical (400) |
|---|---|---|---|
| Opus 5.5 | $0.0060 | $3.48 | $2.40 |
| Sonnet 5.5 | $0.0027 | $1.57 | $1.08 |
| Haiku 5.5 | $0.00009 | $0.05 | $0.04 |

**DeepL (fast tier)**: DeepL API Pro $25 per million characters (+ $5.49/month
base). Context lines are not billed. Measured line lengths: Korean 13.7,
Japanese 16, Spanish 34 characters → **$0.20–0.49 per busy hour**
(≈ $0.29 at 20 characters/line).

**Per subscriber-hour, both tiers (busy video):**

| Configuration | $/hour busy | $/hour typical |
|---|---|---|
| DeepL + Sonnet 5.5 | **≈ $1.86** | ≈ $1.28 |
| DeepL + Opus 5.5 | **≈ $3.77** | ≈ $2.60 |

Speech recognition and OCR run on the user's machine: no server cost.

## Fixed costs (monthly)

| Item | $/month |
|---|---|
| Cloud Run, 1 always-on small instance (SQLite needs a single instance) | ~$12 |
| DeepL API Pro base fee | $5.49 |
| Email (Resend free tier: 3,000 emails/month) | $0 |
| Domain / misc | ~$2 |
| **Total** | **~$20** → $0.40/subscriber at 50 subscribers, $0.10 at 200 |

Payment processing (Stripe, US cards): **2.9% + $0.30** per charge.

## Plans

Both plans are the same product, Claude Opus 5.5 for every line ("Best
only"); Premium includes twice the hours. Hours use the measured cost after
the caching and batching fixes: **$1.54 per typical hour** (400 lines) and
**$2.21 per busy hour** (580 lines), list-style prices
([cost-analysis.md](cost-analysis.md)).

| Plan | Price/month | Stripe fee | Fixed share (50 subscribers) | **Monthly translation budget** (list prices) | ≈ Hours included (typical / busy) |
|---|---|---|---|---|---|
| Standard | **$9.99** | $0.59 | $0.40 | **$8.00** | **5.2 h** / 3.6 h |
| Premium | **$19.99** | $0.88 | $0.40 | **$16.50** | **10.7 h** / 7.5 h |

What's left after the budget is the margin when a subscriber uses **every**
hour: about $1.00 (Standard) and $2.21 (Premium) at list prices, more at a
lower negotiated rate. Plug your own rates into
[cost-calculator.html](cost-calculator.html). Most subscribers won't use all
their hours, so the average margin is higher.

The budget is enforced in money, not hours, so it holds whatever the video
or language: every proxied request records its real cost (at list prices,
`server/src/costs.ts`). The popup shows it as hours left
(`hoursFor(usd) = usd / 1.54`, from `server/src/plans.ts`). At 80 % the popup
warns; at 100 % the proxy answers 402 and the extension switches to Chrome's
built-in translator (the free tier) until the month resets, so captions never
stop; the popup offers the upgrade.

## What this means

- **Claude-quality translation is the cost.** Opus costs ~$1.5–2.2 per hour
  of video; a flat "unlimited" plan isn't viable at these prices.
- **Heavy watchers are better off with BYOK** (their own Anthropic/DeepL keys
  at cost) — keep BYOK prominent.
- **The lever is model cost.** Haiku is ~65× cheaper than Opus but no better
  than DeepL today (judge 0.45 vs 0.48; Opus 0.91–0.93). Distilling Opus-quality
  subtitle translation into a small model (the planned follow-up project) is
  what would make 20–50 included hours, or a lower price, possible.
- Revisit the numbers after launch with real usage (`GET /v1/me` usage data and
  the monthly cost per account in the database).
