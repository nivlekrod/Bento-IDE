import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { windowsOnly } from '@bento/test-support';
import { createLoginTerminal, LOGIN_POWERSHELL, type OpenWindow } from './loginTerminal';

const opened: Parameters<OpenWindow>[] = [];
const record: OpenWindow = (...call) => void opened.push(call);
const REQUEST = { configDir: '/contas/acc-1', claudeBin: '/usr/local/bin/claude', env: { PATH: '/usr/bin', CLAUDE_CONFIG_DIR: '/contas/acc-1' } };

const dirs: string[] = [];
afterEach(async () => {
  opened.length = 0;
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('janela do login no Linux', () => {
  it('usa o primeiro terminal instalado e passa pasta e programa como argumentos, fora do script', async () => {
    const programs = { find: async (name: string) => (name === 'kitty' ? '/usr/bin/kitty' : null) };
    expect(await createLoginTerminal('linux', {}, programs, record).open(REQUEST)).toBe('kitty');
    const [[command, args, options] = []] = opened;
    expect([command, args?.slice(0, 3), args?.slice(-3)]).toEqual(['/usr/bin/kitty', ['-e', 'bash', '-lc'], ['_', '/contas/acc-1', '/usr/local/bin/claude']]);
    expect(args?.[3]).toContain('unset ANTHROPIC_API_KEY');
    expect(options).toEqual({ env: REQUEST.env, detached: true });
  });

  it('sem terminal nenhum, não abre nada e ensina o comando', async () => {
    const terminal = createLoginTerminal('linux', {}, { find: async () => null }, record);
    expect([await terminal.open(REQUEST), opened]).toEqual([null, []]);
    expect(terminal.manualCommand('/c', '/b/claude')).toBe('env -u ANTHROPIC_API_KEY CLAUDE_CONFIG_DIR="/c" "/b/claude" auth login');
  });
});

describe('janela do login no Windows', () => {
  const windows = createLoginTerminal('win32', { SystemRoot: 'C:\\Windows' }, { find: async () => null }, record);

  it('o que varia (pasta e programa) vai pelo ambiente; a linha de comando é sempre a mesma', async () => {
    const strange = { ...REQUEST, configDir: 'C:\\R&D "x" %PATH%', claudeBin: "C:\\Zé's\\claude.exe" };
    await windows.open(REQUEST);
    await windows.open({ ...strange, env: { CLAUDE_CONFIG_DIR: strange.configDir } });
    expect(opened[1]?.slice(0, 2)).toEqual(opened[0]?.slice(0, 2));
    expect(opened[0]?.[0]).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(opened[1]?.[2].env).toEqual({ CLAUDE_CONFIG_DIR: strange.configDir, BENTO_CLAUDE_PROGRAM: strange.claudeBin });
    expect(LOGIN_POWERSHELL).not.toMatch(/["%]/);
  });

  it('o comando manual serve no PowerShell, com aspas simples na pasta', () => {
    expect(windows.manualCommand("C:\\Zé's", 'claude')).toBe("$env:ANTHROPIC_API_KEY=$null; $env:CLAUDE_CONFIG_DIR='C:\\Zé''s'; & 'claude' auth login");
  });

  /** Claude de mentira: anota como foi chamado; `auth login` falha, como num CLI antigo. */
  async function fakeClaude(): Promise<{ readonly program: string; readonly log: string; readonly configDir: string }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento login ção & cia-'));
    dirs.push(dir);
    const log = path.join(dir, 'chamadas.jsonl');
    const program = path.join(dir, 'cli.js');
    await fs.writeFile(program, `require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv.slice(2), process.env.CLAUDE_CONFIG_DIR]) + '\\n'); process.exit(process.argv.length > 2 ? 1 : 0);`);
    return { program, log, configDir: path.join(dir, 'conta') };
  }

  windowsOnly('cmd.exe e PowerShell').it('a linha montada roda de verdade: tenta o login e, se falhar, abre o Claude', async () => {
    const { program, log, configDir } = await fakeClaude();
    await createLoginTerminal('win32', process.env, { find: async () => null }, record).open({ configDir, claudeBin: program, env: { ...(process.env as Record<string, string>), CLAUDE_CONFIG_DIR: configDir } });
    const [[command = '', args = [], options] = []] = opened;
    // `/b /wait` no lugar da janela nova: o teste nunca abre janela, e as aspas são as mesmas.
    const hidden = args.map((arg) => arg.replace(/start ("[^"]+")/, 'start $1 /b /wait'));
    const child = spawn(command, hidden, { ...options, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.end('\r\n');
    await new Promise((resolve) => child.once('close', resolve));
    const calls = (await fs.readFile(log, 'utf-8')).trim().split('\n').map((line) => JSON.parse(line) as unknown);
    expect(calls).toEqual([[['auth', 'login'], configDir], [[], configDir]]);
  }, 20_000);

  windowsOnly('PowerShell').it('o comando manual roda como está', async () => {
    const { log, configDir } = await fakeClaude();
    const command = windows.manualCommand(configDir, process.execPath).replace('auth login', `-e "require('fs').writeFileSync(process.env.LOG, process.env.CLAUDE_CONFIG_DIR + String(process.env.ANTHROPIC_API_KEY))"`);
    await new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-Command', command], { env: { ...process.env, LOG: log, ANTHROPIC_API_KEY: 'x' }, windowsHide: true }, resolve));
    expect(await fs.readFile(log, 'utf-8')).toBe(`${configDir}undefined`);
  }, 20_000);
});
