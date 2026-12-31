# Changelog

All notable changes to **GitSlate** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.11.0] - 2026-12-31

### Added
- Chinese and English interfaces, a three-step VS Code walkthrough and an offline user guide with examples and screenshots in both languages.
- Common and modified settings filters, scoped JSON import and export, and previews for the log, diff and inline Blame.
- Commit templates, a preferred changelist, adjustable sidebar sections and hunk previews, and controls for graph lanes, exclusions, folding, columns and row height.
- Configurable diff context, word highlighting and wrapping, hover delay, heatmap defaults, extra branch protection rules, cleanup selection and submodule window preferences.
- Compact spacing, reduced motion and an optional large-repository mode with smaller history pages and no separate commit count.

### Changed
- Git Log and Timeline reuse loaded commits when paging through history. If the page boundary changes, GitSlate reads the full range again to keep the graph continuous.
- Workspace settings stay in their chosen scope when a workspace closes. Portable settings exclude the Git executable path.

## [0.10.1] - 2026-12-31

This Marketplace release also includes the sidebar history and inline blame improvements listed under 0.8.0.

### Added
- Named changelists with independent drafts, drag-and-drop moves and per-hunk assignments within one file.
- Sidebar hunk previews and actions, isolated list stashes, local shelves with selective cross-branch restore, binary patch import/export and single-file cherry-pick to the index.
- Pinned primary graph lanes, branch highlighting, folding, branch exclusions and multi-commit actions with ordered previews and recovery branches.
- Merged-branch cleanup previews, submodule management, optional rebase autostash, custom HTTPS issue links and commit body wrapping.
- Editor hover diffs, visible-range file blame, age/author/commit heatmaps and opt-in Git CodeLens.
- Previous/next file revisions, a revision picker and comparisons against branches, tags, commits and other worktrees.
- Issue and pull request references, selected-line permalinks, branch links and Markdown sharing for GitHub, GitLab and Gitee.
- Git Log interactive rebase with reorder, reword, squash, fixup, drop, preview, remote history warnings and local recovery refs.

### Changed
- Git Log adapts to one, two or three columns. Narrow diff views open the file list on demand, and settings categories fit into two rows.

### Fixed
- Checked branch and HEAD before submitting a changelist and protected in-progress Git operations.
- Reported autostash restore conflicts even when Git returned success. Restricted shelf comparisons to the saved files.
- Kept dense graph nodes visible and recalculated the visible log window when folding or filtering deep history.
- Kept drafts tied to their repository during refreshes and prevented progress bars from moving the content.
- Cancelled stale log queries, kept search and path filters in sync, and preserved scroll position when refreshing the same diff.
- Combined the inline blame and diff hovers into one card. Line history keeps the previous preview visible while loading, cancels stale requests and wraps long lines.

## [0.8.0] - 2026-12-31

### Added
- **Sidebar File Inspect (`透视`) Tab**: Added a top `变更 | 透视` tab strip inside the GitSlate sidebar (with `Tab` keyboard switching and Pin/Follow mode), featuring:
  - **0ms Cursor-Line Commit Inspector**: Reuses the shared `BlameCache` for instant cursor-line commit details, `<` / `>` chronological commit stepping, expandable commit body, and co-changed files drawer.
  - **Zero-Cost Code Ownership Bar**: Computes per-author line ownership percentages directly from cached blame data and renders a segmented color bar with top-contributor legend.
  - **Free Bidirectional Evolution Chart (`演变脉冲`)**: Theme-adaptive SVG `+N` (green up) / `-M` (red down) bar timeline with `20 / 50 / all` range toggle, live hover readout, and `Ctrl+Click` two-version file comparison.
  - **Line / Selection Evolution History (`git log -L`)**: Tracks the active cursor line or multi-line selection with expandable compact inline diffs.
  - **High-Density File History & Time Machine**: Rename-aware (`--follow`) per-file `+N -M` history list with inline search, compare-with-working-tree, read-only syntax-highlighted historical snapshots (`gitslate-snapshot:`), and one-click file restore.
- **Expanded Inline Blame Display Settings & Live Preview**: Added 6 new settings (`format`, `showUncommitted`, `hideOnEmptyLines`, `fontStyle`, `opacity`, `marginCh`) with a live editor-line preview in the GitSlate Settings panel.

## [0.7.0] - 2026-12-28

### Added
- **Custom GitSlate Settings Panel**: Dedicated theme-native Settings tab accessible via the sidebar topbar gear icon (`⚙`) or `GitSlate: Open Settings`, featuring Global (User) / Workspace scope switching, live keyword & key search, category navigation with modified-count badges, per-item & full-scope reset, quick `settings.json` access, and full bidirectional sync with VS Code configuration.
- **8 Curated Branch Graph Color Themes (`gitslate.graph.colorTheme`)**: Visual theme cards with live mini-DAG SVG previews and 8-color swatch strips (`Adaptive`, `Slate Glacier`, `Tokyo Night`, `Catppuccin Mocha`, `Nord Frost`, `Gruvbox Warm`, `Cyber Pulse`, `Sakura Dusk`) synced live across both the Sidebar Timeline and 3-column Git Log (lanes, nodes, and branch/remote/tag badges).
- **Expanded Live Configuration (20 Settings)**: Added sidebar default view mode, Activity Bar badge mode (`all` / `active` / `off`), timeline default scope (`auto` / `current` / `all`), inline Blame date format (`short` / `relative` / `iso`) & summary length, Diff default scope (`single` / `all`) & ignore whitespace (`-w`), Pull strategy (`default` / `rebase` / `ff-only`), periodic background Auto Fetch, independent status bar item toggles, real-time file watcher toggle, and custom `git.path` with live `git --version` probe.

