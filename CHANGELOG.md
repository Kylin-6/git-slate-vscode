# Changelog

All notable changes to **GitSlate** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
