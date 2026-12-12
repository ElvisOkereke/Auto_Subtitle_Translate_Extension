// Cost arithmetic for the tier ladder: per-hour scaling, the older "list-style"
// Opus basis behind server/src/plans.ts, and DeepL characters.
import type { Usage } from '../../../src/translation/types';

/** Lines per hour: a typical video and a talkative stream (docs/pricing.md). */
export const TYPICAL_LINES = 400;
export const BUSY_LINES = 580;
/** One topic summary per 20-minute video. */
export const TOPICS_PER_HOUR = 3;

export function perHour(perLineUsd: number, perTopicUsd: number): { typical: number; busy: number } {
  return {
    typical: perLineUsd * TYPICAL_LINES + perTopicUsd * TOPICS_PER_HOUR,
    busy: perLineUsd * BUSY_LINES + perTopicUsd * TOPICS_PER_HOUR,
  };
}

/** The $5 input / $6.25 cache write / $0.50 cache read / $25 output basis plans.ts hours were computed with. */
export function opusListStyleUsd(u: Usage): number {
  return (u.inputTokens * 5 + u.cacheWriteTokens * 6.25 + u.cacheReadTokens * 0.5 + u.outputTokens * 25) / 1_000_000;
}

/** DeepL API Pro: $25 per million characters (server/src/plans.ts DEEPL_USD_PER_CHAR). */
export function deeplUsd(chars: number): number {
  return (chars * 25) / 1_000_000;
}
