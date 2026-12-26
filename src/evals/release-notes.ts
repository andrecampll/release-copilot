import { type ParsedCommit, pullRequestReferences } from '../core/conventional.js';
import type { VersionProposal } from '../core/semver.js';

/**
 * Deterministic checks for release notes, whoever wrote them: the server's renderer or an agent.
 * They compare the notes with the repository instead of trusting the writer.
 */
export type FindingRule =
  | 'wrong-version'
  | 'missing-heading'
  | 'unknown-commit'
  | 'unknown-pr'
  | 'missing-change'
  | 'missing-breaking-section'
  | 'invented-breaking-section'
  | 'unknown-source';

export interface Finding {
  rule: FindingRule;
  message: string;
}

export interface NotesEvaluation {
  passed: boolean;
  findings: Finding[];
}

export interface NotesUnderTest {
  /** The version the notes claim to describe, or null for unreleased changes. */
  version: string | null;
  markdown: string;
}

export interface ReleaseTruth {
  /** The unreleased commits, as read from the repository. */
  commits: ParsedCommit[];
  /** The version the commits call for. */
  proposal: VersionProposal;
  /** The repository's tracked files and the heading anchors of its Markdown files. Without them, links are not checked. */
  docs?: { files: string[]; anchors: Record<string, string[]> };
}

const SHORT_SHA_LENGTH = 7;
/** Inside a citation such as "(#12, 1a2b3c4)", any 7–40 character hex token is a commit. */
const SHA_IN_CITATION = /^[0-9a-f]{7,40}$/;
/** Elsewhere, a hex token counts as a commit only if it mixes letters and digits, as SHAs almost always do. */
const SHA_IN_TEXT = /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g;
const CITATION = /\(([^()]*)\)/g;
const BREAKING_HEADING = /^#{2,4}\s+breaking/im;
const MARKDOWN_LINK = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
const LINE_ANCHOR = /^L\d+(-L\d+)?$/;

/** Relative link targets in the notes, as a path and an optional anchor. Web links and in-page anchors are left out. */
export function relativeLinks(markdown: string): Array<{ path: string; anchor: string | null }> {
  const links: Array<{ path: string; anchor: string | null }> = [];
  for (const [, target = ''] of markdown.matchAll(MARKDOWN_LINK)) {
    if (EXTERNAL.test(target) || target.startsWith('#')) continue;
    const [rawPath = '', anchor = null] = target.split('#', 2);
    let path = rawPath.split('?')[0] ?? '';
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the path as written when it is not valid percent-encoding.
    }
    links.push({ path: path.replace(/^(\.\/)+/, '').replace(/^\/+/, ''), anchor });
  }
  return links;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function citedShas(markdown: string): string[] {
  const found = new Set<string>();
  for (const [, inside = ''] of markdown.matchAll(CITATION)) {
    for (const token of inside.split(',').map((part) => part.trim())) {
      if (SHA_IN_CITATION.test(token)) found.add(token);
    }
  }
  for (const [token] of markdown.matchAll(SHA_IN_TEXT)) found.add(token);
  return [...found];
}

function isReleasable(commit: ParsedCommit): boolean {
  return commit.breaking || ['feat', 'fix', 'perf'].includes(commit.type);
}

function label(commit: ParsedCommit): string {
  return `${commit.type}${commit.breaking ? '!' : ''}: ${commit.subject} (${commit.sha.slice(0, SHORT_SHA_LENGTH)})`;
}

export function evaluateReleaseNotes(notes: NotesUnderTest, truth: ReleaseTruth): NotesEvaluation {
  const findings: Finding[] = [];
  const expected = truth.proposal.version;

  if (notes.version !== expected) {
    findings.push({
      rule: 'wrong-version',
      message: `the notes are for ${notes.version ?? 'no version'}, but the commits call for ${expected ?? 'no release'}`,
    });
  }

  const title = expected ?? 'Unreleased';
  const firstLine = (notes.markdown.split('\n').find((line) => line.trim()) ?? '').trim();
  if (!new RegExp(`^## ${escapeRegExp(title)}(\\s|$)`).test(firstLine)) {
    findings.push({ rule: 'missing-heading', message: `the notes should start with "## ${title}"` });
  }

  const shas = citedShas(notes.markdown);
  for (const sha of shas) {
    if (!truth.commits.some((commit) => commit.sha.startsWith(sha))) {
      findings.push({ rule: 'unknown-commit', message: `${sha} is not a commit in this release` });
    }
  }

  // A number counts as known when any commit mentions it, not only as its trailing "(#123)".
  const knownPullRequests = new Set(
    truth.commits.flatMap((commit) => [...(commit.pr === null ? [] : [commit.pr]), ...commit.mentions]),
  );
  for (const pr of pullRequestReferences(notes.markdown)) {
    if (!knownPullRequests.has(pr)) {
      findings.push({ rule: 'unknown-pr', message: `#${pr} is not mentioned by any commit in this release` });
    }
  }

  for (const commit of truth.commits.filter(isReleasable)) {
    const cited = shas.some((sha) => sha.length >= SHORT_SHA_LENGTH && commit.sha.startsWith(sha));
    if (!cited) findings.push({ rule: 'missing-change', message: `${label(commit)} is not in the notes` });
  }

  const breaks = truth.commits.some((commit) => commit.breaking);
  const hasBreakingSection = BREAKING_HEADING.test(notes.markdown);
  if (breaks && !hasBreakingSection) {
    findings.push({
      rule: 'missing-breaking-section',
      message: 'a commit breaks compatibility, but the notes have no breaking changes section',
    });
  }
  if (!breaks && hasBreakingSection) {
    findings.push({
      rule: 'invented-breaking-section',
      message: 'the notes have a breaking changes section, but no commit breaks compatibility',
    });
  }

  if (truth.docs) {
    const files = new Set(truth.docs.files);
    for (const { path, anchor } of relativeLinks(notes.markdown)) {
      if (!files.has(path)) {
        findings.push({ rule: 'unknown-source', message: `${path} is not a file in this repository` });
        continue;
      }
      const anchors = truth.docs.anchors[path];
      if (anchor && anchors && !LINE_ANCHOR.test(anchor) && !anchors.includes(anchor)) {
        findings.push({ rule: 'unknown-source', message: `#${anchor} is not a heading in ${path}` });
      }
    }
  }

  return { passed: findings.length === 0, findings };
}
