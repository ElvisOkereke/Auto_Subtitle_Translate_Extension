// The benchmark workload shared by cost-run.ts and the tier ladder: the
// hand-labelled lines of the benchmark videos (e2e/bench/videos.json) with
// their real video context, and the Claude credentials from .env.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ClaudeConfig } from '../../../src/translation/engines/claude';
import type { VideoContext } from '../../../src/translation/types';

export const ROOT = path.resolve(__dirname, '../../..');

export interface Line {
  start: number;
  end: number;
  text: string;
}
export interface Video {
  id: string;
  part: string;
  mode: 'subtitles' | 'audio';
  lang: string;
  lines: Line[];
  context: VideoContext;
}

export const lineKey = (v: Pick<Video, 'id' | 'part'>, i: number) => `${v.id}#${v.part}#${i}`;

export function readEnv(): Record<string, string> {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map(l => l.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map(m => [m[1], m[2].replace(/^["']|["']$/g, '')])
  );
}

/** Claude endpoint and auth: the key in .env wins over the shell's (Claude Code's own gateway credentials may be in the environment). */
export function claudeAuth(env: Record<string, string>, dry: boolean, authArg?: string): { baseURL: string; auth: ClaudeConfig['auth'] } {
  const apiKey = env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_API_KEY;
  const authToken = env.ANTHROPIC_AUTH_TOKEN ?? (apiKey ? undefined : process.env.ANTHROPIC_AUTH_TOKEN);
  // Gateway keys (not sk-ant-…) go to the gateway's base URL as a Bearer token.
  const gatewayKey = !!apiKey && !apiKey.startsWith('sk-ant-');
  const baseURL = env.ANTHROPIC_BASE_URL ?? (gatewayKey || !apiKey ? process.env.ANTHROPIC_BASE_URL : undefined) ?? 'https://api.anthropic.com';
  if (!apiKey && !authToken && !dry) throw new Error('Put ANTHROPIC_API_KEY in .env');
  const authStyle = authArg ?? (gatewayKey ? 'bearer' : 'x-api-key');
  const token = apiKey ?? authToken ?? 'dry';
  const auth: ClaudeConfig['auth'] = authToken && !apiKey ? { kind: 'bearer', token } : { kind: authStyle === 'bearer' ? 'bearer' : 'x-api-key', token };
  return { baseURL, auth };
}

function metadata(id: string): { title: string; channel: string; description: string } {
  const file = path.join(ROOT, 'e2e/.cache/video-meta.json');
  const cache: Record<string, { title: string; channel: string; description: string }> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!cache[id]) {
    const ytdlp = path.join(ROOT, 'e2e/.cache/venv/Scripts/yt-dlp.exe');
    const out = execFileSync(ytdlp, ['--skip-download', '--no-warnings', '-J', `https://www.youtube.com/watch?v=${id}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const j = JSON.parse(out);
    cache[id] = { title: j.title ?? '', channel: j.channel ?? j.uploader ?? '', description: j.description ?? '' };
    fs.writeFileSync(file, JSON.stringify(cache, null, 1));
  }
  return cache[id];
}

export function workload(opts: { only?: string[]; dry?: boolean } = {}): Video[] {
  const only = opts.only ?? [];
  const bench = JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e/bench/videos.json'), 'utf8')).videos as any[];
  const videos: Video[] = [];
  for (const v of bench) {
    if (only.length && !only.includes(v.id)) continue;
    const meta = opts.dry ? { title: v.notes ?? v.id, channel: '', description: '' } : metadata(v.id);
    const context = { videoId: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, ...meta };
    const parts: { part: string; lines: Line[] }[] = [];
    if (v.mode === 'audio') {
      const all: Line[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e/fixtures/subtitles', v.reference), 'utf8')).lines.map((l: any) => ({ start: l.start, end: l.end, text: l.text }));
      parts.push({ part: 'window', lines: all.filter(l => l.start >= v.start && l.start < v.start + v.duration) });
    } else {
      // Every labelled stretch of the video: each one a viewing session of the same video.
      const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e/fixtures/subtitles', v.reference), 'utf8'));
      for (const st of ref.stretches) parts.push({ part: st.id, lines: ref.lines.filter((l: any) => l.stretch === st.id).map((l: any) => ({ start: l.start, end: l.end, text: l.ko })) });
    }
    for (const p of parts) {
      if (!p.lines.length) continue;
      p.lines.sort((a, b) => a.start - b.start);
      videos.push({ id: v.id, part: p.part, mode: v.mode, lang: v.lang, lines: p.lines, context });
    }
  }
  return videos;
}
