/**
 * @jest-environment node
 */
import fs from 'node:fs';
import path from 'node:path';

// The product name and store copy (docs/superpowers/specs/2026-11-24-rebrand-translucent-design.md).
const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

describe('brand', () => {
  it('the manifest carries the store name, short name and summary within the store limits', () => {
    expect(manifest.name).toBe('Translucent: Translate Audio & Subtitles on Any Video');
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.short_name).toBe('Translucent');
    expect(manifest.action.default_title).toBe('Translucent');
    expect(manifest.description.length).toBeLessThanOrEqual(132);
    expect(manifest.description).toContain('burned-in subtitles');
    expect(manifest.description).toContain('Let the meaning shine through.');
  });

  it.each(['popup.html', 'welcome.html'])('%s shows the new name', file => {
    const html = read(file);
    expect(html).toContain('Translucent');
    expect(html).not.toMatch(/Subtitle Translator/i);
  });

  it.each([
    'src/debug/debugPanel.ts',
    'server/src/auth.ts',
    'server/src/billing.ts',
    'server/src/config.ts',
    'scripts/package_store.py',
    'package.json',
  ])('%s has no trace of the old name', file => {
    expect(read(file)).not.toMatch(/subtitle[ -]translator/i);
  });
});
