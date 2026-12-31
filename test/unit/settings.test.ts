import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Uri } from 'vscode';
import type {
  ExtToSettingsWebviewMessage,
  SettingsWebviewMessage,
} from '../../src/shared/protocol.js';
import {
  BRANCH_COLOR_THEMES,
  getBranchColorTheme,
} from '../../src/shared/branchThemes.js';
import {
  DEFAULT_SETTINGS,
  sanitizeSettingValue,
  settingValuesEqual,
} from '../../src/shared/settings.js';
import { formatBlameIsoDate } from '../../src/git/timeFormat.js';

const hoisted = vi.hoisted(() => {
  const globalStore = new Map<string, unknown>();
  const workspaceStore = new Map<string, unknown>();
  const messages: ExtToSettingsWebviewMessage[] = [];
  const configListeners = new Set<(e: { affectsConfiguration: (section: string) => boolean }) => void>();
  let receive: ((msg: SettingsWebviewMessage) => void) | undefined;
  let hasWorkspace = true;

  return {
    globalStore,
    workspaceStore,
    messages,
    configListeners,
    getReceive: () => receive,
    setReceive: (fn: (msg: SettingsWebviewMessage) => void) => {
      receive = fn;
    },
    getHasWorkspace: () => hasWorkspace,
    setHasWorkspace: (val: boolean) => {
      hasWorkspace = val;
    },
    executeCommand: vi.fn(),
    showWarningMessage: vi.fn(),
    probeGitVersion: vi.fn(),
  };
});

vi.mock('vscode', () => ({
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
  },
  ViewColumn: { Active: 1 },
  Uri: { joinPath: vi.fn(() => ({})) },
  commands: {
    executeCommand: (...args: unknown[]) => hoisted.executeCommand(...args),
  },
  workspace: {
    get workspaceFolders() {
      return hoisted.getHasWorkspace() ? [{ name: 'demo-ws' }] : [];
    },
    get name() {
      return hoisted.getHasWorkspace() ? 'demo-ws' : undefined;
    },
    onDidChangeConfiguration: (
      listener: (e: { affectsConfiguration: (section: string) => boolean }) => void,
    ) => {
      hoisted.configListeners.add(listener);
      return { dispose: () => hoisted.configListeners.delete(listener) };
    },
    onDidChangeWorkspaceFolders: vi.fn(() => ({ dispose: vi.fn() })),
    getConfiguration: () => ({
      get: (key: string) => {
        if (hoisted.workspaceStore.has(key)) return hoisted.workspaceStore.get(key);
        if (hoisted.globalStore.has(key)) return hoisted.globalStore.get(key);
        return DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS];
      },
      inspect: (key: string) => ({
        globalValue: hoisted.globalStore.get(key),
        workspaceValue: hoisted.workspaceStore.get(key),
      }),
      update: async (key: string, value: unknown, target: number) => {
        const store = target === 2 ? hoisted.workspaceStore : hoisted.globalStore;
        if (value === undefined) {
          store.delete(key);
        } else {
          store.set(key, value);
        }
        for (const listener of hoisted.configListeners) {
          listener({ affectsConfiguration: (section) => section === 'gitslate' || section.startsWith('gitslate.') });
        }
      },
    }),
  },
  window: {
    showWarningMessage: (...args: unknown[]) => hoisted.showWarningMessage(...args),
    createWebviewPanel: () => ({
      reveal: vi.fn(),
      dispose: vi.fn(),
      onDidDispose: vi.fn(),
      webview: {
        html: '',
        onDidReceiveMessage: (listener: (msg: SettingsWebviewMessage) => void) => {
          hoisted.setReceive(listener);
        },
        postMessage: (msg: ExtToSettingsWebviewMessage) => {
          hoisted.messages.push(msg);
          return Promise.resolve(true);
        },
      },
    }),
  },
}));

vi.mock('../../src/views/webviewHtml.js', () => ({ buildWebviewHtml: () => '' }));
vi.mock('../../src/git/runner.js', () => ({
  probeGitVersion: (...args: unknown[]) => hoisted.probeGitVersion(...args),
}));

import { SettingsPanelManager } from '../../src/views/settingsPanelManager.js';

