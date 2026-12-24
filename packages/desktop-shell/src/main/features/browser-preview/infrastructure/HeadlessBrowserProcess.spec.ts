import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { testProcessTrees } from '@bento/test-support';
import { HeadlessBrowserProcess } from './HeadlessBrowserProcess';

describe('HeadlessBrowserProcess sem o executável', () => {
  it('Chromium apagado do disco (outro projeto atualizou o Playwright): erro claro, sem exceção solta', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-no-chrome-'));
    let exited = 0;
    const browser = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: path.join(root, 'chromium-1255', 'chrome'), port: 0, profileDir: path.join(root, 'perfil') });
    await expect(browser.start(() => (exited += 1))).rejects.toThrow(/Não deu para abrir o Chromium \(.*ENOENT/);
    expect(browser.isRunning()).toBe(false);
    expect(exited).toBe(1);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
