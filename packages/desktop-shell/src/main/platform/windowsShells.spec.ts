import { expect, it } from 'vitest';
import { findWindowsShells } from './windowsShells';

const ENV = { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\l', ProgramFiles: 'C:\\Program Files' };
const STORE = 'C:\\l\\Microsoft\\WindowsApps\\pwsh.exe';
const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const NUSHELL = 'C:\\nu\\nu.exe';

const interactive = async (exists: ReadonlyArray<string>, env: Record<string, string> = ENV, onPath: string | null = null) =>
  (await findWindowsShells(env, { find: async () => onPath } as never, (file) => exists.includes(file))).interactive;

it('shell do terminal: BENTO_SHELL, PowerShell 7 do PATH ou da loja e, na falta deles, o que vem com o Windows', async () => {
  expect(await interactive([NUSHELL, PWSH, STORE], { ...ENV, BENTO_SHELL: NUSHELL }, PWSH)).toBe(NUSHELL);
  expect(await interactive([PWSH, STORE], { ...ENV, BENTO_SHELL: 'nu' }, PWSH)).toBe(PWSH);
  expect(await interactive([STORE])).toBe(STORE);
  expect(await interactive([])).toMatch(/^C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
});

it('bash dos comandos do Claude: o indicado em CLAUDE_CODE_GIT_BASH_PATH; sem Git, nenhum', async () => {
  const bash = 'D:\\git\\bin\\bash.exe';
  const shells = (exists: ReadonlyArray<string>) => findWindowsShells({ ...ENV, CLAUDE_CODE_GIT_BASH_PATH: bash }, { find: async () => null } as never, (file) => exists.includes(file));
  expect((await shells([bash])).bash).toBe(bash);
  expect((await shells([])).bash).toBeNull();
});
