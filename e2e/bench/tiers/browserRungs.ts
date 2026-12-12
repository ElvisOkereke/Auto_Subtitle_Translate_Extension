// Browser rungs: Chrome's built-in Translator (today's free tier), the same
// with the video's glossary enforced through placeholders, and Gemini Nano
// with the glossary and neighbouring lines in its prompt. The glossary comes
// from one topic summary per video (Haiku or Opus), as the product makes it
// when subtitle mode starts: from the video's title, channel and description.
import type { RunContext } from '../tier-ladder';
import { newRun, replay, usageLogger } from '../tier-ladder';
import type { GlossaryEntry } from '../../../src/translation/types';
import { builtinLanguage } from '../../../src/translation/fastProvider';
import { ChromeAI } from './browser';
import { loggingEngine } from './engines';
import { nanoMessages } from './nanoPrompt';
import { protect } from './placeholders';
import type { Feed, RunFile, RungSpec } from './rungs';
import type { Video } from './workload';

interface Translator {
  prepare(langs: string[]): Promise<{ lang: string; reason: string }[]>;
  translate(text: string, from: string): Promise<string>;
  prepareNano(langs: string[]): Promise<{ lang: string; reason: string }[]>;
  prompt(system: string, user: string, from: string): Promise<string>;
  close(): Promise<void>;
}

function dryTranslator(): Translator {
  return {
    prepare: async () => [],
    translate: async text => `EN ${text}`,
    prepareNano: async () => [],
    prompt: async (_s, user) => `EN ${user.match(/^text: (.*)$/m)?.[1] ?? ''}`,
    close: async () => undefined,
  };
}

async function chromeTranslator(): Promise<Translator> {
  const ai = await ChromeAI.open();
  return {
    async prepare(langs) {
      const r = await ai.prepare(langs.map(l => [builtinLanguage(l), 'en'] as [string, string]));
      // Report missing packs under our own codes (zh-Hans, not zh).
      r.missing = r.missing.map(m => ({ ...m, lang: langs.find(l => builtinLanguage(l) === m.lang) ?? m.lang }));
      console.log(`  built-in translator: ready ${r.ready.join(', ') || '-'}; missing ${r.missing.map(m => `${m.lang} (${m.reason})`).join(', ') || '-'}`);
      return r.missing;
    },
    translate: (text, from) => ai.translate(text, builtinLanguage(from), 'en'),
    async prepareNano(langs) {
      const missing: { lang: string; reason: string }[] = [];
      for (const lang of langs) {
        // The model is several GB: downloaded only when asked (the bench machine's drives are nearly full).
        const a = process.env.TIER_NANO_DOWNLOAD === '1' ? await ai.prepareNano(builtinLanguage(lang)) : await ai.nanoAvailability(builtinLanguage(lang));
        if (a !== 'available') missing.push({ lang, reason: a === 'downloadable' ? 'Gemini Nano not downloaded (TIER_NANO_DOWNLOAD=1 downloads it)' : `Gemini Nano ${a}` });
      }
      console.log(`  Gemini Nano: missing ${missing.map(m => `${m.lang} (${m.reason})`).join(', ') || '-'}`);
      return missing;
    },
    prompt: (system, user, from) => ai.prompt(system, user, builtinLanguage(from)),
    close: () => ai.close(),
  };
}

export async function openBrowserRunner(dry: boolean): Promise<{ run(spec: RungSpec, feed: Feed, videos: Video[], ctx: RunContext): Promise<RunFile>; close(): Promise<void> }> {
  const tr = dry ? dryTranslator() : await chromeTranslator();
  const prepared = new Map<string, { lang: string; reason: string }[]>();

  return {
    async run(spec, feed, videos, ctx) {
      const run = newRun(spec.id, feed);
      const langs = [...new Set(videos.map(v => v.lang))];
      const prepKey = `${spec.browser}:${langs.join(',')}`;
      if (!prepared.has(prepKey)) prepared.set(prepKey, spec.browser === 'nano' ? await tr.prepareNano(langs) : await tr.prepare(langs));
      run.unavailable = prepared.get(prepKey)!;
      const missing = new Set(run.unavailable.map(m => m.lang));

      const topics = new Map<string, { topic: string | null; glossary: GlossaryEntry[] }>();
      const topicFor = async (v: Video) => {
        if (!spec.glossaryFrom) return { topic: null, glossary: [] };
        let t = topics.get(v.id);
        if (!t) {
          try {
            const r = await loggingEngine(ctx.claude(spec.glossaryFrom), usageLogger(run, ctx)).summarizeTopic(v.context, [], v.lang, 'en');
            t = { topic: r.topic || null, glossary: r.glossary };
          } catch (e) {
            console.warn(`  topic for ${v.id} failed: ${e instanceof Error ? e.message : e}`);
            t = { topic: null, glossary: [] };
          }
          topics.set(v.id, t);
        }
        return t;
      };

      for (const v of videos) {
        if (missing.has(v.lang) || missing.has('*')) {
          // Reported as missing, not translated: the judge leaves this rung out for these lines.
          const r = await replay(v, feed, Infinity, ctx.ledger, async () => null);
          run.lines.push(...r.lines);
          continue;
        }
        const { topic, glossary } = await topicFor(v);
        const r = await replay(v, feed, Infinity, ctx.ledger, async p => {
          const text = v.lines[p.i].text;
          if (spec.browser === 'nano') {
            const m = nanoMessages({ text, previous: p.previous, next: p.next }, { from: v.lang, to: 'en', topic, glossary, video: v.context });
            return tr.prompt(m.system, m.user, v.lang);
          }
          const prot = protect(text, glossary);
          return prot.restore(await tr.translate(prot.text, v.lang));
        });
        run.lines.push(...r.lines);
        run.errors = (run.errors ?? 0) + r.errors;
        console.log(`  ${v.id} ${v.part} (${v.lang}): ${r.lines.filter(l => l.translation).length}/${v.lines.length}`);
        if (r.capped) return { ...run, error: 'spend cap reached' };
      }
      return { ...run, complete: true };
    },
    close: () => tr.close(),
  };
}
