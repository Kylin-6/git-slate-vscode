# Frequently asked questions

[Getting started](getting-started.md) · [中文](../faq.md)

## The sidebar cannot find my repository or a saved file

In the target folder run `git --version` and `git status --short`. If Git is missing, search GitSlate settings for `git.path` and test the path to the executable. Check the selected repository and branch in a multi-repository workspace, then run **GitSlate: Refresh**.

For a missing file, run `git check-ignore -v -- path/to/file` and check the other changelists and untracked files. Sidebar hunk previews are available for ordinary modifications to tracked, conflict-free text files. Refresh manually when `gitslate.autoRefresh.enabled` is off.

## Commit hooks did not run or extra lines were committed

[Changelist mode](changelists.md) commits selected files or assigned hunks. Checking a whole file includes its unstaged changes. To use Git commit hooks or commit only the contents of the index, switch to staged mode and review `git diff --cached` first. Check the log to see what an existing commit contains.

## Import failed or a setting has no effect

Use the standard JSON format in [Settings](settings.md). A complete VS Code `settings.json` often contains comments or unrelated keys that the importer rejects. Set the Git executable separately. Check **Modified** in Workspace if a user value is overridden. After changing the VS Code display language, restart when prompted.

## The log is slow in a large repository or the UI moves too much

Enable `gitslate.performance.largeRepository` and reopen the log. Log and Timeline read fewer commits per page and the log skips counting all commits. Filter by branch, date or path to narrow the view. Lower `gitslate.sidebar.hunkPreviewLines` to shorten previews or turn off `gitslate.appearance.animations` to disable transitions.

Local refresh and remote fetch work independently. `gitslate.sync.autoFetchIntervalMinutes` defaults to `0`. A positive interval contacts remotes without pulling changes into the current branch. Fetch manually to diagnose connection or authentication issues.

## Why are some branches unavailable in the cleanup preview?

Only local branches merged into the current commit are eligible. Cleanup preserves the current branch, branches in use by other worktrees, symbolic refs, local names matching known remote default branches and protected branches.

Built-in protection ignores case and covers `main`, `master`, `develop`, `development`, `dev`, `trunk`, `production`, `prod`, `stable`, `release`, `releases` and their `/` descendants. Additional rules are case-sensitive, such as `integration` or `hotfix/*`. The `gone` preset selects only eligible branches with a missing upstream. After confirmation GitSlate rechecks the preview and runs `git branch -d`. Git may still refuse to delete a branch.

## Worktree or submodule files differ from what I expected

- New worktrees try to copy `.clangd`, `compile_commands.json` and `.env` from the current worktree by default. Review `gitslate.worktree.copyIgnoredFiles` before creation. Use repository-relative paths or `[]` to disable copying. To move uncommitted edits, use a [shelf](shelves.md).
- Run **GitSlate: Manage Submodules**. Initializing or updating checks out the commit recorded by the parent, usually with detached HEAD. Deal with uncommitted edits or conflicts in the module before updating. Syncing a URL copies the address from `.gitmodules` into local Git configuration. Disable `gitslate.submodules.openInNewWindow` to open modules in the current window.

## Still need help?

[Report an issue](https://github.com/Kylin-6/git-slate-vscode/issues) with GitSlate, VS Code and Git versions, operating system, steps, and expected and actual results. Redact tokens, local paths and private repository details before sharing logs or screenshots.

[Shortcuts](shortcuts.md) · [Settings](settings.md)
