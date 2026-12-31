# Keyboard shortcuts and commands

[Getting started](getting-started.md) · [中文](../shortcuts.md)

Press `Ctrl+Shift+P` (`⌘+Shift+P` on macOS) and search for `GitSlate`. To change a binding, search by command ID in VS Code’s **Keyboard Shortcuts**. On macOS read `Alt` as `Option`. A dash means there is no default binding.

## Inside panels

| Focus | Key or gesture | Action |
| --- | --- | --- |
| Commit message | `Ctrl+Enter` or `⌘+Enter` | Commit in the current mode |
| Sidebar outside text inputs | `Tab` | Switch between Changes and Inspect when the tabs are visible |
| Multi-file diff | `[` / `]` or `Alt+↑` / `Alt+↓` | Previous or next file |
| Unified diff | `Shift` + click an addition or removal marker | Extend the selection in the same hunk |
| Log | `↑` / `↓`, `Tab` | Move the selection, switch between commits and files |
| Log | `Ctrl` or `⌘` + click, `Shift` + click | Compare two revisions or select a range |
| Log | `Enter` / `Esc` | Open the diff or clear the highlight, selection and comparison |

File revision keys require editor focus with suggestions and Find closed. Next and Return are available while browsing revisions. `Esc` also clears file annotations. Copy Commit Hash needs a hash argument. Click the short hash in a Blame hover to supply it.

## Panels and changes

| Command | Default key | Command ID |
| --- | --- | --- |
| Open Git Log | `Alt+Shift+G` | `gitslate.openGitLog` |
| Open Combined Diff | `Alt+Shift+D` | `gitslate.openCombinedDiff` |
| View Commit Diff | — | `gitslate.openCommitDiff` |
| View File History | — | `gitslate.openFileHistory` |
| Inspect Current File (File Lens) | — | `gitslate.inspectCurrentFile` |
| Refresh | — | `gitslate.refresh` |
| Undo Last Commit (Soft Reset) | — | `gitslate.undoLastCommit` |
| Copy Commit Hash (from a Blame hover) | — | `gitslate.copyCommitHash` |
| Stash Current Changes | — | `gitslate.createStash` |
| Import Git Patch | — | `gitslate.importPatch` |
| Open Settings | — | `gitslate.openSettings` |
| Open User Guide | — | `gitslate.openGuide` |

## Branches, submodules and recovery

| Command | Default key | Command ID |
| --- | --- | --- |
| Switch / Create Branch | `Alt+Shift+B` | `gitslate.switchBranch` |
| Switch / Manage Worktrees | `Alt+Shift+W` | `gitslate.switchWorktree` |
| Preview Merged Branch Cleanup | — | `gitslate.cleanupBranches` |
| Create Branch from Recovery Point | — | `gitslate.recoverHistory` |
| Manage Submodules | — | `gitslate.manageSubmodules` |

## Editor and sharing

| Command | Default key | Command ID |
| --- | --- | --- |
| Previous File Revision | `Alt+,` | `gitslate.previousRevision` |
| Next File Revision | `Alt+.` | `gitslate.nextRevision` |
| Choose File Revision | `Alt+Shift+,` | `gitslate.pickRevision` |
| Return to Working File | `Esc` | `gitslate.exitRevision` |
| Compare File with Branch, Tag, Commit or Worktree | — | `gitslate.compareFile` |
| Toggle Inline Blame | — | `gitslate.toggleInlineBlame` |
| Toggle File Blame | — | `gitslate.toggleFileBlame` |
| Show Code Heatmap | — | `gitslate.heatmap` |
| Hide File Annotations | `Esc` | `gitslate.clearAnnotations` |
| Copy Permalink | — | `gitslate.share.permanent` |
| Copy Branch Link | — | `gitslate.share.branch` |
| Copy Markdown Permalink | — | `gitslate.share.markdown` |
| Open on Remote | — | `gitslate.share.open` |

[Settings](settings.md) · [FAQ](faq.md)
