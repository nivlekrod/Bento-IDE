import { cliCapabilities } from './claudeCliVersion';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  claudeSessionName,
  DEFAULT_TOOLS_SETTINGS,
  type TerminalSessionGateway,
  type ToolsSettingsDto
} from '@bento/core-domain';
import { buildClaudeCommand, type ConversationFlags } from './claudeCommand';
import { type ClaudeLaunchStamps, trackClaudeLaunch } from './claudeLaunchStamp';

const SESSION_NAME_PATTERN = /^bento_[A-Za-z0-9_.-]{1,120}$/;

export interface ClaudeTerminalTab {
  readonly tabId: string;
  readonly tmuxSessionName: string;
  readonly workspaceDirectory: string;
  readonly index: number;
  readonly portOffset: number;
}

export interface ActiveClaudeAccount {
  readonly label: string;
  readonly authKind: 'oauth_cli' | 'api_token';
  readonly configDir: string | null;
}

export interface ClaudeTerminalLaunch {
  readonly socketPath: string;
  readonly sessionName: string;
  readonly workingDirectory: string;
  /** Conta com que a sessão do Claude foi iniciada; null se não dá para saber. */
  readonly accountLabel: string | null;
  /** O Claude que já estava aberto usa um navegador (bento-browser) de uma versão do Bento que saiu do disco. */
  readonly browserOutdated: boolean;
  /** Versão do Claude Code mais velha que a mínima (`MIN_CLAUDE_VERSION`); null se está em dia ou é desconhecida. */
  readonly claudeOutdated: string | null;
  /** O Claude que já estava aberto nasceu com outro catálogo do bento-ide: a versão do Bento de então (R75). */
  readonly toolsOutdated: string | null;
}

export interface ClaudeTerminalLauncherDeps {
  readonly terminalGateway: Pick<TerminalSessionGateway, 'ensureSession' | 'killSession'>;
  /** Diz se a sessão tmux já existe (para saber com qual conta ela nasceu). */
  readonly sessionExists?: (sessionName: string) => Promise<boolean>;
  readonly socketPath: string;
  readonly findClaudeBinary: () => Promise<string | null>;
  /** `claude --version` do binário (null = não deu para ler: sem regras por parâmetro, sem aviso). */
  readonly readClaudeVersion?: (claudeBin: string) => Promise<string | null>;
  readonly getActiveAccount: () => Promise<ActiveClaudeAccount | null>;
  /** Escreve o arquivo de config MCP da aba e devolve o caminho; null = sem MCP. */
  readonly prepareMcpConfig?: (tabId: string, options: { readonly browser: boolean; readonly browserLean?: boolean }) => Promise<string | null>;
  /** Escolhas da tela "Ferramentas", lidas a cada abertura do Claude. */
  readonly getToolsSettings?: () => Promise<ToolsSettingsDto>;
  /** Diz se o processo `claude` ainda roda na sessão da aba (nome sem o sufixo _claude). */
  readonly isClaudeRunning?: (tabSessionName: string) => Promise<boolean>;
  /** Pasta de memória do Claude compartilhada pelo projeto (todas as abas e contas); null = a padrão. */
  readonly prepareMemoryDirectory?: (workspaceDirectory: string) => Promise<string | null>;
  /** Hooks oficiais da aba (registro dos arquivos tocados, para a ordem da Revisão); null = sem. */
  readonly prepareHooks?: (workspaceDirectory: string, tabId: string) => Promise<Record<string, unknown> | null>;
  /** Diz (uma vez) se o Claude da aba foi encerrado por ociosidade: reabre com `--continue`. */
  readonly takeResume?: (tabSessionName: string) => Promise<boolean>;
  /** Abas cujo MCP do navegador roda de arquivos que sumiram (Bento atualizado com o Claude aberto). */
  readonly findTabsWithStaleBrowser?: () => Promise<ReadonlySet<string>>;
  /** Abas com conversa aberta pelo Bento: sem a sessão tmux (reinício do PC), voltam com `--continue`. */
  readonly resumeLinks?: {
    readonly mark: (tabSessionName: string) => Promise<void>;
    readonly isLinked: (tabSessionName: string) => Promise<boolean>;
  };
  /** Conversa de cada aba: abre com `--session-id` e retoma com `--resume` (sem: `--continue` da pasta). */
  readonly conversations?: {
    readonly get: (tabId: string) => Promise<string | null>;
    readonly set: (tabId: string, sessionId: string) => Promise<void>;
  };
  readonly newSessionId?: () => string;
  /** Com que Bento (e catálogo do MCP) o Claude de cada aba nasceu. */
  readonly launches?: ClaudeLaunchStamps;
}


/**
 * Prepara a sessão tmux onde roda o Claude Code original (o terminal do Theia só anexa nela).
 * A sessão é própria do Claude, separada do terminal comum da aba, e guarda o processo vivo
 * mesmo que a view do Theia seja recarregada. O login continua sendo o do próprio CLI: só
 * apontamos CLAUDE_CONFIG_DIR para a pasta da conta ativa, sem ler nem repassar credenciais.
 */
