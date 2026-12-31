# Settings and profile transfer

[Getting started](getting-started.md) · [中文](../settings.md)

Run **GitSlate: Open Settings**. Start with **Common settings** or search all settings by label, keyword or key, such as `rowHeight`. Sample previews show a log row, a diff and inline Blame.

![Settings categories, search and a preview in GitSlate](../images/settings.en.png)

## Choose a scope before editing

- **User** applies to the current VS Code profile. **Workspace** overrides the corresponding user values. Only User is available without an open folder.
- Click **Modified** to show explicit overrides in this scope, even when a value matches the default. If a user setting is overridden, switch to Workspace to see that value.
- **Reset** removes one override. Resetting all removes every GitSlate override in the scope, including entries hidden by filters. Removing a workspace override reveals the inherited user value.
- Changes sync with VS Code settings. Use the JSON button to edit `settings.json` for this scope.

## Move settings between environments

1. Select the source scope and click **Export**. The file contains only explicit overrides in that scope. Check templates, paths and issue URLs for private data before sharing.
2. Select the destination scope, click **Import** and choose a JSON file. Check the target, keys and values in the confirmation.
3. Confirm to replace only listed keys. Review the result under **Modified**. Importing a user value leaves any workspace override in effect.

Save either example below as a separate file to try it. Use a standard JSON object with full `gitslate.` keys, no comments and no trailing commas. Unknown keys, invalid values and `gitslate.git.path` are rejected before writing. Configure the executable locally. Exports skip it. Trim list entries and remove duplicates.

### Large repository on a small screen

```json
{
  "gitslate.performance.largeRepository": true,
  "gitslate.appearance.animations": false,
  "gitslate.appearance.compact": true,
  "gitslate.log.rowHeight": 22,
  "gitslate.sidebar.hunkPreviewLines": 6
}
```

### Shared changelist, template and issue links

Create the `Cache policy` list first. Replace the example host with your issue tracker to turn `MAP-42` into a link. JSON uses `\\d` for the regex token `\d`.

```json
{
  "gitslate.commit.defaultList": "Cache policy",
  "gitslate.commit.template": "fix: \n\nRefs: MAP-",
  "gitslate.commit.wrapColumn": 72,
  "gitslate.autolinks": [
    "MAP-(\\d+) => https://issues.example.com/MAP-$1"
  ],
  "gitslate.branches.protectedPatterns": [
    "hotfix/*",
    "integration"
  ],
  "gitslate.branches.cleanupSelection": "manual"
}
```

## Changes & Commits

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.commitMode` | `"changelist"` | `changelist` commits checked items. `staged` commits everything in the Git index. |
| `gitslate.commit.wrapColumn` | `0` | Wrap commit body lines at submission (0 off, 20–120 columns). Preserve the subject, trailers and code blocks. |
| `gitslate.autolinks` | `[]` | Up to 20 `pattern => HTTPS URL` rules. `$0` is the full match and `$1` is the first capture. |
| `gitslate.commit.template` | `""` | A nonempty template adds a button to insert text at the cursor and keep the existing draft. |
| `gitslate.commit.defaultList` | `""` | Select an existing list by name on opening a repository. Leave empty to remember the last selection. Files stay in their lists. |

## Sidebar

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.sidebar.defaultViewMode` | `"flat"` | Start with a `flat` list or a directory `tree`. |
| `gitslate.sidebar.activityBadge` | `"all"` | Count changes in `all` repositories or only the `active` repository. Use `off` for no badge. |
| `gitslate.sidebar.showInspectTab` | `true` | Show the Changes / Inspect tabs. |
| `gitslate.sidebar.showWorktrees` | `true` | Show the Worktrees section in the sidebar. |
| `gitslate.sidebar.showStashes` | `true` | Show the Stashes section in the sidebar. |
| `gitslate.sidebar.showBranches` | `true` | Show the Branches section in the sidebar. |
| `gitslate.sidebar.showTimeline` | `true` | Show the compact Timeline commit graph pane in the sidebar. |
| `gitslate.sidebar.hunkPreviewLines` | `12` | Maximum changed lines shown for each hunk in the sidebar. The full diff remains available. 1–60 |
| `gitslate.sidebar.showShelves` | `true` | Show the shelf section independently of Git stashes. |
| `gitslate.sidebar.showSubmodules` | `true` | Show the submodule section when .gitmodules exists. The command remains available when hidden. |
| `gitslate.sidebar.sectionOrder` | `["worktrees","submodules","shelves","stashes","branches"]` | Section order. Include all five default IDs exactly once when importing. Changes and Timeline stay in place. |
| `gitslate.sidebar.collapsedSections` | `["submodules","shelves","branches"]` | Initially collapsed sections. Use any subset of the IDs above. Click a heading to toggle it. |

