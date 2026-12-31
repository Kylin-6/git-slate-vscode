import { tr } from '../shared/i18n.js';
import { runGit } from './runner.js';
import { referenceKind, referencePattern } from '../shared/references.js';

export function parseRemote(raw: string) {
  const match = /^(?:(?:https?|ssh):\/\/(?:[^/@]+@)?|git@)(github\.com|gitlab\.com|gitee\.com)[:/](.+)$/i.exec(raw.trim());
  if (!match) return;
  const host = match[1].toLowerCase();
  const parts = match[2].replace(/\/$/, '').replace(/\.git$/, '').split('/');
  if (parts.length < 2 || parts.some((p) => !/^[\w.-]+$/.test(p) || p === '..' || p === '.')) return;
  const base = `https://${host}/${parts.join('/')}`;
  return { base: host === 'gitlab.com' ? base + '/-' : base, host };
}

export async function getRemote(root: string) {
  const { stdout } = await runGit(['remote', 'get-url', 'origin'], { cwd: root, allowNonZeroExit: true });
  const remote = parseRemote(stdout);
  if (!remote) throw new Error(tr('需要 GitHub、GitLab 或 Gitee 的 origin 地址'));
  return remote;
}

type Remote = NonNullable<ReturnType<typeof parseRemote>>;

export function referenceUrl(remote: Remote, reference: string): string {
  if (reference.match(referencePattern)?.[0] !== reference) throw new Error(tr('无效的引用'));
  const id = reference.match(/\d+$/)![0];
  let section = 'issues';
  if (referenceKind(reference) === 'pull') {
    section = remote.host === 'gitlab.com' ? 'merge_requests' : remote.host === 'gitee.com' ? 'pulls' : 'pull';
  }
  return `${remote.base}/${section}/${id}`;
}

export function fileUrl(remote: Remote, ref: string, path: string, start: number, end: number): string {
  const encode = (s: string) => s.split('/').map(encodeURIComponent).join('/');
  const range = end > start ? (remote.host === 'github.com' ? '-L' : '-') + end : '';
  return `${remote.base}/blob/${encode(ref)}/${encode(path)}#L${start}${range}`;
}
