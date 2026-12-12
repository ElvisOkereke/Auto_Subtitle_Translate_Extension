// Records a page as video through Chrome's own screencast (CDP), then encodes an
// MP4 with ffmpeg (the copy in e2e/.cache/venv, from `npm run fixtures:video`).
// What's recorded is the page as drawn, the extension's overlays included.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Page } from '@playwright/test';
import { CACHE } from './paths';

export interface Frame {
  /** Seconds (the frame's own timestamp). */
  t: number;
  data: Buffer;
}

export interface Screencast {
  stop(): Promise<Frame[]>;
}

export async function startScreencast(page: Page, size = { width: 1600, height: 900 }): Promise<Screencast> {
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: f.metadata.timestamp ?? Date.now() / 1000, data: Buffer.from(f.data, 'base64') });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 });
  return {
    async stop() {
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      await cdp.detach().catch(() => undefined);
      return frames;
    },
  };
}

export function ffmpegPath(): string {
  const dir = path.join(CACHE, 'venv', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries');
  const exe = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => f.startsWith('ffmpeg')) : undefined;
  if (!exe) throw new Error('ffmpeg not found: run `npm run fixtures:video` (installs it in e2e/.cache/venv)');
  return path.join(dir, exe);
}

export interface EncodeOptions {
  /** Part of the frame to keep, in frame pixels. */
  crop?: { x: number; y: number; width: number; height: number };
  /** One line shown in the product's caption-bar style (top left). */
  title?: string;
  /** Output size (16:9 by default). */
  width?: number;
  height?: number;
}

/** Variable-rate screencast frames -> constant 30 fps H.264 MP4 (LinkedIn-friendly: yuv420p, faststart). */
export function encodeMp4(frames: Frame[], out: string, o: EncodeOptions = {}): void {
  if (frames.length < 2) throw new Error(`only ${frames.length} frames recorded`);
  const work = fs.mkdtempSync(path.join(CACHE, 'demo-work-'));
  try {
    const lines: string[] = [];
    frames.forEach((f, i) => {
      const name = `${String(i).padStart(6, '0')}.jpg`;
      fs.writeFileSync(path.join(work, name), f.data);
      const next = frames[i + 1]?.t ?? f.t + 1 / 30;
      lines.push(`file '${name}'`, `duration ${Math.max(1 / 60, Math.min(2, next - f.t)).toFixed(4)}`);
    });
    lines.push(`file '${String(frames.length - 1).padStart(6, '0')}.jpg'`); // concat needs the last frame twice
    fs.writeFileSync(path.join(work, 'list.txt'), lines.join('\n'));
    const width = o.width ?? 1920;
    const height = o.height ?? 1080;
    const filters: string[] = [];
    if (o.crop) filters.push(`crop=${Math.round(o.crop.width)}:${Math.round(o.crop.height)}:${Math.round(o.crop.x)}:${Math.round(o.crop.y)}`);
    filters.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x101218`);
    if (o.title) {
      // Relative paths (ffmpeg's filter syntax treats the drive colon as a separator).
      fs.writeFileSync(path.join(work, 'title.txt'), o.title);
      fs.copyFileSync('C:/Windows/Fonts/segoeuib.ttf', path.join(work, 'font.ttf'));
      filters.push(
        `drawtext=fontfile=font.ttf:textfile=title.txt:fontsize=${Math.round(height / 28)}:fontcolor=0xffd23f:box=1:boxcolor=0x101218@0.88:boxborderw=${Math.round(height / 70)}:x=${Math.round(width / 40)}:y=${Math.round(height / 30)}`
      );
    }
    const r = spawnSync(
      ffmpegPath(),
      ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-vf', filters.join(','), '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.resolve(out)],
      { cwd: work, encoding: 'utf8' }
    );
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
