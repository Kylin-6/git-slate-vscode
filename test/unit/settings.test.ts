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
    readFile: vi.fn(),
    writeFile: vi.fn(),
    writable: vi.fn(),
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
    fs: { readFile: hoisted.readFile, writeFile: hoisted.writeFile },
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
        hoisted.writable(key);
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
    showOpenDialog: async () => [{}],
    showSaveDialog: async () => ({}),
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
    hoisted.writable.mockReset();
    hoisted.readFile.mockReset();
    hoisted.writeFile.mockReset();
    hoisted.probeGitVersion.mockReset();
    manager = new SettingsPanelManager({} as Uri);
  });

  it('imports only confirmed scoped overrides and exports without changing unrelated preferences', async () => {
    manager.open('workspace');
    hoisted.globalStore.set('log.rowHeight', 26);
    hoisted.workspaceStore.set('git.path', '/local/git');
    hoisted.readFile.mockResolvedValue(Buffer.from('{"gitslate.log.rowHeight":32}'));
    const message = { type: 'importSettings', scope: 'workspace' } as const;
    hoisted.getReceive()?.(message);
    await vi.waitFor(() => expect(hoisted.showWarningMessage).toHaveBeenCalledOnce());
    expect(hoisted.workspaceStore.has('log.rowHeight')).toBe(false);
    hoisted.showWarningMessage.mockResolvedValueOnce('导入设置');
    hoisted.getReceive()?.(message);
    await vi.waitFor(() => expect(hoisted.workspaceStore.get('log.rowHeight')).toBe(32));
    expect(hoisted.globalStore.get('log.rowHeight')).toBe(26);
    hoisted.getReceive()?.({ type: 'exportSettings', scope: 'workspace' });
    await vi.waitFor(() => expect(hoisted.writeFile).toHaveBeenCalledOnce());
    expect(JSON.parse(hoisted.writeFile.mock.calls[0][1].toString())).toEqual({ 'gitslate.log.rowHeight': 32 });
  });

  it('restores old overrides if a later imported setting fails and never falls back to user scope', async () => {
    manager.open('workspace');
    hoisted.workspaceStore.set('log.rowHeight', 30);
    hoisted.readFile.mockResolvedValue(Buffer.from('{"gitslate.log.rowHeight":32,"gitslate.appearance.compact":true}'));
    hoisted.showWarningMessage.mockResolvedValue('导入设置');
    hoisted.writable.mockImplementation((key) => {
      if (key === 'appearance.compact') throw new Error('read-only');
    });
    hoisted.getReceive()?.({ type: 'importSettings', scope: 'workspace' });
    await vi.waitFor(() => expect(hoisted.messages.at(-1)).toMatchObject({ type: 'toast', level: 'error' }));
    expect(hoisted.writable).toHaveBeenCalledTimes(3);
    expect(hoisted.workspaceStore.get('log.rowHeight')).toBe(30);
    hoisted.setHasWorkspace(false);
    hoisted.getReceive()?.({ type: 'updateSetting', scope: 'workspace', key: 'log.rowHeight', value: 28 });
    expect(hoisted.globalStore.size).toBe(0);
  });

  it('publishes a single snapshot per batch and skips unchanged overrides', async () => {
    manager.open('workspace');
    hoisted.workspaceStore.set('log.columns', ['date']);
    hoisted.readFile.mockResolvedValue(Buffer.from(JSON.stringify({
      'gitslate.log.columns': ['date'],
      'gitslate.log.rowHeight': 28,
      'gitslate.appearance.compact': true,
    })));
    hoisted.showWarningMessage.mockResolvedValueOnce('导入设置').mockResolvedValueOnce('恢复默认');
    hoisted.getReceive()?.({ type: 'importSettings', scope: 'workspace' });
    await vi.waitFor(() => expect(hoisted.messages.at(-1)).toMatchObject({ type: 'toast', level: 'info' }));
    expect(hoisted.writable).toHaveBeenCalledTimes(2);
    expect(hoisted.messages.filter(m => m.type === 'state')).toHaveLength(1);
    hoisted.messages.length = 0;
    hoisted.getReceive()?.({ type: 'resetAll', scope: 'workspace' });
    await vi.waitFor(() => expect(hoisted.messages.at(-1)).toMatchObject({ type: 'toast', level: 'info' }));
    expect(hoisted.workspaceStore.size).toBe(0);
    expect(hoisted.messages.filter(m => m.type === 'state')).toHaveLength(1);
  });

  it('continues restoring overrides after one rollback fails and reports the affected key', async () => {
    manager.open();
    hoisted.globalStore.set('log.rowHeight', 30);
    hoisted.readFile.mockResolvedValue(Buffer.from(JSON.stringify({
      'gitslate.log.rowHeight': 26,
      'gitslate.diff.wrapLines': false,
      'gitslate.appearance.compact': true,
    })));
    hoisted.showWarningMessage.mockResolvedValue('导入设置');
    hoisted.writable.mockImplementation((key) => {
      if (key === 'appearance.compact') throw new Error('read-only');
      if (key === 'diff.wrapLines' && hoisted.globalStore.has(key)) throw new Error('locked');
    });
    hoisted.getReceive()?.({ type: 'importSettings', scope: 'global' });
    await vi.waitFor(() => expect(hoisted.messages.at(-1)).toMatchObject({ type: 'toast', level: 'error' }));
    expect(hoisted.globalStore.get('log.rowHeight')).toBe(30);
    expect(hoisted.messages.at(-1)).toMatchObject({ text: expect.stringContaining('gitslate.diff.wrapLines') });
    expect(hoisted.messages.filter(m => m.type === 'state')).toHaveLength(1);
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
