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

  it('colchetes no nome (rota do Next) são o nome, não um padrão: aceitar e rejeitar não tocam no vizinho', async () => {
    const repoDir = await initTempGitRepo();
    const [route, neighbour] = ['app/[id]/p.txt', 'app/i/p.txt'];
    for (const name of [route, neighbour]) {
      await fs.mkdir(path.dirname(path.join(repoDir, name)), { recursive: true });
      await fs.writeFile(path.join(repoDir, name), 'antes\n');
    }
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'add', '.']);
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'commit', '-m', 'rotas']);
    await fs.writeFile(path.join(repoDir, route), 'depois\n');
    await fs.writeFile(path.join(repoDir, neighbour), 'depois\n');

    const adapter = new GitWorktreeDiffAdapter(testGit);
    await adapter.rejectFile(repoDir, route);
    expect(await fs.readFile(path.join(repoDir, neighbour), 'utf-8')).toBe('depois\n');
    await fs.writeFile(path.join(repoDir, route), 'de novo\n');
    await adapter.acceptFile(repoDir, route);
    expect((await adapter.listChangedFiles(repoDir)).map((file) => file.relativePath)).toEqual([neighbour]);
  });

  it('caminho comprido, arquivo apagado com acento e nome que só muda na caixa aparecem e voltam', async () => {
    const repoDir = await initTempGitRepo();
    const deep = [...Array.from({ length: 9 }, (_, level) => `pasta com nome comprido ${level}`), 'ação.txt'].join('/');
    expect(path.join(repoDir, deep).length).toBeGreaterThan(260);
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'config', 'core.longpaths', 'true']);
    await fs.mkdir(path.dirname(path.join(repoDir, deep)), { recursive: true });
    await fs.writeFile(path.join(repoDir, deep), 'antes\n');
    await fs.writeFile(path.join(repoDir, 'função.txt'), 'fica\n');
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'add', '.']);
    await execFileAsync(GIT_BINARY, ['-C', repoDir, 'commit', '-m', 'comprido']);
    await fs.writeFile(path.join(repoDir, deep), 'depois\n');
    await fs.rm(path.join(repoDir, 'função.txt'));

    const adapter = new GitWorktreeDiffAdapter(testGit);
    const changes = await adapter.listChangedFiles(repoDir);
    expect(changes.map((file) => [file.relativePath, file.changeType, file.beforeContent, file.afterContent])).toEqual([
      ['função.txt', 'deleted', 'fica\n', ''],
      [deep, 'modified', 'antes\n', 'depois\n']
    ]);
    await adapter.rejectFile(repoDir, deep);
    await adapter.rejectFile(repoDir, 'função.txt');
    expect(await fs.readFile(path.join(repoDir, deep), 'utf-8')).toBe('antes\n');
    expect(await fs.readFile(path.join(repoDir, 'função.txt'), 'utf-8')).toBe('fica\n');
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
