import type { ParsedCommit } from './conventional.js';

export interface ReleaseNotesInput {
  /** The version being released, or null for unreleased changes. */
  version: string | null;
  /** Release date as YYYY-MM-DD. */
  date: string;
  commits: ParsedCommit[];
}

const SECTIONS: Array<{ title: string; matches: (commit: ParsedCommit) => boolean }> = [
  { title: 'Breaking changes', matches: (commit) => commit.breaking },
  { title: 'Features', matches: (commit) => !commit.breaking && commit.type === 'feat' },
  { title: 'Fixes', matches: (commit) => !commit.breaking && commit.type === 'fix' },
  { title: 'Performance', matches: (commit) => !commit.breaking && commit.type === 'perf' },
  {
    title: 'Other changes',
    matches: (commit) => !commit.breaking && !['feat', 'fix', 'perf'].includes(commit.type),
  },
];

function line(commit: ParsedCommit): string {
  const scope = commit.scope ? `**${commit.scope}:** ` : '';
  const citation = [commit.pr ? `#${commit.pr}` : null, commit.sha.slice(0, 7)]
    .filter(Boolean)
    .join(', ');
  return `- ${scope}${commit.subject} (${citation})`;
}

export function renderReleaseNotes({ version, date, commits }: ReleaseNotesInput): string {
  const heading = `## ${version ?? 'Unreleased'} (${date})`;
  if (commits.length === 0) {
    return `${heading}\n\n_No changes since the last release._\n`;
  }

  const sections = SECTIONS.map(({ title, matches }) => ({ title, lines: commits.filter(matches).map(line) }))
    .filter((section) => section.lines.length > 0)
    .map((section) => `### ${section.title}\n\n${section.lines.join('\n')}`);

  return `${heading}\n\n${sections.join('\n\n')}\n`;
}
