import { useCallback, useEffect, useMemo, useState } from 'react';
import { WindowNavbarControls } from '../../../shared/ui';
import {
  BentoChatDrawer,
  useBentoChatController,
  useDropClosedTabChats
} from '../../chat-ux';
import { useClaudeAccountsController } from '../../claude-accounts';
import { FilesChangedReviewCard, useCodeReviewController } from '../../code-review';
import { useCommandPalette } from '../../command-palette';
import { buildIdePaletteActions } from '../hooks/buildIdePaletteActions';
import { useAgentsCenter } from '../hooks/useAgentFocus';
import { useShellOverlays, useUsageOverlay } from '../hooks/useShellOverlays';
import { useClaudePanelLayout } from '../hooks/useClaudePanelLayout';
import { useIdeBoard } from '../hooks/useIdeBoard';
import { useTaskTabsController } from '../hooks/useTaskTabsController';
import { ChatDrawerSlot } from './ChatDrawerSlot';
import { IdeMainArea } from './IdeMainArea';
import { ShellModals } from './ShellModals';
import { ViewBackdrop } from './ViewBackdrop';
import { ClaudePanelActions } from './ClaudePanelActions';
import { RoundedTmuxTabBar } from './RoundedTmuxTabBar';
import { WorkspaceTopChrome } from './WorkspaceTopChrome';
import { type ProjectIdeShellPageProps } from './ProjectIdeShellPageProps';

