import { tr } from '../shared/i18n.js';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import { readSetting } from '../configuration.js';
import type { RepoStore } from '../state/store.js';
import type { BlameCache, BlameLineInfo } from '../git/blame.js';
import type { CommitViewProvider } from '../views/commitViewProvider.js';
import { relativePosixPathInside, tryNativeRealpath } from '../git/pathUtils.js';
import { formatRelativeChineseTime } from '../git/timeFormat.js';
import { findReferences } from '../shared/references.js';
import { readLineDiff } from '../git/lineDiff.js';
import { FileAnnotations, type AnnotationMode } from './annotations.js';
import { GitCodeLens, inspectSymbol } from './codeLens.js';
import { compareFile, RevisionNavigator, type EditorFile } from './revisions.js';
import { shareCode, openReference, getAutoLinks } from './links.js';

function resolveFile(store: RepoStore): EditorFile {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.scheme !== 'file') throw new Error(tr('请打开 Git 仓库内的文件'));
  const file = editor.document.uri.fsPath;
  const root = store.findRepoForPath(file)?.root;
  const rel = root && (relativePosixPathInside(root, file) ?? relativePosixPathInside(root, tryNativeRealpath(file) ?? file));
  if (!root || !rel) throw new Error(tr('当前文件不在 Git 仓库内'));
  return { editor, root, rel };
}

function blameHover(
  repoRoot: string,
  info: BlameLineInfo,
  diff?: Awaited<ReturnType<typeof readLineDiff>>,
): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = { enabledCommands: [
    'gitslate.openCombinedDiff', 'gitslate.openCommitDiff', 'gitslate.inspectCurrentFile',
    'gitslate.openGitLog', 'gitslate.copyCommitHash', 'gitslate.openReference',
    'gitslate.previousRevision', 'gitslate.followLine',
  ] };
  const args = encodeURIComponent(JSON.stringify([{ repoRoot, hash: info.hash, focusPath: diff?.file }]));
  const copy = encodeURIComponent(JSON.stringify([info.hash]));
  md.appendMarkdown('**');
  md.appendText(info.summary);
  md.appendMarkdown('**\n\n');
  if (!info.isUncommitted) {
    md.appendText(info.author);
    md.appendMarkdown(tr(' · {0} · [`{1}`](command:gitslate.copyCommitHash?{2} "复制提交号")\n\n', formatRelativeChineseTime(info.authorTime), info.shortHash, copy));
  }
  if (diff) {
    md.appendCodeblock(diff.snippet.replace(/^([+-])/gm, '$1 '), 'diff');
    if (diff.words) {
      const tokens = [diff.words.oldSegments, diff.words.newSegments]
        .map((segments) => segments.filter((s) => s.changed).map((s) => s.text).join(' … ').trim());
      if (tokens.every(Boolean) && tokens.join('').length <= 48) {
        md.appendText(tokens.join(' → '));
        md.appendMarkdown('\n\n');
      }
    }
    const previous = diff.working ? 'previousRevision' : 'followLine?' + args;
    md.appendMarkdown(tr('[上一版本](command:gitslate.{0}) · ', previous));
  }
  const cmd = info.isUncommitted ? 'openCombinedDiff' : 'openCommitDiff';
  md.appendMarkdown(tr('[完整差异](command:gitslate.{0}?{1}) · [文件透视](command:gitslate.inspectCurrentFile)', cmd, args));
  if (!info.isUncommitted) {
    md.appendMarkdown(tr(' · [提交日志](command:gitslate.openGitLog?{0})', args));
    const refs = findReferences(info.summary, getAutoLinks()).map((m) => m.text);
    for (const ref of new Set(refs)) {
      const link = encodeURIComponent(JSON.stringify([repoRoot, ref]));
      md.appendMarkdown(' · [');
      md.appendText(ref);
      md.appendMarkdown(`](command:gitslate.openReference?${link})`);
    }
  }
  return md;
}

