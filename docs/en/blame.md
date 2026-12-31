# Line history, blame and heatmaps

[Getting started](getting-started.md) · [中文](../blame.md)

## Find who changed a line

1. Open a tracked file and place the cursor on the line. Inline blame shows the latest author, date and commit subject by default.
2. Hover over the current line for a diff. Click the hash to copy it, or open the full diff, file inspector or log. Check `gitslate.inlineBlame.enabled` if no annotation appears.
3. Select **Inspect** in the sidebar. Select several lines and use the refresh button beside line history to trace the selection. Pin the file to keep it visible when switching editors. Unpin to follow the editor again.

Filter **File history** by hash, author or message. Click to inspect, double-click for the diff, or hold `Ctrl` / `⌘` and select two revisions to compare. A read-only snapshot lets you inspect old code. **Restore file to this revision** overwrites the working file. Save your local work elsewhere first.

## Browse file revisions

Use `Alt+,` for the previous revision, `Alt+.` for a newer one, `Alt+Shift+,` to choose a revision and `Esc` to return to the working file. Search for the GitSlate file comparison command to compare with a branch, tag, commit or worktree.

## Control the level of detail

- Choose **Author only**, turn off hover diffs or increase `gitslate.inlineBlame.hoverDelay`. The delay applies to fresh diff reads after VS Code's own hover delay.
- The heatmap colors code by age, author or commit. In age mode, red indicates recent changes. `gitslate.editor.heatmapMode` puts the preferred mode first in the picker. Press `Esc` to clear file annotations.
- Enable `gitslate.codeLens.enabled` for the latest change and contributor count above functions and types. Click to trace the selection or view lines per author. This requires a language extension that provides document symbols and an editor with CodeLens enabled.

## Share a selection

Select code and run a GitSlate permalink, branch link or Markdown link command. GitSlate recognizes GitHub, GitLab and Gitee `origin` URLs. Permalinks use the current `HEAD`. A branch link follows the branch as it moves. The selected lines must match `HEAD`. Recipients need access to the corresponding remote commit.

[Shortcuts](shortcuts.md) · [Settings](settings.md) · [FAQ](faq.md)
