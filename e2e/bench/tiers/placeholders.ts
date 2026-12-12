// Enforcing a glossary on a translator that knows nothing about it (Chrome's
// built-in Translator): glossary terms become numbered placeholders before
// translation and their translations are put back afterwards.
import type { GlossaryEntry } from '../../../src/translation/types';

// Translators sometimes rewrite the brackets or pad the number with spaces.
const PLACEHOLDER = /⟦\s*(\d+)\s*⟧|\[\[\s*(\d+)\s*\]\]|\[\s*(\d+)\s*\]/g;
// What's left of a half-mangled one ("0⟧", "⟦0"): removed.
const LEFTOVER = /⟦\s*\d*|\d*\s*⟧/g;

const isLetter = (ch: string | undefined) => !!ch && /\p{L}/u.test(ch);
const isHangul = (ch: string | undefined) => !!ch && /\p{Script=Hangul}/u.test(ch);
/** Korean particles that may follow a noun without making it another word. */
const PARTICLES = ['으로', '에서', '한테', '이랑', '까지', '부터', '께서', '처럼', '보다', '은', '는', '이', '가', '을', '를', '의', '에', '도', '로', '와', '과', '랑', '만', '야', '아'];

/** A term matches only as a whole word: no letter before it; after it a non-letter, or (Korean) a particle and then a non-letter. */
function wholeWordAt(text: string, term: string, at: number): boolean {
  if (isLetter(text[at - 1])) return false;
  const end = at + term.length;
  if (!isLetter(text[end])) return true;
  if (!isHangul(term[term.length - 1])) return false;
  return PARTICLES.some(p => text.startsWith(p, end) && !isLetter(text[end + p.length]));
}

export function protect(text: string, glossary: GlossaryEntry[]): { text: string; restore(translated: string): string; used: GlossaryEntry[] } {
  // Longest terms first across the whole line, so a longer term is never split by a shorter one.
  const terms = glossary.filter(g => g.source).sort((a, b) => b.source.length - a.source.length);
  const spans: { at: number; end: number; entry: GlossaryEntry }[] = [];
  for (const t of terms) {
    for (let at = text.indexOf(t.source); at !== -1; at = text.indexOf(t.source, at + 1)) {
      const end = at + t.source.length;
      if (wholeWordAt(text, t.source, at) && !spans.some(s => at < s.end && s.at < end)) spans.push({ at, end, entry: t });
    }
  }
  spans.sort((a, b) => a.at - b.at);
  const used = spans.map(s => s.entry);
  let out = '';
  let i = 0;
  spans.forEach((s, n) => {
    out += `${text.slice(i, s.at)}⟦${n}⟧`;
    i = s.end;
  });
  out += text.slice(i);
  const restore = (translated: string) =>
    used.length
      ? translated
          .replace(PLACEHOLDER, (m, a, b, c, at: number, all: string) => {
            const target = used[Number(a ?? b ?? c)]?.target;
            if (!target) return '';
            // Translators often glue the placeholder to the next or previous word ("2⟦0⟧"): keep words apart.
            const before = /[\p{L}\p{N}]/u.test(all[at - 1] ?? '') ? ' ' : '';
            const after = /[\p{L}\p{N}]/u.test(all[at + m.length] ?? '') ? ' ' : '';
            return `${before}${target}${after}`;
          })
          .replace(LEFTOVER, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/\s+([,.!?])/g, '$1')
          .trim()
      : translated;
  return { text: out, restore, used };
}