export function ProjectIdeShellPage({
  workspace,
  project,
  onSelectProject,
  onBackToOverview,
  focusRequest,
  onFocusHandled,
  onOpenAgent
}: ProjectIdeShellPageProps) {
  const tabsController = useTaskTabsController(workspace, project);
  const board = useIdeBoard(tabsController);
  // Com o quadro aberto, fechar um modal não traz a view de volta; trocar de aba fecha o quadro.
  const controller = useMemo(() => ({ ...tabsController, switchTab: board.switchTab }), [tabsController, board.switchTab]);
  const claudeAccounts = useClaudeAccountsController(workspace.id);
  const [chatWidthPx, setChatWidthPx] = useState(420);
  const overlays = useShellOverlays({ ...controller, activeTabId: board.open ? null : controller.activeTabId });
  const { openAccounts, openDiagnostics } = overlays;
  const handleBack = useCallback(async () => {
    await controller.setRightInset(0);
    await controller.hideViews();
    onBackToOverview();
  }, [controller, onBackToOverview]);
  const { handleOverlayToggle } = overlays;

  const codeReview = useCodeReviewController(
    controller.activeTab?.workspaceDirectory ?? null,
    handleOverlayToggle
  );

  const { activeTabId, switchTab } = controller;
  const { openInEditor } = codeReview;
  // A lista do chip esconde a view do Theia; ela precisa estar de volta para receber o arquivo.
  const openFileInCode = useCallback(
    async (path: string) => {
      if (activeTabId) {
        await switchTab(activeTabId);
      }
      openInEditor(path);
    },
    [activeTabId, switchTab, openInEditor]
  );

  const bentoChat = useBentoChatController({
    activeAccountId: claudeAccounts.activeAccountId,
    activeModel: claudeAccounts.activeModel,
    workspaceDirectory: controller.activeTab?.workspaceDirectory ?? null,
    sessionKey: controller.activeTabId,
    onTurnCompleted: () => void codeReview.refresh()
  });

  const tabIds = useMemo(() => controller.tabs.map((tab) => tab.id), [controller.tabs]);
  useDropClosedTabChats(tabIds);

  const { setRightInset } = controller;
  const claudeCli = useClaudePanelLayout({
    activeTab: controller.activeTab,
    chatOpen: bentoChat.open,
    widthPx: chatWidthPx,
    setRightInset,
    accounts: claudeAccounts.accounts,
    activeAccountId: claudeAccounts.activeAccountId
  });
  const selectAgent = useAgentsCenter({
    projectId: project.id,
    controller,
    setTerminalMode: claudeCli.setTerminalMode,
    dismiss: overlays.dismissAgents,
    focusRequest,
    onFocusHandled,
    onOpenAgent
  });
  useUsageOverlay(bentoChat.usageModal.open, handleOverlayToggle);

  useEffect(() => () => void setRightInset(0), [setRightInset]);

  const paletteActions = useMemo(
    () =>
      buildIdePaletteActions({
        workspace,
        projectName: project.name,
        onOpenAccounts: () => void openAccounts(),
        onOpenNewTab: () => void controller.openNewTab(),
        onOpenChat: () => bentoChat.openChat(),
        onOpenReview: () => void codeReview.openReview(),
        onOpenDiagnostics: () => void openDiagnostics(),
        onBackToOverview: () => void handleBack(),
        onSelectProject
      }),
    [workspace, project.name, controller, codeReview, bentoChat, handleBack, openAccounts, openDiagnostics, onSelectProject]
  );

  const palette = useCommandPalette(paletteActions, handleOverlayToggle);

  return (
    <div className="flex h-screen flex-col bg-[#181a1f] text-zinc-200">
      <div className="shrink-0">
        <WorkspaceTopChrome
          activeProject={project}
          workspaceColor={workspace.color}
          reminders={{ workspaceId: workspace.id, workspaceName: workspace.name, list: workspace.reminders, openBoard: () => void (board.open || board.toggle()), onOpenChange: handleOverlayToggle }}
          activeFileName={controller.activeFileName}
          onBackToOverview={() => void handleBack()}
          menuActions={{
            onNewTab: () => void controller.openNewTab(),
            onToggleTerminal: () => void controller.toggleTerminal(),
            onBackToOverview: () => void handleBack(),
            onOpenSearch: palette.openPalette,
            onToggleChat: () => (bentoChat.open ? bentoChat.closeChat() : bentoChat.openChat()),
            onOpenReview: () => void codeReview.openReview(),
            onOpenAccounts: () => void openAccounts(),
            onOpenDiagnostics: () => void openDiagnostics(),
            onMenuOpenChange: handleOverlayToggle
          }}
          rightSlot={
            <div className="flex shrink-0 items-center gap-1.5">
              <WindowNavbarControls
                onOpenSearch={palette.openPalette}
                onOpenAccounts={() => void openAccounts()}
                onOpenDiagnostics={() => void openDiagnostics()}
                onOpenAgents={() => void overlays.openAgents()}
                onOpenTools={() => void overlays.openTools()}
                onMenuOpenChange={handleOverlayToggle}
                showBackToOverview
                onBackToOverview={() => void handleBack()}
              />
            </div>
          }
        />
        <RoundedTmuxTabBar
          tabs={controller.tabs}
          activeTab={controller.activeTab}
          onSelectTab={(tabId) => void controller.switchTab(tabId)}
          onCloseTab={(tab) => void controller.requestCloseTab(tab)}
          onRenameTab={(tabId, title) => void controller.renameTab(tabId, title)}
          onRenameTask={controller.renameTask}
          onOpenNewTab={(choice) => void controller.openNewTab(choice)}
          newTabSource={{ workspaceId: workspace.id, project }}
          onMenuOpenChange={handleOverlayToggle}
          creatingTabs={controller.creatingTabs}
          reviewSlot={
            <div className="flex h-full shrink-0 items-stretch">
              <FilesChangedReviewCard
                summary={codeReview.summary}
                onOpenReview={() => void codeReview.openReview()}
                onOpenFile={(path) => void openFileInCode(path)}
                onDropdownToggle={handleOverlayToggle}
              />
              <ClaudePanelActions
                chat={bentoChat}
                claudeCli={claudeCli}
                onToggleTerminal={() => void controller.toggleTerminal()}
                onOpenAgents={() => void overlays.openAgents()}
                onOpenResources={() => void overlays.openResources()}
                onOpenBrowser={() => void controller.openBrowser()}
                board={{ open: board.open, onToggle: () => void board.toggle() }}
                activeTabId={controller.activeTabId}
                onOverlayToggle={handleOverlayToggle}
              />
            </div>
          }
        />
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <ViewBackdrop src={board.open ? null : overlays.viewSnapshot} />
        <IdeMainArea
          workspace={workspace}
          boardOpen={board.open}
          onSelectAgent={onOpenAgent}
          error={controller.error}
          onClearError={controller.clearError}
          loading={controller.loading}
          hasTabs={controller.tabs.length > 0}
        />

        <ChatDrawerSlot hidden={claudeCli.chatSlotHidden}>
          <BentoChatDrawer
            controller={bentoChat}
            suggestedFiles={(codeReview.summary?.files ?? []).map((file) => file.relativePath)}
            availableModels={claudeAccounts.availableModels}
            activeModel={claudeAccounts.activeModel}
            onSelectModel={(model) => void claudeAccounts.selectActiveModel(model)}
            widthPx={chatWidthPx}
            onResizeWidth={setChatWidthPx}
          />
        </ChatDrawerSlot>
      </div>

      <ShellModals
        workspace={workspace}
        controller={controller}
        overlays={overlays}
        claudeAccounts={claudeAccounts}
        palette={palette}
        codeReview={codeReview}
        bentoChat={bentoChat}
        onSelectAgent={selectAgent}
      />
    </div>
  );
}
