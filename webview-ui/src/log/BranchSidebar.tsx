import { tr } from '../../../src/shared/i18n';
import { useMemo, useState } from 'preact/hooks';
import type { GitRefsSummary } from '../../../src/shared/protocol';
import { buildBranchTree, type BranchTreeNode } from '../common/branchTree';

export function BranchSidebar({
  refs,
  activeBranchFilter,
  onSelectBranch,
  onCheckoutBranch,
  onJumpCommit,
  onStashContextMenu,
}: {
  refs: GitRefsSummary;
  activeBranchFilter: string;
  onSelectBranch: (branchRef: string) => void;
  onCheckoutBranch: (branchName: string) => void;
  onJumpCommit: (hash: string) => void;
  onStashContextMenu?: (ref: string, e: MouseEvent) => void;
}) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    remote: true,
    tags: true,
    stashes: true,
  });
  // Default-collapsed folders (only expanded when user clicks or searches)
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  const lower = query.trim().toLowerCase();

  const filteredLocal = useMemo(
    () =>
      lower
        ? refs.localBranches.filter((b) => b.name.toLowerCase().includes(lower))
        : refs.localBranches,
    [refs.localBranches, lower],
  );

  const filteredRemote = useMemo(
    () =>
      lower
        ? refs.remoteBranches.filter((b) => b.name.toLowerCase().includes(lower))
        : refs.remoteBranches,
    [refs.remoteBranches, lower],
  );

  const filteredTags = useMemo(
    () => (lower ? refs.tags.filter((t) => t.name.toLowerCase().includes(lower)) : refs.tags),
    [refs.tags, lower],
  );

  const filteredStashes = useMemo(
    () =>
      lower
        ? refs.stashes.filter(
            (s) => s.ref.toLowerCase().includes(lower) || s.message.toLowerCase().includes(lower),
          )
        : refs.stashes,
    [refs.stashes, lower],
  );

  const localTree = useMemo(() => buildBranchTree(filteredLocal), [filteredLocal]);
  const remoteTree = useMemo(() => buildBranchTree(filteredRemote), [filteredRemote]);

  const toggleSec = (k: string) => setCollapsed((p) => ({ ...p, [k]: !p[k] }));

  const renderTree = (nodes: BranchTreeNode[], prefix: string, depth: number) =>
    nodes.map((node) => {
      if (node.branch) {
        const br = node.branch;
        const active = activeBranchFilter === br.name;
        return (
          <div
            key={`${prefix}:${br.fullName}`}
            class={`wg-ref-row ${active ? 'active' : ''}`}
            style={{ paddingLeft: `${14 + depth * 12}px` }}
            title={tr('{0}{1}\n单击筛选 · 双击切换分支', br.name, br.upstream ? ` → ${br.upstream}` : '')}
            onClick={() => onSelectBranch(active ? '' : br.name)}
            onDblClick={() => {
              if (!br.isRemote && !br.isCurrent) {
                onCheckoutBranch(br.name);
              }
            }}
          >
            <i
              class={`codicon ${
                br.isCurrent
                  ? 'codicon-check wg-ref-check'
                  : br.isRemote
                    ? 'codicon-cloud'
                    : 'codicon-git-branch'
              }`}
            />
            <span class={`wg-ref-name ${br.isCurrent ? 'current' : ''}`}>{node.name}</span>
            <span class="wg-ref-counts">
              {br.ahead > 0 && <span class="wg-ahead">↑{br.ahead}</span>}
              {br.behind > 0 && <span class="wg-behind">↓{br.behind}</span>}
            </span>
          </div>
        );
      }

      const dirKey = `${prefix}:dir:${node.fullPath}`;
      const isOpen = Boolean(lower) || Boolean(expandedDirs[dirKey]);
      return (
        <div key={dirKey}>
          <div
            class="wg-ref-dir"
            style={{ paddingLeft: `${12 + depth * 12}px` }}
            onClick={() => setExpandedDirs((p) => ({ ...p, [dirKey]: !p[dirKey] }))}
          >
            <i class={`codicon ${isOpen ? 'codicon-chevron-down' : 'codicon-chevron-right'}`} />
            <i class="codicon codicon-folder" />
            <span>{node.name}</span>
          </div>
          {isOpen && renderTree(node.children, prefix, depth + 1)}
        </div>
      );
    });

  return (
    <div class="wg-log-left">
      <div class="wg-ref-search-wrap">
        <i class="codicon codicon-search" />
        <input
          type="text"
          class="wg-ref-search"
          placeholder={tr('分支或标签')}
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
        />
        {query && (
          <button class="wg-input-clear" title={tr('清除')} onClick={() => setQuery('')}>
            <i class="codicon codicon-close" />
          </button>
        )}
      </div>

      <div class="wg-ref-scroll">
        {/* Local Branches */}
        <div class="wg-ref-section">
          <div class="wg-ref-sec-header" onClick={() => toggleSec('local')}>
            <i
              class={`codicon ${collapsed.local && !lower ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
            />
            <span class="wg-ref-sec-title">{tr('本地')}</span>
            <span class="wg-ref-sec-count">{filteredLocal.length}</span>
          </div>
          {(!collapsed.local || Boolean(lower)) && renderTree(localTree, 'local', 0)}
        </div>

        {/* Remote Branches */}
        {refs.remoteBranches.length > 0 && (
          <div class="wg-ref-section">
            <div class="wg-ref-sec-header" onClick={() => toggleSec('remote')}>
              <i
                class={`codicon ${collapsed.remote && !lower ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
              />
              <span class="wg-ref-sec-title">{tr('远程')}</span>
              <span class="wg-ref-sec-count">{filteredRemote.length}</span>
            </div>
            {(!collapsed.remote || Boolean(lower)) && renderTree(remoteTree, 'remote', 0)}
          </div>
        )}

        {/* Tags */}
        {refs.tags.length > 0 && (
          <div class="wg-ref-section">
            <div class="wg-ref-sec-header" onClick={() => toggleSec('tags')}>
              <i
                class={`codicon ${collapsed.tags && !lower ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
              />
              <span class="wg-ref-sec-title">{tr('标签')}</span>
              <span class="wg-ref-sec-count">{filteredTags.length}</span>
            </div>
            {(!collapsed.tags || Boolean(lower)) &&
              filteredTags.map((tag) => (
                <div
                  key={tag.name}
                  class="wg-ref-row"
                  style={{ paddingLeft: '16px' }}
                  title={tr('标签 {0} ({1})', tag.name, tag.commitHash.slice(0, 7))}
                  onClick={() => onJumpCommit(tag.commitHash)}
                >
                  <i class="codicon codicon-tag" />
                  <span class="wg-ref-name">{tag.name}</span>
                </div>
              ))}
          </div>
        )}

        {/* Stashes */}
        {refs.stashes.length > 0 && (
          <div class="wg-ref-section">
            <div class="wg-ref-sec-header" onClick={() => toggleSec('stashes')}>
              <i
                class={`codicon ${collapsed.stashes && !lower ? 'codicon-chevron-right' : 'codicon-chevron-down'}`}
              />
              <span class="wg-ref-sec-title">{tr('贮藏')}</span>
              <span class="wg-ref-sec-count">{filteredStashes.length}</span>
            </div>
            {(!collapsed.stashes || Boolean(lower)) &&
              filteredStashes.map((st) => (
                <div
                  key={st.ref}
                  class="wg-ref-row"
                  style={{ paddingLeft: '16px' }}
                  title={tr('{0}: {1}\n右键可应用 / 弹出 / 删除', st.ref, st.message)}
                  onClick={() => onJumpCommit(st.hash)}
                  onContextMenu={(e) => onStashContextMenu?.(st.ref, e)}
                >
                  <i class="codicon codicon-archive" />
                  <span class="wg-ref-name">{st.message}</span>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
