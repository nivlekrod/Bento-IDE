import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { type PosixSession, posixSession } from '@bento/test-support';
import { type ToolsSettingsDto } from '@bento/core-domain';
import { buildClaudeCommand, ClaudeTerminalLauncher } from './ClaudeTerminalLauncher';
import { posixScript } from './posixSessionScript';
import { buildNewSessionArgs } from './TmuxCliSessionAdapter';

const TAB = { tabId: 'tab-1', tmuxSessionName: 'bento_proj_1_ab12', workspaceDirectory: os.tmpdir(), index: 1, portOffset: 0 };

function makeLauncher(overrides: {
  bin?: string | null;
  account?: { label: string; authKind: 'oauth_cli' | 'api_token'; configDir: string | null } | null;
  existing?: boolean;
  running?: boolean;
  memory?: (dir: string) => Promise<string | null>;
  hooks?: (dir: string) => Promise<Record<string, unknown> | null>;
  staleBrowserTabs?: ReadonlyArray<string>;
}) {
  const calls: PosixSession[] = [];
  const killed: string[] = [];
  const state = { account: overrides.account ?? null };
  const launcher = new ClaudeTerminalLauncher({
    terminalGateway: {
      ensureSession: async (request) => void calls.push(posixSession(request)),
      killSession: async (name) => void killed.push(name)
    },
    sessionExists: async (name) => overrides.existing === true && !killed.includes(name),
    socketPath: '/run/bento.sock',
    findClaudeBinary: async () => (overrides.bin === undefined ? '/usr/bin/claude' : overrides.bin),
    getActiveAccount: async () => state.account,
    ...(overrides.running !== undefined ? { isClaudeRunning: async () => overrides.running === true } : {}),
    ...(overrides.memory ? { prepareMemoryDirectory: overrides.memory } : {}),
    ...(overrides.hooks ? { prepareHooks: overrides.hooks } : {}),
    ...(overrides.staleBrowserTabs ? { findTabsWithStaleBrowser: async () => new Set(overrides.staleBrowserTabs) } : {})
  });
  return { launcher, calls, killed, state };
}

