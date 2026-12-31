# Commit graph and history search

[Getting started](getting-started.md) · [中文](../git-log.md)

Press `Alt+Shift+G` to open Git Log. On a wide screen, branches, tags and stashes appear on the left, the graph in the middle and details on the right. Use the view buttons to switch panes in a narrow window.

![Atlas history with a cache commit selected and its author, parent and files visible](../images/log.en.png)

## Find a change

- Enter a message fragment or at least four hexadecimal characters of a commit hash. A resolvable hash takes you directly to that commit.
- Combine branch, author, date and path filters. Try `src/cache.ts` to see changes to that path. **Reset** clears filters.
- Click a branch in the left pane to filter. Double-click switches branches. Click a branch badge on the graph to highlight reachable history. Press `Esc` to clear it.
- In **Graph options**, fold linear history. Click a folded row to expand it. **Exclude branches** hides history unique to those branches in the all-branches view. Commits reachable from other refs stay visible.

## Compare revisions

Select a commit, then hold `Ctrl` or `⌘` and select another. Check the comparison direction in the details pane and press `Enter` to open the full diff. Press `Esc` to clear the selection and comparison. Shift-click selects a range.

To reuse one file change, select a non-merge commit. In the detail file list, choose **Apply and stage changes to this file** and confirm. GitSlate applies and stages just that patch without committing. Read [Rebase and recovery](rebase.md) before batch operations.

## Adjust the graph

Under **Git Log** in settings, choose the row height, fields, colors and pinned lanes. The timeline and log share pin priorities in the order you specify. Default exclusions accept local names like `feature/experiment` and full refs like `refs/remotes/origin/experiment`.

The timeline's Auto scope includes upstream commits when the current branch is behind. For a long history, enable `gitslate.performance.largeRepository`. The count shows loaded commits with `+` while more are available.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
