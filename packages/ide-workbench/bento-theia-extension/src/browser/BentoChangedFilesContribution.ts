import { open, OpenerService } from '@theia/core/lib/browser';
import { type FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { LabelProvider } from '@theia/core/lib/browser/label-provider';
import { WidgetManager } from '@theia/core/lib/browser/widget-manager';
import { ViewContainer } from '@theia/core/lib/browser/view-container';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EXPLORER_VIEW_CONTAINER_ID } from '@theia/navigator/lib/browser/navigator-widget-factory';
import { BentoChangedFilesWidget } from './BentoChangedFilesWidget.js';
import { type ChangedFile, filesToAutoOpen, isChangedFileList } from './changedFiles.js';
import { fileUri } from './nativePaths.js';

/** `window.bentoChangedFiles`, exposto pelo preload da view do Bento (só existe dentro do app). */
interface BentoChangedFilesApi {
  onChange(listener: (files: unknown) => void): () => void;
}

/**
 * Arquivos que o Claude altera na sessão: lista "Modificados" no explorador e, a cada arquivo que
 * entra no diff, abre no editor em segundo plano (sem tirar o foco do terminal).
 * A lista vem do main a cada 2 s, só para a aba à vista.
 * Abre pelo OpenerService (como o explorador): imagem e PDF no visualizador, Markdown renderizado.
 */
@injectable()
export class BentoChangedFilesContribution implements FrontendApplicationContribution {
  @inject(OpenerService)
  private readonly openers!: OpenerService;

  @inject(LabelProvider)
  private readonly labels!: LabelProvider;

  @inject(WidgetManager)
  private readonly widgets!: WidgetManager;

  private known: Set<string> | null = null;
  private widgetInstance: BentoChangedFilesWidget | undefined;

  public get widget(): BentoChangedFilesWidget {
    this.widgetInstance ??= new BentoChangedFilesWidget({
      open: (path) => void open(this.openers, fileUri(path), { mode: 'activate' }).catch(() => undefined),
      iconOf: (path) => this.labels.getIcon(fileUri(path))
    });
    return this.widgetInstance;
  }

  public onStart(): void {
    const api = (window as Window & { bentoChangedFiles?: BentoChangedFilesApi }).bentoChangedFiles;
    api?.onChange((files) => {
      if (isChangedFileList(files)) {
        this.update(files);
      }
    });
  }

  public async onDidInitializeLayout(): Promise<void> {
    const explorer = await this.widgets.getOrCreateWidget<ViewContainer>(EXPLORER_VIEW_CONTAINER_ID);
    if (!explorer.getPartFor(this.widget)) {
      explorer.addWidget(this.widget, { order: 2, weight: 30, canHide: true, initiallyCollapsed: false });
    }
  }

  private update(files: ReadonlyArray<ChangedFile>): void {
    this.widget.setFiles(files);
    const toOpen = filesToAutoOpen(this.known, files);
    this.known = new Set(files.map((file) => file.path));
    for (const path of toOpen) {
      void open(this.openers, fileUri(path), { mode: 'open' }).catch(() => undefined);
    }
  }
}
