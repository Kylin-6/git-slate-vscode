import * as vscode from 'vscode';
import type { CommitMode } from './shared/protocol.js';
import { relativePosixPathInside, tryNativeRealpath } from './git/pathUtils.js';
import { RepoStore } from './state/store.js';
import { ChangelistStateManager } from './state/changelist.js';
import { ActivityBadgeController } from './features/activityBadge.js';
import { InlineBlameController } from './features/inlineBlame.js';
import { showBranchQuickPick, showWorktreeQuickPick } from './features/worktreePicker.js';
import { CombinedDiffManager } from './views/combinedDiffManager.js';
import { CommitViewProvider } from './views/commitViewProvider.js';
import { GitLogPanelManager, type SerializedGitLogState } from './views/gitLogPanelManager.js';
import { stashPush, undoLastCommit } from './git/operations.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const defaultCommitMode = vscode.workspace
    .getConfiguration('gitslate')
    .get<CommitMode>('commitMode', 'changelist');

  const store = new RepoStore();
  const changelist = new ChangelistStateManager(context.workspaceState, defaultCommitMode);
  const diffManager = new CombinedDiffManager(context.extensionUri, store);
  const gitLogManager = new GitLogPanelManager(context.extensionUri, store, diffManager);
  const inlineBlame = new InlineBlameController(store);
  const commitView = new CommitViewProvider(context.extensionUri, store, changelist, diffManager);
  const activityBadge = new ActivityBadgeController(store, commitView);

  const statusWorktreeBtn = vscode.window.createStatusBarItem(
    'gitslate.status.worktree',
    vscode.StatusBarAlignment.Left,
    -50.01,
  );
  statusWorktreeBtn.name = 'GitSlate: 工作树';
  statusWorktreeBtn.command = 'gitslate.switchWorktree';

  const statusDiffBtn = vscode.window.createStatusBarItem(
    'gitslate.status.diff',
    vscode.StatusBarAlignment.Left,
    -50.02,
  );
  statusDiffBtn.name = 'GitSlate: 合并差异';
  statusDiffBtn.text = '$(diff-multiple) 合并差异';
  statusDiffBtn.tooltip = 'GitSlate: 打开合并差异 (Combined Diff)';
  statusDiffBtn.command = 'gitslate.openCombinedDiff';

  const statusLogBtn = vscode.window.createStatusBarItem(
    'gitslate.status.log',
    vscode.StatusBarAlignment.Left,
    -50.03,
  );
  statusLogBtn.name = 'GitSlate: Git 日志';
  statusLogBtn.text = '$(git-commit) Git 日志';
  statusLogBtn.tooltip = 'GitSlate: 打开独立窗口 Git 日志';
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
    const currentWt = snapshot.worktrees.find((w) => w.isCurrent);
    statusWorktreeBtn.text = `$(folder-library) ${currentWt?.name ?? '主工作树'} $(chevron-down)`;
    statusWorktreeBtn.tooltip = `GitSlate · 切换或管理工作树 (${snapshot.worktrees.length} 个)`;
    statusWorktreeBtn.show();

    const changeTotal = snapshot.changes.length + snapshot.untracked.length;
    statusDiffBtn.text =
      changeTotal > 0 ? `$(diff-multiple) ${changeTotal} 个改动` : '$(diff-multiple) 合并差异';
    statusDiffBtn.show();

    statusLogBtn.show();
  };

  context.subscriptions.push(
    store,
    diffManager,
    gitLogManager,
    inlineBlame,
    commitView,
    activityBadge,
    statusWorktreeBtn,
    statusDiffBtn,
    statusLogBtn,
    store.onDidUpdateSnapshot(updateStatusBar),
    store.onDidChangeRepos(updateStatusBar),
    commitView.onDidChangeActiveRepo(updateStatusBar),
    vscode.window.registerWebviewViewProvider(CommitViewProvider.viewId, commitView, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewPanelSerializer(GitLogPanelManager.viewType, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: SerializedGitLogState) {
        await gitLogManager.deserialize(panel, state);
      },
    }),

    vscode.commands.registerCommand('gitslate.refresh', async () => {
      await store.refreshAll();
    }),

    vscode.commands.registerCommand(
      'gitslate.openCombinedDiff',
      async (arg?: { repoRoot?: string; focusPath?: string; stagedOnly?: boolean }) => {
        const repoRoot = arg?.repoRoot ?? getFallbackRepoRoot(store, commitView);
        if (!repoRoot) {
          void vscode.window.showInformationMessage('GitSlate: 当前工作区未检测到 Git 仓库');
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
      async (arg?: { repoRoot?: string; hash?: string }) => {
        const repoRoot = arg?.repoRoot ?? getFallbackRepoRoot(store, commitView);
        if (!repoRoot) {
          return;
        }
        let hash = arg?.hash;
        if (!hash) {
          hash = await vscode.window.showInputBox({
            prompt: '输入要查看差异的提交号 (Commit Hash / Ref)',
            placeHolder: '例如 HEAD 或 a1b2c3d',
          });
        }
        if (hash?.trim()) {
          await diffManager.openCommitDiff(repoRoot, hash.trim());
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
        void vscode.window.showInformationMessage('GitSlate: 当前工作区未检测到 Git 仓库');
        return;
      }
      await showWorktreeQuickPick(store, repoId);
    }),

    vscode.commands.registerCommand('gitslate.switchBranch', async () => {
      const repoId = commitView.getActiveRepoId();
      if (!repoId) {
        void vscode.window.showInformationMessage('GitSlate: 当前工作区未检测到 Git 仓库');
        return;
      }
      await showBranchQuickPick(store, repoId);
    }),

    vscode.commands.registerCommand('gitslate.openFileHistory', async (uri?: vscode.Uri) => {
      const targetPath = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      if (!targetPath) {
        void vscode.window.showInformationMessage('GitSlate: 请先打开或选择一个文件');
        return;
      }
      const repo = store.findRepoForPath(targetPath);
      if (!repo) {
        void vscode.window.showInformationMessage('GitSlate: 该文件不在 Git 仓库内');
        return;
      }
      let relPath = relativePosixPathInside(repo.root, targetPath);
      if (!relPath) {
        const real = tryNativeRealpath(targetPath);
        relPath = real ? relativePosixPathInside(repo.root, real) : null;
      }
      if (!relPath) {
        void vscode.window.showInformationMessage('GitSlate: 该文件不在 Git 仓库内');
        return;
      }
      await gitLogManager.open({ repoRoot: repo.root, pathFilter: relPath });
    }),

    vscode.commands.registerCommand('gitslate.createStash', async () => {
      const repoRoot = getFallbackRepoRoot(store, commitView);
      if (!repoRoot) return;
      const msg = await vscode.window.showInputBox({
        prompt: '输入贮藏说明（可选）',
        placeHolder: '例如 WIP: 临时保存更改',
      });
      if (msg === undefined) return;
      try {
        await stashPush(repoRoot, { message: msg, includeUntracked: true });
        const repo = store.findRepoForPath(repoRoot);
        if (repo) await store.refreshRepo(repo.id);
        void vscode.window.showInformationMessage('GitSlate: 已贮藏当前工作区更改');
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
        void vscode.window.showInformationMessage('GitSlate: 已撤销上次提交，改动保留在工作区');
      } catch (err) {
        void vscode.window.showErrorMessage(
          `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }),

    vscode.commands.registerCommand('gitslate.copyCommitHash', async (hash?: string) => {
      if (hash) {
        await vscode.env.clipboard.writeText(hash);
        void vscode.window.showInformationMessage(`已复制提交号 ${hash.slice(0, 7)}`);
      }
    }),

    vscode.commands.registerCommand('gitslate.toggleInlineBlame', () => {
      inlineBlame.toggle();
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
