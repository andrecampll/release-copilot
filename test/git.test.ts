import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureGitRepo, getCommitsSince, getLatestVersionTag } from '../src/git/git.js';
import { TestRepo } from './helpers/repo.js';

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
});

function newRepo(): TestRepo {
  const repo = new TestRepo();
  cleanup.push(() => repo.remove());
  return repo;
}

describe('ensureGitRepo', () => {
  it('accepts a git repository', async () => {
    await expect(ensureGitRepo(newRepo().path)).resolves.toBeUndefined();
  });

  it('rejects a directory that is not a git repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'not-a-repo-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    await expect(ensureGitRepo(dir)).rejects.toThrow(/is not a git repository/);
  });

  it('rejects a path that does not exist', async () => {
    await expect(ensureGitRepo('/definitely/not/here')).rejects.toThrow(/does not exist/);
  });
});

describe('getLatestVersionTag', () => {
  it('returns the highest semver tag reachable from HEAD', async () => {
    const repo = newRepo();
    repo.commit('feat: first');
    repo.tag('v0.1.0');
    repo.commit('feat: second');
    repo.tag('v0.2.0');
    repo.commit('chore: nightly build');
    repo.tag('nightly');
    expect(await getLatestVersionTag(repo.path)).toBe('v0.2.0');
  });

  it('ignores tags on branches that are not merged into HEAD', async () => {
    const repo = newRepo();
    repo.commit('feat: first');
    repo.tag('v1.0.0');
    repo.git('checkout', '-q', '-b', 'experiment');
    repo.commit('feat: experiment');
    repo.tag('v9.9.9');
    repo.git('checkout', '-q', 'main');
    expect(await getLatestVersionTag(repo.path)).toBe('v1.0.0');
  });

  it('returns null when there is no semver tag', async () => {
    const repo = newRepo();
    repo.commit('feat: first');
    expect(await getLatestVersionTag(repo.path)).toBeNull();
  });

  it('returns null for a repository with no commits', async () => {
    expect(await getLatestVersionTag(newRepo().path)).toBeNull();
  });
});

describe('getCommitsSince', () => {
  it('returns the commits after the tag, oldest first, with their full messages', async () => {
    const repo = newRepo();
    repo.commit('feat: released');
    repo.tag('v1.0.0');
    const first = repo.commit('feat(checkout): add Pix (#7)');
    const second = repo.commit('fix: empty cart\n\nBREAKING CHANGE: cart API changed');

    expect(await getCommitsSince(repo.path, 'v1.0.0')).toEqual([
      { sha: first, message: 'feat(checkout): add Pix (#7)' },
      { sha: second, message: 'fix: empty cart\n\nBREAKING CHANGE: cart API changed' },
    ]);
  });

  it('returns every commit when there is no tag', async () => {
    const repo = newRepo();
    repo.commit('feat: one');
    repo.commit('feat: two');
    const commits = await getCommitsSince(repo.path, null);
    expect(commits.map((commit) => commit.message)).toEqual(['feat: one', 'feat: two']);
  });

  it('returns no commits for a repository with no commits', async () => {
    expect(await getCommitsSince(newRepo().path, null)).toEqual([]);
  });
});
