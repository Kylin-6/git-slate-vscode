import { tr } from '../../../src/shared/i18n';
import { References } from '../common/References';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type {
  CommitChangedFile,
  CommitDetail,
  FileChange,
  GitLogCommitRow,
  GitLogRefBadge,
  RangeCompareDetail,
} from '../../../src/shared/protocol';
import { FileIcon } from '../common/fileIcons';

function avatarInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed[0].toUpperCase() : '?';
}

function avatarHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) % 360;
  }
  return h;
}

/**
 * Winc's 5-block proportional diffstat bar (6px squares, 1px gap).
 */
function DiffStatBlocks({ additions, deletions, isBinary }: { additions: number; deletions: number; isBinary: boolean }) {
  if (isBinary) {
    return <span class="wg-file-dir">BIN</span>;
  }
  const total = additions + deletions;
  const green = total === 0 ? 0 : Math.round((additions / total) * 5);
  const red = total === 0 ? 0 : 5 - green;

  return (
    <div class="wg-stat-with-bars">
      <span class="wg-stat-nums">
        <span class="wg-stat-add">+{additions}</span>
        <span class="wg-stat-del">-{deletions}</span>
      </span>
      <span class="wg-diffstat-bars" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((k) => {
          const cls =
            k < green ? 'add' : k < green + red ? 'del' : 'empty';
          return <span key={k} class={`wg-diffstat-sq ${cls}`} />;
        })}
      </span>
    </div>
  );
}

interface DetailTreeNode {
  name: string;
  fullPath: string;
  children: DetailTreeNode[];
  file?: CommitChangedFile;
}

