// Compact reply format (docs/cost-analysis.md, saving 4): the product prompt
// with one line per translation instead of JSON, which repeats keys per line.
import type { MessageParam, TextBlockParam } from '@anthropic-ai/sdk/resources/messages/messages';
import { buildTranslateMessages, parseTranslateResponse } from '../../../src/translation/claudePrompt';
import type { GlossaryEntry, TranslateBatchRequest } from '../../../src/translation/types';

type Prompt = { system: TextBlockParam[]; messages: MessageParam[] };

/** The product prompt with its JSON reply rule (the instruction line starting "Reply with only") swapped for `rule`. */
export function replaceReplyRule(prompt: Prompt, rule: string): Prompt {
  const [block, ...rest] = prompt.system;
  const text = block.text
    .split('\n')
    .map(l => (l.startsWith('Reply with only one JSON object') ? rule : l))
    .join('\n');
  if (text === block.text) throw new Error('product prompt changed: reply rule not found');
  return { system: [{ ...block, text }, ...rest], messages: prompt.messages };
}

export const COMPACT_RULE =
  'Reply with one line per translation, exactly id<TAB>text (a tab between them), and nothing else. Then, for each new or corrected glossary entry, one line G<TAB>source<TAB>target.';

export function buildCompactMessages(req: TranslateBatchRequest): Prompt {
  return replaceReplyRule(buildTranslateMessages(req), COMPACT_RULE);
}

export function parseCompactReply(text: string, req: TranslateBatchRequest): { translations: { id: string; text: string }[]; glossaryUpdates: GlossaryEntry[] } {
  if (text.trim().startsWith('{')) return parseTranslateResponse(text, req);
  const translations: { id: string; text: string }[] = [];
  const glossary: GlossaryEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const cols = raw.split('\t').map(c => c.trim());
    if (cols[0] === 'G' && cols.length >= 3) glossary.push({ source: cols[1], target: cols[2] });
    else if (cols.length >= 2) translations.push({ id: cols[0], text: cols.slice(1).join(' ') });
  }
  // The product parser applies the same checks (known ids, no duplicates, length limits) as for JSON replies.
  return parseTranslateResponse(JSON.stringify({ translations, glossary }), req);
}
