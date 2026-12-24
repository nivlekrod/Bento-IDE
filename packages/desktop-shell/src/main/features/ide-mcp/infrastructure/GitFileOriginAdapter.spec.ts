import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { GitFileOriginAdapter } from './GitFileOriginAdapter';

const LINKED = '/p/FLAKE-IA';

function fakeGit(answers: Record<string, string | null>) {
  const asked: string[] = [];
  const run = async (cwd: string): Promise<string> => {
    asked.push(cwd);
    const answer = answers[cwd];
    if (answer === null || answer === undefined) {
      throw new Error('not a git repository');
    }
    return answer;
  };
  return { asked, run };
}

describe('GitFileOriginAdapter', () => {
  it('nomeia worktree vizinha, raiz, HEAD destacado e fora de git', async () => {
    const git = fakeGit({
      [`${LINKED}/worktrees/FL-1/chat`]: `${LINKED}/worktrees/FL-1\nfix/FL-1-stop\n`,
      [`${LINKED}/repos/back`]: `${LINKED}\nmain\n`,
      [`${LINKED}/det`]: `${LINKED}/det\nHEAD\n`,
      '/fora/repo': '/fora/repo\nmain\n'
    });
    const adapter = new GitFileOriginAdapter(git.run);
    expect(await adapter.describe(`${LINKED}/worktrees/FL-1/chat/tasks.py`, LINKED)).toBe('worktrees/FL-1 · branch fix/FL-1-stop');
    expect(await adapter.describe(`${LINKED}/repos/back/x.py`, LINKED)).toBe('raiz do projeto · branch main');
    expect(await adapter.describe(`${LINKED}/det/x.py`, LINKED)).toBe('det · branch HEAD destacado');
    expect(await adapter.describe('/fora/repo/x.py', LINKED)).toBe('repo · branch main');
    expect(await adapter.describe(`${LINKED}/CLAUDE.md`, LINKED)).toBe('raiz do projeto, fora de git');
    expect(await adapter.describe(`${LINKED}/docs/a.md`, LINKED)).toBe('fora de git');
  });

  it('cache curto por pasta e com tamanho limitado', async () => {
    let now = 0;
    const git = fakeGit({ [`${LINKED}/a`]: `${LINKED}/a\nmain\n` });
    const adapter = new GitFileOriginAdapter(git.run, () => now);
    await adapter.describe(`${LINKED}/a/1.ts`, LINKED);
    await adapter.describe(`${LINKED}/a/2.ts`, LINKED);
    expect(git.asked).toHaveLength(1);
    now = 10_000;
    await adapter.describe(`${LINKED}/a/1.ts`, LINKED);
    expect(git.asked).toHaveLength(2);
    for (let i = 0; i < 100; i += 1) {
      await adapter.describe(`${LINKED}/d${i}/x.ts`, LINKED);
    }
    const cache = (adapter as unknown as { cache: Map<string, unknown> }).cache;
    expect(cache.size).toBeLessThanOrEqual(64);
  });

  it('com git de verdade: branch da worktree', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-origin-')));
    try {
      const repo = path.join(dir, 'repo');
      fs.mkdirSync(repo);
      const git = (...args: string[]) => execFileSync(GIT_BINARY, ['-C', repo, ...args], { stdio: 'pipe' });
      git('init', '-q', '-b', 'main');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i');
      git('worktree', 'add', '-q', '-b', 'fix/x', path.join(dir, 'worktrees', 'FL-1'));
      fs.writeFileSync(path.join(dir, 'worktrees', 'FL-1', 'a.py'), '');
      expect(await new GitFileOriginAdapter(testGit).describe(path.join(dir, 'worktrees', 'FL-1', 'a.py'), dir)).toBe('worktrees/FL-1 · branch fix/x');
      // Pasta vinculada aberta por um link: o git responde com o caminho real.
      const linked = path.join(dir, 'atalho');
      fs.symlinkSync(repo, linked, 'junction');
      expect(await new GitFileOriginAdapter(testGit).describe(path.join(linked, 'b.py'), linked)).toBe('raiz do projeto · branch main');
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
