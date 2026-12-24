import {
  ApplicationShell,
  type FrontendApplicationContribution,
  open,
  OpenerService
} from '@theia/core/lib/browser';
import { IconThemeService } from '@theia/core/lib/browser/icon-theme-service';
import { ThemeService } from '@theia/core/lib/browser/theming';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import type URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BentoBottomTerminal } from './BentoBottomTerminal.js';
import { BentoClaudeTerminalState } from './BentoClaudeTerminalState.js';
import { BentoTerminalCommandRunner } from './BentoTerminalCommandRunner.js';
import { fileUri } from './nativePaths.js';

const COLOR_THEME_KEY = 'workbench.colorTheme';
const ICON_THEME_ID = 'theia-file-icons';

interface OpenFileDetail {
  readonly absolutePath?: string;
  readonly line?: number;
  readonly isDirectory?: boolean;
}

interface ExplorerWidget {
  readonly model?: {
    revealFile(uri: URI): Promise<object | undefined>;
    selectNode(node: object): void;
    expandNode(node: object): Promise<unknown>;
  };
}

@injectable()
export class BentoWorkbenchContribution implements FrontendApplicationContribution {
  @inject(ThemeService)
  private readonly themeService: ThemeService;

  private enforcingRightPanel = false;

  @inject(IconThemeService)
  private readonly iconThemes: IconThemeService;

  @inject(PreferenceService)
  private readonly preferences: PreferenceService;

  @inject(ApplicationShell)
  private readonly shell: ApplicationShell;

  @inject(CommandRegistry)
  private readonly commands: CommandRegistry;

  @inject(OpenerService)
  private readonly openerService: OpenerService;

  @inject(BentoBottomTerminal)
  private readonly bottomTerminal: BentoBottomTerminal;

  @inject(BentoTerminalCommandRunner)
  private readonly terminalRunner: BentoTerminalCommandRunner;

  @inject(BentoClaudeTerminalState)
  private readonly claudeTerminal: BentoClaudeTerminalState;

  public initialize(): void {
    this.applyDarkThemeNow();
    this.bindTerminalToggleShortcut();
    this.terminalRunner.bind();
    this.bottomTerminal.bind();
  }

  public async onStart(): Promise<void> {
    this.applyDarkThemeNow();
    await this.preferences.ready;
    await this.enforcePersistedDarkPreference();
    this.enforceFileIconTheme();
    this.configureDefaultLayout();
    this.claudeTerminal.markLayoutReady();
  }

  private configureDefaultLayout(): void {
    this.bottomTerminal.closeNonTerminals();
    this.shell.collapsePanel('bottom');
    this.relocateRightPanelWidgetsToLeft();
    this.shell.collapsePanel('right');
    this.hideRightPanel();
    this.shell.onDidAddWidget(() => this.enforceNoRightPanel());
    this.watchRightPanelVisibility();
    void this.shell.revealWidget('files').then(() => {
      this.shell.expandPanel('left');
    });
  }

  /**
   * Esconde o painel direito pelo layout do Lumino. Esconder só por CSS deixa o
   * SplitLayout reservando espaço vazio entre o código e o chat do Bento.
   */
  private hideRightPanel(): void {
    const handler = (
      this.shell as unknown as { rightPanelHandler?: { container?: { hide?: () => void } } }
    ).rightPanelHandler;
    handler?.container?.hide?.();
  }

  private isUnwantedWidget(widgetId: string): boolean {
    return widgetId.includes('chat') || widgetId.includes('outline');
  }

  private closeUnwantedWidgets(): void {
    for (const area of ['left', 'right', 'bottom'] as const) {
      for (const widget of [...this.shell.getWidgets(area)]) {
        if (this.isUnwantedWidget(widget.id)) {
          widget.close();
        }
      }
    }
  }

  private enforceNoRightPanel(): void {
    // Com o terminal do Claude ativo, o painel direito é dele: não esconder nem mover nada.
    if (this.enforcingRightPanel || this.claudeTerminal.active) {
      return;
    }
    this.enforcingRightPanel = true;
    try {
      this.closeUnwantedWidgets();
      for (const widget of [...this.shell.getWidgets('right')]) {
        if (widget.id !== this.claudeTerminal.widgetId) {
          this.shell.addWidget(widget, { area: 'left' });
        }
      }
      this.shell.collapsePanel('right');
      this.hideRightPanel();
    } finally {
      this.enforcingRightPanel = false;
    }
  }

