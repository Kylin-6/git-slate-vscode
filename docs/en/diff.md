# Combined diff and line actions

[Getting started](getting-started.md) · [中文](../diff.md)

Click a file in the sidebar or press `Alt+Shift+D`. A path may appear twice when there are both staged and unstaged changes.

![Combined diff showing context, highlighted words and actions for two hunks](../images/changes.en.png)

## Review files

- **Single** shows one file at a time. Press `[` / `]` or `Alt+↑` / `Alt+↓` to navigate.
- **All** shows a continuous diff and tracks the current file in the list. Drag the divider to resize the list or double-click to reset. In a narrow view, use the toolbar to reveal it.
- **Unified** shows additions and deletions in sequence. **Split** aligns old and new lines. Double-click a line number to jump to the working file if the path and line still exist.

## Stage only the fix

1. Save the file. Find its **Working tree** version and choose **Unified**.
2. Click the `+` or `-` column to select changed lines. Shift-click for a range within a hunk. For a replacement, include both the old and new lines.
3. Choose **Stage** for the selection. Check the staged version to make sure the patch is complete. You can unstage lines there.
4. Commit in [staging mode](changelists.md). Checking the whole file in a changelist would include its remaining saved edits.

**Discard changes the file on disk and cannot be undone.** When unsure, [shelve or export a patch](shelves.md) first. Line selection works on tracked text changes. Stage untracked files as a whole. Historical and comparison diffs are for review.

## Adjust the display

`gitslate.diff.contextLines` defaults to three lines before and after each change. Increasing it can join nearby hunks in the viewer. Sidebar hunk assignments are independent. Toggle `gitslate.diff.wordHighlight` and `gitslate.diff.wrapLines` while reviewing. When wrapping is off, scroll horizontally.

Enable `gitslate.diff.ignoreWhitespace` to hide whitespace changes. Turn it off before applying a precise patch so you can review the full diff. Binary files and very large changes show a notice with an option to open the file.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
