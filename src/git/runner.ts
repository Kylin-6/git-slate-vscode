import { tr } from '../shared/i18n.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface GitRunOptions {
  cwd: string;
  stdin?: string | Buffer;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBuffer?: number;
  allowNonZeroExit?: boolean;
}

export interface GitRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export class GitCommandError extends Error {
  readonly args: string[];
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;

  constructor(message: string, args: string[], exitCode: number, stdout: string, stderr: string) {
    super(message);
    this.name = 'GitCommandError';
    this.args = args;
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BUFFER = 32 * 1024 * 1024; // 32 MiB

let gitExecutable = 'git';

export function setGitExecutablePath(customPath: string): void {
  const trimmed = customPath.trim();
  gitExecutable = trimmed || 'git';
}

export function getGitExecutablePath(): string {
  return gitExecutable;
}

export function probeGitVersion(customPath?: string): Promise<{ ok: boolean; text: string }> {
  const executable = customPath?.trim() || gitExecutable;
  return new Promise((resolve) => {
    execFile(
      executable,
      ['--version'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const msg = (stderr || error.message || tr('无法执行 git')).trim();
          resolve({ ok: false, text: tr('检测失败（{0}）：{1}', executable, msg) });
          return;
        }
        const versionLine = (stdout || '').trim().split(/\r?\n/)[0] || 'git available';
        resolve({ ok: true, text: `${versionLine}（${executable}）` });
      },
    );
  });
}

// Git patches can contain arbitrary bytes even when Git classifies a file as text.
export async function readGitBytes(cwd: string, args: string[]): Promise<Buffer> {
  const { stdout } = await promisify(execFile)(gitExecutable, ['-c', 'core.quotepath=false', ...args], {
    cwd, encoding: 'buffer', maxBuffer: DEFAULT_MAX_BUFFER, timeout: DEFAULT_TIMEOUT_MS, windowsHide: true,
  });
  return stdout;
}

export function runGit(args: string[], options: GitRunOptions): Promise<GitRunResult> {
  const fullArgs = ['-c', 'core.quotepath=false', ...args];

  return new Promise((resolve, reject) => {
    const child = execFile(
      gitExecutable,
      fullArgs,
      {
        cwd: options.cwd,
        env: options.env ? { ...process.env, ...options.env } : process.env,
        encoding: 'utf8',
        maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        signal: options.signal,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 });
          return;
        }

        const errObj = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        if (errObj.name === 'AbortError' || options.signal?.aborted) {
          reject(error);
          return;
        }

        const exitCode = typeof errObj.code === 'number' ? errObj.code : 1;
        if (options.allowNonZeroExit) {
          resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode });
          return;
        }

        const detail = (stderr || stdout || errObj.message || 'git command failed').trim();
        reject(new GitCommandError(detail, fullArgs, exitCode, stdout ?? '', stderr ?? ''));
      },
    );

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when git exits early
      });
      child.stdin.end(options.stdin);
    }
  });
}
