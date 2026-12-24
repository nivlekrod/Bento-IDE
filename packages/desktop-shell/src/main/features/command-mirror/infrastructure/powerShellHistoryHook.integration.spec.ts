import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openTestSessions, type TestSessions, windowsOnly } from '@bento/test-support';
import { CommandHistory } from './CommandHistory';
import { ShellCommandSpool } from './ShellCommandSpool';
import { installShellHistoryHooks } from './ShellHistoryHooks';
import { parseShellSpool } from './ShellSpoolRecords';

const { describe } = windowsOnly('hook do PowerShell; fish e bash estão em ShellHistory.integration.spec.ts');
const SHELLS = [
  ['PowerShell 7', path.join(process.env['ProgramFiles'] ?? '', 'PowerShell', '7', 'pwsh.exe')],
  ['Windows PowerShell 5.1', path.join(process.env['SystemRoot'] ?? '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')]
] as const;
const SESSION = 'bento_proj_1_ab12';
const WAIT = { timeout: 25_000, interval: 100 };

const opened: TestSessions[] = [];
const originalShell = process.env['BENTO_SHELL'];

afterEach(async () => {
  delete process.env['BENTO_SHELL'];
  if (originalShell !== undefined) {
    process.env['BENTO_SHELL'] = originalShell;
  }
  await Promise.all(opened.splice(0).map((sessions) => sessions.stop()));
});

async function setup(shell: string): Promise<TestSessions> {
  process.env['BENTO_SHELL'] = shell;
  const sessions = await openTestSessions();
  opened.push(sessions);
  expect(installShellHistoryHooks(sessions.shellHistory)).toBe(true);
  return sessions;
}

for (const [name, shell] of SHELLS.filter(([, file]) => fs.existsSync(file))) {
  describe(`terminal comum grava os comandos digitados (R71): ${name}`, { timeout: 60_000 }, () => {
    it('comando, pasta e código; espaço no começo não grava; o que a pessoa vê não muda', async () => {
      const sessions = await setup(shell);
      const history = new CommandHistory({ root: path.join(sessions.dir, 'history'), scrub: async (_tab, text) => text });
      const spool = new ShellCommandSpool({ directory: sessions.shellHistory.spoolDir, history, tabOfSession: async () => 'tab-1', recorded: () => undefined });
      const entries = async (): Promise<string[]> => {
        await spool.drain();
        return (await history.list('tab-1')).map(({ command, status, exitCode, cwd }) => [status, exitCode, path.basename(cwd), command].join(' | ')).reverse();
      };
      const home = path.basename(sessions.dir);
      fs.mkdirSync(path.join(sessions.dir, 'ação'));
      // O 5.1 perde, ao digitar, símbolo que não está no teclado (visto no Windows Server 2025 do CI; o 7 não perde).
      const typed = shell.includes('WindowsPowerShell') ? 'olá ção' : 'olá ✓';
      const lines: ReadonlyArray<readonly [string, string | null]> = [
        [`echo '${typed}'`, `ok | 0 | ${home} | echo '${typed}'`],
        ['cmd /c exit 3', `erro | 3 | ${home} | cmd /c exit 3`],
        [' echo privado', null],
        ['Get-Item C:\\nao-existe-bento', `erro | 1 | ${home} | Get-Item C:\\nao-existe-bento`],
        ['cd ação', `ok | 0 | ${home} | cd ação`],
        ['cmd /c exit 5', 'erro | 5 | ação | cmd /c exit 5'],
        ['"visto=$? codigo=$LASTEXITCODE"', 'ok | 0 | ação | "visto=$? codigo=$LASTEXITCODE"']
      ];
      await sessions.terminals.ensureSession({ sessionName: SESSION, workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0 });
      await vi.waitFor(async () => expect(await sessions.screen(SESSION)).toContain('>'), WAIT);
      const expected: string[] = [];
      for (const [line, entry] of lines) {
        await sessions.type(SESSION, line);
        if (entry === null) {
          await vi.waitFor(async () => expect((await sessions.screen(SESSION)).match(/privado/g)).toHaveLength(2), WAIT);
        } else {
          expected.push(entry);
          await vi.waitFor(async () => expect(await entries()).toEqual(expected), WAIT);
        }
      }
      expect(await sessions.screen(SESSION)).toContain('visto=False codigo=5');
      expect(fs.readdirSync(sessions.shellHistory.spoolDir)).toEqual([]);
    });

    it('perfil da pessoa: o prompt dela segue valendo e vê o mesmo $?; fila presa por outro programa não vira erro', async () => {
      const sessions = await setup(shell);
      const file = path.join(sessions.shellHistory.spoolDir, SESSION);
      const script = [
        'Set-StrictMode -Version Latest',
        'function global:prompt { "P=$? $global:LASTEXITCODE>" }',
        "function global:PSConsoleHostReadLine { 'uma linha' }",
        `. ([scriptblock]::Create([IO.File]::ReadAllText('${sessions.shellHistory.launcher}')))`,
        '$antes = $Error.Count',
        '$lida = PSConsoleHostReadLine',
        'cmd /c exit 7',
        'prompt',
        '$preso = [IO.File]::Open("$env:BENTO_SHELL_HISTORY.$PID", "Open", "Read", "None")',
        '$null = PSConsoleHostReadLine',
        '$preso.Dispose()',
        '"lida=$lida erros=$($Error.Count - $antes) arquivo=$env:BENTO_SHELL_HISTORY.$PID"'
      ].join('\n');
      const { stdout } = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: { ...process.env, BENTO_SHELL_HISTORY: file } });
      expect(stdout).toContain('P=False 7>');
      expect(stdout).toContain('lida=uma linha erros=0');
      const records = parseShellSpool(fs.readFileSync(/arquivo=(.+)/.exec(stdout)?.[1]?.trim() ?? '', 'utf8'));
      expect(records).toMatchObject([{ kind: 'start', command: 'uma linha' }, { kind: 'end', exitCode: 7 }]);
    });
  });
}
