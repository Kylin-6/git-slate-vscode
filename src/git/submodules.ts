import { tr } from '../shared/i18n.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { runGit } from './runner.js';
import type { SubmoduleInfo } from '../shared/protocol.js';

export async function checkModulePath(root: string, relative: string): Promise<string> {
  const parts = relative.split('/');
  if (/^[\-/:]|^[a-z]:|[\\\0\r\n]/i.test(relative) ||
      parts.some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw new Error(tr('请使用仓库内的相对目录路径'));
  }
  let file = root;
  for (const part of parts) {
    file = path.join(file, part);
    const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat && !stat.isDirectory()) throw new Error(tr('子模块路径不是普通目录：{0}', relative));
  }
  return file;
}

/** Called only when opening the submodule view, never on a normal status refresh. */
export async function listSubmodules(root: string): Promise<SubmoduleInfo[]> {
  const config = path.join(root, '.gitmodules');
  const exists = await fs.lstat(config).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!exists) return [];
  if (!exists.isFile()) throw new Error(tr('.gitmodules 不是普通文件'));
  const result = await runGit([
    'config', '--null', '--no-includes', '--file', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$',
  ], { cwd: root, allowNonZeroExit: true });
  if (result.exitCode > 1) throw new Error(result.stderr);
  const paths = result.stdout.split('\0').filter(Boolean).map((s) => s.slice(s.indexOf('\n') + 1));
  if (!paths.length) return [];
  const entries = await runGit(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...paths], { cwd: root });
  const index = new Map<string, { expected: string; conflicted: boolean }>();
  for (const record of entries.stdout.split('\0')) {
    const match = /^160000 ([a-f0-9]+) (\d)\t([\s\S]+)$/.exec(record);
    if (match) index.set(match[3], { expected: match[1], conflicted: match[2] !== '0' });
  }
  const modules: SubmoduleInfo[] = [];
  for (const relative of paths) {
    const target = index.get(relative);
    if (!target) continue;
    const cwd = await checkModulePath(root, relative);
    const info: SubmoduleInfo = { path: relative, ...target, dirty: false };
    modules.push(info);
    const git = await fs.lstat(path.join(cwd, '.git')).catch(() => undefined);
    if (!git) continue;
    if (git.isSymbolicLink()) throw new Error(tr('跳过符号链接：{0}/.git', relative));
    const status = await runGit([
      '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '-z',
      '--untracked-files=normal', '--ignore-submodules=all',
    ], { cwd });
    for (const field of status.stdout.split('\0')) {
      if (field.startsWith('# branch.oid ')) info.current = field.slice(13);
      else if (field && !field.startsWith('#')) info.dirty = true;
    }
  }
  return modules;
}

export async function updateSubmodule(
  root: string, selected: SubmoduleInfo, action: 'sync' | 'update',
): Promise<void> {
  const fresh = (await listSubmodules(root)).find((s) => s.path === selected.path);
  if (!fresh || fresh.conflicted || fresh.expected !== selected.expected || fresh.current !== selected.current) {
    throw new Error(tr('子模块状态已变化或有冲突，请刷新后重试'));
  }
  if (action === 'update' && fresh.dirty) throw new Error(tr('子模块有未提交的改动，请先提交或贮藏'));
  const args = action === 'sync' ? ['sync'] : ['update', '--init', '--checkout'];
  await runGit(['--literal-pathspecs', '-c', 'protocol.ext.allow=never', 'submodule', ...args, '--', selected.path],
    { cwd: root, timeoutMs: 300_000 });
}

export async function addSubmodule(root: string, url: string, relative: string): Promise<void> {
  if (!/^(?:https:\/\/[^/\s]+\/|ssh:\/\/[^/\s]+\/|git@[\w.-]+:)[^\s]+$/.test(url)) {
    throw new Error(tr('请使用 HTTPS 或 SSH 仓库地址'));
  }
  const target = await checkModulePath(root, relative);
  if (await fs.lstat(target).then(() => true, () => false)) throw new Error(tr('目标目录已存在'));
  await runGit(['-c', 'protocol.ext.allow=never', 'submodule', 'add', '--', url, relative],
    { cwd: root, timeoutMs: 300_000 });
}
