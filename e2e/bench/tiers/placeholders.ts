// Enforcing a glossary on a translator that knows nothing about it (Chrome's
// built-in Translator): glossary terms become numbered placeholders before
// translation and their translations are put back afterwards.
import type { GlossaryEntry } from '../../../src/translation/types';

// Translators sometimes rewrite the brackets or pad the number with spaces.
const PLACEHOLDER = /⟦\s*(\d+)\s*⟧|\[\[\s*(\d+)\s*\]\]|\[\s*(\d+)\s*\]/g;

export function protect(text: string, glossary: GlossaryEntry[]): { text: string; restore(translated: string): string; used: GlossaryEntry[] } {
  const terms = glossary.filter(g => g.source).sort((a, b) => b.source.length - a.source.length);
  const used: GlossaryEntry[] = [];
  let out = '';
  for (let i = 0; i < text.length; ) {
    // Longest term starting here: a longer glossary term is never split by a shorter one.
    const hit = terms.find(t => text.startsWith(t.source, i));
    if (hit) {
      out += `⟦${used.length}⟧`;
      used.push(hit);
      i += hit.source.length;
    } else {
      out += text[i++];
    }
  }
  const restore = (translated: string) =>
    used.length
      ? translated
          .replace(PLACEHOLDER, (_m, a, b, c) => used[Number(a ?? b ?? c)]?.target ?? '')
          .replace(/\s{2,}/g, ' ')
          .trim()
      : translated;
  return { text: out, restore, used };
}