## Git Log

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.timeline.defaultScope` | `"auto"` | `auto` includes upstream commits when behind. Use `current` for the current branch or `all` for every branch. |
| `gitslate.graph.colorTheme` | `"adaptive"` | Branch and commit graph color theme shared across Timeline and Git Log. `adaptive`, `slate`, `tokyo`, `catppuccin`, `nord`, `gruvbox`, `cyberpunk`, `sakura` |
| `gitslate.graph.pinnedBranches` | `["main","master","develop"]` | List up to six branch names in order of priority for the timeline and log. Clear the list to assign all lanes automatically. |
| `gitslate.log.foldLinearHistory` | `false` | Fold consecutive commits without forks on opening the log. Use graph options to expand them. |
| `gitslate.log.excludedBranches` | `[]` | Hide commits unique to these branches in the all-branches log. Enter a local name or a full ref such as refs/remotes/origin/test. |
| `gitslate.log.rowHeight` | `24` | 20–40 pixels. Graph lanes and keyboard navigation follow the row height. |
| `gitslate.log.columns` | `["refs","author","date"]` | Choose any of `hash`, `refs`, `author` and `date`. The subject is always visible. |

## Editor

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.inlineBlame.hoverDelay` | `0` | Wait 0–2000 ms after VS Code’s own hover delay. Moving away cancels the request. |
| `gitslate.editor.heatmapMode` | `"age"` | Show this coloring mode first in the heatmap picker. `age`, `author`, `commit` |
| `gitslate.inlineBlame.enabled` | `true` | Show inline Git Blame annotation at the end of the active cursor line. |
| `gitslate.inlineBlame.hoverDiff` | `true` | Show a compact diff when hovering over the active line. |
| `gitslate.codeLens.enabled` | `false` | Show Git authors and recent changes above functions and types. |
| `gitslate.inlineBlame.format` | `"full"` | Fields and layout shown in the inline Git Blame annotation. `full`, `hashFull`, `compact`, `authorOnly`, `summaryOnly` |
| `gitslate.inlineBlame.dateFormat` | `"short"` | Date format displayed in inline Git Blame annotations. `short`, `relative`, `iso` |
| `gitslate.inlineBlame.maxSummaryLength` | `64` | Maximum commit subject length shown in inline Git Blame (20–160 characters). |
| `gitslate.inlineBlame.showUncommitted` | `true` | Show an inline annotation on lines with uncommitted working-tree changes. |
| `gitslate.inlineBlame.hideOnEmptyLines` | `false` | Hide inline Git Blame when the cursor is on a blank or whitespace-only line. |
| `gitslate.inlineBlame.fontStyle` | `"normal"` | Font style used for inline Git Blame text. `normal`, `italic` |
| `gitslate.inlineBlame.opacity` | `100` | Opacity percentage of inline Git Blame text (20–100%). |
| `gitslate.inlineBlame.marginCh` | `4` | Spacing in characters between the end of the code line and inline Git Blame (2–16 ch). |

## Diff Viewer

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.diff.contextLines` | `3` | Unchanged lines before and after each diff hunk. This does not alter sidebar hunk assignments. 1–30 |
| `gitslate.diff.wordHighlight` | `true` | Highlight changed words and characters in paired lines. |
| `gitslate.diff.wrapLines` | `true` | Wrap long code lines in unified and side-by-side views without editing the file. |
| `gitslate.diff.defaultScope` | `"single"` | Default browsing mode when opening Combined Diff. `single`, `all` |
| `gitslate.diff.defaultLayout` | `"unified"` | Default layout for Combined Diff (unified or split). `unified`, `split` |
| `gitslate.diff.ignoreWhitespace` | `false` | Ignore whitespace changes (-w) when rendering diffs. |
| `gitslate.diff.maxFileSizeKB` | `512` | Single-file diff size guard threshold in KB. 64–4096 |

## Branches

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.branches.protectedPatterns` | `[]` | Additional local names or prefixes ending in `/*`, such as `hotfix/*`, to preserve during cleanup. Built-in protection stays active. |
| `gitslate.branches.cleanupSelection` | `"merged"` | Preselect all eligible branches (`merged`), just those with a missing upstream (`gone`), or none (`manual`). Deletion requires confirmation. |

## Sync & Worktrees

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.submodules.openInNewWindow` | `true` | When disabled, open the submodule in the current VS Code window. |
| `gitslate.sync.pullStrategy` | `"default"` | `default` follows Git configuration. `rebase` rebases on pull. `ff-only` requires a fast-forward. |
| `gitslate.sync.autoFetchIntervalMinutes` | `0` | Background auto-fetch interval in minutes (0 disables auto-fetch). 0–120 |
| `gitslate.worktree.copyIgnoredFiles` | `[".clangd","compile_commands.json",".env"]` | Relative paths to copy when creating a worktree. Remove `.env` if it contains credentials. |

## Appearance & Performance

| Key | Default (JSON) | Effect and accepted values |
| --- | --- | --- |
| `gitslate.appearance.compact` | `false` | Reduce spacing in the sidebar and settings. The log has its own row height setting. |
| `gitslate.appearance.animations` | `true` | Enable transitions and animations in GitSlate panels. The system reduced motion preference still applies. |
| `gitslate.performance.largeRepository` | `false` | Use smaller log and timeline pages and skip the total commit count to reduce initial work. |
| `gitslate.statusBar.showWorktree` | `true` | Show the GitSlate Worktree switcher item in the status bar. |
| `gitslate.statusBar.showDiff` | `true` | Show the GitSlate Combined Diff item in the status bar. |
| `gitslate.statusBar.showLog` | `true` | Show the GitSlate Git Log item in the status bar. |
| `gitslate.autoRefresh.enabled` | `true` | Automatically refresh repository status when working-tree files change. |
| `gitslate.git.path` | `""` | Path to the Git executable. Leave empty to use PATH. Excluded from import and export. |

[Shortcuts](shortcuts.md) · [FAQ](faq.md)
