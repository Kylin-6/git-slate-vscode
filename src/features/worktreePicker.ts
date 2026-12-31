import { tr } from '../shared/i18n.js';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSetting } from '../configuration.js';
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
  get tooltip() { return tr('在新窗口中打开此工作树'); },
};

const BTN_REMOVE: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('trash'),
  get tooltip() { return tr('移除此工作树'); },
};

export function getConfiguredCopyIgnoredFiles(): string[] {
  return readSetting('worktree.copyIgnoredFiles');
}

export async function promptCreateWorktree(store: RepoStore, repoId: string): Promise<void> {
  const repo = store.getRepo(repoId);
  if (!repo) return;

  const branchName = await vscode.window.showInputBox({
    prompt: tr('输入新工作树的分支名'),
    placeHolder: tr('例如 feat/my-feature'),
  });
  if (!branchName?.trim()) return;

  const cleanBranch = branchName.trim();
  const defaultTarget = path.resolve(
    repo.root,
    '..',
    `${repo.name}-${cleanBranch.replace(/[^\w.-]+/g, '-')}`,
  );
  const targetPath = await vscode.window.showInputBox({
    prompt: tr('工作树目录路径'),
    value: defaultTarget,
  });
  if (!targetPath?.trim()) return;

  const copyList = getConfiguredCopyIgnoredFiles();
  try {
    const { copiedFiles } = await addWorktree(repo.root, targetPath.trim(), cleanBranch, true, copyList);
    await store.refreshRepo(repoId);

    const copiedNote = copiedFiles.length > 0 ? tr('（已自动复制 {0}）', copiedFiles.join(', ')) : '';
    const choice = await vscode.window.showInformationMessage(
      tr('已创建工作树 {0}{1}', path.basename(targetPath.trim()), copiedNote),
      tr('新窗口打开'),
      tr('当前窗口切换'),
    );
    if (choice === tr('新窗口打开') || choice === tr('当前窗口切换')) {
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(targetPath.trim()),
        { forceNewWindow: choice === tr('新窗口打开') },
      );
    }
  } catch (err) {
    void vscode.window.showErrorMessage(
      tr('GitSlate: 创建工作树失败 - {0}', err instanceof Error ? err.message : String(err)),
    );
  }
}

export async function showWorktreeQuickPick(store: RepoStore, repoId: string): Promise<void> {
  const repo = store.getRepo(repoId);
  const snapshot = store.getSnapshot(repoId) ?? (await store.refreshRepo(repoId));
  if (!repo || !snapshot) {
    void vscode.window.showInformationMessage(tr('GitSlate: 当前工作区未检测到 Git 仓库'));
    return;
  }

  const qp = vscode.window.createQuickPick<WorktreeQuickPickItem>();
  qp.title = tr('GitSlate · 工作树 ({0})', snapshot.repoName);
  qp.placeholder = tr('搜索并切换工作树，或新建/清理工作树');
  qp.matchOnDescription = true;
  qp.matchOnDetail = true;

  const wtItems: WorktreeQuickPickItem[] = snapshot.worktrees.map((wt) => {
    const tags: string[] = [];
    if (wt.isCurrent) tags.push(tr('当前'));
    if (wt.isMerged) tags.push(tr('已合并'));
    if (wt.changeCount > 0) tags.push(tr('{0} 个改动', wt.changeCount));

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
      label: tr('$(add) 新建工作树...'),
      description: tr('自动复制配置的忽略文件（如 .clangd）'),
      alwaysShow: true,
    },
    {
      kindType: 'prune',
      label: tr('$(trash) 清理失效工作树 (git worktree prune)'),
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
        tr('确定要移除工作树 {0} 吗？', item.worktreePath),
        { modal: true },
        tr('移除'),
        tr('强制移除'),
      );
      if (!confirm) return;
      try {
        await removeWorktree(repo.root, item.worktreePath, confirm === tr('强制移除'));
        await store.refreshRepo(repoId);
        void vscode.window.showInformationMessage(tr('GitSlate: 工作树已移除'));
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
        void vscode.window.showInformationMessage(tr('GitSlate: 已清理失效工作树'));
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
      label: tr('$(add) 新建分支...'),
      description: tr('从当前 HEAD 创建并切换'),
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
        description: [b.isCurrent ? tr('当前分支') : tr('本地'), counts].filter(Boolean).join(' · '),
        refName: b.name,
        isCurrent: b.isCurrent,
      };
    }),
    ...refs.remoteBranches.map((b): BranchQuickPickItem => ({
      kindType: 'branch',
      label: `$(cloud) ${b.name}`,
      description: tr('远程分支'),
      refName: b.name,
    })),
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: tr('GitSlate · 切换分支 ({0})', repo.name),
    placeHolder: tr('搜索本地或远程分支'),
    matchOnDescription: true,
  });
  if (!picked) return;

  try {
    if (picked.kindType === 'create') {
      const name = await vscode.window.showInputBox({
        prompt: tr('输入新分支名称'),
        placeHolder: tr('例如 feat/new-feature'),
      });
      if (!name?.trim()) return;
      await createBranchAt(repo.root, name.trim(), 'HEAD', true);
      await store.refreshRepo(repoId);
      void vscode.window.showInformationMessage(tr('GitSlate: 已创建并切换到分支 {0}', name.trim()));
      return;
    }

    if (picked.refName && !picked.isCurrent) {
      await checkoutRef(repo.root, picked.refName);
      await store.refreshRepo(repoId);
      void vscode.window.showInformationMessage(tr('GitSlate: 已切换到 {0}', picked.refName));
    }
  } catch (err) {
    void vscode.window.showErrorMessage(
      `GitSlate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
