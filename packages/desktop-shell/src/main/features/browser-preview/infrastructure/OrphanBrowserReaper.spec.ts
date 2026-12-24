import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { HeadlessBrowserProcess } from './HeadlessBrowserProcess';
import { reapOrphanBrowsers, usesProfileIn } from './OrphanBrowserReaper';

const binary = await findTestChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-reaper-'));
const leaked: HeadlessBrowserProcess[] = [];

afterAll(async () => {
  leaked.forEach((browser) => browser.killNow());
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('usesProfileIn', () => {
  it('só o navegador com perfil dentro da pasta do Bento', () => {
    const ours = usesProfileIn('/home/x/.config/bento/browser');
    expect(ours('/chrome --headless=new --user-data-dir=/home/x/.config/bento/browser/tab1 about:blank')).toBe(true);
    expect(ours('/chrome --user-data-dir=/home/x/.config/bento/browser-outro/tab1')).toBe(false);
    expect(ours('/chrome --user-data-dir=/home/x/.config/Bento/browser/tab1')).toBe(false);
    expect(ours('/usr/bin/firefox')).toBe(false);
  });

  it('Windows: pasta com espaço entre aspas, em qualquer caixa', () => {
    const ours = usesProfileIn('C:\\Users\\Ana Lú\\AppData\\Local\\bento\\browser');
    expect(ours('"C:\\chrome.exe" --headless=new "--user-data-dir=c:\\users\\ana lú\\AppData\\Local\\bento\\browser\\tab1" about:blank')).toBe(true);
    expect(ours('chrome.exe --type=gpu-process --user-data-dir="C:\\Users\\Ana Lú\\AppData\\Local\\bento\\browser\\tab1"')).toBe(true);
    expect(ours('chrome.exe "--user-data-dir=C:\\Users\\Ana Lú\\AppData\\Local\\bento\\browser2\\tab1"')).toBe(false);
  });
});

// Chromium headless de verdade (sem janela), porta 39300+1930.
describe.skipIf(!binary)('reapOrphanBrowsers (Chromium headless real)', () => {
  it('mata o Chromium que sobrou e apaga o perfil', async () => {
    const profileDir = path.join(root, 'tab-orfa');
    const orphan = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: binary ?? '', port: 39300 + 1930, profileDir });
    leaked.push(orphan);
    const endpoint = await orphan.start(() => undefined);

    expect(await reapOrphanBrowsers(root, testProcessTrees)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(fetch(`${endpoint.httpUrl}/json/version`)).rejects.toThrow();
    expect(fs.existsSync(profileDir)).toBe(false);
  }, 30_000);
});
