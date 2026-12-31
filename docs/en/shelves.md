# Shelves, stashes and patches

[Getting started](getting-started.md) · [中文](../shelves.md)

| Goal | Action | Storage |
| --- | --- | --- |
| Put aside one hunk and restore a subset of files later | Shelve | Local `refs/gitslate/shelves/` refs, shared by worktrees of the same repository |
| Put a task aside before switching branches and use Git to restore it | Stash | Git’s stash list |
| Send a change to another repository and keep the original edits | Export a patch | A `.patch` or `.diff` file you choose |

## Move just the cache fix

1. Save the file. In changelist mode, right-click it and choose **Shelve this file** or shelve the checked files from the changelist menu. For just one change, expand the file and shelve the unstaged hunk.
2. Enter a name such as “Expired cache fix”. GitSlate saves a copy before removing the changes. If cleanup fails, compare the copy with `git status` before applying it again.
3. Switch to the destination branch or another worktree in the same repository. Expand **Shelves**. Click the name to inspect the original diff or use the comparison action to compare it with the working tree.
4. Restore the files you need after checking the destination path. Restored edits are **unstaged**. Partial restores always keep the complete copy. When restoring everything, you can delete the copy on success.

If a file has both staged and unstaged changes, unstage the file before shelving it in full, or shelve an unstaged hunk. If the patch cannot apply cleanly, the restore stops and the shelf stays intact. Compare both versions or switch back to the original branch to restore it.

## Stash a task

- **Stash entire list** includes unchecked and untracked files in the list. For split files, it uses the hunks assigned to that list.
- The plus button under **Stashes** works on the current working tree, including untracked files. Check the result with `git stash list`.
- **Apply** keeps the stash, **Pop** removes it on success, and **Drop** discards it. If a pop conflicts, inspect the working tree and stash list, then resolve the conflicts before deciding whether to drop the entry.

## Share a patch

Export from a file, hunk, changelist or shelf. Run **GitSlate: Import Git Patch** in the target repository. Check the file list and repository path before confirming. Ordinary imports leave changes unstaged and never commit them. [Picking a single file](git-log.md) from a commit stages the change.

Patches contain file content. Check for credentials or other private data before sharing.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