describe('ClaudeTerminalLauncher', () => {
  it('cria sessão própria do Claude com a pasta de config da conta OAuth ativa', async () => {
    const { launcher, calls } = makeLauncher({
      account: { label: 'pessoal', authKind: 'oauth_cli', configDir: '/cfg/conta-1' }
    });
    const launch = await launcher.prepare(TAB);
    expect(launch).toMatchObject({ sessionName: 'bento_proj_1_ab12_claude', accountLabel: 'pessoal' });
    expect(calls[0]?.environment).toEqual({ CLAUDE_CODE_DISABLE_AGENT_VIEW: '1', CLAUDE_CONFIG_DIR: '/cfg/conta-1' });
    expect(calls[0]?.unsetEnvironment).toEqual(['ANTHROPIC_API_KEY']);
    expect(calls[0]?.command).toContain("'/usr/bin/claude'");
  });

  it('conta por token de API não leva nenhuma credencial para o terminal', async () => {
    const { launcher, calls } = makeLauncher({
      account: { label: 'api', authKind: 'api_token', configDir: null }
    });
    await launcher.prepare(TAB);
    expect(calls[0]?.environment).toEqual({ CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' });
    expect(calls[0]?.unsetEnvironment).toBeUndefined();
  });

  it('recusa nome de sessão inválido e CLI ausente', async () => {
    const { launcher } = makeLauncher({});
    await expect(launcher.prepare({ ...TAB, tmuxSessionName: 'x; rm -rf /' })).rejects.toThrow('inválido');
    const missing = makeLauncher({ bin: null }).launcher;
    await expect(missing.prepare(TAB)).rejects.toThrow('não encontrado');
  });
});

describe('conta da sessão do Claude', () => {
  const personal = { label: 'pessoal', authKind: 'oauth_cli' as const, configDir: '/cfg/1' };
  const work = { label: 'trabalho', authKind: 'oauth_cli' as const, configDir: '/cfg/2' };

  it('mantém a conta com que a sessão nasceu mesmo se a conta ativa mudar', async () => {
    const { launcher, state } = makeLauncher({ account: personal });
    expect((await launcher.prepare(TAB)).accountLabel).toBe('pessoal');
    state.account = work;
    expect((await launcher.prepare(TAB)).accountLabel).toBe('pessoal');
  });

  it('sessão que já existia antes do app tem conta desconhecida', async () => {
    const { launcher } = makeLauncher({ account: personal, existing: true });
    expect((await launcher.prepare(TAB)).accountLabel).toBeNull();
  });

  it('sessão existente com o claude encerrado (só shell): reabre o Claude', async () => {
    const { launcher, killed, calls } = makeLauncher({ account: personal, existing: true, running: false });
    const launch = await launcher.prepare(TAB);
    expect(killed).toEqual(['bento_proj_1_ab12_claude']);
    expect(calls).toHaveLength(1);
    expect(launch.accountLabel).toBe('pessoal');
  });

  it('sessão existente com o claude rodando: só reanexa', async () => {
    const { launcher, killed } = makeLauncher({ account: personal, existing: true, running: true });
    expect((await launcher.prepare(TAB)).accountLabel).toBeNull();
    expect(killed).toEqual([]);
  });

  it('reiniciar a pedido recria a sessão com a conta ativa agora', async () => {
    const { launcher, state, killed, calls } = makeLauncher({ account: personal });
    await launcher.prepare(TAB);
    state.account = work;
    const launch = await launcher.prepare(TAB, true);
    expect(killed).toEqual(['bento_proj_1_ab12_claude']);
    expect(launch.accountLabel).toBe('trabalho');
    expect(calls.at(-1)?.environment).toEqual({ CLAUDE_CODE_DISABLE_AGENT_VIEW: '1', CLAUDE_CONFIG_DIR: '/cfg/2' });
    expect(calls.at(-1)?.command).not.toContain('--continue');
  });

  it('Claude aberto com navegador de um Bento que saiu do disco: avisa, sem reiniciar sozinho', async () => {
    const { launcher, killed } = makeLauncher({ existing: true, running: true, staleBrowserTabs: ['tab-1'] });
    expect((await launcher.prepare(TAB)).browserOutdated).toBe(true);
    expect(killed).toEqual([]);
    const other = makeLauncher({ existing: true, running: true, staleBrowserTabs: ['tab-2'] }).launcher;
    expect((await other.prepare(TAB)).browserOutdated).toBe(false);
  });

  it('reabrir mantendo a conversa recria a sessão com --continue e some o aviso', async () => {
    const { launcher, killed, calls } = makeLauncher({ existing: true, running: true, staleBrowserTabs: ['tab-1'] });
    const launch = await launcher.prepare(TAB, true, true);
    expect(killed).toEqual(['bento_proj_1_ab12_claude']);
    expect(calls.at(-1)?.command).toContain('--continue');
    expect(launch.browserOutdated).toBe(false);
  });
});

describe('ferramentas do Claude do Bento', () => {
  const ON = { browserEnabled: true, blockCompetingBrowsers: true, commandMirror: true, mirrorReadOnlyCommands: false, browserLean: false, hotRelease: false, restoreAfterReboot: true, autoInstallSkills: false };

  function launcherWith(settings: ToolsSettingsDto, version: string | null = '2.1.354') {
    const calls: PosixSession[] = [];
    const mcpOptions: Array<{ browser: boolean }> = [];
    const launcher = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async (request) => void calls.push(posixSession(request)), killSession: async () => undefined },
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      readClaudeVersion: async () => version,
      getActiveAccount: async () => null,
      getToolsSettings: async () => settings,
      prepareMcpConfig: async (_tabId, options) => {
        mcpOptions.push(options);
        return '/cfg/mcp/tab-1.json';
      }
    });
    return { launcher, calls, mcpOptions };
  }

  it('Claude Code antigo ou de versão desconhecida: sem regras por parâmetro (leria como a ferramenta inteira); antigo avisa', async () => {
    for (const [version, outdated] of [['2.1.300', '2.1.300'], [null, null]] as const) {
      const { launcher, calls } = launcherWith(ON, version);
      const launch = await launcher.prepare(TAB);
      expect(calls[0]?.command).not.toContain('mcp__bento-browser__');
      // Sem `*` no meio no CLI antigo: só a regra de prefixo do git worktree add.
      expect(calls[0]?.command).toContain(`'mcp__playwright' 'mcp__claude-in-chrome' 'Bash(git worktree add:*)' '--no-chrome'`);
      expect(launch.claudeOutdated).toBe(outdated);
    }
    expect((await launcherWith(ON, '2.1.353').launcher.prepare(TAB)).claudeOutdated).toBeNull();
  });

  it('bloqueio ligado: nega playwright e Claude in Chrome e desliga o Chrome, antes do --mcp-config', async () => {
    const { launcher, calls } = launcherWith(ON);
    await launcher.prepare(TAB);
    const command = calls[0]?.command ?? '';
    expect(command).toContain(`'--disallowedTools' 'mcp__playwright' 'mcp__claude-in-chrome' 'mcp__bento-browser__browser_take_screenshot(fullPage:true)'`);
    expect(command).toContain(`'mcp__bento-browser__browser_navigate(url:file:*)' 'Bash(git worktree add:*)' 'Bash(git -C * worktree add*)' '--no-chrome' '--mcp-config'`);
    expect(command).toContain('bento-browser');
  });

  it('git worktree add pelo Bash só é negado com o MCP do IDE (worktree pelo create_worktree)', async () => {
    const withMcp = launcherWith(ON);
    await withMcp.launcher.prepare(TAB);
    expect(withMcp.calls[0]?.command).toContain(`'Bash(git worktree add:*)'`);
    const calls: PosixSession[] = [];
    const noMcp = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async (request) => void calls.push(posixSession(request)), killSession: async () => undefined },
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      readClaudeVersion: async () => '2.1.357',
      getActiveAccount: async () => null,
      getToolsSettings: async () => ON,
      prepareMcpConfig: async () => null
    });
    await noMcp.prepare(TAB);
    expect(calls[0]?.command).not.toContain('worktree');
  });

  it('pedido inicial da aba do open_tab: logo depois do binário, só na conversa que nasce agora', async () => {
    const { launcher, calls } = launcherWith(ON);
    await launcher.prepare(TAB, false, false, "Rode os testes do 'login'");
    expect(calls[0]?.command).toMatch(/^'\/usr\/bin\/claude' 'Rode os testes do '\\''login'\\''' /);
    // ↺ (restart) e retomada nunca repetem o pedido: ele só vale na abertura.
    await launcher.prepare(TAB, true, true);
    expect(calls[1]?.command).not.toContain('Rode os testes');
  });

  it('bloqueio desligado: só as variantes caras do bento-browser, sem negar outros navegadores nem --no-chrome', async () => {
    const { launcher, calls } = launcherWith({ ...ON, blockCompetingBrowsers: false });
    await launcher.prepare(TAB);
    expect(calls[0]?.command).toContain(`'--disallowedTools' 'mcp__bento-browser__browser_take_screenshot(fullPage:true)'`);
    expect(calls[0]?.command).not.toContain('mcp__playwright');
    expect(calls[0]?.command).not.toContain('--no-chrome');
  });

  it('navegador desligado: pede a config MCP sem navegador e a orientação não cita o bento-browser', async () => {
    const { launcher, calls, mcpOptions } = launcherWith({ ...ON, browserEnabled: false });
    await launcher.prepare(TAB);
    expect(mcpOptions).toEqual([{ browser: false, browserLean: false }]);
    expect(calls[0]?.command).not.toContain('bento-browser');
  });

  it('a orientação com aspas e acentos chega intacta ao shell', () => {
    const command = posixScript(buildClaudeCommand('/usr/bin/claude', '/cfg/a.json', ON));
    expect(command.startsWith(`'/usr/bin/claude' `)).toBe(true);
    expect(command).toContain(`"este arquivo"`);
  });
});

