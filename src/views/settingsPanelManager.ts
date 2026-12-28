import * as vscode from 'vscode';
import type {
  ExtToSettingsWebviewMessage,
  SettingsWebviewMessage,
} from '../shared/protocol.js';
import {
  ALL_SETTING_KEYS,
  isSettingKey,
  sanitizeSettingValue,
  type GitSlateSettings,
  type SettingKey,
  type SettingsInspectionMap,
  type SettingsPanelSnapshot,
  type SettingsScope,
} from '../shared/settings.js';
import { probeGitVersion } from '../git/runner.js';
import { buildWebviewHtml } from './webviewHtml.js';

export interface SerializedSettingsState {
  scope?: SettingsScope;
}

export class SettingsPanelManager implements vscode.Disposable {
  public static readonly viewType = 'gitslate.settings';

  private panel: vscode.WebviewPanel | undefined;
  private scope: SettingsScope = 'global';
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly extensionUri: vscode.Uri) {
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (this.panel && e.affectsConfiguration('gitslate')) {
          this.pushState();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        if (this.panel) {
          this.pushState();
        }
      }),
    );
  }

  open(scope?: SettingsScope): void {
    if (scope) {
      this.scope = scope;
    }
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      this.pushState();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      SettingsPanelManager.viewType,
      'GitSlate 设置',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
      },
    );
    this.attachPanel(panel);
  }

  deserialize(panel: vscode.WebviewPanel, state?: SerializedSettingsState): void {
    if (state?.scope === 'global' || state?.scope === 'workspace') {
      this.scope = state.scope;
    }
    this.attachPanel(panel);
  }

  private attachPanel(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'gitslate-activity.svg');
    panel.webview.html = buildWebviewHtml(panel.webview, this.extensionUri, 'settings', 'GitSlate 设置');

    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
      }
    });

    panel.webview.onDidReceiveMessage((msg: SettingsWebviewMessage) => {
      void this.handleMessage(msg);
    });
  }

  buildSnapshot(): SettingsPanelSnapshot {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const hasWorkspace = folders.length > 0;
    const workspaceName = vscode.workspace.name ?? folders[0]?.name ?? null;

    if (!hasWorkspace && this.scope === 'workspace') {
      this.scope = 'global';
    }

    const cfg = vscode.workspace.getConfiguration('gitslate');
    const values = {} as SettingsInspectionMap;

    for (const key of ALL_SETTING_KEYS) {
      const inspected = cfg.inspect<GitSlateSettings[typeof key]>(key);
      const effective = sanitizeSettingValue(key, cfg.get(key));
      const entry: {
        effective: GitSlateSettings[typeof key];
        globalValue?: GitSlateSettings[typeof key];
        workspaceValue?: GitSlateSettings[typeof key];
      } = { effective };

      if (inspected?.globalValue !== undefined) {
        entry.globalValue = sanitizeSettingValue(key, inspected.globalValue);
      }
      if (inspected?.workspaceValue !== undefined) {
        entry.workspaceValue = sanitizeSettingValue(key, inspected.workspaceValue);
      }

      (values as Record<SettingKey, unknown>)[key] = entry;
    }

    return {
      scope: this.scope,
      hasWorkspace,
      workspaceName,
      values,
    };
  }

  private pushState(): void {
    if (!this.panel) {
      return;
    }
    const msg: ExtToSettingsWebviewMessage = {
      type: 'state',
      state: this.buildSnapshot(),
    };
    void this.panel.webview.postMessage(msg);
  }

  private postToast(level: 'info' | 'error', text: string): void {
    if (!this.panel) return;
    void this.panel.webview.postMessage({
      type: 'toast',
      level,
      text,
    } satisfies ExtToSettingsWebviewMessage);
  }

  private resolveTarget(scope: SettingsScope): vscode.ConfigurationTarget {
    if (scope === 'workspace' && (vscode.workspace.workspaceFolders?.length ?? 0) > 0) {
      return vscode.ConfigurationTarget.Workspace;
    }
    return vscode.ConfigurationTarget.Global;
  }

  private async handleMessage(msg: SettingsWebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.pushState();
        return;

      case 'setScope': {
        const hasWorkspace = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
        this.scope = msg.scope === 'workspace' && hasWorkspace ? 'workspace' : 'global';
        this.pushState();
        return;
      }

      case 'updateSetting': {
        if (!isSettingKey(msg.key)) {
          return;
        }
        try {
          const sanitized = sanitizeSettingValue(msg.key, msg.value);
          const target = this.resolveTarget(msg.scope);
          await vscode.workspace.getConfiguration('gitslate').update(msg.key, sanitized, target);
          this.pushState();
        } catch (err) {
          this.postToast('error', `保存设置失败：${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      case 'resetSetting': {
        if (!isSettingKey(msg.key)) {
          return;
        }
        try {
          const target = this.resolveTarget(msg.scope);
          await vscode.workspace.getConfiguration('gitslate').update(msg.key, undefined, target);
          this.pushState();
        } catch (err) {
          this.postToast('error', `重置失败：${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      case 'resetAll': {
        const scopeLabel = msg.scope === 'workspace' ? '当前工作区' : '全局（用户）';
        const confirm = await vscode.window.showWarningMessage(
          `确定要清除 GitSlate 在「${scopeLabel}」中的所有自定义配置并恢复默认值吗？`,
          { modal: true },
          '恢复默认',
        );
        if (confirm !== '恢复默认') {
          return;
        }
        try {
          const cfg = vscode.workspace.getConfiguration('gitslate');
          const target = this.resolveTarget(msg.scope);
          for (const key of ALL_SETTING_KEYS) {
            const inspected = cfg.inspect(key);
            const hasOverride =
              msg.scope === 'workspace'
                ? inspected?.workspaceValue !== undefined
                : inspected?.globalValue !== undefined;
            if (hasOverride) {
              await cfg.update(key, undefined, target);
            }
          }
          this.pushState();
          this.postToast('info', `已恢复${scopeLabel}的默认设置`);
        } catch (err) {
          this.postToast('error', `恢复默认失败：${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      case 'openNativeJson': {
        if (msg.scope === 'workspace' && (vscode.workspace.workspaceFolders?.length ?? 0) > 0) {
          try {
            await vscode.commands.executeCommand('workbench.action.openWorkspaceSettingsFile');
            return;
          } catch {
            // Fall back to user settings.json if workspace settings command unavailable
          }
        }
        await vscode.commands.executeCommand('workbench.action.openSettingsJson');
        return;
      }

      case 'testGitPath': {
        const res = await probeGitVersion(msg.path);
        void this.panel?.webview.postMessage({
          type: 'gitProbeResult',
          ok: res.ok,
          text: res.text,
        } satisfies ExtToSettingsWebviewMessage);
        return;
      }
    }
  }

  dispose(): void {
    this.panel?.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
