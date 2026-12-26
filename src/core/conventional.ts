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
}

const HEADER = /^(?<type>[A-Za-z]+)(?:\((?<scope>[^()]+)\))?(?<bang>!)?: (?<subject>.+)$/;
const TRAILING_PR = /\s*\(#(?<pr>\d+)\)$/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE: /m;

export function parseCommit(sha: string, message: string): ParsedCommit {
  const firstLine = (message.split('\n')[0] ?? '').trim();
  const prMatch = firstLine.match(TRAILING_PR);
  const pr = prMatch?.groups?.pr ? Number(prMatch.groups.pr) : null;
  const header = prMatch ? firstLine.slice(0, prMatch.index).trim() : firstLine;

  const match = header.match(HEADER);
  if (!match?.groups) {
    return { sha, type: 'other', scope: null, subject: header, breaking: false, pr };
  }

  const { type = '', scope, bang, subject = '' } = match.groups;
  return {
    sha,
    type: type.toLowerCase(),
    scope: scope?.trim() || null,
    subject: subject.trim(),
    breaking: Boolean(bang) || BREAKING_FOOTER.test(message),
    pr,
  };
}
