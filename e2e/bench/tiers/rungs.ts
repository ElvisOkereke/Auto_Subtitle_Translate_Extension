// The tier ladder's rungs (spec 2026-12-11), the two feeds, and the run file
// every rung writes. Pure: the runner (tier-ladder.ts) does the I/O.
import type { ClaudeModel, Usage } from '../../../src/translation/types';
import type { UsageKind } from './engines';
import type { Video } from './workload';

export type Feed = 'readahead' | 'live';
export const FEEDS: Feed[] = ['readahead', 'live'];

export interface RungSpec {
  id: string;
  kind: 'service' | 'deepl' | 'browser';
  model?: ClaudeModel;
  topicModel?: ClaudeModel;
  variant?: 'plain' | 'fix' | 'compact';
  browser?: 'builtin' | 'nano';
  /** Browser rungs: which model writes the per-video topic and glossary (none = no glossary). */
  glossaryFrom?: ClaudeModel;
}

const OPUS: ClaudeModel = 'claude-opus-5-5';
const SONNET: ClaudeModel = 'claude-sonnet-5-5';
const HAIKU: ClaudeModel = 'claude-haiku-5-5';

export const RUNGS: RungSpec[] = [
  { id: 'builtin', kind: 'browser', browser: 'builtin' },
  { id: 'builtin+gloss/haiku', kind: 'browser', browser: 'builtin', glossaryFrom: HAIKU },
  { id: 'builtin+gloss/opus', kind: 'browser', browser: 'builtin', glossaryFrom: OPUS },
  { id: 'nano/haiku', kind: 'browser', browser: 'nano', glossaryFrom: HAIKU },
  { id: 'nano/opus', kind: 'browser', browser: 'nano', glossaryFrom: OPUS },
  { id: 'deepl-ctx', kind: 'deepl' },
  { id: 'haiku', kind: 'service', model: HAIKU, variant: 'plain' },
  { id: 'haiku+opus-topic', kind: 'service', model: HAIKU, topicModel: OPUS, variant: 'plain' },
  { id: 'sonnet', kind: 'service', model: SONNET, variant: 'plain' },
  { id: 'sonnet+opus-topic', kind: 'service', model: SONNET, topicModel: OPUS, variant: 'plain' },
  { id: 'haiku→opus-fix', kind: 'service', model: HAIKU, topicModel: OPUS, variant: 'fix' },
  { id: 'opus', kind: 'service', model: OPUS, variant: 'plain' },
  { id: 'opus-compact', kind: 'service', model: OPUS, variant: 'compact' },
];

/** Read-ahead lead, the imminent threshold and context size, as the product and cost-run use them. */
export const LEAD_S = 28;
export const IMMINENT_S = 14;
export const CONTEXT = 2;
export const BATCH: Record<Feed, { maxLines: number; windowMs: number }> = {
  readahead: { maxLines: 16, windowMs: 8000 },
  live: { maxLines: 16, windowMs: 0 },
};

export interface PlannedLine {
  i: number;
  /** Video time the line is handed to the translator (the replay starts at the first line). */
  sendAt: number;
  previous: string[];
  next: string[];
  priority: 'live' | 'readahead';
}

export function feedPlan(v: Video, feed: Feed): PlannedLine[] {
  const t0 = v.lines[0]?.start ?? 0;
  const texts = v.lines.map(l => l.text);
  return v.lines.map((l, i) => {
    const previous = texts.slice(Math.max(0, i - CONTEXT), i);
    if (feed === 'live') return { i, sendAt: l.start, previous, next: [], priority: 'live' };
    const sendAt = l.start - LEAD_S;
    // Lines whose send time is before the session started go out at once; if they're due soon they're "live".
    const priority = l.start - Math.max(sendAt, t0) < IMMINENT_S ? 'live' : 'readahead';
    return { i, sendAt, previous, next: texts.slice(i + 1, i + 1 + CONTEXT), priority };
  });
}

export interface RunLine {
  key: string;
  video: string;
  lang: string;
  source: string;
  previous: string[];
  next: string[];
  translation: string | null;
  /** Wall-clock ms from hand-off to translation. */
  ms: number;
  /** Simulated seconds the translation arrived after the line's start (negative = early); null if untranslated. */
  lateBy: number | null;
}

export interface RunFile {
  rung: string;
  feed: Feed;
  complete: boolean;
  started: string;
  finished: string;
  lines: RunLine[];
  usage: { kind: UsageKind; model: string; usage: Usage; ms: number; /** the video being replayed when the request was made */ video?: string }[];
  deeplChars: number;
  unavailable: { lang: string; reason: string }[];
  error?: string;
  /** Requests that threw (rate limits, timeouts): a run with errors is redone, not judged as untranslated. */
  errors?: number;
}

export const runFileName = (rung: string) => `${rung.replace(/[/→]/g, '_')}.json`;

/** Finished and free of request errors: safe to skip on a re-run. */
export const isDone = (run: RunFile) => run.complete && !run.errors;
