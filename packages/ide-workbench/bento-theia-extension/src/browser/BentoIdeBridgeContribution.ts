import { type FrontendApplicationContribution, LabelProvider } from '@theia/core/lib/browser';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { FileNavigatorContribution } from '@theia/navigator/lib/browser/navigator-contribution';
import { BentoExternalFileLabels } from './BentoExternalFileLabels.js';
import { BentoImageOpenHandler } from './image/BentoImageOpenHandler.js';
import { BentoPdfOpenHandler } from './pdf/BentoPdfOpenHandler.js';
import { BentoIdeDiagnostics } from './BentoIdeDiagnostics.js';
import { BentoIdeEditProposal, type ProposeEditParams } from './BentoIdeEditProposal.js';
import { fileUri } from './nativePaths.js';

const MAX_SELECTION_CHARS = 100_000;
const MAX_CONTENT_CHARS = 1_000_000;
/** Mesma lista fechada do app: o processo principal é a autoridade, aqui é checagem dupla. */
const ALLOWED_COMMANDS = new Set(['core.save', 'core.saveAll', 'core.undo', 'core.redo']);

interface Position1 {
  readonly line: number;
  readonly column: number;
}

const toOneBased = (position: { line: number; character: number }): Position1 => ({
  line: position.line + 1,
  column: position.character + 1
});

interface OpenFileParams {
  readonly absolutePath: string;
  readonly line: number;
  readonly column: number;
  /** Só para arquivo fora da pasta da aba (checkout e branch). */
  readonly origin?: string | null;
}

/**
 * Ponte consumida pelo servidor MCP do app (via `webContents.executeJavaScript`). Os caminhos
 * chegam validados pelo processo principal (pasta da aba; para abrir, também a pasta vinculada,
 * com `origin`); nada aqui é registrado em log.
 */
@injectable()
export class BentoIdeBridgeContribution implements FrontendApplicationContribution {
  @inject(EditorManager)
  private readonly editors: EditorManager;

  @inject(CommandRegistry)
  private readonly commands: CommandRegistry;

  @inject(FileNavigatorContribution)
  private readonly navigator: FileNavigatorContribution;

  @inject(BentoIdeEditProposal)
  private readonly proposals: BentoIdeEditProposal;

  @inject(BentoIdeDiagnostics)
  private readonly diagnostics: BentoIdeDiagnostics;

  @inject(BentoExternalFileLabels)
  private readonly externalLabels: BentoExternalFileLabels;

  @inject(LabelProvider)
  private readonly labels: LabelProvider;

  @inject(BentoPdfOpenHandler)
  private readonly pdfs: BentoPdfOpenHandler;

  @inject(BentoImageOpenHandler)
  private readonly images: BentoImageOpenHandler;

  /** Editores de arquivo de fora já ligados ao `forget` (um ouvinte por editor, não por abertura). */
  private readonly trackedEditors = new WeakSet<object>();

  public onStart(): void {
    (window as unknown as { __bentoIde: unknown }).__bentoIde = {
      openFile: (p: OpenFileParams) => this.openFile(p),
      getActiveEditor: () => this.getActiveEditor(),
      getOpenFiles: () => this.getOpenFiles(),
      getSelection: () => this.getSelection(),
      getActiveFileContent: () => this.getActiveFileContent(),
      revealFile: (p: { absolutePath: string }) => this.revealFile(p.absolutePath),
      showDiff: (p: { absolutePath: string; proposedContent: string }) =>
        this.proposals.showDiff(p.absolutePath, p.proposedContent),
      startEdit: (p: ProposeEditParams) => this.proposals.start(p),
      awaitEdit: (p: { id: string; waitMs: number }) => this.proposals.wait(p.id, p.waitMs),
      getDiagnostics: () => this.diagnostics.list(),
      executeCommand: (p: { id: string }) => this.executeCommand(p.id)
    };
  }

  private currentEditor() {
    return (this.editors.currentEditor ?? this.editors.activeEditor)?.editor;
  }

  private async openFile(params: OpenFileParams): Promise<null> {
    const uri = fileUri(params.absolutePath);
    const start = { line: Math.max(0, params.line - 1), character: Math.max(0, params.column - 1) };
    const origin = typeof params.origin === 'string' && params.origin.length > 0 ? params.origin.slice(0, 200) : null;
    if (origin) {
      this.externalLabels.remember(uri, origin);
    }
    // PDF e imagem vão para o visualizador (linha/coluna não se aplicam); o resto, para o editor.
    const viewer = [this.pdfs, this.images].find((handler) => handler.canHandle(uri) > 0);
    const widget = viewer
      ? await viewer.open(uri, { mode: 'activate' })
      : await this.editors.open(uri, { mode: 'activate', selection: { start, end: start } });
    if (origin) {
      // Editor que já estava aberto não recalcula o nome sozinho.
      widget.title.label = this.labels.getName(uri);
      widget.title.caption = `${uri.path.fsPath()} — ${origin}`;
      if (!this.trackedEditors.has(widget)) {
        this.trackedEditors.add(widget);
        widget.disposed.connect(() => this.externalLabels.forget(uri));
      }
    }
    return null;
  }

  private getActiveEditor() {
    const editor = this.currentEditor();
    if (!editor) {
      return null;
    }
    return {
      path: editor.uri.path.fsPath(),
      languageId: editor.document.languageId,
      ...toOneBased(editor.cursor),
      selectionStart: toOneBased(editor.selection.start),
      selectionEnd: toOneBased(editor.selection.end)
    };
  }

  private getOpenFiles() {
    const active = (this.editors.currentEditor ?? this.editors.activeEditor)?.editor.uri.toString();
    return this.editors.all.map((widget) => ({
      path: widget.editor.uri.path.fsPath(),
      dirty: widget.saveable.dirty,
      active: widget.editor.uri.toString() === active
    }));
  }

  private getSelection() {
    const editor = this.currentEditor();
    if (!editor) {
      return null;
    }
    const { start, end } = editor.selection;
    return {
      path: editor.uri.path.fsPath(),
      start: toOneBased(start),
      end: toOneBased(end),
      text: editor.document.getText({ start, end }).slice(0, MAX_SELECTION_CHARS)
    };
  }

  private getActiveFileContent() {
    const widget = this.editors.currentEditor ?? this.editors.activeEditor;
    if (!widget) {
      return null;
    }
    const text = widget.editor.document.getText();
    return {
      path: widget.editor.uri.path.fsPath(),
      languageId: widget.editor.document.languageId,
      dirty: widget.saveable.dirty,
      content: text.slice(0, MAX_CONTENT_CHARS),
      truncated: text.length > MAX_CONTENT_CHARS
    };
  }

  private async revealFile(absolutePath: string): Promise<null> {
    await this.navigator.selectFileNode(fileUri(absolutePath));
    return null;
  }

  private async executeCommand(id: string): Promise<null> {
    if (!ALLOWED_COMMANDS.has(id) || !this.commands.getCommand(id)) {
      throw new Error('Comando não permitido.');
    }
    await this.commands.executeCommand(id);
    return null;
  }
}