export function registerEditorTools(
  context: vscode.ExtensionContext, store: RepoStore, cache: BlameCache, view: CommitViewProvider,
): void {
  const file = () => resolveFile(store);
  const annotations = new FileAnnotations(store, cache);
  const revisions = new RevisionNavigator();
  const lenses = new GitCodeLens(store, cache);
  let lastHover: { info: BlameLineInfo; line: number; version: number; result: vscode.Hover } | undefined;
  const selector = { scheme: 'file' };
  context.subscriptions.push(
    annotations, revisions, lenses,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('gitslate.autolinks')) lastHover = undefined;
    }),
    vscode.languages.registerCodeLensProvider(selector, lenses),
    vscode.languages.registerHoverProvider(selector, {
      async provideHover(doc, position, token) {
        const editor = vscode.window.activeTextEditor;
        if (!editor || doc !== editor.document || position.line !== editor.selection.active.line) return;
        const cfg = vscode.workspace.getConfiguration('gitslate');
        if (!cfg.get('inlineBlame.enabled')) return;
        const range = doc.lineAt(position.line).range;
        if (cfg.get('inlineBlame.hideOnEmptyLines') && !doc.getText(range).trim()) return;
        const preview = cfg.get<boolean>('inlineBlame.hoverDiff', true);
        if (!preview && position.character !== range.end.character) return;
        const line = position.line + 1;
        const cached = cache.getCachedFile(doc.uri.fsPath)?.get(line);
        if (!cached || (cached.isUncommitted && !cfg.get('inlineBlame.showUncommitted'))) return;
        const version = doc.version;
        if (preview && lastHover?.info === cached && lastHover.line === line && lastHover.version === version) {
          return lastHover.result;
        }
        const { root, rel } = file();
        if (!preview) return new vscode.Hover(blameHover(root, cached), new vscode.Range(range.end, range.end));

        const ctrl = new AbortController();
        const cancel = token.onCancellationRequested(() => ctrl.abort());
        try {
          const pause = readSetting('inlineBlame.hoverDelay', cfg);
          if (pause) await delay(pause, undefined, { signal: ctrl.signal }).catch(() => undefined);
          if (token.isCancellationRequested || doc.version !== version ||
              editor !== vscode.window.activeTextEditor || editor.selection.active.line !== position.line) return;
          const diff = await readLineDiff(root, rel, line, ctrl.signal, doc.isDirty ? doc.getText() : undefined)
            .catch(() => undefined);
          if (token.isCancellationRequested || doc.version !== version ||
              editor.selection.active.line !== position.line || cache.getCachedFile(doc.uri.fsPath)?.get(line) !== cached) return;
          // Use one stable range for the entire line, including its trailing annotation.
          const result = new vscode.Hover(blameHover(root, cached, diff?.hash === cached.hash ? diff : undefined), range);
          lastHover = { info: cached, line, version, result };
          return result;
        } finally {
          cancel.dispose();
        }
      },
    }),
    vscode.commands.registerCommand('gitslate.followLine', (arg: { hash: string; focusPath: string }) => {
      if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(arg.hash)) {
        return revisions.navigate('previous', file, { hash: arg.hash, path: arg.focusPath });
      }
    }),
    vscode.commands.registerCommand('gitslate.openReference', (root: string, text: string) => {
      if (store.getRepos().some((r) => r.root === root)) return openReference(root, text);
    }),
    vscode.commands.registerCommand('gitslate.inspectSymbol', (uri: vscode.Uri, range: vscode.Range, name: string) => {
      if (vscode.window.activeTextEditor?.document.uri.toString() === uri.toString()) {
        return inspectSymbol(file(), range, name, cache, view);
      }
    }),
  );

  function command(id: string, handler: () => void | Promise<void>) {
    context.subscriptions.push(vscode.commands.registerCommand('gitslate.' + id, async () => {
      try {
        await handler();
      } catch (err) {
        void vscode.window.showErrorMessage(`GitSlate: ${err instanceof Error ? err.message : String(err)}`);
      }
    }));
  }
  command('toggleFileBlame', () => annotations.toggle(file(), 'blame'));
  command('clearAnnotations', () => annotations.clear());
  command('heatmap', async () => {
    const preferred = readSetting('editor.heatmapMode');
    const modes = [
      { label: tr('修改时间'), description: tr('红色最新，依次为橙、黄、蓝、紫、灰'), mode: 'age' },
      { label: tr('作者分布'), mode: 'author' },
      { label: tr('提交分布'), mode: 'commit' },
    ];
    modes.sort((a, b) => Number(b.mode === preferred) - Number(a.mode === preferred));
    const pick = await vscode.window.showQuickPick(modes, { placeHolder: tr('选择代码热力图 · Esc 退出标注') });
    if (pick) annotations.toggle(file(), pick.mode as AnnotationMode);
  });
  command('previousRevision', () => revisions.navigate('previous', file));
  command('nextRevision', () => revisions.navigate('next', file));
  command('pickRevision', () => revisions.navigate('pick', file));
  command('exitRevision', () => revisions.navigate('exit', file));
  command('compareFile', () => compareFile(file()));
  for (const mode of ['permanent', 'branch', 'markdown', 'open'] as const) {
    command('share.' + mode, () => {
      const { editor, root, rel } = file();
      return shareCode(editor, root, rel, mode);
    });
  }
}
