import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testClaudeHooks, testGit } from '@bento/test-support';
import { BuildTurnDiffSummaryUseCase } from '@bento/core-domain';
import { FileTouchLogAdapter } from './FileTouchLogAdapter';
import { GitWorktreeDiffAdapter } from './GitWorktreeDiffAdapter';
import { JsDiffLineCalculatorAdapter } from './JsDiffLineCalculatorAdapter';

const run = promisify(execFile);
const cleanup: string[] = [];
const BIG_FILE_LINES = 2257;

/** Repositório real com os casos do print: arquivo grande, CRLF, acento, binário, apagado. */
async function fixtureRepo(): Promise<string> {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-review-fixture-'));
  cleanup.push(repo);
  const git = (...args: string[]) => run(GIT_BINARY, ['-C', repo, ...args]);
  const lines = Array.from({ length: BIG_FILE_LINES }, (_, index) => `linha ${index + 1}`);
  const files: Record<string, string> = {
    'monthly_reports_controller.ts': `${lines.join('\n')}\n`,
    'crlf.ts': 'a\r\nb\r\n',
    'relatório mensal.ts': 'x\n',
    'igual.ts': 'y\n',
    'apagar.ts': 'z\n',
    'aceito.ts': 'v1\n'
  };
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(repo, name), content);
  }
  await git('init', '-q', '-b', 'main');
  await git('-c', 'user.email=t@b', '-c', 'user.name=t', 'add', '.');
  await git('-c', 'user.email=t@b', '-c', 'user.name=t', 'commit', '-qm', 'base');
  return repo;
}

/** "Write" da IA: regrava o arquivo inteiro. */
async function simulateWrites(repo: string): Promise<void> {
  const big = (await fs.readFile(path.join(repo, 'monthly_reports_controller.ts'), 'utf-8')).split('\n');
  big[2239] = 'const mudou = true;';
  await fs.writeFile(path.join(repo, 'monthly_reports_controller.ts'), big.join('\n'));
  await fs.writeFile(path.join(repo, 'crlf.ts'), 'a\nb\n');
  await fs.writeFile(path.join(repo, 'relatório mensal.ts'), 'x2\n');
  await fs.writeFile(path.join(repo, 'igual.ts'), 'y\n');
  await fs.rm(path.join(repo, 'apagar.ts'));
  await fs.mkdir(path.join(repo, 'novo/dir'), { recursive: true });
  await fs.writeFile(path.join(repo, 'novo/dir/n.ts'), 'n\n');
  await fs.writeFile(path.join(repo, 'imagem.png'), Buffer.from([0, 1, 2, 3]));
  await fs.writeFile(path.join(repo, 'enorme.txt'), 'x'.repeat(600 * 1024));
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('revisão: lista completa e diff real (git temporário)', () => {
  it('todo arquivo de texto tocado aparece (binário não) e a soma bate com o cabeçalho', async () => {
    const repo = await fixtureRepo();
    await simulateWrites(repo);
    const useCase = new BuildTurnDiffSummaryUseCase(new GitWorktreeDiffAdapter(testGit), new JsDiffLineCalculatorAdapter());
    const summary = await useCase.execute('s', repo);
    const byPath = new Map(summary.files.map((file) => [file.relativePath, file]));

    expect([...byPath.keys()].sort()).toEqual(
      ['apagar.ts', 'crlf.ts', 'enorme.txt', 'monthly_reports_controller.ts', 'novo/dir/n.ts', 'relatório mensal.ts'].sort()
    );
    expect(byPath.get('relatório mensal.ts')).toMatchObject({ additions: 1, deletions: 1 });
    expect(byPath.get('apagar.ts')).toMatchObject({ changeType: 'deleted', deletions: 1 });
    expect(byPath.get('novo/dir/n.ts')).toMatchObject({ changeType: 'created', additions: 1 });
    // Binário não tem o que revisar: fica fora da lista.
    expect(byPath.has('imagem.png')).toBe(false);
    expect(byPath.get('enorme.txt')?.unreviewable).toBe('too-large');
    // Write que só trocou CRLF por LF: sem alterações reais.
    expect(byPath.get('crlf.ts')).toMatchObject({ additions: 0, deletions: 0 });
    expect(summary.totalFiles).toBe(summary.files.length);
    expect(summary.totalAdditions).toBe(summary.files.reduce((sum, file) => sum + file.additions, 0));
    expect(summary.totalDeletions).toBe(summary.files.reduce((sum, file) => sum + file.deletions, 0));
  });

  it('arquivo grande reescrito por Write: só a linha que mudou, no fim do arquivo', async () => {
    const repo = await fixtureRepo();
    await simulateWrites(repo);
    const useCase = new BuildTurnDiffSummaryUseCase(new GitWorktreeDiffAdapter(testGit), new JsDiffLineCalculatorAdapter());
    const detail = await useCase.getFileDetail(repo, 'monthly_reports_controller.ts');
    expect(detail?.stat).toMatchObject({ additions: 1, deletions: 1 });
    const changed = detail?.lines.filter((line) => line.kind !== 'context') ?? [];
    expect(changed.map((line) => [line.kind, line.content])).toEqual([
      ['removed', 'linha 2240'],
      ['added', 'const mudou = true;']
    ]);
    expect(changed[1]?.newLineNumber).toBe(2240);
  });

  it('✓ não se perde: aceito e mudado de novo mostra só a mudança nova', async () => {
    const repo = await fixtureRepo();
    const adapter = new GitWorktreeDiffAdapter(testGit);
    const useCase = new BuildTurnDiffSummaryUseCase(adapter, new JsDiffLineCalculatorAdapter());
    await fs.writeFile(path.join(repo, 'aceito.ts'), 'v2\n');
    await adapter.acceptFile(repo, 'aceito.ts');
    expect((await useCase.execute('s', repo)).files).toEqual([]);
    await fs.writeFile(path.join(repo, 'aceito.ts'), 'v3\n');
    const detail = await useCase.getFileDetail(repo, 'aceito.ts');
    expect(detail?.lines.map((line) => [line.kind, line.content])).toEqual([
      ['removed', 'v2'],
      ['added', 'v3']
    ]);
  });

  it('ordem numerada pelo registro do hook; desconhecidos no fim; sessão nova limpa o registro', async () => {
    const repo = await fixtureRepo();
    const logDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-review-log-'));
    cleanup.push(logDir);
    const touchLog = new FileTouchLogAdapter(logDir, testClaudeHooks);
    const useCase = new BuildTurnDiffSummaryUseCase(new GitWorktreeDiffAdapter(testGit), new JsDiffLineCalculatorAdapter(), touchLog);
    await fs.writeFile(path.join(repo, 'igual.ts'), 'y2\n');
    await fs.writeFile(path.join(repo, 'crlf.ts'), 'c\n');
    await fs.writeFile(path.join(repo, 'aceito.ts'), 'fora\n');
    const entries = [`200\t${repo}/crlf.ts`, `100\t${repo}/igual.ts`, `300\t${repo}/crlf.ts`];
    await fs.writeFile(touchLog.logPath(repo), `${entries.join('\n')}\n`);

    const summary = await useCase.execute('s', repo);
    expect(summary.files.map((file) => [file.relativePath, file.touchCount])).toEqual([
      ['igual.ts', 1],
      ['crlf.ts', 2],
      ['aceito.ts', 0]
    ]);

    await run(GIT_BINARY, ['-C', repo, 'checkout', '--', '.']);
    expect((await useCase.execute('s', repo)).files).toEqual([]);
    expect((await touchLog.read(repo)).size).toBe(0);
  });
});
