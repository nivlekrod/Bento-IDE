import { ApplicationShell, type FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { type TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import { BentoClaudeTerminalState, CLAUDE_TERMINAL_ID } from './BentoClaudeTerminalState.js';
import { CLAUDE_IMAGE_PASTE_KEY, shouldForwardImagePaste } from './claudeImagePaste.js';
import { resolveClaudePanelWidth, widthWorthReporting } from './claudePanelWidth.js';
import { fileUri } from './nativePaths.js';
import { relayoutShellNow, relayoutWhenSettled, type SidePanelLike } from './luminoRelayout.js';

const TMUX_BINARY = '/usr/bin/tmux';

interface ClaudeTerminalLaunch {
  readonly socketPath: string;
  readonly sessionName: string;
  readonly workingDirectory: string;
}

interface ClaudeTerminalDetail {
  readonly visible: boolean;
  readonly widthPx: number;
  readonly launch?: ClaudeTerminalLaunch;
  readonly restart?: boolean;
}

interface PanelHandlerLike extends SidePanelLike {
  readonly container?: { show?(): void; hide?(): void; readonly node?: HTMLElement } & SidePanelLike['container'];
  readonly getLayoutData?: () => { readonly size?: number };
  readonly state?: { readonly expansion?: string } & SidePanelLike['state'];
}

/** Espera o arrasto/animação terminar antes de avisar a largura. */
const REPORT_DEBOUNCE_MS = 200;
/** Tempo para o painel assentar na largura pedida antes de voltar a avisar mudanças. */
const APPLY_SETTLE_MS = 800;

type BentoWindow = Window & {
  __bentoClaudeTerminalState?: ClaudeTerminalDetail;
  /** Exposto pelo preload da view do Bento: avisa a largura real do painel (só existe no app). */
  bentoClaudePanel?: { reportWidth(widthPx: number): void };
};

/**
 * Mostra o Claude Code original num TerminalWidget nativo do Theia, no painel direito (no lugar
 * do chat). O terminal só anexa numa sessão tmux preparada pelo app, então o processo continua
 * vivo ao esconder o painel ou recarregar o Theia. Nada do que é digitado ou impresso é lido.
 */
@injectable()
export class BentoClaudeTerminalContribution implements FrontendApplicationContribution {
  @inject(ApplicationShell)
  private readonly shell: ApplicationShell;

  @inject(TerminalService)
  private readonly terminals: TerminalService;

  @inject(BentoClaudeTerminalState)
  private readonly state: BentoClaudeTerminalState;

  private busy: Promise<void> = Promise.resolve();

  /** Última largura avisada ao Bento (a fonte única da largura fica no Bento, por projeto). */
  private lastReportedWidth: number | null = null;

  private widthObserver: ResizeObserver | null = null;

  private reportTimer: number | undefined;

  /** Até quando a largura ainda está sendo aplicada (abrir, trocar de aba): medida do meio não vale. */
  private applyingUntil = 0;

  public onStart(): void {
    window.addEventListener('bento:claude-terminal', (rawEvent) => {
      this.enqueue((rawEvent as CustomEvent<ClaudeTerminalDetail>).detail);
    });
    // Estado enviado pelo app antes de o Theia terminar de carregar.
    const pending = (window as BentoWindow).__bentoClaudeTerminalState;
    if (pending) {
      this.enqueue(pending);
    }
  }

  /** Eventos são aplicados em ordem: alternar rápido não cria dois terminais. */
  private enqueue(detail: ClaudeTerminalDetail | undefined): void {
    if (!detail) {
      return;
    }
    this.busy = this.busy
      .then(() => this.apply(detail))
      .catch((error: unknown) => console.warn('[bento] terminal do Claude', error));
  }

  private async apply(detail: ClaudeTerminalDetail): Promise<void> {
    await this.state.layoutReady;
    if (!detail.visible || !detail.launch) {
      await this.hide();
      return;
    }
    if (detail.restart) {
      this.terminals.getById(CLAUDE_TERMINAL_ID)?.dispose();
    }
    const currentWidth = this.shownWidth() ?? null;
    const terminal = await this.ensureTerminal(detail.launch);
    await this.show(terminal, resolveClaudePanelWidth({ currentWidth, requested: detail.widthPx }));
    this.watchWidth();
  }

  private async ensureTerminal(launch: ClaudeTerminalLaunch): Promise<TerminalWidget> {
    const existing = this.terminals.getById(CLAUDE_TERMINAL_ID);
    if (existing && !existing.isDisposed) {
      return existing;
    }
    const terminal = await this.terminals.newTerminal({
      id: CLAUDE_TERMINAL_ID,
      title: 'Claude Code',
      kind: 'bento-claude',
      shellPath: TMUX_BINARY,
      shellArgs: ['-S', launch.socketPath, 'attach-session', '-t', launch.sessionName],
      cwd: fileUri(launch.workingDirectory),
      destroyTermOnClose: true,
      useServerTitle: false,
      isTransient: true
    });
    await terminal.start();
    forwardImagePaste(terminal);
    // Marca como ativo antes de adicionar: o layout do Bento não pode mover ou fechar o widget.
    this.state.active = true;
    this.shell.addWidget(terminal, { area: 'right' });
    return terminal;
  }

  /** `widthPx` null: o painel já está na largura certa; não mexe. Foco nunca chega aqui. */
  private async show(terminal: TerminalWidget, widthPx: number | null): Promise<void> {
    this.state.active = true;
    this.rightPanel()?.container?.show?.();
    this.shell.expandPanel('right');
    await this.shell.revealWidget(terminal.id);
    await this.shell.activateWidget(terminal.id);
    // Enquanto o painel abre, o Lumino passa por larguras intermediárias: avisadas, elas trocavam a
    // largura guardada pela pessoa e o CLI voltava encolhido ao trocar de aba ou workspace.
    this.applyingUntil = performance.now() + APPLY_SETTLE_MS;
    if (widthPx !== null) {
      this.lastReportedWidth = widthPx;
      // A largura só vale depois que o painel está visível e com o widget revelado.
      this.shell.resize(widthPx, 'right');
      requestAnimationFrame(() => this.shell.resize(widthPx, 'right'));
    }
    void relayoutWhenSettled(this.shell, this.rightPanel());
  }

  private async hide(): Promise<void> {
    this.state.active = false;
    await this.shell.collapsePanel('right');
    this.rightPanel()?.container?.hide?.();
    this.relayout();
  }

  /**
   * Toda mudança de tamanho do painel com o CLI aberto (arrasto do divisor, janela, resize do
   * próprio Bento) vira aviso ao Bento, que guarda a largura por workspace + projeto.
   */
  private watchWidth(): void {
    const node = this.rightPanel()?.container?.node;
    if (this.widthObserver || !node || typeof ResizeObserver === 'undefined') {
      return;
    }
    this.widthObserver = new ResizeObserver(() => {
      window.clearTimeout(this.reportTimer);
      this.reportTimer = window.setTimeout(() => {
        this.relayout();
        this.reportWidth();
      }, REPORT_DEBOUNCE_MS);
    });
    this.widthObserver.observe(node);
  }

  /** Largura real do painel se ele está aberto, parado (sem animação) e mostrando o CLI. */
  private shownWidth(): number | undefined {
    const panel = this.rightPanel();
    const settled = (panel?.state?.expansion ?? 'expanded') === 'expanded';
    return settled && this.claudeVisible() ? panel?.getLayoutData?.().size : undefined;
  }

  private claudeVisible(): boolean {
    const existing = this.terminals.getById(CLAUDE_TERMINAL_ID);
    return Boolean(existing && !existing.isDisposed) && this.state.active && this.shell.isExpanded('right');
  }

  private reportWidth(): void {
    if (performance.now() < this.applyingUntil) {
      return;
    }
    const width = widthWorthReporting(this.shownWidth(), this.lastReportedWidth);
    if (width !== null) {
      this.lastReportedWidth = width;
      (window as BentoWindow).bentoClaudePanel?.reportWidth(width);
    }
  }

  /** Sem isso a área principal pode ficar por baixo do painel do Claude (ver `relayoutShell`). */
  private relayout(): void {
    relayoutShellNow(this.shell, this.rightPanel());
  }

  private rightPanel(): PanelHandlerLike | undefined {
    return (this.shell as unknown as { rightPanelHandler?: PanelHandlerLike }).rightPanelHandler;
  }
}

/**
 * Print colado com Ctrl+V (ou Ctrl+Shift+V) chega ao Claude: sem texto na área de transferência, a
 * colagem nativa vira ^V e o próprio Claude Code lê a imagem. Captura: roda antes do xterm.
 */
function forwardImagePaste(terminal: TerminalWidget): void {
  terminal.node.addEventListener(
    'paste',
    (event: ClipboardEvent) => {
      if (shouldForwardImagePaste(Array.from(event.clipboardData?.items ?? []))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        terminal.sendText(CLAUDE_IMAGE_PASTE_KEY);
      }
    },
    true
  );
}
