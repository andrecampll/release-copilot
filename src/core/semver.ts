import type { ParsedCommit } from './conventional.js';

export interface Version {
  major: number;
  minor: number;
  patch: number;
}

export type Bump = 'major' | 'minor' | 'patch' | 'initial' | 'none';

export interface VersionProposal {
  currentVersion: string | null;
  /** The proposed version, or null when nothing releasable changed. */
  version: string | null;
  bump: Bump;
  /** The commits that decided the bump, as "type: subject (sha)", with "!" after the type when breaking. */
  reasons: string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;
const INITIAL_VERSION = '0.1.0';

export function parseVersion(tag: string): Version | null {
  const match = tag.match(SEMVER);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function formatVersion({ major, minor, patch }: Version): string {
  return `${major}.${minor}.${patch}`;
}

export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

type Level = 'major' | 'minor' | 'patch';

function levelOf(commit: ParsedCommit): Level | null {
  if (commit.breaking) return 'major';
  if (commit.type === 'feat') return 'minor';
  if (commit.type === 'fix' || commit.type === 'perf') return 'patch';
  return null;
}

function describe(commit: ParsedCommit): string {
  return `${commit.type}${commit.breaking ? '!' : ''}: ${commit.subject} (${commit.sha.slice(0, 7)})`;
}

export function nextVersion(current: string | null, commits: ParsedCommit[]): VersionProposal {
  const parsed = current === null ? null : parseVersion(current);
  if (current !== null && parsed === null) {
    throw new Error(`"${current}" is not a semver version`);
  }
  const currentVersion = parsed ? formatVersion(parsed) : null;

  const levels = commits.map((commit) => ({ commit, level: levelOf(commit) }));
  const top = (['major', 'minor', 'patch'] as const).find((level) =>
    levels.some((entry) => entry.level === level),
  );
  if (!top) {
    return { currentVersion, version: null, bump: 'none', reasons: [] };
  }

  const reasons = levels.filter((entry) => entry.level === top).map((entry) => describe(entry.commit));
  if (!parsed) {
    return { currentVersion, version: INITIAL_VERSION, bump: 'initial', reasons };
  }

  // Before 1.0.0 a breaking change bumps the minor version, as semver allows for initial development.
  const bump: Level = top === 'major' && parsed.major === 0 ? 'minor' : top;
  const next =
    bump === 'major'
      ? { major: parsed.major + 1, minor: 0, patch: 0 }
      : bump === 'minor'
        ? { major: parsed.major, minor: parsed.minor + 1, patch: 0 }
        : { major: parsed.major, minor: parsed.minor, patch: parsed.patch + 1 };

  return { currentVersion, version: formatVersion(next), bump, reasons };
}
