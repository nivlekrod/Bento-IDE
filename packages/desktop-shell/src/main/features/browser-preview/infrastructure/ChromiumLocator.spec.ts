import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findChromiumBinary, sortBuilds } from './ChromiumLocator';

describe('ChromiumLocator', () => {
  it('ordena builds do mais novo para o mais antigo e ignora outros nomes', () => {
    expect(sortBuilds(['chromium-1217', 'ffmpeg-1011', 'chromium-1255', 'chromium_headless_shell-1255'])).toEqual([
      'chromium-1255',
      'chromium-1217'
    ]);
  });

  it('do Playwright, o mais novo que tem o executável; sem nenhum, o instalado na máquina; sem nada, null', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-pw-'));
    const add = (...parts: string[]): string => {
      const file = path.join(root, ...parts);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '', { mode: 0o755 });
      return file;
    };
    const places = { chosen: null, playwrightRoot: path.join(root, 'pw'), chromium: ['novo/chrome', 'antigo/chrome'], ffmpeg: 'ffmpeg', installed: [path.join(root, 'nada'), path.join(root, 'edge')] };
    expect(await findChromiumBinary(places)).toBeNull();
    const edge = add('edge');
    expect(await findChromiumBinary(places)).toBe(edge);
    const older = add('pw', 'chromium-1300', 'antigo', 'chrome');
    fs.mkdirSync(path.join(root, 'pw', 'chromium-1400'));
    expect(await findChromiumBinary(places)).toBe(older);
    expect(await findChromiumBinary({ ...places, chosen: edge })).toBe(edge);
    expect(await findChromiumBinary({ ...places, chosen: path.join(root, 'nada') })).toBeNull();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
