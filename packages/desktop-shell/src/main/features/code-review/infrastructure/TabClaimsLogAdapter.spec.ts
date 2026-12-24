import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode, windowsPending } from '@bento/test-support';
import { TabClaimsLogAdapter } from './TabClaimsLogAdapter';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-claims-'));
  tempDirs.push(dir);
  return dir;
}

/** Como o Claude roda o hook: `sh -c`, JSON no stdin. */
async function runHook(command: string, payload: unknown): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = execFile('/bin/sh', ['-c', command], (error) => (error ? reject(error) : resolve()));
    child.stdin?.end(JSON.stringify(payload));
  });
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('TabClaimsLogAdapter', () => {
  windowsPending('M3', 'hook sem sh').it('Write/Edit e Bash gravam caminhos da aba (relativo vira absoluto), nunca o comando nem segredo', async () => {
    const baseDir = await tempDir();
    const p = await fs.realpath(await tempDir());
    await Promise.all(['aba-1', 'FL-1', 'worktrees/FL-2'].map((dir) => fs.mkdir(path.join(p, dir), { recursive: true })));
    const tab = path.join(p, 'aba-1');
    const claims = new TabClaimsLogAdapter(baseDir);
    const [write, bash] = (await claims.hookEntries(tab)) as Array<{ matcher: string; hooks: Array<{ command: string }> }>;
    expect([write?.matcher, bash?.matcher]).toEqual(['Write|Edit|MultiEdit|NotebookEdit', 'Bash']);

    await runHook(write?.hooks[0]?.command ?? '', { cwd: tab, tool_name: 'Write', tool_input: { file_path: `${p}/CLAUDE.md`, content: 'segredo' } });
    await runHook(bash?.hooks[0]?.command ?? '', {
      cwd: tab,
      tool_name: 'Bash',
      tool_input: {
        command: `cd ../FL-1 && git -C ${p}/worktrees/FL-2 rebase main; echo "token=abc/def+ghi"; git push https://eu:senha@host/r.git; cat apagado/x`
      },
      tool_response: { stdout: '"command": "/etc/passwd"' }
    });

    expect([...(await claims.read(tab)).keys()].sort()).toEqual([`${p}/CLAUDE.md`, `${p}/FL-1`, tab, `${p}/worktrees/FL-2`]);
    const raw = await fs.readFile(claims.claimsPath(tab), 'utf-8');
    for (const secret of ['segredo', 'token', 'abc', 'senha', 'rebase', '/etc/passwd']) {
      expect(raw).not.toContain(secret);
    }
    expectMode(claims.claimsPath(tab), 0o600);
  });

  it('lê só o que chegou desde a última vez e guarda a primeira vez de cada caminho', async () => {
    const at = (name: string): string => path.resolve('/p', name);
    const claims = new TabClaimsLogAdapter(await tempDir());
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
    const claims = new TabClaimsLogAdapter(baseDir);
    await fs.writeFile(claims.claimsPath('/p/viva'), '1\t/p/x\n');
    await fs.writeFile(claims.claimsPath('/p/fechada'), '1\t/p/x\n');
    await fs.writeFile(path.join(baseDir, 'outro.log'), '');
    expect(await claims.pruneExcept(['/p/viva'])).toBe(1);
    expect((await fs.readdir(baseDir)).sort()).toEqual([path.basename(claims.claimsPath('/p/viva')), 'outro.log'].sort());
  });
});
