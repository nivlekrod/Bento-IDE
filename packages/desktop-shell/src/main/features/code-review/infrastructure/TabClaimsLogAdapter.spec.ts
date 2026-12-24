import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode, runClaudeHook, testClaudeHooks, windowsOnly } from '@bento/test-support';
import { type ClaudeHook } from '../../../shared/claudeHooks';
import { TabClaimsLogAdapter } from './TabClaimsLogAdapter';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-claims-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('TabClaimsLogAdapter', () => {
  /** Projeto com a aba, uma worktree vizinha e o registro; `run` manda o evento ao hook certo. */
  async function project() {
    const p = await fs.realpath(await tempDir());
    await Promise.all(['aba-1', 'FL-1', 'worktrees/FL-2', 'com espaço'].map((dir) => fs.mkdir(path.join(p, dir), { recursive: true })));
    const tab = path.join(p, 'aba-1');
    const claims = new TabClaimsLogAdapter(await tempDir(), testClaudeHooks);
    const [write, shell] = (await claims.hookEntries(tab)) as Array<{ matcher: string; hooks: [ClaudeHook] }>;
    const run = async (tool: string, input: Record<string, unknown>): Promise<void> => {
      const hook = (tool === 'Write' ? write : shell)?.hooks[0] as ClaudeHook;
      const result = await runClaudeHook(hook, { cwd: tab, tool_name: tool, tool_input: input, tool_response: { stdout: '"command": "/etc/passwd"' } });
      expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' });
    };
    return { p, tab, claims, run, matchers: [write?.matcher, shell?.matcher] };
  }

  it('Write/Edit e Bash gravam caminhos da aba (relativo vira absoluto), nunca o comando nem segredo', async () => {
    const { p, tab, claims, run, matchers } = await project();
    expect(matchers).toEqual(['Write|Edit|MultiEdit|NotebookEdit', testClaudeHooks.shellTools]);

    await run('Write', { file_path: path.join(p, 'CLAUDE.md'), content: 'segredo' });
    await run('Bash', {
      command: `cd ../FL-1 && git -C ${p}/worktrees/FL-2 rebase main; echo "token=abc/def+ghi"; git push https://eu:senha@host/r.git; cat apagado/x`
    });

    expect([...(await claims.read(tab)).keys()].sort()).toEqual([path.join(p, 'CLAUDE.md'), path.join(p, 'FL-1'), tab, path.join(p, 'worktrees', 'FL-2')]);
    const raw = await fs.readFile(claims.claimsPath(tab), 'utf-8');
    for (const secret of ['segredo', 'token', 'abc', 'senha', 'rebase', '/etc/passwd']) {
      expect(raw).not.toContain(secret);
    }
    expectMode(claims.claimsPath(tab), 0o600);
  });

  windowsOnly('caminhos do Windows no comando').it('entende /c/ do Git Bash, aspas com espaço e PowerShell; opção (/T), UNC e regex não viram caminho', async () => {
    const { p, tab, claims, run } = await project();
    const gitBash = p.replace(/^([A-Za-z]):/, (_all, drive: string) => `/${drive.toLowerCase()}`).replaceAll('\\', '/');
    await run('Bash', { command: `ls ${gitBash}/FL-1 && bash -c "cd ../worktrees/FL-2 && ls"` });
    await run('PowerShell', { command: `Get-Content '${p}\\com espaço\\novo.txt'\ntaskkill /T /F; dir \\\\servidor\\pasta; 'a1' -match '\\d+'` });
    const drive = (item: string): string => item.charAt(0).toUpperCase() + item.slice(1);
    expect([...(await claims.read(tab)).keys()].map(drive).sort()).toEqual([path.join(p, 'FL-1'), tab, path.join(p, 'com espaço', 'novo.txt'), path.join(p, 'worktrees', 'FL-2')].map(drive).sort());
  });

  it('lê só o que chegou desde a última vez e guarda a primeira vez de cada caminho', async () => {
    const at = (name: string): string => path.resolve('/p', name);
    const claims = new TabClaimsLogAdapter(await tempDir(), testClaudeHooks);
    const file = claims.claimsPath('/p/aba');
    await fs.writeFile(file, `100\t${at('x')}\n200\t${at('y')}\n`);
    expect([...(await claims.read('/p/aba'))]).toEqual([[at('x'), 100], [at('y'), 200]]);
    await fs.appendFile(file, `300\t${at('x')}\n400\t${at('z')}\n50\trelativo\n450\t${at('meia')}`);
    expect(Object.fromEntries(await claims.read('/p/aba'))).toEqual({ [at('x')]: 100, [at('y')]: 200, [at('z')]: 400 });
    await fs.appendFile(file, '-linha\n');
    expect((await claims.read('/p/aba')).has(at('meia-linha'))).toBe(true);
    await fs.writeFile(file, `900\t${at('w')}\n`);
    expect([...(await claims.read('/p/aba'))]).toEqual([[at('w'), 900]]);
  });

  it('na abertura apaga o registro de aba que não existe mais', async () => {
    const baseDir = await tempDir();
    const claims = new TabClaimsLogAdapter(baseDir, testClaudeHooks);
    await fs.writeFile(claims.claimsPath('/p/viva'), '1\t/p/x\n');
    await fs.writeFile(claims.claimsPath('/p/fechada'), '1\t/p/x\n');
    await fs.writeFile(path.join(baseDir, 'outro.log'), '');
    expect(await claims.pruneExcept(['/p/viva'])).toBe(1);
    expect((await fs.readdir(baseDir)).sort()).toEqual([path.basename(claims.claimsPath('/p/viva')), 'outro.log'].sort());
  });
});
