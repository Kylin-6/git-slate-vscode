# GitSlate for VS Code

[中文](https://github.com/Kylin-6/git-slate-vscode/blob/main/README.md) · [Install](https://marketplace.visualstudio.com/items?itemName=Kylin6.git-slate) · [Getting started](docs/en/getting-started.md) · [Settings](docs/en/settings.md) · [0.11.0 changelog](https://github.com/Kylin-6/git-slate-vscode/blob/main/CHANGELOG.md)

GitSlate brings commits, diffs and history into VS Code. Organize changes by task, split hunks from the same file across commits, or trace a line back to the change that introduced it.

## Commit a fix and leave the docs for later

Four files changed in this example. The implementation and its test are in `Cache policy`. Review the two hunks and commit those two files. The README and cache guide stay in the default changelist.

![Two files selected in Cache policy, with the cache expiration check highlighted in the diff](docs/images/changes.en.png)

1. Search Extensions for `Kylin6.git-slate` and install it. You'll need VS Code 1.85 or later and the Git command line.
2. Open a Git repository and select **GitSlate** in the Activity Bar. Click a file to review the diff or expand it to see the hunks.
3. Check the active list and selected files, enter a message and press `Ctrl+Enter` or `⌘+Enter`. If you use `git add`, switch to staging mode beside the commit box.

## Trace a line to its commit

Select code in the editor and open **Inspect** in the sidebar for line history, authors and file revisions. Open Git Log with `Alt+Shift+G`. Filter by message, author, path or date. Hold `Ctrl` or `⌘` to select two commits for comparison.

![Git Log shows branches, a commit graph, the selected commit's message, its parent and four changed files](docs/images/log.en.png)

## Common tasks

| Task | Where to start |
| --- | --- |
| Keep a draft message for each task | [Changelists and partial commits](docs/en/changelists.md) |
| Stage a few lines or scroll through all changed files | `Alt+Shift+D` · [Combined diff](docs/en/diff.md) |
| Explore branch history and compare revisions | [Commit graph and search](docs/en/git-log.md) |
| Find a line's author or open its previous revision | [Blame, CodeLens and heatmaps](docs/en/blame.md) |
| Move selected work to another branch | [Shelves, stashes and patches](docs/en/shelves.md) |
| Clean up commits and recover an earlier branch state | [Interactive rebase and recovery](docs/en/rebase.md) |
| Switch branches or worktrees | `Alt+Shift+B` or `Alt+Shift+W` · [Shortcuts and commands](docs/en/shortcuts.md) |
| Reorder the sidebar, reduce motion or tune large repositories | [Settings and configuration transfer](docs/en/settings.md) |

Run **GitSlate: Open User Guide** for offline help. The interface follows VS Code's display language and supports English and Chinese.

[FAQ](docs/en/faq.md) · [Download VSIX](https://github.com/Kylin-6/git-slate-vscode/releases) · [Report an issue](https://github.com/Kylin-6/git-slate-vscode/issues) · [Contributing](https://github.com/Kylin-6/git-slate-vscode/blob/main/CONTRIBUTING.md) · [MIT](https://github.com/Kylin-6/git-slate-vscode/blob/main/LICENSE)
