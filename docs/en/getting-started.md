# Getting started

GitSlate · [中文](../getting-started.md)

## Install and open

Use VS Code 1.85 or later with the Git command line available in your repository. Check with `git --version` in the terminal.

- Search Extensions for `Kylin6.git-slate` or open [Marketplace](https://marketplace.visualstudio.com/items?itemName=Kylin6.git-slate).
- For a local install, download a VSIX from [Releases](https://github.com/Kylin-6/git-slate-vscode/releases). Switch to the intended VS Code profile, run **Extensions: Install from VSIX** and select the file.

Open a folder containing a Git repository and select **GitSlate** in the Activity Bar. In a multi-repository workspace, use the repository selector and check the current branch. Search for `GitSlate` in the Command Palette to find commands, settings and the offline guide.

## Review a change and commit it

![Cache implementation and tests selected while two documentation files stay in the default list](../images/changes.en.png)

1. Save your edits. In **Changes**, click a file to inspect added and removed lines. Expand the arrow beside the file for a hunk preview.
2. To commit only the cache fix in the example, check `src/cache.ts` and `test/cache.test.ts` and uncheck everything else. You can also put the two files in the [Cache policy changelist](changelists.md).
3. Check the count on the commit button. Enter `fix: skip expired map tiles`, confirm the count is 2, then click **Commit**. This creates a local commit.
4. Press `Alt+Shift+G` and select your new commit in [Git Log](git-log.md). The detail pane should list only the implementation and test. The two documentation edits stay in the working tree.

To try the interface without committing, stop at step 2. Checking a file in changelist mode does not run `git add`. To stage individual lines, use the [unified diff](diff.md).

## Next steps

- Press `Alt+Shift+W` to create a worktree for another task. By default, GitSlate tries to copy `.clangd`, `compile_commands.json` and `.env`. Remove credential files from this setting before creating a worktree if needed.
- [Shelve selected changes](shelves.md) and restore them on another branch.
- Open a tracked file and select [Inspect](blame.md) to understand a change.
- Read [Rebase and recovery](rebase.md) before rewriting unpublished commits.

The interface and guide use Chinese when VS Code has a Chinese display language. All other locales use English.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
