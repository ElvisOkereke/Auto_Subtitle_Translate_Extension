import fs from 'fs';
import path from 'path';
import { installChromeMock } from '../test/chromeMock';
import { describeTabError, getTargetTab } from '../popup';

describe('popup helpers', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('targets the active tab by default', async () => {
    const chromeMock = installChromeMock();
    chromeMock.tabs.query.mockResolvedValue([{ id: 7 }]);
    await expect(getTargetTab()).resolves.toEqual({ id: 7 });
    expect(chromeMock.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
  });

  it('honours a pinned ?tabId=', async () => {
    const chromeMock = installChromeMock();
    chromeMock.tabs.get.mockResolvedValue({ id: 42 });
    window.history.replaceState(null, '', '/popup.html?tabId=42');
    await expect(getTargetTab()).resolves.toEqual({ id: 42 });
    expect(chromeMock.tabs.get).toHaveBeenCalledWith(42);
    expect(chromeMock.tabs.query).not.toHaveBeenCalled();
  });

  it('ignores a malformed ?tabId=', async () => {
    const chromeMock = installChromeMock();
    chromeMock.tabs.query.mockResolvedValue([{ id: 3 }]);
    window.history.replaceState(null, '', '/popup.html?tabId=abc');
    await expect(getTargetTab()).resolves.toEqual({ id: 3 });
  });

  it('explains a missing content script in plain words', () => {
    const message = describeTabError(new Error('Could not establish connection. Receiving end does not exist.'));
    expect(message).toMatch(/can't run the extension/);
    expect(describeTabError(new Error('other'))).toBe('other');
  });
});

describe('popup modes', () => {
  async function loadPopup(syncData: Record<string, unknown> = {}) {
    const html = fs.readFileSync(path.join(__dirname, '../../popup.html'), 'utf8');
    document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
    const chromeMock = installChromeMock(syncData);
    chromeMock.tabs.query.mockResolvedValue([{ id: 1 }]);
    chromeMock.tabs.sendMessage.mockImplementation(async (_id: number, msg: any) => {
      if (msg.type === 'GET_SUBTITLE_MODE_STATE') return { mode: 'off', state: 'stopped', videoId: 'v1', hasBox: false };
      if (msg.type === 'GET_SCREEN_TRANSLATE_STATE') return { state: 'inactive' };
      if (msg.type === 'GET_SUBTITLE_STATE') return { active: false };
      return { success: true };
    });
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    return chromeMock;
  }

  const hidden = (id: string) => document.getElementById(id)!.classList.contains('hidden');

  it('shows the audio panel by default and the subtitle panel after choosing Subtitles', async () => {
    await loadPopup();
    expect(hidden('audioPanel')).toBe(false);
    expect(hidden('subtitlePanel')).toBe(true);
    document.getElementById('modeSubtitles')!.click();
    expect(hidden('audioPanel')).toBe(true);
    expect(hidden('subtitlePanel')).toBe(false);
    // Screen Translate (page text) stays available in both modes.
    expect(hidden('screenTranslateButton')).toBe(false);
  });

  it('offers the nine subtitle languages, Korean by default, and persists the choice', async () => {
    const chromeMock = await loadPopup();
    const select = document.getElementById('subtitleLanguage') as HTMLSelectElement;
    expect([...select.options].map(o => o.value)).toEqual(['ko', 'ja', 'zh-Hans', 'zh-Hant', 'es', 'fr', 'de', 'pt', 'ru']);
    expect(select.value).toBe('ko');
    select.value = 'ja';
    select.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    const saved = chromeMock.runtime.sendMessage.mock.calls.map((c: any[]) => c[0]).find((m: any) => m.type === 'UPDATE_SETTINGS');
    expect(saved.settings.subtitleLanguage).toBe('ja');
  });

  it('Debug panel: off by default; switching it on stores it for the page to show', async () => {
    const chromeMock = await loadPopup();
    const box = document.getElementById('debugPanel') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect((await chromeMock.storage.local.get('debugPanel')).debugPanel).toBe(true);
  });

  it('Speech model: best accuracy by default; choosing the smaller download is saved', async () => {
    const chromeMock = await loadPopup();
    const select = document.getElementById('speechModel') as HTMLSelectElement;
    expect(select.value).toBe('turbo');
    expect([...select.options].map(o => o.textContent)).toEqual(['Best accuracy (1.6 GB download)', 'Smaller download (590 MB)']);
    select.value = 'small';
    select.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    const saved = chromeMock.runtime.sendMessage.mock.calls.map((c: any[]) => c[0]).filter((m: any) => m.type === 'UPDATE_SETTINGS').pop();
    expect(saved.settings.speechModel).toBe('small');
  });

  it('a tab opened before the extension was (re)loaded gets its scripts injected, then the click works', async () => {
    const chromeMock = await loadPopup({ subtitleLanguage: 'ko' });
    const executeScript = jest.fn(async () => []);
    (globalThis as any).chrome.scripting = { executeScript };
    (globalThis as any).chrome.runtime.getManifest = () => ({
      content_scripts: [
        { js: ['mseTap.js'], world: 'MAIN', matches: ['*://*.youtube.com/*'] },
        { js: ['content.js', 'realTimeTranslate.js', 'subtitle.js'], matches: ['<all_urls>'] },
      ],
    });
    let injected = false;
    executeScript.mockImplementation(async () => {
      injected = true;
      return [];
    });
    chromeMock.tabs.sendMessage.mockImplementation(async (_id: number, msg: any) => {
      if (!injected) throw new Error('Could not establish connection. Receiving end does not exist.');
      if (msg.type === 'DRAW_SUBTITLE_BOX') return { state: 'armed' };
      return { success: true };
    });
    document.getElementById('modeSubtitles')!.click();
    document.getElementById('drawSubtitleBox')!.click();
    await new Promise(r => setTimeout(r, 30));
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 1 }, files: ['content.js', 'realTimeTranslate.js', 'subtitle.js'], world: 'ISOLATED' });
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 1 }, files: ['mseTap.js'], world: 'MAIN' });
    expect(chromeMock.tabs.sendMessage).toHaveBeenLastCalledWith(1, { type: 'DRAW_SUBTITLE_BOX', lang: 'ko' });
    expect(document.getElementById('status')!.textContent).not.toMatch(/Failed/);
  });

  it('sends DRAW_SUBTITLE_BOX to the tab with the chosen language', async () => {
    const chromeMock = await loadPopup({ subtitleLanguage: 'ko' });
    document.getElementById('modeSubtitles')!.click();
    document.getElementById('drawSubtitleBox')!.click();
    await new Promise(r => setTimeout(r, 10));
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(1, { type: 'DRAW_SUBTITLE_BOX', lang: 'ko' });
  });
});

