import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openTestSessions, type TestSessions, windowsOnly } from '@bento/test-support';
import { type ShellProcess, type ShellProcessOptions } from '@theia/terminal/lib/node/shell-process.js';

const WAIT = { timeout: 20_000, interval: 50 };
let sessions: TestSessions;

beforeEach(async () => {
  sessions = await openTestSessions();
  fs.writeFileSync(path.join(sessions.dir, 'tabs.json'), JSON.stringify({ version: 1, tabs: [{ workspaceDirectory: sessions.dir, tmuxSessionName: 'bento_aba' }] }));
  for (const [key, value] of Object.entries({ ...(await sessions.viewerEnvironment()), BENTO_TABS_PATH: path.join(sessions.dir, 'tabs.json'), BENTO_CLAUDE_ACCOUNTS_PATH: path.join(sessions.dir, 'contas.json') })) {
    vi.stubEnv(key, value);
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await sessions.stop();
});

/** A fábrica de terminais do Theia com a extensão do Bento, sem o resto do backend. */
async function terminalFactory(): Promise<(options: ShellProcessOptions) => ShellProcess> {
  const { Container } = await import('@theia/core/shared/inversify');
  const { ILogger } = await import('@theia/core/lib/common/logger');
  const { EnvironmentUtils } = await import('@theia/core/lib/node/environment-utils');
  const { MultiRingBuffer, ProcessManager } = await import('@theia/process/lib/node');
  const { ShellProcess: Shell, ShellProcessFactory } = await import('@theia/terminal/lib/node/shell-process.js');
  const { default: bentoModule } = await import('../bento-backend-module.js');
  const quiet = () => undefined;
  const container = new Container();
  container.bind(ILogger).toConstantValue({ debug: quiet, info: quiet, warn: quiet, error: quiet } as never);
  container.bind(ProcessManager).toSelf().inSingletonScope();
  container.bind(MultiRingBuffer).toDynamicValue(() => new MultiRingBuffer({ size: 1_048_576 }));
  container.bind(EnvironmentUtils).toSelf().inSingletonScope();
  container.bind(Shell).toSelf().inTransientScope();
  container.bind(ShellProcessFactory).toFactory(() => () => undefined);
  container.load(bentoModule);
  return container.get(ShellProcessFactory);
}

async function open(options: ShellProcessOptions) {
  const terminal = (await terminalFactory())(options);
  let shown = '';
  const ends: Array<number | undefined> = [];
  terminal.createOutputStream().on('data', (chunk) => (shown += String(chunk)));
  terminal.onClose(({ code }) => ends.push(code));
  return { terminal, shown: () => shown, ends };
}

const session = (sessionName: string) => sessions.terminals.ensureSession({ sessionName, workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0 });
/** O pedido que o frontend faz nos dois sistemas; no Windows o Theia descarta o programa, que não existe lá. */
const asked = (name: string): ShellProcessOptions => ({ args: ['-S', 'qualquer', 'attach-session', '-t', name], cols: 100, rows: 30 });

windowsOnly('no Linux o Theia roda o tmux attach').describe('terminal do Theia ligado ao serviço de sessões', { timeout: 60_000 }, () => {
  it('na pasta da aba, mostra a sessão dela; digitar troca a linha que já estava lá, com acento; fechar a view não encerra a sessão', async () => {
    await session('bento_aba');
    const view = await open({ rootURI: pathToFileURL(sessions.dir.toUpperCase()).href, cols: 100, rows: 30 });
    await vi.waitFor(() => expect(view.shown()).toMatch(/PS .*>/), WAIT);
    view.terminal.write('echo linha-velha');
    await vi.waitFor(() => expect(view.shown()).toContain('velha'), WAIT);
    // O mesmo atalho que BentoTerminalCommandRunner manda antes de um comando clicado.
    const { CLEAR_LINE } = await import('../../browser/clearLine.js');
    view.terminal.write(`${CLEAR_LINE.windows}echo ('ação-' + 'nova')\r`);
    await vi.waitFor(async () => expect((await sessions.screen('bento_aba')).split('\n').map((line) => line.trim())).toContain('ação-nova'), WAIT);
    expect(await sessions.screen('bento_aba')).not.toContain('linha-velhaecho');

    view.terminal.kill();
    await vi.waitFor(() => expect(view.ends).toEqual([0]), WAIT);
    expect(await sessions.terminals.listSessions()).toEqual(['bento_aba']);
  });

  it('terminal do Claude e dos comandos: a sessão pedida pelo nome, no tamanho pedido; quando ela acaba, o terminal fecha', async () => {
    await session('bento_aba_claude');
    const view = await open(asked('bento_aba_claude'));
    view.terminal.resize(90, 20);
    view.terminal.write('[Console]::WindowWidth * 1000 + [Console]::WindowHeight\r');
    await vi.waitFor(() => expect(view.shown()).toContain('90020'), WAIT);
    await sessions.terminals.killSession('bento_aba_claude');
    await vi.waitFor(() => expect(view.ends).toEqual([0]), WAIT);
  });

  it('sessão que não existe: diz o motivo no terminal e fecha com erro', async () => {
    await session('bento_outra');
    const view = await open(asked('bento_sumiu_cmd1'));
    await vi.waitFor(() => expect(view.ends).toEqual([1]), WAIT);
    expect(view.shown()).toContain('A sessão não existe mais.');
  });
});
