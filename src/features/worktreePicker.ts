import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoStore } from '../state/store.js';
import { addWorktree, pruneWorktrees, removeWorktree } from '../git/worktree.js';
import { listBranches } from '../git/branch.js';
import { checkoutRef, createBranchAt } from '../git/operations.js';

interface WorktreeQuickPickItem extends vscode.QuickPickItem {
  kindType: 'worktree' | 'create' | 'prune';
  worktreePath?: string;
  isCurrent?: boolean;
  isMain?: boolean;
}

const BTN_NEW_WINDOW: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('empty-window'),
  tooltip: '在新窗口中打开此工作树',
};

const BTN_REMOVE: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('trash'),
  tooltip: '移除此工作树',
};

export function getConfiguredCopyIgnoredFiles(): string[] {
  return vscode.workspace
    .getConfiguration('gitslate')
    .get<string[]>('worktree.copyIgnoredFiles', ['.clangd', 'compile_commands.json', '.env']);
}

export async function promptCreateWorktree(store: RepoStore, repoId: string): Promise<void> {
  const repo = store.getRepo(repoId);
  if (!repo) return;

  const branchName = await vscode.window.showInputBox({
    prompt: '输入新工作树的分支名',
    placeHolder: '例如 feat/my-feature',
  });
  if (!branchName?.trim()) return;

  const cleanBranch = branchName.trim();
  const defaultTarget = path.resolve(
    repo.root,
    '..',
    `${repo.name}-${cleanBranch.replace(/[^\w.-]+/g, '-')}`,
  );
  const targetPath = await vscode.window.showInputBox({
    prompt: '工作树目录路径',
    value: defaultTarget,
  });
  if (!targetPath?.trim()) return;

  const copyList = getConfiguredCopyIgnoredFiles();
  try {
    const { copiedFiles } = await addWorktree(repo.root, targetPath.trim(), cleanBranch, true, copyList);
    await store.refreshRepo(repoId);

    const copiedNote = copiedFiles.length > 0 ? `（已自动复制 ${copiedFiles.join(', ')}）` : '';
    const choice = await vscode.window.showInformationMessage(
      `已创建工作树 ${path.basename(targetPath.trim())}${copiedNote}`,
      '新窗口打开',
      '当前窗口切换',
    );
    if (choice === '新窗口打开' || choice === '当前窗口切换') {
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(targetPath.trim()),
        { forceNewWindow: choice === '新窗口打开' },
      );
    }
  } catch (err) {
    void vscode.window.showErrorMessage(
      `GitSlate: 创建工作树失败 - ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export async function showWorktreeQuickPick(store: RepoStore, repoId: string): Promise<void> {
  const repo = store.getRepo(repoId);
  const snapshot = store.getSnapshot(repoId) ?? (await store.refreshRepo(repoId));
  if (!repo || !snapshot) {
    void vscode.window.showInformationMessage('GitSlate: 当前工作区未检测到 Git 仓库');
    return;
  }

  const qp = vscode.window.createQuickPick<WorktreeQuickPickItem>();
  qp.title = `GitSlate · 工作树 (${snapshot.repoName})`;
  qp.placeholder = '搜索并切换工作树，或新建/清理工作树';
  qp.matchOnDescription = true;
  qp.matchOnDetail = true;

  const wtItems: WorktreeQuickPickItem[] = snapshot.worktrees.map((wt) => {
    const tags: string[] = [];
    if (wt.isCurrent) tags.push('当前');
    if (wt.isMerged) tags.push('已合并');
    if (wt.changeCount > 0) tags.push(`${wt.changeCount} 个改动`);

    const buttons: vscode.QuickInputButton[] = [];
    if (!wt.isCurrent) buttons.push(BTN_NEW_WINDOW);
    if (!wt.isMain && !wt.isCurrent) buttons.push(BTN_REMOVE);

    return {
      kindType: 'worktree',
      label: `$(folder-library) ${wt.name}`,
      description: [wt.branch ?? 'DETACHED', ...tags].join(' · '),
      detail: wt.path,
      worktreePath: wt.path,
      isCurrent: wt.isCurrent,
      isMain: wt.isMain,
      buttons,
    };
  });

  qp.items = [
    ...wtItems,
    {
      kindType: 'create',
      label: '$(add) 新建工作树...',
      description: '自动复制配置的忽略文件（如 .clangd）',
      alwaysShow: true,
    },
    {
      kindType: 'prune',
      label: '$(trash) 清理失效工作树 (git worktree prune)',
      alwaysShow: true,
    },
  ];

  qp.onDidTriggerItemButton(async (e) => {
    const item = e.item;
    if (!item.worktreePath) return;
    qp.hide();

    if (e.button === BTN_NEW_WINDOW) {
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(item.worktreePath),
        { forceNewWindow: true },
      );
      return;
    }

    if (e.button === BTN_REMOVE) {
      const confirm = await vscode.window.showWarningMessage(
        `确定要移除工作树 ${item.worktreePath} 吗？`,
        { modal: true },
        '移除',
        '强制移除',
      );
      if (!confirm) return;
      try {
        await removeWorktree(repo.root, item.worktreePath, confirm === '强制移除');
        await store.refreshRepo(repoId);
        void vscode.window.showInformationMessage('GitSlate: 工作树已移除');
      } catch (err) {
        void vscode.window.showErrorMessage(
          `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  });

  qp.onDidAccept(async () => {
    const picked = qp.selectedItems[0];
    qp.hide();
    if (!picked) return;

    if (picked.kindType === 'create') {
      await promptCreateWorktree(store, repoId);
      return;
    }

    if (picked.kindType === 'prune') {
      try {
        await pruneWorktrees(repo.root);
        await store.refreshRepo(repoId);
        void vscode.window.showInformationMessage('GitSlate: 已清理失效工作树');
      } catch (err) {
        void vscode.window.showErrorMessage(
          `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return;
    }

    if (picked.worktreePath && !picked.isCurrent) {
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(picked.worktreePath),
        { forceNewWindow: false },
      );
    }
  });

  qp.onDidHide(() => qp.dispose());
  qp.show();
}

interface BranchQuickPickItem extends vscode.QuickPickItem {
  kindType: 'branch' | 'create';
  refName?: string;
  isCurrent?: boolean;
}

export async function showBranchQuickPick(store: RepoStore, repoId: string): Promise<void> {
  const repo = store.getRepo(repoId);
  if (!repo) return;

  const refs = await listBranches(repo.root);
  const items: BranchQuickPickItem[] = [
    {
      kindType: 'create',
      label: '$(add) 新建分支...',
      description: '从当前 HEAD 创建并切换',
      alwaysShow: true,
    },
    ...refs.localBranches.map((b): BranchQuickPickItem => {
      const counts = [
        b.ahead > 0 ? `↑${b.ahead}` : '',
        b.behind > 0 ? `↓${b.behind}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return {
        kindType: 'branch',
        label: `${b.isCurrent ? '$(check)' : '$(git-branch)'} ${b.name}`,
        description: [b.isCurrent ? '当前分支' : '本地', counts].filter(Boolean).join(' · '),
        refName: b.name,
        isCurrent: b.isCurrent,
      };
    }),
    ...refs.remoteBranches.map((b): BranchQuickPickItem => ({
      kindType: 'branch',
      label: `$(cloud) ${b.name}`,
      description: '远程分支',
      refName: b.name,
    })),
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `GitSlate · 切换分支 (${repo.name})`,
    placeHolder: '搜索本地或远程分支',
    matchOnDescription: true,
  });
  if (!picked) return;

  try {
    if (picked.kindType === 'create') {
      const name = await vscode.window.showInputBox({
        prompt: '输入新分支名称',
        placeHolder: '例如 feat/new-feature',
      });
      if (!name?.trim()) return;
      await createBranchAt(repo.root, name.trim(), 'HEAD', true);
      await store.refreshRepo(repoId);
      void vscode.window.showInformationMessage(`GitSlate: 已创建并切换到分支 ${name.trim()}`);
      return;
    }

    if (picked.refName && !picked.isCurrent) {
      await checkoutRef(repo.root, picked.refName);
      await store.refreshRepo(repoId);
      void vscode.window.showInformationMessage(`GitSlate: 已切换到 ${picked.refName}`);
    }
  } catch (err) {
    void vscode.window.showErrorMessage(
      `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