export { buildClaudeCommand } from './claudeCommand';

export class ClaudeTerminalLauncher {
  private readonly sessionAccounts = new Map<string, string | null>();

  public constructor(private readonly deps: ClaudeTerminalLauncherDeps) {}

  /**
   * `resume` (só com `restart`): o Claude novo volta à mesma conversa (`--continue`). `initialPrompt`
   * (aba do `open_tab`, sem view): só se a sessão nascer agora numa conversa nova; ↺ e retomada nunca o repetem.
   */
  public async prepare(tab: ClaudeTerminalTab, restart = false, resume?: boolean, initialPrompt?: string): Promise<ClaudeTerminalLaunch> {
    const claudeBin = await this.validate(tab);
    const account = await this.deps.getActiveAccount();
    const sessionName = claudeSessionName(tab.tmuxSessionName);
    // Se o Claude já saiu (sobrou só o shell), reabre com a config atual em vez de reanexar no shell.
    const relaunch = restart || (await this.claudeExited(tab.tmuxSessionName, sessionName));
    const existed = await this.sessionPreexisted(sessionName, relaunch);
    const settings = (await this.deps.getToolsSettings?.()) ?? DEFAULT_TOOLS_SETTINGS;
    const mcpConfig = (await this.deps.prepareMcpConfig?.(tab.tabId, { browser: settings.browserEnabled, browserLean: settings.browserLean })) ?? null;
    const cli = await this.cliOf(claudeBin);
    const resumeNow = await this.shouldResume(tab.tmuxSessionName, sessionName, { relaunch, keepConversation: resume === true });
    const claudeCommand = buildClaudeCommand(claudeBin, mcpConfig, settings, {
      paramRules: cli.paramRules,
      cliSettings: await this.cliSettings(tab),
      resume: resumeNow,
      ...freshPrompt(initialPrompt, resumeNow, existed),
      ...(await this.conversationFlags(tab.tabId, sessionName, resumeNow))
    });

    const born = await this.sessionBornNow(sessionName);
    await this.deps.terminalGateway.ensureSession({
      sessionName,
      workingDirectory: tab.workspaceDirectory,
      tabIndex: tab.index,
      portOffset: tab.portOffset,
      // Ao sair do claude, a sessão continua num shell em vez de fechar o terminal.
      command: `${claudeCommand}; exec "\${SHELL:-sh}" -l`,
      ...sessionEnvironment(account)
    });
    await this.rememberLink(tab.tmuxSessionName);

    return {
      socketPath: this.deps.socketPath,
      sessionName,
      workingDirectory: tab.workspaceDirectory,
      accountLabel: this.rememberAccount(sessionName, existed ? null : (account?.label ?? null)),
      browserOutdated: await this.browserOutdated(tab.tabId, relaunch),
      claudeOutdated: cli.outdated,
      toolsOutdated: await trackClaudeLaunch(this.deps.launches, tab.tabId, born)
    };
  }

  /** A sessão ainda não existe: o Claude nasce neste `ensureSession`. */
  private async sessionBornNow(sessionName: string): Promise<boolean> {
    return (await this.deps.sessionExists?.(sessionName)) !== true;
  }

  private async cliOf(claudeBin: string): Promise<ReturnType<typeof cliCapabilities>> {
    return cliCapabilities((await this.deps.readClaudeVersion?.(claudeBin)) ?? null);
  }

  /** Só o Claude que já estava aberto; falha ao varrer os processos não vira aviso. */
  private async browserOutdated(tabId: string, relaunch: boolean): Promise<boolean> {
    if (relaunch) {
      return false;
    }
    const stale = await this.deps.findTabsWithStaleBrowser?.().catch(() => null);
    return stale?.has(tabId) ?? false;
  }

  /**
   * Um só `--settings`: memória do projeto e hooks da aba. O que falhar fica de fora (sem a pasta
   * compartilhada, memória padrão da conta; sem hook, a Revisão ordena pela data do arquivo).
   */
  private async cliSettings({ workspaceDirectory, tabId }: ClaudeTerminalTab): Promise<Record<string, unknown> | null> {
    const [memoryDir, hooks] = await Promise.all([
      this.deps.prepareMemoryDirectory?.(workspaceDirectory).catch(() => null) ?? null,
      this.deps.prepareHooks?.(workspaceDirectory, tabId).catch(() => null) ?? null
    ]);
    const settings = { ...(memoryDir ? { autoMemoryDirectory: memoryDir } : {}), ...(hooks ? { hooks } : {}) };
    return Object.keys(settings).length > 0 ? settings : null;
  }

