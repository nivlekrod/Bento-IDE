import type URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import type { EditorWidget } from '@theia/editor/lib/browser/editor-widget';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { showInlineProposal } from './BentoInlineProposal.js';
import { askInlineApproval, summarizeChange } from './BentoProposalBar.js';
import { fileUri } from './nativePaths.js';

export interface ProposeEditParams {
  readonly absolutePath: string;
  readonly original: string;
  readonly proposed: string;
}

export interface EditStatus {
  readonly status: 'pending' | 'applied' | 'rejected';
  readonly reason?: string;
}

const MAX_WAIT_MS = 30_000;

export interface ProposeEditResult {
  readonly applied: boolean;
  readonly reason?: string;
}

/**
 * Mostra as mudanças propostas pelo Claude dentro do próprio editor do arquivo (linhas em
 * vermelho/verde, sem abrir aba de diff) e só grava com aprovação explícita da pessoa. As
 * propostas são atendidas uma por vez.
 */
@injectable()
export class BentoIdeEditProposal {
  @inject(FileService)
  private readonly files: FileService;

  @inject(EditorManager)
  private readonly editors: EditorManager;

  private queue: Promise<unknown> = Promise.resolve();
  private sequence = 0;
  private readonly pending = new Map<string, Promise<ProposeEditResult>>();

  /** Só mostra a mudança (sem aplicar); a pessoa fecha pela barra. Não espera resposta. */
  public async showDiff(absolutePath: string, proposedContent: string): Promise<null> {
    const uri = fileUri(absolutePath);
    const original = (await this.files.read(uri)).value;
    const widget = await this.editors.open(uri, { mode: 'activate' });
    const { host, clear } = showInlineProposal(widget, original, proposedContent);
    void askInlineApproval(host, (cb) => widget.disposed.connect(cb), {
      fileName: this.fileName(absolutePath),
      ...summarizeChange(original, proposedContent),
      previewOnly: true
    }).finally(clear);
    return null;
  }

  /**
   * Inicia a proposta e responde na hora com um id: a chamada do MCP não fica presa esperando a
   * pessoa (clientes MCP têm limite de tempo); o resultado vem por `wait`.
   */
  public start(params: ProposeEditParams): { id: string } {
    this.sequence += 1;
    const id = `edit-${this.sequence}`;
    const run = this.propose(params).catch(
      (error: unknown): ProposeEditResult => ({
        applied: false,
        reason: error instanceof Error ? error.message : 'Falha ao mostrar a proposta no editor.'
      })
    );
    this.pending.set(id, run);
    return { id };
  }

  /** Espera até `waitMs` (máx. 30 s) pelo desfecho; se a pessoa ainda não decidiu, devolve `pending`. */
  public async wait(id: string, waitMs: number): Promise<EditStatus> {
    const run = this.pending.get(id);
    if (!run) {
      return { status: 'rejected', reason: 'Proposta desconhecida ou já concluída.' };
    }
    const limit = Math.min(Math.max(0, waitMs), MAX_WAIT_MS);
    let timer: number | undefined;
    const timeout = new Promise<'pending'>((resolve) => {
      timer = window.setTimeout(() => resolve('pending'), limit);
    });
    const outcome = await Promise.race([run, timeout]);
    window.clearTimeout(timer);
    if (outcome === 'pending') {
      return { status: 'pending' };
    }
    this.pending.delete(id);
    return outcome.applied ? { status: 'applied' } : { status: 'rejected', reason: outcome.reason ?? 'A pessoa recusou.' };
  }

  private propose(params: ProposeEditParams): Promise<ProposeEditResult> {
    const run = this.queue.then(() => this.review(params));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async review(params: ProposeEditParams): Promise<ProposeEditResult> {
    const uri = fileUri(params.absolutePath);
    const blocked = await this.blockingReason(uri, params.original);
    if (blocked) {
      return { applied: false, reason: blocked };
    }
    const widget = await this.editors.open(uri, { mode: 'activate' });
    const { host, clear } = showInlineProposal(widget, params.original, params.proposed);
    try {
      if (!(await this.askApproval(widget, host, params))) {
        return { applied: false, reason: 'A pessoa recusou ou não respondeu a tempo.' };
      }
      const changed = await this.blockingReason(uri, params.original);
      if (changed) {
        return { applied: false, reason: changed };
      }
      await this.files.write(uri, params.proposed);
      return { applied: true };
    } finally {
      clear();
    }
  }

  private async blockingReason(uri: URI, original: string): Promise<string | null> {
    const openEditor = this.editors.all.find((widget) => widget.editor.uri.toString() === uri.toString());
    if (openEditor?.saveable.dirty) {
      return 'O arquivo tem alterações não salvas no editor; salve ou descarte antes.';
    }
    const current = (await this.files.read(uri)).value;
    return current === original ? null : 'O arquivo mudou desde que a edição foi proposta.';
  }

  private askApproval(widget: EditorWidget, host: HTMLElement, params: ProposeEditParams): Promise<boolean> {
    return askInlineApproval(host, (cb) => widget.disposed.connect(cb), {
      fileName: this.fileName(params.absolutePath),
      ...summarizeChange(params.original, params.proposed)
    });
  }

  private fileName(absolutePath: string): string {
    return absolutePath.split(/[\\/]/).pop() ?? absolutePath;
  }
}
