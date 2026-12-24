import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { findChromiumBinary } from './ChromiumLocator';
import { HeadlessBrowserProcess } from './HeadlessBrowserProcess';
import { browserGroupsIn, reapOrphanBrowsers } from './OrphanBrowserReaper';

const binary = await findChromiumBinary();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-reaper-'));
const leaked: HeadlessBrowserProcess[] = [];

afterAll(async () => {
  leaked.forEach((browser) => browser.killNow());
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('browserGroupsIn', () => {
  windowsPending('M5', 'achar o navegador órfão sem ps').it('só pega grupos com perfil dentro da pasta do Bento', () => {
    const ps = [
      '  100   100 /chrome --headless=new --user-data-dir=/home/x/.config/bento/browser/tab1 about:blank',
      '  101   100 /chrome --type=renderer --user-data-dir=/home/x/.config/bento/browser/tab1',
      '  200   200 /chrome --user-data-dir=/home/x/.config/bento/browser-outro/tab1',
      '  300   300 /usr/bin/firefox'
    ].join('\n');
    expect(browserGroupsIn(ps, '/home/x/.config/bento/browser')).toEqual([100]);
    expect(browserGroupsIn('', '/home/x')).toEqual([]);
  });
});

// Chromium headless de verdade (sem janela), porta 39300+1930.
describe.skipIf(!binary)('reapOrphanBrowsers (Chromium headless real)', () => {
  it('mata o Chromium que sobrou e apaga o perfil', async () => {
    const profileDir = path.join(root, 'tab-orfa');
    const orphan = new HeadlessBrowserProcess({ binary: binary ?? '', port: 39300 + 1930, profileDir });
    leaked.push(orphan);
    const endpoint = await orphan.start(() => undefined);

    expect(await reapOrphanBrowsers(root)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(fetch(`${endpoint.httpUrl}/json/version`)).rejects.toThrow();
    expect(fs.existsSync(profileDir)).toBe(false);
  }, 30_000);
});
