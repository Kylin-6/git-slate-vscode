import type { GitBranchItem } from '../../../src/shared/protocol';

export interface BranchTreeNode {
  name: string;
  fullPath: string;
  children: BranchTreeNode[];
  branch?: GitBranchItem;
}

export function buildBranchTree(branches: GitBranchItem[]): BranchTreeNode[] {
  const root: BranchTreeNode = { name: '', fullPath: '', children: [] };

  for (const br of branches) {
    // Keep current branch pinned at top level (like Winc) so it's always immediately visible
    if (br.isCurrent) {
      root.children.push({ name: br.name, fullPath: br.name, children: [], branch: br });
      continue;
    }
    const parts = br.name.split('/');
    let curr = root;
    let accum = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      if (i === parts.length - 1) {
        curr.children.push({ name: part, fullPath: accum, children: [], branch: br });
      } else {
        let dir = curr.children.find((c) => !c.branch && c.name === part);
        if (!dir) {
          dir = { name: part, fullPath: accum, children: [] };
          curr.children.push(dir);
        }
        curr = dir;
      }
    }
  }

  const sortNodes = (nodes: BranchTreeNode[]): BranchTreeNode[] =>
    nodes
      .map((n) => (n.branch ? n : { ...n, children: sortNodes(n.children) }))
      .sort((a, b) => {
        if (a.branch?.isCurrent) return -1;
        if (b.branch?.isCurrent) return 1;
        if (Boolean(a.branch) !== Boolean(b.branch)) return a.branch ? 1 : -1;
        return a.name.localeCompare(b.name);
      });

  return sortNodes(root.children);
}