### Fixed
- **Windows & macOS Cross-Platform Path Matching**: Fixed Windows drive-letter casing mismatch (`C:\` from `git` vs `c:\` from VS Code `Uri.fsPath`) across repository lookup, Inline Blame, BlameCache invalidation, file history, worktrees, and diff views; upgraded symlink fallback to native `fs.realpathSync.native` for macOS APFS casing & `/var` / `/tmp` symlinks.
- **Inline Blame Startup Refresh**: Subscribed `InlineBlameController` to `onDidChangeRepos` so already-open editors display inline Blame immediately once startup repository discovery completes.

## [0.6.0] - 2026-12-27

### Added
- **Activity Bar Uncommitted Count Badge**: Displays the live total count of uncommitted changes across workspace repositories on the GitSlate Activity Bar icon immediately at startup (via a hidden anchor view that seamlessly hands off ownership to the Commit WebviewView once opened), with detailed multi-repo and conflict tooltips.

### Fixed
- **Real-Time Working Tree & Nested Ref Watching**: Added per-repository working-tree `FileSystemWatcher` with debounced `git check-ignore` batch filtering so edits from terminals, build/codegen scripts, external editors, or AI agents appear immediately without redundant status churn during builds.
- **Recursive Git Refs & Refresh Coalescing**: Recursively watch `.git/refs/**` and `.git/worktrees/**` (fixing missed updates on hierarchical branches like `feat/*`), coalesce concurrent refreshes without aborting in-flight work, and refresh automatically on window focus and sidebar visibility changes.

## [0.5.3] - 2026-12-27

### Fixed
- Eliminated unused blank vertical space above the sidebar Timeline when upper sections are collapsed or have few items, allowing Timeline to automatically expand and fill all remaining height while preserving drag-to-resize splitting.

## [0.5.2] - 2026-12-27

### Added
- Automated VS Code Marketplace publishing via GitHub Actions OIDC Trusted Publishing and Marketplace README badge.

## [0.5.1] - 2026-12-27

### Changed
- Updated VS Code Marketplace publisher ID to `Kylin6` (`Kylin6.git-slate`) for official Marketplace publishing.

## [0.5.0] - 2026-12-27

### Added
- **Sidebar Branch Bar Sync Pills**: Direct one-click `抓取 (Fetch)`, `拉取 (Pull)`, and `推送 / 发布 (Push / Publish)` pill buttons with live ahead/behind counts and responsive container-query layout.
- **Redesigned Timeline Toolbar & Inline Commit Filter**: Labeled GitSlate pill buttons (`[⑂ 自动 ▾]`, `[🔍 筛选]`, `[○ HEAD]`, `[日志 ↗]`, `[···]`) plus real-time inline commit filtering inside the sidebar timeline.
- **Custom Searchable `DropdownSelect`**: Replaced all native OS `<select>` elements across Git Log (repo, branch, author, date filters) and Commit Sidebar with a theme-native searchable dropdown component and one-click filter reset.
- **Diff Viewer Drag-Resizable TOC & Scroll-Spy**: Drag-resizable left file directory divider (persisted width, double-click reset) and automatic TOC highlight synchronization while scrolling in `全部` mode.

### Changed
- Removed redundant Fetch / Pull / Push entries from sidebar and timeline overflow menus.
- Replaced native HTML `title` attributes across all webviews with a global opaque VS Code theme tooltip controller to prevent transparent ghost popups on Linux/Wayland.

### Fixed
- Prevented Timeline row hover actions from overlapping/clipping branch pills, protected short branch names (e.g. `main`), and added an opaque commit hover card.
- Fixed Git Log ref badge right-edge clipping, `HEAD` bold styling, detail body fold state reset on commit switch, and inline input clear button sizing.
- Replaced raw VS Code filesystem error messages when jumping to files from historical commits or other branches with clear Chinese branch/history notices.

## [0.4.0] - 2026-12-27

### Added
- Brand-new **GitSlate** extension icon (`media/icon.png`) and dark gallery banner.
- Collapsible, drag-resizable **Sidebar Timeline** (`时间线`) pane docked cleanly above the bottom Commit box, featuring branch scope switching (`自动 / 全部 / 指定分支`), base-branch color transition, custom linear SVG icons, hover diff/log actions, and full commit context menu.
- Clickable commit-mode toggle pill (`勾选模式 / 暂存区模式`) directly inside the commit dock.

### Changed
- Unified design system across all 4 views (`theme.css` tokens, consistent row heights, unified micro-rounded ref/status chips, shared theme-adaptive DAG palette with node halos and hollow `HEAD` rings, and enhanced Diff TOC with parent directory display).
- Simplified default global keybindings to 4 conflict-free single-stroke shortcuts (`Alt+Shift+G/D/B/W`).
- Collapsed the sidebar `分支` section by default for higher focus on changes and timeline.
- Lowered status bar item priorities (`-50.01` to `-50.03`) so GitSlate groups cleanly after VS Code built-in and official extensions.
- Excluded nested `**/*.map` files from production `.vsix` packages.

### Fixed
- Fixed global CSS class collisions (`.wg-ahead` / `.wg-behind`) across webview bundles.
- Fixed clean-working-tree empty notice staying visible when collapsing the `更改` section, and replaced default white checkboxes with theme-native VS Code checkboxes.

## [0.3.2] - 2026-12-26

### Added
- Initial GitSlate release with Changelist/Staged sidebar, Worktree & Stash manager, Conflict workflow banner, 3-column virtualized Git Log with SVG DAG, Combined/Single-file Diff viewer with VS Code theme TextMate syntax highlighting, and zero-latency Inline Blame.
