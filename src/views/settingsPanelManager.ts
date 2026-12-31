import { tr } from '../shared/i18n.js';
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
import { exportSettings, parseSettingsFile } from '../shared/settingsFile.js';
import { probeGitVersion } from '../git/runner.js';
import { buildWebviewHtml } from './webviewHtml.js';

export interface SerializedSettingsState {
  scope?: SettingsScope;
}

export class SettingsPanelManager implements vscode.Disposable {
  public static readonly viewType = 'gitslate.settings';

  private panel: vscode.WebviewPanel | undefined;
  private scope: SettingsScope = 'global';
  private applyingBatch = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly extensionUri: vscode.Uri) {
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (this.panel && !this.applyingBatch && e.affectsConfiguration('gitslate')) {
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
      tr('GitSlate 设置'),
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
    panel.webview.html = buildWebviewHtml(panel, this.extensionUri, 'settings', tr('GitSlate 设置'));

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
    if (scope === 'global') return vscode.ConfigurationTarget.Global;
    if (!vscode.workspace.workspaceFolders?.length) throw new Error(tr('工作区已关闭，请重新选择设置范围'));
    return vscode.ConfigurationTarget.Workspace;
  }

  private async transferSettings(scope: SettingsScope, importing: boolean): Promise<void> {
    this.resolveTarget(scope);
    const filters = { JSON: ['json'] };
    const scopeLabel = scope === 'workspace' ? tr('当前工作区') : tr('用户');
    const field = scope === 'workspace' ? 'workspaceValue' : 'globalValue';
    if (!importing) {
      const values = this.buildSnapshot().values;
      const json = exportSettings(Object.fromEntries(ALL_SETTING_KEYS.map((k) => [k, values[k][field]])));
      if (json.trim() === '{}') throw new Error(tr('当前范围没有可导出的自定义设置'));
      const uri = await vscode.window.showSaveDialog({ title: tr('导出 GitSlate 设置'), filters });
      if (!uri) return;
      await vscode.workspace.fs.writeFile(uri, Buffer.from(json));
      this.postToast('info', tr('已导出{0}设置，未包含 Git 路径', scopeLabel));
      return;
    }

    const [uri] = await vscode.window.showOpenDialog({ title: tr('导入 GitSlate 设置'), filters, canSelectMany: false }) ?? [];
    if (!uri) return;
    const settings = parseSettingsFile(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
    const keys = ALL_SETTING_KEYS.filter((key) => settings[key] !== undefined);
    const detail = keys.map((k) => `gitslate.${k} = ${JSON.stringify(settings[k])}`).join('\n');
    const answer = await vscode.window.showWarningMessage(
      tr('将 {0} 项设置导入「{1}」？', keys.length, scopeLabel),
      { modal: true, detail: tr('文件中的同名设置将覆盖当前值，其他设置保留。\n\n{0}', detail) }, tr('导入设置'),
    );
    if (answer !== tr('导入设置')) return;
    await this.applyBatch(scope, keys, settings);
    this.postToast('info', tr('已导入 {0} 项设置', keys.length));
  }

  private async applyBatch(
    scope: SettingsScope, keys: readonly SettingKey[], values: Partial<GitSlateSettings>,
  ): Promise<void> {
    if (this.scope !== scope) throw new Error(tr('设置范围已改变，请重试'));
    const target = this.resolveTarget(scope);
    const field = scope === 'workspace' ? 'workspaceValue' : 'globalValue';
    const cfg = vscode.workspace.getConfiguration('gitslate');
    const applied: { key: SettingKey; old: unknown }[] = [];
    this.applyingBatch = true;
    try {
      for (const key of keys) {
        const old = cfg.inspect(key)?.[field];
        if (JSON.stringify(old) === JSON.stringify(values[key])) continue;
        await cfg.update(key, values[key], target);
        applied.push({ key, old });
      }
    } catch (error) {
      const failed: string[] = [];
      for (const { key, old } of applied.reverse()) {
        try {
          await cfg.update(key, old, target);
        } catch {
          failed.push(`gitslate.${key}`);
        }
      }
      if (failed.length) throw new Error(tr('{0}。部分设置未能恢复，请检查 {1}', String(error), failed.join(', ')));
      throw error;
    } finally {
      this.applyingBatch = false;
      this.pushState();
    }
  }

  private async handleMessage(msg: SettingsWebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.pushState();
        return;

      case 'openGuide':
        await vscode.commands.executeCommand('gitslate.openGuide', 'settings');
        return;

      case 'importSettings':
      case 'exportSettings':
        try {
          await this.transferSettings(msg.scope, msg.type === 'importSettings');
        } catch (err) {
          this.postToast('error', err instanceof Error ? err.message : String(err));
        }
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
          this.postToast('error', tr('保存设置失败：{0}', err instanceof Error ? err.message : String(err)));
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
          this.postToast('error', tr('重置失败：{0}', err instanceof Error ? err.message : String(err)));
        }
        return;
      }

      case 'resetAll': {
        const scopeLabel = msg.scope === 'workspace' ? tr('当前工作区') : tr('全局（用户）');
        const confirm = await vscode.window.showWarningMessage(
          tr('确定要清除 GitSlate 在「{0}」中的所有自定义配置并恢复默认值吗？', scopeLabel),
          { modal: true },
          tr('恢复默认'),
        );
        if (confirm !== tr('恢复默认')) {
          return;
        }
        try {
          await this.applyBatch(msg.scope, ALL_SETTING_KEYS, {});
          this.postToast('info', tr('已恢复{0}的默认设置', scopeLabel));
        } catch (err) {
          this.postToast('error', tr('恢复默认失败：{0}', err instanceof Error ? err.message : String(err)));
        }
        return;
      }

      case 'openNativeJson': {
        try {
          this.resolveTarget(msg.scope);
          await vscode.commands.executeCommand(msg.scope === 'workspace'
            ? 'workbench.action.openWorkspaceSettingsFile' : 'workbench.action.openSettingsJson');
        } catch (err) {
          this.postToast('error', err instanceof Error ? err.message : String(err));
        }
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