describe('popup translation engine settings', () => {
  async function loadPopup(syncData: Record<string, unknown> = {}, localData: Record<string, unknown> = {}, sessionData: Record<string, unknown> = {},
    runtimeReply?: (msg: any) => unknown, tabReply?: (msg: any) => unknown) {
    const html = fs.readFileSync(path.join(__dirname, '../../popup.html'), 'utf8');
    document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
    const chromeMock = installChromeMock(syncData);
    (chromeMock as any).storage.local.get = jest.fn(async () => localData);
    (chromeMock as any).storage.session = { get: jest.fn(async () => sessionData) };
    chromeMock.tabs.query.mockResolvedValue([{ id: 1 }]);
    chromeMock.tabs.sendMessage.mockImplementation(async (_id: number, msg: any) => {
      if (msg.type === 'GET_SUBTITLE_MODE_STATE') return { mode: 'off', state: 'stopped', videoId: 'v1', hasBox: false };
      if (msg.type === 'GET_SCREEN_TRANSLATE_STATE') return { state: 'inactive' };
      if (msg.type === 'GET_SUBTITLE_STATE') return { active: false };
      return tabReply?.(msg) ?? { success: true };
    });
    if (runtimeReply) chromeMock.runtime.sendMessage.mockImplementation(async (msg: any) => runtimeReply(msg) ?? { success: true });
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    return chromeMock;
  }
  const hosted = (account: Record<string, unknown> | null) => (msg: any) =>
    msg.type === 'ACCOUNT_STATUS' ? { success: true, available: true, signedIn: !!account, account } : undefined;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const savedSettings = (chromeMock: any) =>
    chromeMock.runtime.sendMessage.mock.calls.map((c: any[]) => c[0]).filter((m: any) => m.type === 'UPDATE_SETTINGS').map((m: any) => m.settings);

  it('offers the three engine modes and three Claude models', async () => {
    await loadPopup();
    expect([...el<HTMLSelectElement>('engineMode').options].map(o => o.value)).toEqual(['fast-then-best', 'fast', 'best']);
    expect([...el<HTMLSelectElement>('claudeModel').options].map(o => o.value)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  });

  it('shows the key field for direct access and the gateway fields for a gateway', async () => {
    await loadPopup();
    const hidden = (id: string) => el(id).classList.contains('hidden');
    expect(hidden('anthropicKeyGroup')).toBe(false);
    expect(hidden('claudeGatewayGroup')).toBe(true);
    el<HTMLSelectElement>('claudeAccess').value = 'gateway';
    el('claudeAccess').dispatchEvent(new Event('change'));
    expect(hidden('anthropicKeyGroup')).toBe(true);
    expect(hidden('claudeGatewayGroup')).toBe(false);
  });

  it('rejects an http gateway URL that is not loopback with a visible message', async () => {
    const chromeMock = await loadPopup({ claudeAccess: 'gateway' });
    el<HTMLInputElement>('claudeGatewayUrl').value = 'http://gateway.example.com';
    el('claudeGatewayUrl').dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect(el('claudeStatus').textContent).toMatch(/https/i);
    expect(savedSettings(chromeMock).some((s: any) => s.claudeGatewayUrl === 'http://gateway.example.com')).toBe(false);

    el<HTMLInputElement>('claudeGatewayUrl').value = 'https://gateway.example.com/anthropic';
    el('claudeGatewayUrl').dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect(el('claudeStatus').textContent).toBe('');
    expect(savedSettings(chromeMock).at(-1).claudeGatewayUrl).toBe('https://gateway.example.com/anthropic');
  });

  it('marks Claude modes as needing Claude access until a key is set', async () => {
    await loadPopup();
    const label = (v: string) => [...el<HTMLSelectElement>('engineMode').options].find(o => o.value === v)!.textContent!;
    expect(label('best')).toMatch(/needs Claude access/);
    el<HTMLInputElement>('anthropicApiKey').value = 'sk-ant';
    el('anthropicApiKey').dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect(label('best')).not.toMatch(/needs Claude access/);
  });

  it('shows the last Claude error (e.g. a rejected key) in the Claude settings', async () => {
    await loadPopup({}, { anthropicApiKey: 'sk-bad' }, { claudeError: { status: 401, message: 'invalid x-api-key', at: Date.now() } });
    expect(el('claudeStatus').textContent).toMatch(/401/);
    expect(el('claudeStatus').textContent).toMatch(/invalid x-api-key/);
  });

  it('the account section and subscription options stay hidden until the hosted service is configured', async () => {
    const chromeMock = await loadPopup();
    chromeMock.runtime.sendMessage.mockImplementation(async (msg: any) => (msg.type === 'ACCOUNT_STATUS' ? { success: true, available: false } : { success: true }));
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    expect(el('accountSection').classList.contains('hidden')).toBe(true);
    expect([...el<HTMLSelectElement>('claudeAccess').options].filter(o => !o.hidden).map(o => o.value)).not.toContain('subscription');
  });

  it('an active subscriber sees Manage subscription only (no second checkout)', async () => {
    const chromeMock = await loadPopup();
    chromeMock.runtime.sendMessage.mockImplementation(async (msg: any) =>
      msg.type === 'ACCOUNT_STATUS'
        ? { success: true, available: true, signedIn: true, account: { email: 'a@b.co', plan: 'standard', active: true, usageUsd: 1, budgetUsd: 8, warn: false, exhausted: false, hoursIncluded: 5.2, hoursLeft: 4.5 } }
        : { success: true }
    );
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    expect(el('accountManage').classList.contains('hidden')).toBe(false);
    expect(el('accountSubscribeStandard').classList.contains('hidden')).toBe(true);
    expect(el('accountSubscribePremium').classList.contains('hidden')).toBe(true);
    // Hours, not dollars.
    expect(el('accountUsage').textContent).toBe('About 4.5 of 5.2 hours left this month');
    expect(el('accountSummaryValue').textContent).toBe('Standard, about 4.5 hours left');
    // The bar shows what's left (full at the start of the month, empty when used up).
    expect(el<HTMLProgressElement>('accountUsageBar').value).toBeCloseTo(4.5 / 5.2, 3);
  });

  it('the settings view opens and closes; the main view is the default', async () => {
    await loadPopup();
    expect(el('mainView').classList.contains('hidden')).toBe(false);
    expect(el('settingsView').classList.contains('hidden')).toBe(true);
    el('openSettings').click();
    expect(el('mainView').classList.contains('hidden')).toBe(true);
    expect(el('settingsView').classList.contains('hidden')).toBe(false);
    el('closeSettings').click();
    expect(el('mainView').classList.contains('hidden')).toBe(false);
  });

  it('Translate with: subscription sets both engines to the subscription and hides key fields; own keys brings them back', async () => {
    const chromeMock = await loadPopup();
    chromeMock.runtime.sendMessage.mockImplementation(async (msg: any) =>
      msg.type === 'ACCOUNT_STATUS' ? { success: true, available: true, signedIn: false } : { success: true }
    );
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    expect(el('translateWithGroup').classList.contains('hidden')).toBe(false);
    el('translateWithSubscription').click();
    await new Promise(r => setTimeout(r, 10));
    expect(el<HTMLSelectElement>('translationProvider').value).toBe('subscription');
    expect(el<HTMLSelectElement>('claudeAccess').value).toBe('subscription');
    expect(el('ownKeysGroup').classList.contains('hidden')).toBe(true);
    // The paid plans are Best only: Claude Opus for every line.
    expect(savedSettings(chromeMock).at(-1)).toMatchObject({ translationProvider: 'subscription', claudeAccess: 'subscription', translationEngineMode: 'best' });
    el('translateWithKeys').click();
    await new Promise(r => setTimeout(r, 10));
    expect(el('ownKeysGroup').classList.contains('hidden')).toBe(false);
    expect(el<HTMLSelectElement>('translationProvider').value).toBe('deepl');
    expect(el<HTMLSelectElement>('claudeAccess').value).toBe('key');
  });

  it('the theme choice persists and is applied to the page', async () => {
    const chromeMock = await loadPopup({ theme: 'dark' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    el<HTMLSelectElement>('themeChoice').value = 'light';
    el('themeChoice').dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(savedSettings(chromeMock).at(-1).theme).toBe('light');
  });

  it('the audio button reads Start live captions / Stop live captions', async () => {
    await loadPopup();
    expect(el('toggleButton').textContent).toBe('Start live captions');
  });

  it('with the hosted service, the subscription is chosen only through Translate with', async () => {
    await loadPopup({ translationProvider: 'deepl', claudeAccess: 'key', translationEngineMode: 'fast-then-best' }, { deeplApiKey: 'd', anthropicApiKey: 'a' }, {}, hosted(null));
    for (const id of ['translationProvider', 'claudeAccess']) {
      const option = [...el<HTMLSelectElement>(id).options].find(o => o.value === 'subscription')!;
      expect(option.hidden).toBe(true);
    }
    expect(el('engineSummaryValue').textContent).toBe('DeepL, then Claude Opus 5.5');
    el<HTMLSelectElement>('claudeAccess').value = 'gateway';
    el('claudeAccess').dispatchEvent(new Event('change'));
    expect(el('engineSummaryValue').textContent).toBe('DeepL (add Claude access for best quality)');
  });

  it('the Engine row says to sign in when the subscription is chosen while signed out', async () => {
    await loadPopup({ translationProvider: 'subscription', claudeAccess: 'subscription' }, {}, {}, hosted(null));
    expect(el('engineSummaryValue').textContent).toBe('Sign in to use your subscription');
  });

  it('save feedback is visible from the settings view', async () => {
    await loadPopup();
    el('openSettings').click();
    el<HTMLSelectElement>('themeChoice').value = 'dark';
    el('themeChoice').dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 10));
    expect(el('status').textContent).toBe('Settings saved');
    expect(el('status').closest('.hidden')).toBeNull();
  });

  it('starting live captions confirms with the live captions name', async () => {
    await loadPopup();
    el('toggleButton').click();
    await new Promise(r => setTimeout(r, 10));
    expect(el('status').textContent).toBe('Live captions on');
    el('toggleButton').click();
    await new Promise(r => setTimeout(r, 10));
    expect(el('status').textContent).toBe('Live captions off');
  });

  it('reopening while live captions run shows the Audio mode even if Subtitles was last picked', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../../popup.html'), 'utf8');
    document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>/g, '');
    const chromeMock = installChromeMock({});
    (chromeMock as any).storage.local.get = jest.fn(async () => ({ popupMode: 'subtitles' }));
    (chromeMock as any).storage.session = { get: jest.fn(async () => ({})) };
    chromeMock.tabs.query.mockResolvedValue([{ id: 1 }]);
    chromeMock.tabs.sendMessage.mockImplementation(async (_id: number, msg: any) => {
      if (msg.type === 'GET_SUBTITLE_MODE_STATE') return { mode: 'off', state: 'stopped', hasBox: false };
      if (msg.type === 'GET_SCREEN_TRANSLATE_STATE') return { state: 'inactive' };
      if (msg.type === 'GET_SUBTITLE_STATE') return { active: true };
      return { success: true };
    });
    jest.isolateModules(() => require('../popup'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 20));
    expect(el('audioPanel').classList.contains('hidden')).toBe(false);
    expect(el('toggleButton').textContent).toBe('Stop live captions');
    expect(el('captionBar').textContent).toBe('Live captions on, translating into English');
  });

  it('the caption bar shows the current state', async () => {
    await loadPopup();
    el('modeSubtitles').click();
    expect(el('captionBar').textContent).toBe('Draw a box around the subtitles on the video');
    el('modeAudio').click();
    expect(el('captionBar').textContent).toBe('Start live captions to translate speech in this tab');
  });
});

