import { tr } from '../shared/i18n.js';
import * as vscode from 'vscode';

export async function openGuide(extensionUri: vscode.Uri, topic?: string): Promise<void> {
  const chapters = [
    { id: 'getting-started', label: tr('快速入门') },
    { id: 'changelists', label: tr('变更列表与部分提交') },
    { id: 'git-log', label: tr('提交图与历史搜索') },
    { id: 'diff', label: tr('合并差异与逐行操作') },
    { id: 'blame', label: tr('行历史、归属与热力图') },
    { id: 'rebase', label: tr('交互式变基与恢复') },
    { id: 'shelves', label: tr('搁置架、贮藏与补丁') },
    { id: 'settings', label: tr('设置与配置迁移') },
    { id: 'shortcuts', label: tr('快捷键和命令') },
    { id: 'faq', label: tr('常见问题') },
  ];
  const chapter = topic
    ? chapters.find((item) => item.id === topic)
    : await vscode.window.showQuickPick(chapters, { title: tr('GitSlate 使用指南') });
  if (!chapter) return;
  const folder = vscode.env.language.startsWith('zh') ? 'docs' : 'docs/en';
  const uri = vscode.Uri.joinPath(extensionUri, folder, `${chapter.id}.md`);
  try {
    await vscode.commands.executeCommand('markdown.showPreview', uri);
  } catch {
    await vscode.window.showTextDocument(uri, { preview: true });
  }
}
