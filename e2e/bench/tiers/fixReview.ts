// Fix-only review: a cheap model drafts, Opus reads the drafts with the same
// video context and returns corrections only for lines it would change.
import type { MessageParam, TextBlockParam } from '@anthropic-ai/sdk/resources/messages/messages';
import { buildTranslateMessages, parseTranslateResponse } from '../../../src/translation/claudePrompt';
import type { GlossaryEntry, TranslateBatchRequest } from '../../../src/translation/types';
import { replaceReplyRule } from './compactReply';

export const FIX_RULE =
  'Each line comes with a draft translation by a smaller model. Check every draft against the rules and the context. Reply with only one JSON object: {"fixes":[{"id":"…","text":"…"}],"glossary":[{"source":"…","target":"…","note":"…"}]}. "fixes" lists only the lines whose draft is wrong, misses the context, or breaks the glossary, with your full corrected translation; leave out drafts that are fine (it may be empty).';

export function buildFixMessages(req: TranslateBatchRequest, drafts: Map<string, string>): { system: TextBlockParam[]; messages: MessageParam[] } {
  // Drafts go into each line block, after "text:", so the cached system part is the product's.
  const withDrafts: TranslateBatchRequest = { ...req, lines: req.lines.map(l => ({ ...l, text: `${l.text}\ndraft: ${drafts.get(l.id) ?? '(none)'}` })) };
  return replaceReplyRule(buildTranslateMessages(withDrafts), FIX_RULE);
}

export function parseFixReply(text: string, req: TranslateBatchRequest): Map<string, string> {
  return new Map(parseFixReplyFull(text, req).translations.map(t => [t.id, t.text]));
}

export function parseFixReplyFull(text: string, req: TranslateBatchRequest): { translations: { id: string; text: string }[]; glossaryUpdates: GlossaryEntry[] } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return { translations: [], glossaryUpdates: [] };
  try {
    const json = JSON.parse(text.slice(start, end + 1));
    return parseTranslateResponse(JSON.stringify({ translations: json.fixes ?? [], glossary: json.glossary ?? [] }), req);
  } catch {
    return { translations: [], glossaryUpdates: [] };
  }
}
