// Subscription plans. Both are "Best only": Claude Opus translates every line.
// The budget is what one subscriber's translation may cost per month, in the
// list prices costs.ts records (docs/cost-analysis.md, docs/pricing.md).
import type { ClaudeModel } from '../../src/translation/types';

export type Plan = 'free' | 'standard' | 'premium';
export type PaidPlan = Exclude<Plan, 'free'>;

export const PLANS: Record<PaidPlan, { priceUsd: number; budgetUsd: number; bestModel: ClaudeModel; models: ClaudeModel[] }> = {
  standard: { priceUsd: 9.99, budgetUsd: 8, bestModel: 'claude-opus-5-5', models: ['claude-opus-5-5'] },
  premium: { priceUsd: 19.99, budgetUsd: 16.5, bestModel: 'claude-opus-5-5', models: ['claude-opus-5-5'] },
};

/**
 * Translation cost of one hour of a typical video (400 lines), Claude Opus Best only, list prices
 * (measured, docs/cost-analysis.md). Turns budgets into the hours people understand; busy streams
 * use their hours faster (~$2.21 an hour).
 */
export const LIST_USD_PER_TYPICAL_HOUR = 1.54;
export const hoursFor = (usd: number) => Math.max(0, Math.round((usd / LIST_USD_PER_TYPICAL_HOUR) * 10) / 10);

/** DeepL API Pro: $25 per million characters. */
export const DEEPL_USD_PER_CHAR = 25 / 1_000_000;
/** The popup warns from this share of the budget. */
export const BUDGET_WARN_SHARE = 0.8;

export const isPaidPlan = (plan: string): plan is PaidPlan => plan === 'standard' || plan === 'premium';
export const isActive = (status: string | null | undefined) => status === 'active' || status === 'trialing';
