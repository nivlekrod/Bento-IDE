import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { GitHeadContentAdapter } from './GitHeadContentAdapter';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-head-'));
const git = (...args: string[]) => execFileSync(GIT_BINARY, ['-C', root, ...args], { stdio: 'ignore' });

afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('GitHeadContentAdapter', () => {
  it('alterado: texto do último commit; novo: vazio; apagado: null', async () => {
    git('init', '-q');
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'antes\n');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'depois\n');

    const adapter = new GitHeadContentAdapter(testGit);
    const file = { path: path.join(root, 'src', 'a.ts'), label: 'src/a.ts', group: '', status: 'modified' as const };
    expect(await adapter.read(file)).toBe('antes\n');
    expect(await adapter.read({ ...file, status: 'created' })).toBe('');
    expect(await adapter.read({ ...file, status: 'deleted' })).toBeNull();
    expect(await adapter.read({ ...file, path: path.join(root, 'src', 'nao-versionado.ts') })).toBeNull();
  });
});
