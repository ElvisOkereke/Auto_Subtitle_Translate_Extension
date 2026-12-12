// Tier ladder report arithmetic: cost per hour from a run's usage log, the
// spec's "Opus-class" / "free-tier upgrade" thresholds, and plan options.
import { costUsd } from '../../../src/translation/costs';
import type { RunFile } from './rungs';
import { deeplUsd, opusListStyleUsd, perHour } from './pricing';

export interface Row {
  rung: string;
  quality: number;
  contextErrPer100: number;
  typical: number;
  busy: number;
  byLang: Record<string, { quality: number; contextErrPer100: number; n: number }>;
}

export interface RungCost {
  perLineUsd: number;
  perTopicUsd: number;
  typical: number;
  busy: number;
  /** Opus-only rungs: the same at the list-style basis today's plan hours use. */
  opusListStyle?: { typical: number; busy: number };
}

export function rungCost(run: RunFile): RungCost {
  const lines = Math.max(1, run.lines.length);
  const split = (price: (u: RunFile['usage'][number]['usage']) => number) => {
    const perLine = run.usage.filter(u => u.kind !== 'topic').reduce((a, u) => a + price(u.usage), 0) / lines;
    const topics = run.usage.filter(u => u.kind === 'topic');
    const perTopic = topics.length ? topics.reduce((a, u) => a + price(u.usage), 0) / topics.length : 0;
    return { perLine, perTopic };
  };
  const { perLine, perTopic } = split(costUsd);
  const perLineUsd = perLine + deeplUsd(run.deeplChars) / lines;
  const out: RungCost = { perLineUsd, perTopicUsd: perTopic, ...perHour(perLineUsd, perTopic) };
  if (run.usage.some(u => u.kind !== 'topic') && run.usage.every(u => u.model === 'claude-opus-5-5')) {
    const list = split(opusListStyleUsd);
    out.opusListStyle = perHour(list.perLine, list.perTopic);
  }
  return out;
}

export type Badge = 'opus-class' | 'free-upgrade';

/** Spec thresholds: Opus-class = quality ≥ Opus − 0.05 and context errors ≤ 1.5 × Opus; free-tier upgrade = quality ≥ built-in + 0.10 and fewer context errors than built-in in every language. */
export function classify(rows: Row[], opus: Row, builtin: Row): Record<string, Badge[]> {
  const out: Record<string, Badge[]> = {};
  for (const r of rows) {
    const badges: Badge[] = [];
    if (r.rung !== opus.rung && r.quality >= opus.quality - 0.05 && r.contextErrPer100 <= 1.5 * opus.contextErrPer100) badges.push('opus-class');
    const everyLang = Object.entries(builtin.byLang).every(([lang, b]) => (r.byLang[lang]?.contextErrPer100 ?? Infinity) < b.contextErrPer100);
    if (r.rung !== builtin.rung && r.quality >= builtin.quality + 0.1 && everyLang) badges.push('free-upgrade');
    out[r.rung] = badges;
  }
  return out;
}

/** Today's plans (server/src/plans.ts): monthly translation budget per price. */
export const BUDGETS = { 9.99: 8, 19.99: 16.5 } as const;
const STRIPE_PCT = 0.029;
const STRIPE_FIXED = 0.3;
const FIXED_SHARE = 0.4;

/** Monthly price that covers `hours` typical hours at `usdPerHour`, the fixed share and Stripe's fee, rounded up to .99. */
export function priceFor(hours: number, usdPerHour: number): number {
  const raw = (hours * usdPerHour + FIXED_SHARE + STRIPE_FIXED) / (1 - STRIPE_PCT);
  return Math.round((Math.ceil(raw + 0.01) - 0.01) * 100) / 100;
}

export function planOptions(rows: Row[]): { rung: string; sameFor999: number; sameFor1999: number; priceFor52h: number; priceFor20h: number }[] {
  return rows.map(r => ({
    rung: r.rung,
    sameFor999: r.typical > 0 ? BUDGETS[9.99] / r.typical : Infinity,
    sameFor1999: r.typical > 0 ? BUDGETS[19.99] / r.typical : Infinity,
    priceFor52h: priceFor(5.2, r.typical),
    priceFor20h: priceFor(20, r.typical),
  }));
}
