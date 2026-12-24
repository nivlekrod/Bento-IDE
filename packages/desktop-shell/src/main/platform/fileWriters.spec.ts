import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findTestBash, testFileWriters } from '@bento/test-support';

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

describe('quem grava em cada arquivo', { timeout: 30_000 }, () => {
  it('diz a linha do shell de cada um, numa pergunta só; arquivo sem ninguém fica de fora', async () => {
    const bash = (await findTestBash()) ?? '';
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento grava ação-')));
    cleanups.push(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
    const files = ['um', 'dois'].map((name) => path.join(dir, `${name}.output`));
    for (const [index, file] of files.entries()) {
      const fd = fs.openSync(file, 'w');
      const child = spawn(bash, ['-c', `echo marca-${index}; read -r _`], { stdio: ['pipe', fd, fd], windowsHide: true });
      fs.closeSync(fd);
      cleanups.push(() => new Promise((done) => child.once('exit', done) && child.stdin?.end('\n')));
    }
    const idle = path.join(dir, 'parado.output');
    fs.writeFileSync(idle, '');
    await vi.waitFor(async () => expect((await testFileWriters.shellsOf([...files, idle])).size).toBe(2), { timeout: 20_000, interval: 100 });
    const found = await testFileWriters.shellsOf([...files, idle]);
    expect(files.map((file) => /marca-\d/.exec(found.get(file) ?? '')?.[0])).toEqual(['marca-0', 'marca-1']);
    expect(await testFileWriters.shellsOf([])).toEqual(new Map());
  });
});
