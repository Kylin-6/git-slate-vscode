import { setLanguage, tr } from './shared/i18n.js';
import * as vscode from 'vscode';
import type { CommitMode, FileViewMode } from './shared/protocol.js';
import { sanitizeSettingValue } from './shared/settings.js';
import { relativePosixPathInside, tryNativeRealpath } from './git/pathUtils.js';
import { setGitExecutablePath } from './git/runner.js';
import { RepoStore } from './state/store.js';
import { ChangelistStateManager } from './state/changelist.js';
import { ActivityBadgeController } from './features/activityBadge.js';
import { AutoFetchController } from './features/autoFetch.js';
import { FileSnapshotProvider, SNAPSHOT_URI_SCHEME } from './features/fileSnapshotProvider.js';
import { registerEditorTools } from './features/editorTools.js';
import { InlineBlameController } from './features/inlineBlame.js';
import { BlameCache } from './git/blame.js';
import { manageSubmodules } from './features/submodules.js';
import { openGuide } from './features/guide.js';
import { importPatch } from './features/patch.js';
import { showBackups } from './features/recovery.js';
import { showBranchCleanup } from './features/branchCleanup.js';
import { showBranchQuickPick, showWorktreeQuickPick } from './features/worktreePicker.js';
import { CombinedDiffManager } from './views/combinedDiffManager.js';
import { CommitViewProvider } from './views/commitViewProvider.js';
import { GitLogPanelManager, type SerializedGitLogState } from './views/gitLogPanelManager.js';
import {
  SettingsPanelManager,
  type SerializedSettingsState,
} from './views/settingsPanelManager.js';
import { stashPush, undoLastCommit } from './git/operations.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  setLanguage(vscode.env.language);
  const initialCfg = vscode.workspace.getConfiguration('gitslate');
  const defaultCommitMode: CommitMode = sanitizeSettingValue(
    'commitMode',
    initialCfg.get('commitMode'),
  );
  const defaultViewMode: FileViewMode = sanitizeSettingValue(
    'sidebar.defaultViewMode',
    initialCfg.get('sidebar.defaultViewMode'),
  );
  setGitExecutablePath(sanitizeSettingValue('git.path', initialCfg.get('git.path')));

  const store = new RepoStore();
  store.setAutoRefreshEnabled(
    sanitizeSettingValue('autoRefresh.enabled', initialCfg.get('autoRefresh.enabled')),
  );
  const changelist = new ChangelistStateManager(
    context.workspaceState,
    defaultCommitMode,
    defaultViewMode,
  );
  const diffManager = new CombinedDiffManager(context.extensionUri, store);
  const gitLogManager = new GitLogPanelManager(context.extensionUri, store, diffManager);
  const settingsManager = new SettingsPanelManager(context.extensionUri);
  const sharedBlameCache = new BlameCache();
  // Invalidate once, before either consumer starts the replacement request.
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme === 'file') sharedBlameCache.invalidateFile(doc.uri.fsPath);
    }),
    store.onDidHeadChange((root) => sharedBlameCache.invalidateRepo(root)),
    { dispose: () => sharedBlameCache.clear() },
  );
  const inlineBlame = new InlineBlameController(store, sharedBlameCache);
  const commitView = new CommitViewProvider(
    context.extensionUri,
    store,
    changelist,
    diffManager,
    sharedBlameCache,
  );
  registerEditorTools(context, store, sharedBlameCache, commitView);
  const snapshotProvider = new FileSnapshotProvider();
  const activityBadge = new ActivityBadgeController(store, commitView);
  const autoFetch = new AutoFetchController(store);

  const statusWorktreeBtn = vscode.window.createStatusBarItem(
    'gitslate.status.worktree',
    vscode.StatusBarAlignment.Left,
    -50.01,
  );
  statusWorktreeBtn.name = tr('GitSlate: 工作树');
  statusWorktreeBtn.command = 'gitslate.switchWorktree';

  const statusDiffBtn = vscode.window.createStatusBarItem(
    'gitslate.status.diff',
    vscode.StatusBarAlignment.Left,
    -50.02,
  );
  statusDiffBtn.name = tr('GitSlate: 合并差异');
  statusDiffBtn.text = tr('$(diff-multiple) 合并差异');
  statusDiffBtn.tooltip = tr('GitSlate: 打开合并差异 (Combined Diff)');
  statusDiffBtn.command = 'gitslate.openCombinedDiff';

  const statusLogBtn = vscode.window.createStatusBarItem(
    'gitslate.status.log',
    vscode.StatusBarAlignment.Left,
    -50.03,
  );
  statusLogBtn.name = tr('GitSlate: Git 日志');
  statusLogBtn.text = tr('$(git-commit) Git 日志');
  statusLogBtn.tooltip = tr('GitSlate: 打开独立窗口 Git 日志');
  statusLogBtn.command = 'gitslate.openGitLog';

  const updateStatusBar = () => {
    const activeId = commitView.getActiveRepoId();
    const snapshot = activeId ? store.getSnapshot(activeId) : undefined;
    if (!snapshot) {
      statusWorktreeBtn.hide();
      statusDiffBtn.hide();
      statusLogBtn.hide();
      return;
    }

    const cfg = vscode.workspace.getConfiguration('gitslate');
    const showWorktree = sanitizeSettingValue('statusBar.showWorktree', cfg.get('statusBar.showWorktree'));
    const showDiff = sanitizeSettingValue('statusBar.showDiff', cfg.get('statusBar.showDiff'));
    const showLog = sanitizeSettingValue('statusBar.showLog', cfg.get('statusBar.showLog'));

    const currentWt = snapshot.worktrees.find((w) => w.isCurrent);
    statusWorktreeBtn.text = `$(folder-library) ${currentWt?.name ?? tr('主工作树')} $(chevron-down)`;
    statusWorktreeBtn.tooltip = tr('GitSlate · 切换或管理工作树 ({0} 个)', snapshot.worktrees.length);
    if (showWorktree) statusWorktreeBtn.show();
    else statusWorktreeBtn.hide();

    const changeTotal = snapshot.changes.length + snapshot.untracked.length;
    statusDiffBtn.text =
      changeTotal > 0 ? tr('$(diff-multiple) {0} 个改动', changeTotal) : tr('$(diff-multiple) 合并差异');
    if (showDiff) statusDiffBtn.show();
    else statusDiffBtn.hide();

    if (showLog) statusLogBtn.show();
    else statusLogBtn.hide();
  };

  context.subscriptions.push(
    store,
    diffManager,
    gitLogManager,
    settingsManager,
    inlineBlame,
    commitView,
    activityBadge,
    autoFetch,
    statusWorktreeBtn,
    statusDiffBtn,
    statusLogBtn,
    store.onDidUpdateSnapshot(updateStatusBar),
    store.onDidChangeRepos(updateStatusBar),
    commitView.onDidChangeActiveRepo(updateStatusBar),
    vscode.workspace.onDidChangeConfiguration((e) => {
      const cfg = vscode.workspace.getConfiguration('gitslate');
      if (e.affectsConfiguration('gitslate.git.path')) {
        setGitExecutablePath(sanitizeSettingValue('git.path', cfg.get('git.path')));
        void store.discover().then(() => store.refreshAll());
      }
      if (e.affectsConfiguration('gitslate.autoRefresh.enabled')) {
        store.setAutoRefreshEnabled(
          sanitizeSettingValue('autoRefresh.enabled', cfg.get('autoRefresh.enabled')),
        );
      }
      if (
        e.affectsConfiguration('gitslate.statusBar.showWorktree') ||
        e.affectsConfiguration('gitslate.statusBar.showDiff') ||
        e.affectsConfiguration('gitslate.statusBar.showLog')
      ) {
        updateStatusBar();
      }
    }),
    vscode.workspace.registerTextDocumentContentProvider(SNAPSHOT_URI_SCHEME, snapshotProvider),
    vscode.window.registerWebviewViewProvider(CommitViewProvider.viewId, commitView, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewPanelSerializer(GitLogPanelManager.viewType, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: SerializedGitLogState) {
        await gitLogManager.deserialize(panel, state);
      },
    }),
    vscode.window.registerWebviewPanelSerializer(SettingsPanelManager.viewType, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: SerializedSettingsState) {
        settingsManager.deserialize(panel, state);
      },
    }),

    vscode.commands.registerCommand('gitslate.openGuide', (topic?: string) => openGuide(context.extensionUri, topic)),

    vscode.commands.registerCommand('gitslate.openSettings', () => {
      settingsManager.open();
    }),

    vscode.commands.registerCommand('gitslate.refresh', async () => {
      await store.refreshAll();
    }),

    vscode.commands.registerCommand(
      'gitslate.openCombinedDiff',
      async (arg?: { repoRoot?: string; focusPath?: string; stagedOnly?: boolean }) => {
        const repoRoot = arg?.repoRoot ?? getFallbackRepoRoot(store, commitView);
        if (!repoRoot) {
          void vscode.window.showInformationMessage(tr('GitSlate: 当前工作区未检测到 Git 仓库'));
          return;
        }
        await diffManager.openWorkingDiff(repoRoot, {
          focusPath: arg?.focusPath,
          stagedOnly: arg?.stagedOnly,
        });
      },
    ),

    vscode.commands.registerCommand(
      'gitslate.openCommitDiff',
      async (arg?: { repoRoot?: string; hash?: string; focusPath?: string }) => {
        const repoRoot = arg?.repoRoot ?? getFallbackRepoRoot(store, commitView);
        if (!repoRoot) {
          return;
        }
        let hash = arg?.hash;
        if (!hash) {
          hash = await vscode.window.showInputBox({
            prompt: tr('输入要查看差异的提交号 (Commit Hash / Ref)'),
            placeHolder: tr('例如 HEAD 或 a1b2c3d'),
          });
        }
        if (hash?.trim()) {
          await diffManager.openCommitDiff(repoRoot, hash.trim(), arg?.focusPath);
        }
      },
    ),

    vscode.commands.registerCommand(
      'gitslate.openGitLog',
      async (arg?: {
        repoRoot?: string;
        hash?: string;
        pathFilter?: string;
        branchFilter?: string;
      }) => {
        const repoRoot = arg?.repoRoot ?? getFallbackRepoRoot(store, commitView);
        await gitLogManager.open({
          repoRoot,
          hash: arg?.hash,
          pathFilter: arg?.pathFilter,
          branchFilter: arg?.branchFilter,
        });
      },
    ),

    vscode.commands.registerCommand('gitslate.switchWorktree', async () => {
      const repoId = commitView.getActiveRepoId();
      if (!repoId) {
        void vscode.window.showInformationMessage(tr('GitSlate: 当前工作区未检测到 Git 仓库'));
        return;
      }
      await showWorktreeQuickPick(store, repoId);
    }),

    ...([
      ['gitslate.cleanupBranches', showBranchCleanup],
      ['gitslate.importPatch', importPatch],
      ['gitslate.manageSubmodules', manageSubmodules],
      ['gitslate.recoverHistory', showBackups],
    ] as const).map(([command, run]) => vscode.commands.registerCommand(command, async (fromLog?: string) => {
      const logId = command === 'gitslate.recoverHistory' ? fromLog ?? gitLogManager.getFocusedRepoId() : null;
      const id = logId ?? commitView.getActiveRepoId();
      const repo = id ? store.getRepo(id) : undefined;
      if (!repo) return vscode.window.showInformationMessage(tr('GitSlate: 当前工作区未检测到 Git 仓库'));
      try {
        await run(repo.root);
      } catch (error) {
        void vscode.window.showErrorMessage(`GitSlate: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await store.refreshRepo(repo.id);
      }
    })),

    vscode.commands.registerCommand('gitslate.switchBranch', async () => {
      const repoId = commitView.getActiveRepoId();
      if (!repoId) {
        void vscode.window.showInformationMessage(tr('GitSlate: 当前工作区未检测到 Git 仓库'));
        return;
      }
      await showBranchQuickPick(store, repoId);
    }),

    vscode.commands.registerCommand('gitslate.openFileHistory', async (uri?: vscode.Uri) => {
      const targetPath = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      if (!targetPath) {
        void vscode.window.showInformationMessage(tr('GitSlate: 请先打开或选择一个文件'));
        return;
      }
      const repo = store.findRepoForPath(targetPath);
      if (!repo) {
        void vscode.window.showInformationMessage(tr('GitSlate: 该文件不在 Git 仓库内'));
        return;
      }
      let relPath = relativePosixPathInside(repo.root, targetPath);
      if (!relPath) {
        const real = tryNativeRealpath(targetPath);
        relPath = real ? relativePosixPathInside(repo.root, real) : null;
      }
      if (!relPath) {
        void vscode.window.showInformationMessage(tr('GitSlate: 该文件不在 Git 仓库内'));
        return;
      }
      await gitLogManager.open({ repoRoot: repo.root, pathFilter: relPath });
    }),

    vscode.commands.registerCommand('gitslate.createStash', async () => {
      const repoRoot = getFallbackRepoRoot(store, commitView);
      if (!repoRoot) return;
      const msg = await vscode.window.showInputBox({
        prompt: tr('输入贮藏说明（可选）'),
        placeHolder: tr('例如 WIP: 临时保存更改'),
      });
      if (msg === undefined) return;
      try {
        await stashPush(repoRoot, { message: msg, includeUntracked: true });
        const repo = store.findRepoForPath(repoRoot);
        if (repo) await store.refreshRepo(repo.id);
        void vscode.window.showInformationMessage(tr('GitSlate: 已贮藏当前工作区更改'));
      } catch (err) {
        void vscode.window.showErrorMessage(
          `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand('gitslate.undoLastCommit', async () => {
      const repoRoot = getFallbackRepoRoot(store, commitView);
      if (!repoRoot) return;
      try {
        await undoLastCommit(repoRoot);
        const repo = store.findRepoForPath(repoRoot);
        if (repo) {
          await store.refreshRepo(repo.id);
        }
        void vscode.window.showInformationMessage(tr('GitSlate: 已撤销上次提交，改动保留在工作区'));
      } catch (err) {
        void vscode.window.showErrorMessage(
          `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand('gitslate.copyCommitHash', async (hash?: string) => {
      if (hash) {
        await vscode.env.clipboard.writeText(hash);
        void vscode.window.showInformationMessage(tr('已复制提交号 {0}', hash.slice(0, 7)));
      }
    }),

    vscode.commands.registerCommand('gitslate.toggleInlineBlame', () => {
      inlineBlame.toggle();
    }),

    vscode.commands.registerCommand('gitslate.inspectCurrentFile', async () => {
      await commitView.revealInspectTab();
    }),
  );

  // Commands can open a panel as soon as the roots are known.
  await store.discover();
  void store.refreshAll();
}

function getFallbackRepoRoot(store: RepoStore, commitView: CommitViewProvider): string | undefined {
  const activeEditorPath = vscode.window.activeTextEditor?.document.uri.fsPath;
  if (activeEditorPath) {
    const byEditor = store.findRepoForPath(activeEditorPath);
    if (byEditor) {
      return byEditor.root;
    }
  }
  const activeId = commitView.getActiveRepoId();
  return activeId ? store.getRepo(activeId)?.root : undefined;
}

export function deactivate(): void {
  // Handled by context.subscriptions
}
