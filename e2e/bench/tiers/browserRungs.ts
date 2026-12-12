// Browser rungs (built-in Translator, Gemini Nano) in installed Chrome: Task 5.
import type { RunContext } from '../tier-ladder';
import type { Feed, RunFile, RungSpec } from './rungs';
import type { Video } from './workload';

export async function openBrowserRunner(_dry: boolean): Promise<{ run(spec: RungSpec, feed: Feed, videos: Video[], ctx: RunContext): Promise<RunFile>; close(): Promise<void> }> {
  throw new Error('browser rungs not implemented yet');
}
