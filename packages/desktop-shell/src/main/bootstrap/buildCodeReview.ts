import { ApplyFileReviewDecisionUseCase, BuildTurnDiffSummaryUseCase, type TaskTabRepository } from '@bento/core-domain';
import { CHANGED_FILES_IPC_CHANNELS } from '../../shared/contracts/changed-files-ipc';
import {
  ChangedFileBaseIpcController,
  ChangedFilesFeed,
  CodeReviewIpcController,
  EnvironmentDiffAdapter,
  type FileTouchLogAdapter,
  GitHeadContentAdapter,
  GitWorktreeDiffAdapter,
  JsDiffLineCalculatorAdapter,
  SessionChangedFilesScanner,
  type TabClaimsLogAdapter
} from '../features/code-review';
import { type LruWebContentsViewPool, projectRootOf } from '../features/task-tabs';
import { systemGit } from './systemGit';

/** Revisão de código: resumo do diff do turno e decisão por arquivo. */
export function buildCodeReview(touchLog: FileTouchLogAdapter): CodeReviewIpcController {
  const worktreeDiffGateway = new EnvironmentDiffAdapter(new GitWorktreeDiffAdapter(systemGit));
  const buildSummary = new BuildTurnDiffSummaryUseCase(
    worktreeDiffGateway,
    new JsDiffLineCalculatorAdapter(),
    touchLog
  );
  return new CodeReviewIpcController({
    buildSummary,
    applyDecision: new ApplyFileReviewDecisionUseCase(worktreeDiffGateway, buildSummary)
  });
}

export interface ChangedFilesFeedWiring {
  readonly taskTabRepo: TaskTabRepository;
  readonly tabClaims: TabClaimsLogAdapter;
  readonly viewPool: LruWebContentsViewPool;
}

/** Lista "Modificados" do Code: diff da aba ativa + o que o Claude dela mexeu fora (só dela). */
export function buildChangedFilesFeed(deps: ChangedFilesFeedWiring): ChangedFilesFeed {
  const scanner = new SessionChangedFilesScanner(systemGit);
  void deps.taskTabRepo
    .findAll()
    .then((tabs) => deps.tabClaims.pruneExcept(tabs.map((tab) => tab.workspaceDirectory)))
    .catch(() => undefined);
  return new ChangedFilesFeed({
    activeTarget: async () => {
      const tabId = deps.viewPool.activeTab;
      const tab = tabId ? await deps.taskTabRepo.findById(tabId) : null;
      if (!tab) {
        return null;
      }
      const [projectDirectory, claimed] = await Promise.all([
        projectRootOf(tab.workspaceDirectory),
        deps.tabClaims.read(tab.workspaceDirectory)
      ]);
      const tabCheckouts = tab.checkouts.map((checkout) => checkout.directory);
      return { tabId: tab.id, workspaceDirectory: tab.workspaceDirectory, projectDirectory, claimed, tabCheckouts };
    },
    scan: (scope) => scanner.scan(scope),
    publish: (tabId, files) => deps.viewPool.sendToTab(tabId, CHANGED_FILES_IPC_CHANNELS.CHANGED_EVENT, files)
  });
}

/** Verde e vermelho no editor: conteúdo no último commit, só de arquivo da lista da aba que pede. */
export function buildChangedFileBaseIpc(feed: ChangedFilesFeed, viewPool: LruWebContentsViewPool): ChangedFileBaseIpcController {
  const head = new GitHeadContentAdapter(systemGit);
  return new ChangedFileBaseIpcController({
    tabIdForWebContents: (id) => viewPool.tabIdForWebContents(id),
    sentFile: (tabId, path) => feed.sentFile(tabId, path),
    readBase: (file) => head.read(file)
  });
}