function buildDetailTree(files: CommitChangedFile[]): DetailTreeNode[] {
  const root: DetailTreeNode = { name: '', fullPath: '', children: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let curr = root;
    let accum = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      if (i === parts.length - 1) {
        curr.children.push({ name: part, fullPath: accum, children: [], file });
      } else {
        let dir = curr.children.find((c) => !c.file && c.name === part);
        if (!dir) {
          dir = { name: part, fullPath: accum, children: [] };
          curr.children.push(dir);
        }
        curr = dir;
      }
    }
  }
  const compact = (nodes: DetailTreeNode[]): DetailTreeNode[] =>
    nodes
      .map((n) => {
        if (n.file) return n;
        n.children = compact(n.children);
        while (!n.file && n.children.length === 1 && !n.children[0].file) {
          const only = n.children[0];
          n = { name: `${n.name}/${only.name}`, fullPath: only.fullPath, children: only.children };
        }
        return n;
      })
      .sort((a, b) => {
        if (Boolean(a.file) !== Boolean(b.file)) return a.file ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  return compact(root.children);
}

export function mergeRefBadges(refs: GitLogRefBadge[]): Array<GitLogRefBadge & { syncedRemote?: string }> {
  const localNames = new Set(refs.filter((r) => r.type === 'local').map((r) => r.name));
  const syncedMap = new Map<string, string>();
  for (const r of refs) {
    if (r.type === 'remote') {
      const slash = r.name.indexOf('/');
      if (slash !== -1) {
        const rem = r.name.slice(0, slash);
        const br = r.name.slice(slash + 1);
        if (localNames.has(br)) {
          syncedMap.set(br, rem);
        }
      }
    }
  }
  const result: Array<GitLogRefBadge & { syncedRemote?: string }> = [];
  for (const r of refs) {
    if (r.type === 'remote') {
      const slash = r.name.indexOf('/');
      if (slash !== -1 && syncedMap.has(r.name.slice(slash + 1))) {
        continue;
      }
      result.push(r);
    } else if (r.type === 'local') {
      result.push({ ...r, syncedRemote: syncedMap.get(r.name) });
    } else {
      result.push(r);
    }
  }
  return result;
}

export function CommitDetailPane({
  mode,
  summary,
  commitDetail,
  rangeDetail,
  uncommittedFiles,
  filesFocused,
  onCopyText,
  onJumpCommit,
  onPickFile,
  onOpenCommitDiff,
  onOpenRangeDiff,
  onOpenWorkingDiff,
}: {
  mode: 'uncommitted' | 'commit' | 'range' | 'empty';
  summary?: GitLogCommitRow;
  commitDetail: CommitDetail | null;
  rangeDetail: RangeCompareDetail | null;
  uncommittedFiles: FileChange[];
  filesFocused: boolean;
  onCopyText: (text: string) => void;
  onJumpCommit: (hash: string) => void;
  onPickFile: (hash: string, path: string) => void;
  onOpenCommitDiff: (hash: string, focusPath?: string) => void;
  onOpenRangeDiff: (fromHash: string, toHash?: string, focusPath?: string) => void;
  onOpenWorkingDiff: (focusPath?: string) => void;
}) {
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [treeView, setTreeView] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setBodyExpanded(false);
  }, [commitDetail?.hash]);

  const filesForList: CommitChangedFile[] = useMemo(() => {
    if (mode === 'commit' && commitDetail) return commitDetail.files;
    if (mode === 'range' && rangeDetail) return rangeDetail.files;
    if (mode === 'uncommitted') {
      return uncommittedFiles.map((f) => ({
        path: f.path,
        origPath: f.origPath,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        isBinary: f.isBinary,
      }));
    }
    return [];
  }, [mode, commitDetail, rangeDetail, uncommittedFiles]);

  const fileTree = useMemo(() => buildDetailTree(filesForList), [filesForList]);

  const openFileDiff = (filePath: string) => {
    if (mode === 'commit' && commitDetail) {
      onOpenCommitDiff(commitDetail.hash, filePath);
    } else if (mode === 'range' && rangeDetail) {
      onOpenRangeDiff(rangeDetail.fromHash, rangeDetail.toHash, filePath);
    } else if (mode === 'uncommitted') {
      onOpenWorkingDiff(filePath);
    }
  };

  const renderFileItem = (file: CommitChangedFile, indentPx = 12, compact = false) => {
    const idx = file.path.lastIndexOf('/');
    const name = idx === -1 ? file.path : file.path.slice(idx + 1);
    const dir = idx === -1 ? '' : file.path.slice(0, idx);
    return (
      <div
        key={file.path}
        class="wg-detail-file-row"
        style={{ paddingLeft: `${indentPx}px` }}
        title={tr('{0}{1}\n单击打开差异', file.origPath ? `${file.origPath} → ` : '', file.path)}
        onClick={() => openFileDiff(file.path)}
      >
        <FileIcon path={file.path} />
        <div class="wg-file-main">
          <span class="wg-file-name">{name}</span>
          {!compact && dir && <span class="wg-file-dir">{dir}</span>}
        </div>
        {mode === 'commit' && commitDetail && commitDetail.parents.length < 2 && (
          <button class="wg-icon-btn wg-pick-file" title={tr('拣选此文件的改动并暂存…')}
            onClick={(e) => { e.stopPropagation(); onPickFile(commitDetail.hash, file.path); }}>
            <i class="codicon codicon-git-pull-request-go-to-changes" />
          </button>
        )}
        <DiffStatBlocks
          additions={file.additions}
          deletions={file.deletions}
          isBinary={file.isBinary}
        />
      </div>
    );
  };

  const renderTree = (nodes: DetailTreeNode[], depth: number) =>
    nodes.map((node) => {
      if (node.file) {
        return renderFileItem(node.file, 14 + depth * 12, true);
      }
      const isClosed = Boolean(collapsedDirs[node.fullPath]);
      return (
        <div key={node.fullPath}>
          <div
            class="wg-ref-dir"
            style={{ paddingLeft: `${10 + depth * 12}px` }}
            onClick={() => setCollapsedDirs((p) => ({ ...p, [node.fullPath]: !p[node.fullPath] }))}
          >
            <i class={`codicon ${isClosed ? 'codicon-chevron-right' : 'codicon-chevron-down'}`} />
            <i class="codicon codicon-folder" />
            <span>{node.name}</span>
          </div>
          {!isClosed && renderTree(node.children, depth + 1)}
        </div>
      );
    });

  const footer = (
    <div class="wg-detail-footer">
      <kbd>Tab</kbd>{tr('文件列表')}<span class="wg-footer-dot">·</span>
      <kbd>{tr('双击')}</kbd>{tr('差异')}
      <span class="wg-footer-dot">·</span> <kbd>Ctrl</kbd>{tr('单击多选')}
    </div>
  );

  if (mode === 'empty') {
    return (
      <div class="wg-log-right">
        <div class="wg-empty">{tr('选择一个提交查看详情与改动文件')}</div>
        {footer}
      </div>
    );
  }

  if (mode === 'uncommitted') {
    const addSum = uncommittedFiles.reduce((s, f) => s + f.additions, 0);
    const delSum = uncommittedFiles.reduce((s, f) => s + f.deletions, 0);
    return (
      <div class="wg-log-right">
        <div class="wg-detail-header">
          <span class="wg-detail-label">{tr('未提交的更改')}</span>
          <div class="wg-detail-header-actions">
            <button class="wg-mini-btn" onClick={() => onOpenWorkingDiff()}>
              {tr('打开合并差异')}
            </button>
          </div>
        </div>
        <div class="wg-detail-scroll">
          <div class="wg-detail-files-bar">
            <span>
              {tr('更改了 {0} 个文件', filesForList.length)}{' '}
              <span class="wg-stat-add">+{addSum}</span>{' '}
              <span class="wg-stat-del">-{delSum}</span>
            </span>
            <button
              class="wg-icon-btn"
              title={treeView ? tr('切换为平铺列表') : tr('切换为目录树')}
              onClick={() => setTreeView((v) => !v)}
            >
              <i class={`codicon ${treeView ? 'codicon-list-tree' : 'codicon-list-flat'}`} />
            </button>
          </div>
          {treeView ? renderTree(fileTree, 0) : filesForList.map((f) => renderFileItem(f))}
        </div>
        {footer}
      </div>
    );
  }

  if (mode === 'range' && rangeDetail) {
    return (
      <div class="wg-log-right">
        <div class="wg-detail-header">
          <span class="wg-detail-label">
            {tr('对比 ')}<span class="wg-detail-hash-accent">{rangeDetail.fromShortHash}</span> ..{' '}
            <span class="wg-detail-hash-accent">{rangeDetail.toShortHash}</span>
          </span>
          <div class="wg-detail-header-actions">
            <button
              class="wg-mini-btn"
              onClick={() => onOpenRangeDiff(rangeDetail.fromHash, rangeDetail.toHash)}
            >
              {tr('打开差异')}
            </button>
          </div>
        </div>
        <div class="wg-detail-scroll">
          <div class="wg-detail-files-bar">
            <span>
              {tr('更改了 {0} 个文件', rangeDetail.files.length)}{' '}
              <span class="wg-stat-add">+{rangeDetail.totalAdditions}</span>{' '}
              <span class="wg-stat-del">-{rangeDetail.totalDeletions}</span>
            </span>
            <button
              class="wg-icon-btn"
              title={treeView ? tr('切换为平铺列表') : tr('切换为目录树')}
              onClick={() => setTreeView((v) => !v)}
            >
              <i class={`codicon ${treeView ? 'codicon-list-tree' : 'codicon-list-flat'}`} />
            </button>
          </div>
          {rangeDetail.files.length === 0 ? (
            <div class="wg-empty">{tr('两个提交之间无文件差异')}</div>
          ) : treeView ? (
            renderTree(fileTree, 0)
          ) : (
            filesForList.map((f) => renderFileItem(f))
          )}
        </div>
        {footer}
      </div>
    );
  }

  const commit = commitDetail ?? summary;
  if (!commit) {
    return (
      <div class="wg-log-right">
        <div class="wg-empty wg-detail-loading">{mode === 'range' ? tr('正在比较提交…') : tr('正在加载提交详情…')}</div>
        {footer}
      </div>
    );
  }

  const body = commitDetail?.body ?? '';
  const bodyLines = body.split(/\r?\n/);
  const collapseThreshold = 6;
  const shouldFold = !bodyExpanded && bodyLines.length > collapseThreshold;
  const shownBody = shouldFold
    ? bodyLines.slice(0, collapseThreshold).join('\n')
    : body;
  const mergedRefs = mergeRefBadges(commit.refs);

  return (
    <div class="wg-log-right">
      <div class="wg-detail-header">
        <div class="wg-detail-hash-group">
          <span class="wg-detail-label">{tr('提交')}</span>
          <button
            class="wg-hash-pill"
            title={tr('点击复制完整提交号 ({0})', commit.hash)}
            onClick={() => onCopyText(commit.hash)}
          >
            <span class="wg-detail-hash-accent">{commit.shortHash}</span>
            <i class="codicon codicon-copy" />
          </button>
        </div>
        <div class="wg-detail-header-actions">
          <button
            class="wg-icon-btn"
            title={tr('查看此次提交的全部合并差异')}
            onClick={() => onOpenCommitDiff(commit.hash)}
          >
            <i class="codicon codicon-diff-multiple" />
          </button>
        </div>
      </div>

      <div class="wg-detail-scroll">
        <div class="wg-detail-info">
          <div class="wg-detail-subject"><References text={commit.subject} /></div>
          {body && (
            <div class="wg-detail-body-wrap">
              <pre class="wg-detail-body"><References text={shownBody} /></pre>
              {bodyLines.length > collapseThreshold && (
                <button class="wg-link-btn" onClick={() => setBodyExpanded((v) => !v)}>
                  {bodyExpanded
                    ? tr('收起正文')
                    : tr('展开其余 {0} 行', bodyLines.length - collapseThreshold)}
                </button>
              )}
            </div>
          )}

          {mergedRefs.length > 0 && (
            <div class="wg-detail-refs">
              {mergedRefs.map((r) => (
                <span
                  key={`${r.type}:${r.name}`}
                  class={`wg-badge wg-badge-${r.isCurrent ? 'current' : r.type}`}
                >
                  {r.type === 'remote' && <i class="codicon codicon-cloud" />}
                  {r.type === 'tag' && <i class="codicon codicon-tag" />}
                  {r.type === 'local' && <i class="codicon codicon-git-branch" />}
                  <span>{r.name}</span>
                  {r.syncedRemote && <span class="wg-badge-remote-sub">{r.syncedRemote}</span>}
                </span>
              ))}
            </div>
          )}

          {/* Winc-style flat metadata block (no boxed card) */}
          <div class="wg-detail-meta-rows">
            <div class="wg-detail-author-line">
              <span
                class="wg-avatar-sm"
                style={{ backgroundColor: `hsl(${avatarHue(commit.author)}, 52%, 44%)` }}
              >
                {avatarInitial(commit.author)}
              </span>
              <span class="wg-detail-author-name-flat">{commit.author}</span>
              {commit.authorMail && (
                <span class="wg-detail-author-mail-flat">{commit.authorMail}</span>
              )}
            </div>

            <div class="wg-detail-time-line">
              <span>{commitDetail?.exactTime ?? commit.relativeTime}</span>
              {commitDetail && !commitDetail.exactTime.endsWith(commit.relativeTime) && (
                <span class="wg-detail-time-rel">{commit.relativeTime}</span>
              )}
            </div>

            {commit.parents.length > 0 && (
              <div class="wg-detail-kv">
                <span class="wg-detail-k">{tr('父提交')}</span>
                <span class="wg-detail-v">
                  {commit.parents.map((p) => (
                    <button
                      key={p}
                      class="wg-parent-link"
                      title={tr('跳转到父提交 {0}', p)}
                      onClick={() => onJumpCommit(p)}
                    >
                      {p.slice(0, 7)}
                    </button>
                  ))}
                </span>
              </div>
            )}

            {commitDetail && commitDetail.containingBranches.length > 0 && (
              <div class="wg-detail-kv">
                <span class="wg-detail-k">{tr('所在分支')}</span>
                <span
                  class="wg-detail-v wg-detail-branches"
                  title={commitDetail.containingBranches.join(', ')}
                >
                  {commitDetail.containingBranches.slice(0, 4).join(', ')}
                  {commitDetail.containingBranches.length > 4
                    ? ` +${commitDetail.containingBranches.length - 4}`
                    : ''}
                </span>
              </div>
            )}
          </div>
        </div>

        {commitDetail ? (
          <div class={`wg-detail-files-section ${filesFocused ? 'focused' : ''}`}>
            <div class="wg-detail-files-bar">
              <span>
                {tr('更改了 {0} 个文件', commitDetail.files.length)}{' '}
                <span class="wg-stat-add">+{commitDetail.totalAdditions}</span>{' '}
                <span class="wg-stat-del">-{commitDetail.totalDeletions}</span>
              </span>
              <button
                class="wg-icon-btn"
                title={treeView ? tr('切换为平铺列表') : tr('切换为目录树')}
                onClick={() => setTreeView((v) => !v)}
              >
                <i class={`codicon ${treeView ? 'codicon-list-tree' : 'codicon-list-flat'}`} />
              </button>
            </div>
            <div class="wg-detail-files-list">
              {treeView ? renderTree(fileTree, 0) : filesForList.map((f) => renderFileItem(f))}
            </div>
          </div>
        ) : (
          <div class="wg-empty wg-detail-loading">{tr('正在加载改动文件…')}</div>
        )}
      </div>

      {footer}
    </div>
  );
}