  /** Só quando a sessão vai nascer agora: retoma a conversa que a hibernação ou um reinício do PC encerrou. */
  private async shouldResume(
    tabSessionName: string,
    sessionName: string,
    { relaunch, keepConversation }: { readonly relaunch: boolean; readonly keepConversation: boolean }
  ): Promise<boolean> {
    if ((await this.deps.sessionExists?.(sessionName)) === true) {
      return false;
    }
    if (keepConversation) {
      return true;
    }
    if (await this.deps.takeResume?.(tabSessionName)) {
      return true;
    }
    // ↺ e /exit pedem um Claude novo; só a sessão que sumiu sozinha (reinício do PC) volta à conversa.
    return !relaunch && ((await this.deps.resumeLinks?.isLinked(tabSessionName).catch(() => false)) ?? false);
  }

  /**
   * Só quando a sessão vai nascer: conversa nova ganha um id da aba (gravado já, o hook acompanha
   * `/clear`); retomada usa o id gravado. Falha ao ler ou gravar cai no `--continue` de antes.
   */
  private async conversationFlags(tabId: string, sessionName: string, resume: boolean): Promise<ConversationFlags> {
    if (!this.deps.conversations || (await this.deps.sessionExists?.(sessionName)) === true) {
      return { resumeId: null, sessionId: null };
    }
    const sessionId = this.deps.newSessionId?.() ?? crypto.randomUUID();
    if (resume) {
      return { resumeId: await this.deps.conversations.get(tabId).catch(() => null), sessionId };
    }
    await this.deps.conversations.set(tabId, sessionId).catch(() => undefined);
    return { resumeId: null, sessionId };
  }

  /** Falha ao gravar a marca não impede o Claude de abrir: só não volta sozinho depois de reiniciar. */
  private async rememberLink(tabSessionName: string): Promise<void> {
    await this.deps.resumeLinks?.mark(tabSessionName).catch(() => undefined);
  }

  private async claudeExited(tabSessionName: string, sessionName: string): Promise<boolean> {
    if (!this.deps.isClaudeRunning || (await this.deps.sessionExists?.(sessionName)) !== true) {
      return false;
    }
    return !(await this.deps.isClaudeRunning(tabSessionName));
  }

  /** Reinicia a sessão se pedido; devolve se ela já existia antes (conta de origem desconhecida). */
  private async sessionPreexisted(sessionName: string, restart: boolean): Promise<boolean> {
    if (restart) {
      // Pedido explícito da pessoa: recria a sessão para usar a conta ativa agora.
      await this.deps.terminalGateway.killSession(sessionName);
      this.sessionAccounts.delete(sessionName);
      return false;
    }
    return !this.sessionAccounts.has(sessionName) && (await this.deps.sessionExists?.(sessionName)) === true;
  }

  /** Guarda a conta de cada sessão; sessão que já existia antes do app abrir fica "desconhecida". */
  private rememberAccount(sessionName: string, label: string | null): string | null {
    if (!this.sessionAccounts.has(sessionName)) {
      this.sessionAccounts.set(sessionName, label);
    }
    return this.sessionAccounts.get(sessionName) ?? null;
  }

  private async validate(tab: ClaudeTerminalTab): Promise<string> {
    if (!SESSION_NAME_PATTERN.test(tab.tmuxSessionName)) {
      throw new Error('Nome de sessão da aba inválido para o terminal do Claude.');
    }
    if (!fs.existsSync(tab.workspaceDirectory)) {
      throw new Error(`Pasta da aba não encontrada: "${tab.workspaceDirectory}".`);
    }
    const claudeBin = await this.deps.findClaudeBinary();
    if (!claudeBin) {
      throw new Error('Claude Code CLI ("claude") não encontrado. Instale @anthropic-ai/claude-code.');
    }
    return claudeBin;
  }
}

/** Pedido inicial só na conversa que nasce agora; retomada e sessão que já existia nunca o recebem. */
function freshPrompt(initialPrompt: string | undefined, resume: boolean, existed: boolean): { readonly initialPrompt?: string } {
  return initialPrompt && !resume && !existed ? { initialPrompt } : {};
}

/**
 * Sessões em segundo plano do Claude (`--bg`, tela de agentes) rodam num daemon único por usuário,
 * compartilhado por todas as abas: uma sessão podia herdar o bento-browser de outra aba. Desligado aqui.
 */
const ISOLATED_TAB_ENV = { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } as const;

/** Só contas de login (OAuth) apontam CLAUDE_CONFIG_DIR; nenhuma credencial passa por aqui. */
function sessionEnvironment(account: ActiveClaudeAccount | null): {
  environment: Record<string, string>;
  unsetEnvironment?: string[];
} {
  if (account?.authKind !== 'oauth_cli' || account.configDir === null) {
    return { environment: { ...ISOLATED_TAB_ENV } };
  }
  return {
    environment: { ...ISOLATED_TAB_ENV, CLAUDE_CONFIG_DIR: account.configDir },
    unsetEnvironment: ['ANTHROPIC_API_KEY']
  };
}
