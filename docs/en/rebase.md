# Interactive rebase and recovery

[Getting started](getting-started.md) · [中文](../rebase.md)

Rebasing changes commit hashes. Check the repository, current branch and `git status`. Save uncommitted work first. Prefer unpublished commits. If the range includes commits reachable from remote branches, coordinate with collaborators before proceeding.

## Reorganize recent commits

1. Open [Git Log](git-log.md). Right-click the oldest commit to rewrite on the current branch and choose **Start interactive rebase here**. The range includes that commit through `HEAD`. If it contains a merge, choose a linear range after the merge.
2. The oldest commit is first. Drag handles or use arrows to reorder and choose actions below. Keep at least one commit. Squash and fixup need a preceding retained commit.
3. Choose **Preview result** and check order, messages, dropped commits and branch. GitSlate saves a local recovery ref before running the plan. Check the result in the log. Nothing is pushed automatically.

| Action | Result |
| --- | --- |
| Pick | Keep the change |
| Reword | Edit the commit message |
| Squash | Fold into the preceding retained commit and combine messages |
| Fixup | Fold into the preceding retained commit and discard this message |
| Drop | Leave this commit out of the new history |

To correct an earlier commit, stage the fix and choose **Fix up this commit** on the target. This creates a correction commit using **all staged changes**. Preview autosquash and check the order before running it.

## If a rebase stops

- For a conflict, open the merge editor from the sidebar, resolve and stage the file, then choose **Continue**. **Skip** omits the current commit. **Abort** ends the operation and may lose unsaved conflict resolution work.
- If offered, auto-stash can save tracked changes. It excludes untracked files and staging may change after restoration. If the rebase finished but restoring the stash conflicted, resolve those conflicts and check `git stash list`. Do not run the rebase again.
- Batch cherry-pick and revert require a clean index and tracked files. Select non-merge commits and verify the order in the confirmation dialog. These operations also create recovery points.

## Inspect the previous history

Run the GitSlate recovery branch command. Find the entry by time, hash and subject, then enter a new branch name. It creates a branch from a local ref under `refs/gitslate/backup/` and preserves the current checkout and working tree. Compare the new branch with your current branch before deciding how to recover changes. Recovery refs point to commits and cannot recover discarded uncommitted edits.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
