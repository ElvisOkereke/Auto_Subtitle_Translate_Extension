// Claude engine variants for the tier ladder. Each wraps the product pieces
// (ClaudeEngine, claudePrompt.ts) so TranslationService can drive them as it
// drives the real engine; every request's usage is reported per model.
import Anthropic from '@anthropic-ai/sdk';
import type { MessageParam, TextBlockParam } from '@anthropic-ai/sdk/resources/messages/messages';
import { buildTopicMessages, parseTopicResponse } from '../../../src/translation/claudePrompt';
import type { ClaudeConfig, ClaudeEngine } from '../../../src/translation/engines/claude';
import type { TranslateBatchRequest, Usage } from '../../../src/translation/types';
import { buildCompactMessages, parseCompactReply } from './compactReply';
import { buildFixMessages, parseFixReplyFull } from './fixReview';

export type ClaudeLike = Pick<ClaudeEngine, 'translateBatch' | 'summarizeTopic'>;
export type UsageKind = 'batch' | 'topic' | 'review' | 'judge';
export type OnUsage = (u: Usage, kind: UsageKind, ms: number) => void;
export type Effort = 'low' | 'medium' | 'high';
type Prompt = { system: TextBlockParam[]; messages: MessageParam[] };

export interface RawLike {
  readonly model: string;
  complete(prompt: Prompt, maxTokens?: number): Promise<{ text: string; usage: Usage }>;
}

/** ClaudeEngine's request, with the effort selectable (the product always sends low). */
export class RawClaude implements RawLike {
  private readonly client: Anthropic;

  constructor(
    private readonly cfg: ClaudeConfig,
    private readonly effort: Effort = 'low'
  ) {
    const bearer = cfg.auth.kind === 'bearer';
    this.client = new Anthropic({
      baseURL: cfg.baseURL,
      apiKey: bearer ? null : cfg.auth.token,
      authToken: bearer ? cfg.auth.token : null,
      ...(bearer ? {} : { defaultHeaders: { 'x-api-key': cfg.auth.token, authorization: null } }),
      maxRetries: 3,
      timeout: cfg.timeoutMs ?? 120_000,
    });
  }

  get model(): string {
    return this.cfg.model;
  }

  async complete(prompt: Prompt, maxTokens = 2000): Promise<{ text: string; usage: Usage }> {
    const response = await this.client.messages.create({
      model: this.cfg.model,
      max_tokens: maxTokens,
      system: prompt.system,
      messages: prompt.messages,
      output_config: { effort: this.effort },
    });
    const u = response.usage;
    return {
      text: response.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(''),
      usage: {
        model: this.cfg.model,
        inputTokens: u.input_tokens ?? 0,
        outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      },
    };
  }
}

/** Reports every batch and topic request's usage (the product engine returns it on the result). */
export function loggingEngine(engine: ClaudeLike, onUsage: OnUsage): ClaudeLike {
  return {
    async translateBatch(req) {
      const t = Date.now();
      const r = await engine.translateBatch(req);
      if (r.usage) onUsage(r.usage, 'batch', Date.now() - t);
      return r;
    },
    async summarizeTopic(...a) {
      const t = Date.now();
      const r = await engine.summarizeTopic(...a);
      if (r.usage) onUsage(r.usage, 'topic', Date.now() - t);
      return r;
    },
  };
}

/** Batches from one engine, the topic summary (and its starting glossary) from another. */
export function withTopicFrom(translator: ClaudeLike, topicEngine: ClaudeLike): ClaudeLike {
  return { translateBatch: req => translator.translateBatch(req), summarizeTopic: (...a) => topicEngine.summarizeTopic(...a) };
}

/** The draft model translates; the reviewer returns fixes only for lines it would change. */
export function fixOnly(draft: ClaudeLike, reviewer: RawLike, onUsage: OnUsage): ClaudeLike {
  return {
    async translateBatch(req: TranslateBatchRequest) {
      const first = await draft.translateBatch(req);
      const drafts = new Map(first.translations.map(t => [t.id, t.text]));
      const t = Date.now();
      const { text, usage } = await reviewer.complete(buildFixMessages(req, drafts));
      onUsage(usage, 'review', Date.now() - t);
      const fixes = parseFixReplyFull(text, req);
      for (const f of fixes.translations) drafts.set(f.id, f.text);
      return {
        translations: req.lines.filter(l => drafts.has(l.id)).map(l => ({ id: l.id, text: drafts.get(l.id)! })),
        glossaryUpdates: [...first.glossaryUpdates, ...fixes.glossaryUpdates],
        usage: first.usage, // priced from the usage log; this only feeds the service's own meter
      };
    },
    summarizeTopic: (...a) => draft.summarizeTopic(...a),
  };
}

/** The product prompts, but with the compact (one line per translation) reply. */
export function compactEngine(raw: RawLike, onUsage: OnUsage): ClaudeLike {
  return {
    async translateBatch(req) {
      const t = Date.now();
      const { text, usage } = await raw.complete(buildCompactMessages(req));
      onUsage(usage, 'batch', Date.now() - t);
      return { ...parseCompactReply(text, req), usage };
    },
    async summarizeTopic(video, firstLines, sourceLang, targetLang) {
      const t = Date.now();
      const { text, usage } = await raw.complete(buildTopicMessages(video, firstLines, sourceLang, targetLang));
      onUsage(usage, 'topic', Date.now() - t);
      return { ...parseTopicResponse(text), usage };
    },
  };
}