describe('buildNewSessionArgs', () => {
  it('monta -e para variáveis e roda unset + comando via sh -c (independe do shell padrão do tmux)', () => {
    const args = buildNewSessionArgs('/s.sock', {
      sessionName: 's',
      workingDirectory: '/w',
      tabIndex: 1,
      portOffset: 0,
      environment: { A: '1' },
      unsetEnvironment: ['K'],
      command: { kind: 'posix', script: 'claude' }
    });
    expect(args).toEqual(['-S', '/s.sock', 'new-session', '-d', '-s', 's', '-c', '/w', '-e', 'A=1', 'sh', '-c', 'unset K; claude']);
  });

  it('sem command mantém o shell padrão do tmux', () => {
    const args = buildNewSessionArgs('/s.sock', { sessionName: 's', workingDirectory: '/w', tabIndex: 1, portOffset: 0 });
    expect(args).toEqual(['-S', '/s.sock', 'new-session', '-d', '-s', 's', '-c', '/w']);
  });
});

describe('memória compartilhada do projeto', () => {
  it('passa autoMemoryDirectory por --settings, com a pasta da aba para achar o projeto', async () => {
    const asked: string[] = [];
    const { launcher, calls } = makeLauncher({
      memory: async (dir) => {
        asked.push(dir);
        return '/cfg/bento/claude-memory/-home-dev-boss2-0';
      }
    });
    await launcher.prepare(TAB);
    expect(asked).toEqual([os.tmpdir()]);
    expect(calls[0]?.command).toContain(`'--settings' '{"autoMemoryDirectory":"/cfg/bento/claude-memory/-home-dev-boss2-0"}'`);
  });

  it('sem pasta compartilhada (ou erro de disco) o Claude abre com a memória padrão', async () => {
    const failing = makeLauncher({ memory: async () => Promise.reject(new Error('EACCES')) });
    await failing.launcher.prepare(TAB);
    expect(failing.calls[0]?.command).not.toContain('--settings');
    expect(posixScript(buildClaudeCommand('/usr/bin/claude', null, { browserEnabled: true, blockCompetingBrowsers: true, commandMirror: true, mirrorReadOnlyCommands: false, browserLean: false, hotRelease: false, restoreAfterReboot: true, autoInstallSkills: false }))).not.toContain('--settings');
  });
});

describe('hooks da aba (ordem da Revisão)', () => {
  it('memória e hooks vão no mesmo --settings', async () => {
    const hooks = { PostToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'command', command: 'exit 0' }] }] };
    const { launcher, calls } = makeLauncher({ memory: async () => '/mem', hooks: async () => hooks });
    await launcher.prepare(TAB);
    const command = calls[0]?.command ?? '';
    expect(command.match(/--settings/g)).toHaveLength(1);
    expect(command).toContain(JSON.stringify({ autoMemoryDirectory: '/mem', hooks }));
  });

  it('hook que falha não impede o Claude de abrir', async () => {
    const { launcher, calls } = makeLauncher({ hooks: async () => Promise.reject(new Error('EACCES')) });
    await launcher.prepare(TAB);
    expect(calls[0]?.command).toContain('claude');
    expect(calls[0]?.command).not.toContain('--settings');
  });
});
