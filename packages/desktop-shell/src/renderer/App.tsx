import { type ReactNode, useCallback, useState } from 'react';
import { type ProjectDto, type WorkspaceDto } from '@bento/core-domain';
import {
  AgentBoardPage,
  AgentBoardRouteContext,
  type AgentTarget,
  useAgentBoardRoute,
  useAgentNavigation
} from './features/agents';
import { useRestartPlace } from './features/app-release';
import { DiagnosticsLogsModal } from './features/diagnostics';
import { ProjectIdeShellPage } from './features/task-tabs';
import { WorkspacesOverviewPage } from './features/workspaces';

interface ActiveIdeSession {
  readonly workspace: WorkspaceDto;
  readonly project: ProjectDto;
}

interface FocusRequest {
  readonly tabId: string;
  readonly nonce: number;
}

export function App() {
  const [activeSession, setActiveSession] = useState<ActiveIdeSession | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [overviewDiagnosticsOpen, setOverviewDiagnosticsOpen] = useState(false);
  const agentNavigation = useAgentNavigation();
  // Quadro aberto pelo cartão do workspace: página inteira. Na IDE ele abre abaixo das abas.
  const boardRoute = useAgentBoardRoute();

  // Central de Agentes: abre o workspace/projeto do agente e pede a aba exata com o Claude CLI.
  const openAgent = useCallback(
    async (target: AgentTarget) => {
      const resolved = await agentNavigation.resolve(target);
      if (!resolved) {
        return;
      }
      setActiveSession({ workspace: resolved.workspace, project: resolved.project });
      setFocusRequest(resolved.tabId ? { tabId: resolved.tabId, nonce: Date.now() } : null);
    },
    [agentNavigation]
  );
  const clearFocus = useCallback(() => setFocusRequest(null), []);
  // Depois do "Reiniciar agora" da versão nova, volta ao mesmo workspace, projeto e aba.
  useRestartPlace(useCallback((place) => void openAgent(place), [openAgent]));

  let page: ReactNode;
  if (boardRoute.board) {
    page = (
      <AgentBoardPage
        workspace={boardRoute.board}
        onBack={boardRoute.close}
        onSelect={(target) => {
          boardRoute.close();
          void openAgent(target);
        }}
      />
    );
  } else if (activeSession) {
    page = (
      <ProjectIdeShellPage
        workspace={activeSession.workspace}
        project={activeSession.project}
        onSelectProject={(project) =>
          setActiveSession((current) => (current ? { ...current, project } : null))
        }
        onBackToOverview={() => setActiveSession(null)}
        focusRequest={focusRequest}
        onFocusHandled={clearFocus}
        onOpenAgent={(target) => void openAgent(target)}
      />
    );
  } else {
    page = (
      <>
        <WorkspacesOverviewPage
          onOpenProject={(workspace, project) => setActiveSession({ workspace, project })}
          onOpenDiagnostics={() => setOverviewDiagnosticsOpen(true)}
          onOpenAgent={(target) => void openAgent(target)}
        />
        <DiagnosticsLogsModal
          open={overviewDiagnosticsOpen}
          onClose={() => setOverviewDiagnosticsOpen(false)}
        />
      </>
    );
  }

  return <AgentBoardRouteContext.Provider value={boardRoute.open}>{page}</AgentBoardRouteContext.Provider>;
}
