import * as vscode from 'vscode';
import { fetchRepo } from '../git/operations.js';
import { sanitizeSettingValue } from '../shared/settings.js';
import type { RepoStore } from '../state/store.js';

export class AutoFetchController implements vscode.Disposable {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly store: RepoStore) {
    this.reconfigure();
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitslate.sync.autoFetchIntervalMinutes')) {
          this.reconfigure();
        }
      }),
    );
  }

  private reconfigure(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    const minutes = sanitizeSettingValue(
      'sync.autoFetchIntervalMinutes',
      vscode.workspace.getConfiguration('gitslate').get('sync.autoFetchIntervalMinutes'),
    );
    if (minutes <= 0) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, minutes * 60_000);
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    const repos = this.store.getRepos();
    if (repos.length === 0) {
      return;
    }
    this.running = true;
    try {
      for (const repo of repos) {
        try {
          await fetchRepo(repo.root);
          await this.store.refreshRepo(repo.id);
        } catch {
          // Silent background fetch: ignore offline or auth failures
        }
      }
    } finally {
      this.running = false;
    }
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
