# Changelists and partial commits

[Getting started](getting-started.md) · [中文](../changelists.md)

## Choose what to commit

Switch modes beside the commit box. Changing mode does not stage or unstage files.

| Mode | What goes into the commit | What to check |
| --- | --- | --- |
| Changelist | Checked files or assigned hunks in the active list | Checking a whole file includes its saved working tree changes, even unstaged ones |
| Staging | Everything in Git's index | Check the staged diff or run `git diff --cached` |

Changelist mode uses a temporary index and `git commit-tree`. It updates the real index for committed paths and preserves unrelated staged files. **Use staging mode if your repository relies on `pre-commit` or `commit-msg` hooks.** It runs `git commit`. Use it also when you want to commit exactly what you have partially staged.

## Keep a draft for each task

1. Open the sidebar's More actions menu and create a list named `Cache policy`.
2. Drag the implementation and test files onto the list, or right-click a file and choose **Move to changelist**. Leave the documentation in the default list.
3. Click a list heading to switch tasks. Each list retains its draft and amend state. Check the list name, selected items and commit count before committing.
4. Deleting a named list returns files to the default list and removes the draft. The files on disk remain intact.

`gitslate.commit.defaultList` selects an existing list by name. Leave it blank to remember the last selection. Set `gitslate.commit.template` to show an insert button above the commit box. It inserts text at the cursor and keeps your draft.

## Split one file across two commits

In changelist mode, unstage the file first. Expand the file and choose **Move to changelist** beside one hunk. Switch to that list, review the hunk and commit it. The rest stays in your working tree. For individual lines, see [Combined diff](diff.md).

If a later edit changes the hunks or makes two hunks indistinguishable, right-click the file, undo the split and assign the hunks again. The sidebar preview length only affects what you see.

## After a commit

- **Amend** rewrites the latest commit. Coordinate with collaborators before changing shared history.
- **Undo Last Commit** normally runs `git reset --soft HEAD~1`, keeping working tree and index changes. For the initial commit it removes the branch's first commit reference.
- If **Commit & Push** reports a successful local commit and a failed push, check the log. Fix the network or upstream issue and push separately to avoid a duplicate commit.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
