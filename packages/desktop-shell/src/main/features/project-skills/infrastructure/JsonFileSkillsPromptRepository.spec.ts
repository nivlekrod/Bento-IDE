import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { JsonFileSkillsPromptRepository } from './JsonFileSkillsPromptRepository';

describe('"Nunca neste projeto" das skills', () => {
  it('grava só o id do projeto, em 0600, e sem arquivo ninguém recusou', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-skills-prompt-'));
    const file = path.join(dir, 'cfg', 'project-skills.json');
    const repo = new JsonFileSkillsPromptRepository(file);
    expect(await repo.isDeclined('p1')).toBe(false);
    await repo.decline('p1');
    await repo.decline('p1');
    expect(await repo.isDeclined('p1')).toBe(true);
    expect(await repo.isDeclined('p2')).toBe(false);
    expect(JSON.parse(await fs.readFile(file, 'utf-8'))).toEqual({ version: 1, declinedProjects: ['p1'] });
    expectMode(file, 0o600);
    await fs.writeFile(file, 'estragado');
    expect(await repo.isDeclined('p1')).toBe(false);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  windowsOnly('arquivo aberto por outro programa').it('arquivo preso por um instante não apaga a recusa dos outros projetos', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-skills-prompt-'));
    const repo = new JsonFileSkillsPromptRepository(path.join(dir, 'project-skills.json'));
    await repo.decline('p1');
    await holdFile(path.join(dir, 'project-skills.json'), 250, 'everything');
    await repo.decline('p2');
    expect([await repo.isDeclined('p1'), await repo.isDeclined('p2')]).toEqual([true, true]);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, 30_000);
});
