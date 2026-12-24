import { FolderPlus, Layers, Shapes } from 'lucide-react';
import { type ProjectDto, reminderElementId, type WorkspaceDto } from '@bento/core-domain';
import { requestBoardFocus, useOpenAgentBoard } from '../../agents';
import { IconCloseButton, WorkspaceColorEdge, WorkspaceReminders } from '../../../shared/ui';
import { WorkspaceOrganizeMenu, type WorkspaceOrganizeMenuProps } from './WorkspaceOrganizeMenu';
import { projectCountLabel } from '../model/workspaceCardModel';
import { ProjectPillList } from './ProjectPillList';

/** "Ver no Quadro": abre a página do Quadro do workspace já no cartão do lembrete. */
function showReminder(workspace: WorkspaceDto, reminderId: string, openBoard: (target: WorkspaceDto) => void): void {
  requestBoardFocus(workspace.id, reminderElementId(reminderId, 'card'));
  openBoard(workspace);
}

export interface WorkspaceCardProps {
  readonly workspace: WorkspaceDto;
  readonly isSelected: boolean;
  readonly selectedProjectId: string | null;
  readonly onSelectWorkspace: () => void;
  readonly onSelectProject: (projectId: string) => void;
  readonly onAttachProject: () => void;
  readonly onRequestRemoveProject: (project: ProjectDto) => void;
  readonly onRequestDeleteWorkspace: () => void;
  readonly onConfigureBranches: (project: ProjectDto) => void;
  /** Ordem e cor (menu do cartão). */
  readonly organize: Omit<WorkspaceOrganizeMenuProps, 'workspaceName' | 'color'>;
  /** Arrastar como kanban; `dragging` = este é o cartão em movimento (vira o espaço onde vai cair). */
  readonly drag: {
    readonly dragging: boolean;
    readonly onDragStart: () => void;
    readonly onDragOver: () => void;
    readonly onDragEnd: () => void;
  };
  /** Mouse no cartão: pré-carrega a view que o clique abriria. */
  readonly hover?: { readonly onEnter: () => void; readonly onLeave: () => void };
}

const ICON_BUTTON =
  'inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md text-[11px] text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-100';

/**
 * Um workspace na grade: nome e contagem no topo, projetos em linhas compactas embaixo.
 * Quadro fica sempre à vista; Vincular pasta e excluir aparecem no hover ou no foco (Tab) do cartão.
 */
export function WorkspaceCard({
  workspace,
  isSelected,
  selectedProjectId,
  onSelectWorkspace,
  onSelectProject,
  onAttachProject,
  onRequestRemoveProject,
  onRequestDeleteWorkspace,
  onConfigureBranches,
  organize,
  drag,
  hover
}: WorkspaceCardProps) {
  const openBoard = useOpenAgentBoard();
  return (
    <section
      data-testid={`workspace-card-${workspace.name}`}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        // Depois da foto do arraste: o cartão só vira espaço tracejado no quadro seguinte.
        requestAnimationFrame(drag.onDragStart);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        drag.onDragOver();
      }}
      onDragEnd={drag.onDragEnd}
      onMouseEnter={hover?.onEnter}
      onMouseLeave={hover?.onLeave}
      className={`group/ws relative flex min-w-0 flex-col gap-1.5 rounded-md border bg-[#1b1d23] p-2.5 focus-within:border-white/[0.14] hover:border-white/[0.14] ${drag.dragging ? 'border-dashed border-violet-300/50 opacity-40' : 'cursor-grab border-white/[0.08] active:cursor-grabbing'}`}
    >
      <WorkspaceColorEdge color={workspace.color} side="left" />
      <header className="flex items-center gap-1.5">
        <button type="button" onClick={onSelectWorkspace} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus:outline-none focus-visible:text-white">
          <span title="Arraste o cartão para mudar a ordem" className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md bg-white/[0.04] text-zinc-400">
            <Layers size={12} strokeWidth={1.6} />
          </span>
          <h2 className="truncate text-[12px] font-medium text-zinc-100">{workspace.name}</h2>
          <span className="shrink-0 text-[11px] text-zinc-500">{projectCountLabel(workspace.projects.length)}</span>
        </button>
        <div className="relative flex shrink-0 items-center">
          {/* Fora do fluxo: escondidas não roubam espaço do nome; no hover/foco cobrem a contagem. */}
          <span className="absolute right-full flex items-center gap-0.5 bg-[#1b1d23] pl-1 opacity-0 group-hover/ws:opacity-100 group-focus-within/ws:opacity-100">
            <button
              type="button"
              onClick={onAttachProject}
              aria-label={`Vincular pasta em ${workspace.name}`}
              title="Vincular pasta"
              data-testid={`attach-project-${workspace.name}`}
              className={`${ICON_BUTTON} w-6`}
            >
              <FolderPlus size={12} strokeWidth={1.6} />
            </button>
            <IconCloseButton size="sm" label={`Excluir workspace ${workspace.name}`} testId={`delete-workspace-${workspace.name}`} onClick={onRequestDeleteWorkspace} />
          </span>
          <WorkspaceReminders workspaceId={workspace.id} workspaceName={workspace.name} reminders={workspace.reminders} onShowOnBoard={(id) => showReminder(workspace, id, openBoard)} />
          <WorkspaceOrganizeMenu workspaceName={workspace.name} color={workspace.color ?? null} {...organize} />
          <button type="button" onClick={() => openBoard(workspace)} data-testid={`open-board-${workspace.name}`} className={`${ICON_BUTTON} px-1.5`}>
            <Shapes size={12} strokeWidth={1.6} />
            <span>Quadro</span>
          </button>
        </div>
      </header>

      <ProjectPillList
        workspaceName={workspace.name}
        projects={workspace.projects}
        selectedProjectId={isSelected ? selectedProjectId : null}
        onSelectProject={onSelectProject}
        onRequestRemoveProject={onRequestRemoveProject}
        onConfigureBranches={onConfigureBranches}
        onAttachProject={onAttachProject}
      />
    </section>
  );
}
