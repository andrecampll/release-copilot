import { type ParsedCommit, parseCommit } from './core/conventional.js';
import { renderReleaseNotes } from './core/notes.js';
import { formatVersion, nextVersion, parseVersion, type VersionProposal } from './core/semver.js';
import { evaluateReleaseNotes, type NotesEvaluation, type NotesUnderTest } from './evals/release-notes.js';
import {
  createAnnotatedTag,
  ensureGitRepo,
  getCommitsSince,
  getHeadSha,
  getLatestVersionTag,
  getTagCommit,
  tagExists,
} from './git/git.js';

export interface UnreleasedChanges {
  lastTag: string | null;
  commits: ParsedCommit[];
}

export interface ReleaseNotesDraft {
  version: string | null;
  markdown: string;
}

/** Everything a person approves before a tag is created, and exactly what gets created. */
export interface ReleasePlan {
  lastTag: string | null;
  version: string;
  tag: string;
  /** The commit the tag goes on: HEAD when the plan was made. */
  sha: string;
  notes: string;
}

export interface PlanOptions {
  /** Refuse unless the commits call for this version. */
  expectedVersion?: string;
  /** Notes written by an agent instead of the generated ones. They must pass the checks. */
  notes?: string;
}

/** An expected refusal, reported to the caller as a readable message. */
export class ReleaseError extends Error {
  override name = 'ReleaseError';
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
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
  const markdown = renderReleaseNotes({ version, date: isoDate(now), commits });
  return { version, markdown };
}

export async function checkReleaseNotes(repoPath: string, notes: NotesUnderTest): Promise<NotesEvaluation> {
  const { lastTag, commits } = await listUnreleasedChanges(repoPath);
  return evaluateReleaseNotes(notes, { commits, proposal: nextVersion(lastTag, commits) });
}

function sameVersion(expected: string, actual: string): boolean {
  const parsed = parseVersion(expected.trim());
  return parsed !== null && formatVersion(parsed) === actual;
}

export async function planRelease(repoPath: string, now: Date, options: PlanOptions = {}): Promise<ReleasePlan> {
  const { lastTag, commits } = await listUnreleasedChanges(repoPath);
  const proposal = nextVersion(lastTag, commits);
  const since = lastTag ? `since ${lastTag}` : 'in this repository';

  if (!proposal.version) {
    throw new ReleaseError(`Nothing to release: no feature, fix, performance or breaking commit ${since}.`);
  }
  const version = proposal.version;

  if (options.expectedVersion !== undefined && !sameVersion(options.expectedVersion, version)) {
    throw new ReleaseError(
      `Expected ${options.expectedVersion}, but the commits ${since} call for ${version}. Run propose_version again.`,
    );
  }

  if (options.notes !== undefined) {
    const evaluation = evaluateReleaseNotes({ version, markdown: options.notes }, { commits, proposal });
    if (!evaluation.passed) {
      const findings = evaluation.findings.map((finding) => `- ${finding.rule}: ${finding.message}`).join('\n');
      throw new ReleaseError(`The notes failed the checks, so nothing was created:\n${findings}`);
    }
  }
  const notes = options.notes ?? renderReleaseNotes({ version, date: isoDate(now), commits });

  // Follow the repository's tag style: "v1.2.3" unless its last tag had no prefix.
  const tag = lastTag === null || lastTag.startsWith('v') ? `v${version}` : version;
  if (await tagExists(repoPath, tag)) {
    throw new ReleaseError(`The tag ${tag} already exists. Check it instead of tagging again.`);
  }

  return { lastTag, version, tag, sha: await getHeadSha(repoPath), notes };
}

/** Creates the approved tag and confirms it points to the approved commit. */
export async function applyReleasePlan(repoPath: string, plan: ReleasePlan): Promise<void> {
  await createAnnotatedTag(repoPath, plan.tag, plan.sha, plan.notes);
  const tagged = await getTagCommit(repoPath, plan.tag);
  if (tagged !== plan.sha) {
    throw new ReleaseError(`The tag ${plan.tag} points to ${tagged}, not to the approved commit ${plan.sha}.`);
  }
}

/** The command a person can run to create the same tag by hand, with the notes saved as release-notes.md. */
export function manualTagCommand(plan: Pick<ReleasePlan, 'tag' | 'sha'>): string {
  return `git tag -a --cleanup=verbatim -F release-notes.md ${plan.tag} ${plan.sha}`;
}
