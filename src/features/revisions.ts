import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';
import * as path from 'node:path';
import { getFileHistoryPage } from '../git/inspect.js';
import { parseWorktreeListPorcelain } from '../git/worktree.js';
import { runGit } from '../git/runner.js';
import { pathsEqual } from '../git/pathUtils.js';
import type { FileHistoryItem } from '../shared/protocol.js';
import { buildSnapshotUri } from './fileSnapshotProvider.js';

export interface EditorFile {
  editor: vscode.TextEditor;
  root: string;
  rel: string;
}

export async function compareFile({ editor, root, rel }: EditorFile): Promise<void> {
  const [refs, trees] = await Promise.all([
    runGit(['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'], { cwd: root }),
    runGit(['worktree', 'list', '--porcelain'], { cwd: root }),
  ]);
  const choices: Array<vscode.QuickPickItem & { ref?: string; tree?: string }> = [
    { label: tr('输入提交号或版本…') },
  ];
  for (const ref of refs.stdout.trim().split('\n')) {
    if (!ref || ref.endsWith('/HEAD')) continue;
    const description = ref.startsWith('refs/tags/') ? tr('标签') : ref.startsWith('refs/remotes/') ? tr('远程分支') : tr('本地分支');
    choices.push({ label: ref.split('/').slice(2).join('/'), description, ref });
  }
  for (const wt of parseWorktreeListPorcelain(trees.stdout)) {
    if (!wt.bare && !pathsEqual(wt.path, root)) {
      choices.push({ label: wt.branch ?? wt.head.slice(0, 7), description: tr('工作树 · ') + wt.path, tree: wt.path });
    }
  }
  const picked = await vscode.window.showQuickPick(choices, { placeHolder: tr('比较 {0} 与…', rel), matchOnDescription: true });
  if (!picked) return;
  let left: vscode.Uri;
  let label = picked.label;
  if (picked.tree) {
    left = vscode.Uri.file(path.join(picked.tree, rel));
    await vscode.workspace.fs.stat(left);
  } else {
    const ref = picked.ref ?? (await vscode.window.showInputBox({ prompt: tr('提交号、分支或标签') }))?.trim();
    if (!ref) return;
    const hash = (await runGit(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], { cwd: root })).stdout.trim();
    await runGit(['cat-file', '-e', `${hash}:${rel}`], { cwd: root });
    left = buildSnapshotUri(root, hash, rel);
    if (!picked.ref) label = ref;
  }
  await vscode.commands.executeCommand('vscode.diff', left, editor.document.uri, tr('{0} · {1} ↔ 工作区', path.basename(rel), label));
}

interface Session {
  file: EditorFile;
  items: FileHistoryItem[];
  more: boolean;
  index: number;
  tab?: vscode.Tab;
  selection: vscode.Selection;
  anchor?: { hash: string; path: string };
}

export class RevisionNavigator implements vscode.Disposable {
  private session?: Session;
  private busy = false;
  private readonly tabs = vscode.window.tabGroups.onDidChangeTabs(() => {
    const current = this.session?.tab;
    if (!current) return;
    if (!current.group.tabs.includes(current)) this.session = undefined;
    void vscode.commands.executeCommand('setContext', 'gitslate.navigating', this.active());
  });

  private active(): boolean {
    return !!this.session?.tab && vscode.window.tabGroups.activeTabGroup.activeTab === this.session.tab;
  }

  async navigate(
    action: 'previous' | 'next' | 'pick' | 'exit',
    current: () => EditorFile,
    anchor?: Session['anchor'],
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const source = this.active() ? this.session : undefined;
      if (!source && (action === 'exit' || action === 'next')) return;
      const origin = source?.file ?? current();
      const session: Session = source ?? {
        file: origin, items: [], more: true, index: -1, selection: origin.editor.selection, anchor,
      };
      const { file, items } = session;
      const { root, rel, editor } = file;
      if (action === 'exit' || (action === 'next' && session.index <= 0)) {
        if (session.tab) {
          await vscode.window.tabGroups.close(session.tab);
          await vscode.window.showTextDocument(editor.document.uri, { selection: session.selection });
        }
        return;
      }

      const load = async () => {
        const page = await getFileHistoryPage(root, session.anchor?.path ?? rel, {
          limit: 80, skip: items.length, revision: session.anchor?.hash,
        });
        items.push(...page.items);
        session.more = page.hasMore;
      };
      let index = session.index + (action === 'next' ? -1 : 1);
      if (action === 'pick') {
        if (!items.length) await load();
        while (true) {
          const choices = items.map((item, i) => ({
            label: item.shortHash + '  ' + item.subject, description: item.author + ' · ' + item.relativeTime, index: i,
          }));
          if (session.more) choices.push({ label: tr('加载更多…'), description: '', index: -1 });
          const choice = await vscode.window.showQuickPick(choices, { placeHolder: rel, matchOnDescription: true });
          if (!choice) return;
          if (choice.index >= 0) {
            index = choice.index;
            break;
          }
          await load();
        }
      }
      if (index + 1 >= items.length && session.more) await load();
      const item = items[index];
      const previous = items[index + 1];
      if (!item) {
        void vscode.window.showInformationMessage(tr('GitSlate: 没有更早的文件版本'));
        return;
      }
      if (item.isBinary || previous?.isBinary) throw new Error(tr('二进制文件不支持文本版本导航'));
      const right = buildSnapshotUri(root, item.hash, item.pathAtCommit);
      const title = `${path.basename(rel)} · ${index + 1}/${items.length}${session.more ? '+' : ''} · ${item.shortHash}`;
      const selection = vscode.window.activeTextEditor?.selection;
      const oldTab = session.tab;
      const options = { preview: true, selection };
      if (previous && item.status !== 'A') {
        const left = buildSnapshotUri(root, previous.hash, previous.pathAtCommit);
        await vscode.commands.executeCommand('vscode.diff', left, right, title, options);
      } else {
        await vscode.window.showTextDocument(right, options);
      }
      session.index = index;
      session.tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      this.session = session;
      if (oldTab && oldTab !== session.tab && oldTab.isPreview && oldTab.group.tabs.includes(oldTab)) {
        await vscode.window.tabGroups.close(oldTab, true);
      }
      await vscode.commands.executeCommand('setContext', 'gitslate.navigating', true);
    } finally {
      this.busy = false;
    }
  }

  dispose(): void {
    this.tabs.dispose();
  }
}
