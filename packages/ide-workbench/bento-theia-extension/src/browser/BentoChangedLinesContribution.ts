import { type FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { type EditorWidget } from '@theia/editor/lib/browser/editor-widget';
import { MonacoEditor } from '@theia/monaco/lib/browser/monaco-editor';
import { type ChangedFile, isChangedFileList } from './changedFiles.js';
import { InlineChangeMarks } from './inlineChangeMarks.js';
import { fileUri } from './nativePaths.js';

/** `window.bentoChangedFiles` (preload da view do Bento): lista e conteúdo no último commit. */
interface BentoChangedLinesApi {
  onChange(listener: (files: unknown) => void): () => void;
  baseContent(path: string): Promise<string | null>;
}

const MARKED_STATUSES = new Set<ChangedFile['status']>(['created', 'modified']);

/**
 * Arquivos da lista "Modificados" abertos no editor ganham verde (entrou) e vermelho (saiu) em
 * relação ao último commit, no próprio editor. Sai da lista (commitado, desfeito): as cores somem.
 */
@injectable()
export class BentoChangedLinesContribution implements FrontendApplicationContribution {
  @inject(EditorManager)
  private readonly editors!: EditorManager;

  private api: BentoChangedLinesApi | undefined;
  /** Caminho no editor → caminho como o main mandou (no Windows são diferentes). */
  private listed = new Map<string, string>();
  private readonly marks = new Map<EditorWidget, InlineChangeMarks>();
  private readonly pending = new Set<EditorWidget>();

  public onStart(): void {
    this.api = (window as Window & { bentoChangedFiles?: BentoChangedLinesApi }).bentoChangedFiles;
    if (!this.api?.baseContent) {
      return;
    }
    this.api.onChange((files) => {
      if (isChangedFileList(files)) {
        this.listed = new Map(files.filter((file) => MARKED_STATUSES.has(file.status)).map((file) => [fileUri(file.path).path.toString(), file.path]));
        this.sync();
      }
    });
    this.editors.onCreated((widget) => {
      widget.disposed.connect(() => this.unmark(widget));
      this.sync();
    });
  }

  private sync(): void {
    for (const widget of this.editors.all) {
      const listed = this.listed.has(widget.editor.uri.path.toString());
      if (listed && !this.marks.has(widget)) {
        void this.mark(widget);
      } else if (!listed) {
        this.unmark(widget);
      }
    }
  }

  private async mark(widget: EditorWidget): Promise<void> {
    const editor = widget.editor;
    const file = this.listed.get(editor.uri.path.toString());
    if (!file || !(editor instanceof MonacoEditor) || this.pending.has(widget)) {
      return;
    }
    this.pending.add(widget);
    const base = await this.api?.baseContent(file).catch(() => null);
    this.pending.delete(widget);
    if (base === null || base === undefined || widget.isDisposed || this.marks.has(widget)) {
      return;
    }
    this.marks.set(widget, new InlineChangeMarks(editor.getControl(), base));
  }

  private unmark(widget: EditorWidget): void {
    this.marks.get(widget)?.dispose();
    this.marks.delete(widget);
  }
}