describe('settings schema & sanitization', () => {
  it('sanitizes enums, clamps numeric ranges, and deduplicates string lists', () => {
    expect(sanitizeSettingValue('commitMode', 'invalid')).toBe('changelist');
    expect(sanitizeSettingValue('sidebar.activityBadge', 'active')).toBe('active');
    expect(sanitizeSettingValue('sidebar.showWorktrees', false)).toBe(false);
    expect(sanitizeSettingValue('sidebar.showStashes', 'bad')).toBe(true);
    expect(sanitizeSettingValue('sidebar.showBranches', false)).toBe(false);
    expect(sanitizeSettingValue('sidebar.showTimeline', false)).toBe(false);
    expect(sanitizeSettingValue('sidebar.showInspectTab', false)).toBe(false);
    expect(sanitizeSettingValue('graph.colorTheme', 'tokyo')).toBe('tokyo');
    expect(sanitizeSettingValue('graph.colorTheme', 'unknown-theme')).toBe('adaptive');
    expect(BRANCH_COLOR_THEMES).toHaveLength(8);
    expect(getBranchColorTheme('cyberpunk').colors).toHaveLength(8);
    expect(getBranchColorTheme('adaptive').colors).toBeNull();
    expect(getBranchColorTheme('missing').id).toBe('adaptive');
    expect(sanitizeSettingValue('inlineBlame.maxSummaryLength', 999)).toBe(160);
    expect(sanitizeSettingValue('inlineBlame.maxSummaryLength', 5)).toBe(20);
    expect(sanitizeSettingValue('inlineBlame.format', 'hashFull')).toBe('hashFull');
    expect(sanitizeSettingValue('inlineBlame.format', 'bogus')).toBe('full');
    expect(sanitizeSettingValue('inlineBlame.fontStyle', 'italic')).toBe('italic');
    expect(sanitizeSettingValue('inlineBlame.opacity', 5)).toBe(20);
    expect(sanitizeSettingValue('inlineBlame.opacity', 150)).toBe(100);
    expect(sanitizeSettingValue('inlineBlame.marginCh', 1)).toBe(2);
    expect(sanitizeSettingValue('inlineBlame.marginCh', 40)).toBe(16);
    expect(sanitizeSettingValue('inlineBlame.hideOnEmptyLines', true)).toBe(true);
    expect(sanitizeSettingValue('inlineBlame.showUncommitted', false)).toBe(false);
    expect(sanitizeSettingValue('diff.maxFileSizeKB', 8192)).toBe(4096);
    expect(sanitizeSettingValue('sync.autoFetchIntervalMinutes', -10)).toBe(0);
    expect(
      sanitizeSettingValue('worktree.copyIgnoredFiles', [' .env ', '', '.env', '.clangd']),
    ).toEqual(['.env', '.clangd']);
    expect(sanitizeSettingValue('git.path', '  /opt/homebrew/bin/git  ')).toBe(
      '/opt/homebrew/bin/git',
    );
    expect(settingValuesEqual('worktree.copyIgnoredFiles', ['.env'], ['.env'])).toBe(true);
    expect(settingValuesEqual('worktree.copyIgnoredFiles', ['.env'], ['.clangd'])).toBe(false);
  });

  it('formats ISO blame dates cleanly', () => {
    const ts = Math.floor(new Date(2026, 11, 28, 10, 0, 0).getTime() / 1000);
    expect(formatBlameIsoDate(ts)).toBe('2026-12-28');
  });
});

describe('SettingsPanelManager bidirectional sync', () => {
  let manager: SettingsPanelManager;

  beforeEach(() => {
    hoisted.globalStore.clear();
    hoisted.workspaceStore.clear();
    hoisted.messages.length = 0;
    hoisted.configListeners.clear();
    hoisted.setHasWorkspace(true);
    hoisted.executeCommand.mockReset();
    hoisted.showWarningMessage.mockReset();
    hoisted.probeGitVersion.mockReset();
    manager = new SettingsPanelManager({} as Uri);
  });

  it('updates global and workspace scopes, resets overrides, and syncs external config changes', async () => {
    manager.open();
    hoisted.getReceive()?.({ type: 'ready' });
    expect(hoisted.messages.at(-1)).toMatchObject({
      type: 'state',
      state: { scope: 'global', hasWorkspace: true, workspaceName: 'demo-ws' },
    });

    // Update global setting
    hoisted.getReceive()?.({
      type: 'updateSetting',
      key: 'inlineBlame.dateFormat',
      value: 'iso',
      scope: 'global',
    });
    await vi.waitFor(() => expect(hoisted.globalStore.get('inlineBlame.dateFormat')).toBe('iso'));

    // Switch to workspace scope and set workspace override
    hoisted.getReceive()?.({ type: 'setScope', scope: 'workspace' });
    hoisted.getReceive()?.({
      type: 'updateSetting',
      key: 'diff.ignoreWhitespace',
      value: true,
      scope: 'workspace',
    });
    await vi.waitFor(() => expect(hoisted.workspaceStore.get('diff.ignoreWhitespace')).toBe(true));

    const snap = manager.buildSnapshot();
    expect(snap.scope).toBe('workspace');
    expect(snap.values['inlineBlame.dateFormat'].globalValue).toBe('iso');
    expect(snap.values['diff.ignoreWhitespace'].workspaceValue).toBe(true);
    expect(snap.values['diff.ignoreWhitespace'].effective).toBe(true);

    // Reset single setting in workspace scope
    hoisted.getReceive()?.({
      type: 'resetSetting',
      key: 'diff.ignoreWhitespace',
      scope: 'workspace',
    });
    await vi.waitFor(() => expect(hoisted.workspaceStore.has('diff.ignoreWhitespace')).toBe(false));

    // Probe git path
    hoisted.probeGitVersion.mockResolvedValueOnce({ ok: true, text: 'git version 2.47.0 (git)' });
    hoisted.getReceive()?.({ type: 'testGitPath', path: '' });
    await vi.waitFor(() =>
      expect(hoisted.messages.at(-1)).toEqual({
        type: 'gitProbeResult',
        ok: true,
        text: 'git version 2.47.0 (git)',
      }),
    );

    // Open native JSON for workspace
    hoisted.getReceive()?.({ type: 'openNativeJson', scope: 'workspace' });
    await vi.waitFor(() =>
      expect(hoisted.executeCommand).toHaveBeenCalledWith(
        'workbench.action.openWorkspaceSettingsFile',
      ),
    );
  });
});
