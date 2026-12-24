import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import {
  ApplyFileReviewDecisionUseCase,
  BuildTurnDiffSummaryUseCase
} from '@bento/core-domain';
import { GitWorktreeDiffAdapter } from './GitWorktreeDiffAdapter';
import { JsDiffLineCalculatorAdapter } from './JsDiffLineCalculatorAdapter';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function initTempGitRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-code-review-test-'));
  tempDirs.push(dir);
  await fs.writeFile(path.join(dir, 'a.ts'), 'const a = 1;\nconst b = 2;\n', 'utf-8');
  await fs.writeFile(path.join(dir, 'b.ts'), 'export const oldVal = true;\n', 'utf-8');
  await execFileAsync(GIT_BINARY, ['-C', dir, 'init', '-b', 'main']);
  await execFileAsync(GIT_BINARY, ['-C', dir, 'config', 'user.email', 'dev@bento.local']);
  await execFileAsync(GIT_BINARY, ['-C', dir, 'config', 'user.name', 'Bento Dev']);
  await execFileAsync(GIT_BINARY, ['-C', dir, 'add', '.']);
  await execFileAsync(GIT_BINARY, ['-C', dir, 'commit', '-m', 'init']);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  );
});

describe('GitWorktreeDiffAdapter + JsDiffLineCalculatorAdapter (Integração Real Git)', () => {
  it('calcula +X -Y exato para 2 arquivos alterados, aceita 1 e rejeita o outro restaurando disco', async () => {
    const repoDir = await initTempGitRepo();
    const diffGateway = new GitWorktreeDiffAdapter(testGit);
    const lineCalculator = new JsDiffLineCalculatorAdapter();
    const buildSummary = new BuildTurnDiffSummaryUseCase(diffGateway, lineCalculator);
    const applyDecision = new ApplyFileReviewDecisionUseCase(diffGateway, buildSummary);

    // Modificar a.ts (+2 -1) e criar novo.ts (+3 -0)
    await fs.writeFile(
      path.join(repoDir, 'a.ts'),
      'const a = 1;\nconst b = 20;\nconst c = 30;\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(repoDir, 'novo.ts'),
      'export const x = 1;\nexport const y = 2;\nexport const z = 3;\n',
      'utf-8'
    );

    const summary = await buildSummary.execute('turn-1', repoDir);
    expect(summary.totalFiles).toBe(2);
    expect(summary.totalAdditions).toBe(5);
    expect(summary.totalDeletions).toBe(1);

    const detail = await buildSummary.getFileDetail(repoDir, 'a.ts');
    expect(detail).not.toBeNull();
    expect(detail?.lines.some((line) => line.kind === 'added' && line.content === 'const c = 30;')).toBe(
      true
    );

    // Aceitar a.ts (consolida no worktree/index) e rejeitar novo.ts (remove do disco)
    const afterAccept = await applyDecision.execute({
      summaryId: 'turn-1',
      workspaceDirectory: repoDir,
      action: 'accept',
      relativePath: 'a.ts'
    });
    expect(afterAccept.totalFiles).toBe(1);
    expect(afterAccept.files[0]?.relativePath).toBe('novo.ts');

    const afterReject = await applyDecision.execute({
      summaryId: 'turn-1',
      workspaceDirectory: repoDir,
      action: 'reject',
      relativePath: 'novo.ts'
    });
    expect(afterReject.totalFiles).toBe(0);

    // Validar resultado real no disco
    const aDisk = await fs.readFile(path.join(repoDir, 'a.ts'), 'utf-8');
    expect(aDisk).toContain('const c = 30;');
    await expect(fs.access(path.join(repoDir, 'novo.ts'))).rejects.toThrow();
  });

  it('informa a branch real do worktree no resumo', async () => {
    const repoDir = await initTempGitRepo();
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'checkout', '-b', 'feature/revisao']);
    const buildSummary = new BuildTurnDiffSummaryUseCase(
      new GitWorktreeDiffAdapter(testGit),
      new JsDiffLineCalculatorAdapter()
    );

    const summary = await buildSummary.execute('turn-1', repoDir);

    expect(summary.branchName).toBe('feature/revisao');
  });

  it('arquivo com CRLF, acento e espaço no nome: só a linha mudada conta, sem \\r no texto; rejeitar volta o do disco', async () => {
    const repoDir = await initTempGitRepo();
    const name = 'relatório de ação.ts';
    const file = path.join(repoDir, name);
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'config', 'core.autocrlf', 'true']);
    await fs.writeFile(file, 'um\r\ndois\r\ntrês\r\n');
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'add', '.']);
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'commit', '-m', 'crlf']);
    await fs.writeFile(file, 'um\r\nDOIS\r\ntrês\r\n');

    const adapter = new GitWorktreeDiffAdapter(testGit);
    const [snapshot, ...others] = await adapter.listChangedFiles(repoDir);
    expect([snapshot?.relativePath, others]).toEqual([name, []]);
    const lines = snapshot ? new JsDiffLineCalculatorAdapter().computeFileLines(snapshot) : [];
    expect(lines.map((line) => [line.kind, line.content])).toEqual([['context', 'um'], ['removed', 'dois'], ['added', 'DOIS'], ['context', 'três']]);

    await adapter.rejectFile(repoDir, name);
    expect(await fs.readFile(file, 'utf-8')).toBe('um\r\ndois\r\ntrês\r\n');
    expect(await adapter.listChangedFiles(repoDir)).toEqual([]);
  });
});
