import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { readSetting } from '../configuration.js';

function appearance() {
  return {
    type: 'appearance',
    compact: readSetting('appearance.compact'),
    animations: readSetting('appearance.animations'),
  };
}

export function buildWebviewHtml(
  view: vscode.WebviewPanel | vscode.WebviewView,
  extensionUri: vscode.Uri,
  entryName: 'commit' | 'diff' | 'log' | 'settings',
  title: string,
): string {
  const { webview } = view;
  const initial = appearance();
  const listener = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('gitslate.appearance')) void webview.postMessage(appearance());
  });
  view.onDidDispose(() => listener.dispose());
  const nonce = crypto.randomBytes(16).toString('base64');
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview', `${entryName}.js`),
  );
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'style.css'),
  );

  return `<!DOCTYPE html>
<html lang="${vscode.env.language.startsWith('zh') ? 'zh-CN' : 'en'}" data-compact="${initial.compact}" data-animations="${initial.animations}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource} data:; img-src ${webview.cspSource} data:; script-src ${webview.cspSource} 'nonce-${nonce}';" />
  <title>${title}</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
