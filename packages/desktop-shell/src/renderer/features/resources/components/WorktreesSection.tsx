import { isAbsolutePath, type WorktreeResourceDto } from '@bento/core-domain';
import { LogIn, Trash2 } from 'lucide-react';
import { formatBytes, memoryPartsTitle } from './resourceFormat';
import { ResourceIconButton } from './ResourceIconButton';
import { SectionTitle } from './SectionTitle';

/** Worktree fora da pasta vinculada vem com o caminho inteiro: mostra só o fim (o inteiro fica no hover). */
function shortLabel(worktree: WorktreeResourceDto): string {
  if (worktree.isRoot) {
    return 'Raiz';
  }
  return isAbsolutePath(worktree.label) ? worktree.label.split(/[\\/]/).slice(-2).join('/') : worktree.label;
}

/** Pela tela só sai worktree sem aba (com aba, o caminho é o X) e nunca a raiz. */
function canRemoveWorktree(worktree: WorktreeResourceDto): boolean {
  return !worktree.isRoot && worktree.tabTitles.length === 0;
}

interface WorktreeRowProps {
  readonly worktree: WorktreeResourceDto;
  readonly busy: boolean;
  readonly onRemove: (worktree: WorktreeResourceDto) => void;
  readonly onEnter: (worktree: WorktreeResourceDto) => void;
}

function WorktreeRow({ worktree, busy, onRemove, onEnter }: WorktreeRowProps) {
  const tabs = worktree.tabTitles.length > 0 ? worktree.tabTitles.join(', ') : 'Sem aba';
  return (
    <li data-testid="resources-worktree" className="flex items-center gap-3 px-2.5 py-1.5">
      <span className="min-w-0 flex-1 truncate" title={worktree.directory}>
        <span className="font-mono text-[10.5px] text-zinc-100">{shortLabel(worktree)}</span>
        {worktree.branchName ? <span className="ml-2 font-mono text-[10.5px] text-zinc-500">{worktree.branchName}</span> : null}
      </span>
      <span className="w-40 shrink-0 truncate text-zinc-400">{tabs}</span>
      <span className="w-28 shrink-0 text-zinc-400">{worktree.dirty ? 'Alterações pendentes' : ''}</span>
      <span className="w-20 shrink-0 text-right text-zinc-300" title="Disco, sem contar links compartilhados">
        {formatBytes(worktree.diskBytes)}
      </span>
      <span className="w-20 shrink-0 text-right text-zinc-300" title={memoryPartsTitle(worktree.memoryParts)}>
        {worktree.tabTitles.length > 0 ? formatBytes(worktree.memoryBytes) : ''}
      </span>
      <span className="flex w-6 shrink-0 justify-end">
        <ResourceIconButton
          icon={LogIn}
          label={worktree.tabTitles.length > 0 ? `Ir para a aba de ${shortLabel(worktree)}` : `Abrir uma aba em ${shortLabel(worktree)}`}
          disabled={busy}
          onClick={() => onEnter(worktree)}
        />
      </span>
      <span className="flex w-6 shrink-0 justify-end">
        {canRemoveWorktree(worktree) ? (
          <ResourceIconButton icon={Trash2} label={`Apagar worktree ${shortLabel(worktree)}`} disabled={busy} onClick={() => onRemove(worktree)} />
        ) : null}
      </span>
    </li>
  );
}

export interface WorktreesSectionProps {
  readonly worktrees: ReadonlyArray<WorktreeResourceDto>;
  readonly pending: ReadonlySet<string>;
  readonly onRemove: (worktree: WorktreeResourceDto) => void;
  /** Vai para a aba da worktree; sem aba, abre uma nela (sem criar outra worktree). */
  readonly onEnter: (worktree: WorktreeResourceDto) => void;
}

/** Worktrees do projeto: branch, aba, pendência, disco e RAM; as sem aba podem ser apagadas. */
export function WorktreesSection({ worktrees, pending, onRemove, onEnter }: WorktreesSectionProps) {
  return (
    <div className="space-y-2">
      <SectionTitle
        title="Worktrees"
        description="Cópias do código, uma por aba. Ocupam disco; a RAM é dos processos da aba (terminal, Claude e navegador)."
      />
      <section className="rounded-md border border-white/[0.08] bg-[#1b1d23]">
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-2.5 py-1.5 text-zinc-500">
          <span className="flex-1">Pasta e branch</span>
          <span className="w-40 shrink-0">Aba</span>
          <span className="w-28 shrink-0" />
          <span className="w-20 shrink-0 text-right">Disco</span>
          <span className="w-20 shrink-0 text-right">RAM</span>
          <span className="w-6 shrink-0" />
          <span className="w-6 shrink-0" />
        </div>
        <ul className="divide-y divide-white/[0.08]">
          {worktrees.map((worktree) => (
            <WorktreeRow key={worktree.directory} worktree={worktree} busy={pending.has(worktree.directory)} onRemove={onRemove} onEnter={onEnter} />
          ))}
        </ul>
      </section>
    </div>
  );
}