  /** O Theia reexibe o painel direito ao restaurar layout; reescondemos sempre. */
  private watchRightPanelVisibility(): void {
    const node = document.getElementById('theia-right-content-panel');
    if (!node) {
      return;
    }
    new MutationObserver(() => {
      if (!node.classList.contains('lm-mod-hidden')) {
        this.enforceNoRightPanel();
      }
    }).observe(node, { attributes: true, attributeFilter: ['class'] });
    this.enforceNoRightPanel();
  }

  private relocateRightPanelWidgetsToLeft(): void {
    const rightWidgets = [...this.shell.getWidgets('right')];
    for (const widget of rightWidgets) {
      if (this.isUnwantedWidget(widget.id)) {
        widget.close();
        continue;
      }
      this.shell.addWidget(widget, { area: 'left' });
    }
  }

  private bindTerminalToggleShortcut(): void {
    window.addEventListener('bento:toggle-terminal', () => {
      void this.bottomTerminal.toggle();
    });
    const handleOpenFile = (detail: OpenFileDetail | undefined): void => {
      if (detail?.absolutePath) {
        void this.openReference(detail).catch(() => undefined);
      }
    };
    window.addEventListener('bento:open-file', (rawEvent) => {
      handleOpenFile((rawEvent as CustomEvent<OpenFileDetail>).detail);
    });
    const pending = (window as unknown as { __bentoPendingOpen?: OpenFileDetail[] })
      .__bentoPendingOpen;
    (window as unknown as { __bentoOpenReady?: boolean }).__bentoOpenReady = true;
    if (Array.isArray(pending)) {
      pending.splice(0).forEach((detail) => handleOpenFile(detail));
    }
    window.addEventListener('keydown', (event) => {
      const isCtrlJ =
        event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'j';
      const isCtrlBacktick = event.ctrlKey && !event.shiftKey && !event.altKey && event.key === '`';
      if (isCtrlJ || isCtrlBacktick) {
        event.preventDefault();
        void this.bottomTerminal.toggle();
      }
    });
  }

  private async openReference(detail: OpenFileDetail): Promise<void> {
    if (!detail.absolutePath) {
      return;
    }
    if (detail.isDirectory) {
      await this.revealFolderInExplorer(detail.absolutePath);
      return;
    }
    await this.openFileInEditor(detail.absolutePath, detail.line);
  }

  private async revealFolderInExplorer(absolutePath: string): Promise<void> {
    const uri = fileUri(absolutePath);
    const widget = (await this.shell.revealWidget('files')) as unknown as ExplorerWidget | undefined;
    this.shell.expandPanel('left');
    const model = widget?.model;
    if (!model) {
      return;
    }
    const node = await model.revealFile(uri);
    if (node) {
      model.selectNode(node);
      await model.expandNode(node);
    }
  }

  private async openFileInEditor(absolutePath: string, line?: number): Promise<void> {
    const uri = fileUri(absolutePath);
    const options =
      typeof line === 'number' && line > 0
        ? { selection: { start: { line: line - 1, character: 0 } } }
        : undefined;
    await open(this.openerService, uri, options);
  }

  private applyDarkThemeNow(): void {
    try {
      window.localStorage.setItem('theme', 'dark');
    } catch {
      // ignore storage errors
    }
    const current = this.themeService.getCurrentTheme();
    if (current.id !== 'dark') {
      this.themeService.setCurrentTheme('dark', false);
    }
  }

  private enforceFileIconTheme(): void {
    // Com o tema "none" o Theia esconde os ícones de arquivo (abas e Explorer).
    if (this.iconThemes.current !== ICON_THEME_ID && this.iconThemes.getDefinition(ICON_THEME_ID)) {
      this.iconThemes.current = ICON_THEME_ID;
    }
  }

  private async enforcePersistedDarkPreference(): Promise<void> {
    const current = this.themeService.getCurrentTheme();
    if (current.id !== 'dark') {
      await this.preferences.updateValue(COLOR_THEME_KEY, 'dark');
      this.themeService.setCurrentTheme('dark', true);
    }
  }
}
