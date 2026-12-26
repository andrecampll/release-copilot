import { type ParsedCommit, parseCommit } from './core/conventional.js';
import { renderReleaseNotes } from './core/notes.js';
import { nextVersion, type VersionProposal } from './core/semver.js';
import { ensureGitRepo, getCommitsSince, getLatestVersionTag } from './git/git.js';

export interface UnreleasedChanges {
  lastTag: string | null;
  commits: ParsedCommit[];
}

export interface ReleaseNotesDraft {
  version: string | null;
  markdown: string;
}

export async function listUnreleasedChanges(repoPath: string): Promise<UnreleasedChanges> {
  await ensureGitRepo(repoPath);
  const lastTag = await getLatestVersionTag(repoPath);
  const commits = await getCommitsSince(repoPath, lastTag);
  return { lastTag, commits: commits.map(({ sha, message }) => parseCommit(sha, message)) };
}

export async function proposeVersion(repoPath: string): Promise<VersionProposal> {
  const { lastTag, commits } = await listUnreleasedChanges(repoPath);
  return nextVersion(lastTag, commits);
}

export async function draftReleaseNotes(repoPath: string, now: Date): Promise<ReleaseNotesDraft> {
  const { lastTag, commits } = await listUnreleasedChanges(repoPath);
  const { version } = nextVersion(lastTag, commits);
  const markdown = renderReleaseNotes({ version, date: now.toISOString().slice(0, 10), commits });
  return { version, markdown };
}
