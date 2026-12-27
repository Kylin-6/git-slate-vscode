# Changelog

All notable changes to **GitSlate** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
