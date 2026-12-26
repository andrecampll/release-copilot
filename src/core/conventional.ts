/** A commit read as a Conventional Commit (https://www.conventionalcommits.org). */
export interface ParsedCommit {
  sha: string;
  /** Lower-case type such as "feat" or "fix", or "other" when the message is not conventional. */
  type: string;
  scope: string | null;
  /** First line of the message without the type, scope and trailing pull request number. */
  subject: string;
  breaking: boolean;
  /** Pull request number taken from a trailing "(#123)", if present. */
  pr: number | null;
  /** Every pull request the message mentions as "#123", in the subject or the body, in order. */
  mentions: number[];
}

const HEADER = /^(?<type>[A-Za-z]+)(?:\((?<scope>[^()]+)\))?(?<bang>!)?: (?<subject>.+)$/;
const TRAILING_PR = /\s*\(#(?<pr>\d+)\)$/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE: /m;
/** "#123", but not "&#39;" or "abc#123". */
const PR_REFERENCE = /(?<![\w&#])#(\d+)\b/g;

/** The pull request numbers a text mentions as "#123", each once, in order of appearance. */
export function pullRequestReferences(text: string): number[] {
  return [...new Set([...text.matchAll(PR_REFERENCE)].map((match) => Number(match[1])))];
}

export function parseCommit(sha: string, message: string): ParsedCommit {
  const firstLine = (message.split('\n')[0] ?? '').trim();
  const prMatch = firstLine.match(TRAILING_PR);
  const pr = prMatch?.groups?.pr ? Number(prMatch.groups.pr) : null;
  const header = prMatch ? firstLine.slice(0, prMatch.index).trim() : firstLine;

  const match = header.match(HEADER);
  if (!match?.groups) {
    return { sha, type: 'other', scope: null, subject: header, breaking: false, pr, mentions: pullRequestReferences(message) };
  }

  const { type = '', scope, bang, subject = '' } = match.groups;
  return {
    sha,
    type: type.toLowerCase(),
    scope: scope?.trim() || null,
    subject: subject.trim(),
    breaking: Boolean(bang) || BREAKING_FOOTER.test(message),
    pr,
    mentions: pullRequestReferences(message),
  };
}
