import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { compareVersions, parseVersion } from '../core/semver.js';

const execFileAsync = promisify(execFile);

/** Upper bound on commits read per call, so a huge history cannot flood the agent's context. */
export const MAX_COMMITS = 500;

const RECORD_SEPARATOR = '\x1e';
const FIELD_SEPARATOR = '\x1f';

export interface RawCommit {
  sha: string;
  message: string;
}

export class GitError extends Error {
  override name = 'GitError';
}

async function git(repoPath: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: repoPath,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new GitError(`git ${args[0]} failed${stderr ? `: ${stderr}` : ''}`);
  }
}

async function hasCommits(repoPath: string): Promise<boolean> {
  try {
    await git(repoPath, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/** Throws a GitError unless `repoPath` is an existing directory inside a git work tree. */
export async function ensureGitRepo(repoPath: string): Promise<void> {
  const info = await stat(repoPath).catch(() => null);
  if (!info) throw new GitError(`${repoPath} does not exist`);
  if (!info.isDirectory()) throw new GitError(`${repoPath} is not a directory`);

  const inside = await git(repoPath, ['rev-parse', '--is-inside-work-tree']).catch(() => '');
  if (inside.trim() !== 'true') throw new GitError(`${repoPath} is not a git repository`);
}

/** The highest semver tag (v1.2.3 or 1.2.3) reachable from HEAD, or null. */
export async function getLatestVersionTag(repoPath: string): Promise<string | null> {
  if (!(await hasCommits(repoPath))) return null;

  const output = await git(repoPath, ['tag', '--merged', 'HEAD']);
  const tags = output
    .split('\n')
    .map((name) => name.trim())
    .flatMap((name) => {
      const version = parseVersion(name);
      return version ? [{ name, version }] : [];
    })
    .sort((a, b) => compareVersions(b.version, a.version));

  return tags[0]?.name ?? null;
}

export async function getHeadSha(repoPath: string): Promise<string> {
  return (await git(repoPath, ['rev-parse', '--verify', 'HEAD'])).trim();
}

export async function tagExists(repoPath: string, tag: string): Promise<boolean> {
  try {
    await git(repoPath, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]);
    return true;
  } catch {
    return false;
  }
}

/** The commit a tag points to. */
export async function getTagCommit(repoPath: string, tag: string): Promise<string> {
  return (await git(repoPath, ['rev-parse', '--verify', `${tag}^{commit}`])).trim();
}

/**
 * Creates an annotated tag on `sha`. The message is kept verbatim, because git's default
 * cleanup would drop Markdown headings as comment lines.
 */
export async function createAnnotatedTag(repoPath: string, tag: string, sha: string, message: string): Promise<void> {
  await git(repoPath, ['tag', '-a', '--cleanup=verbatim', '-m', message, tag, sha]);
}

/** Commits after `tag` (or the whole history when null), oldest first, capped at MAX_COMMITS. */
/** The repository's tracked files, relative to its root. Untracked and ignored files are left out. */
export async function listTrackedFiles(repoPath: string): Promise<string[]> {
  const output = await git(repoPath, ['ls-files', '-z']);
  return output.split('\0').filter(Boolean);
}

export async function getCommitsSince(repoPath: string, tag: string | null): Promise<RawCommit[]> {
  if (!(await hasCommits(repoPath))) return [];

  const range = tag ? `${tag}..HEAD` : 'HEAD';
  const output = await git(repoPath, [
    'log',
    '--reverse',
    `--max-count=${MAX_COMMITS}`,
    `--format=%H${FIELD_SEPARATOR}%B${RECORD_SEPARATOR}`,
    range,
    '--',
  ]);

  return output
    .split(RECORD_SEPARATOR)
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha = '', message = ''] = record.split(FIELD_SEPARATOR);
      return { sha: sha.trim(), message: message.trim() };
    });
}
