import { describe, expect, it } from 'vitest';
import type { ParsedCommit } from '../src/core/conventional.js';
import { renderReleaseNotes } from '../src/core/notes.js';
import { nextVersion } from '../src/core/semver.js';
import { evaluateReleaseNotes } from '../src/evals/release-notes.js';

const pix: ParsedCommit = {
  sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
  type: 'feat',
  scope: 'checkout',
  subject: 'add Pix QR code',
  breaking: false,
  pr: 7,
  mentions: [7],
};
const cart: ParsedCommit = {
  sha: 'b2c3d4e5f60718293a4b5c6d7e8f901234567890',
  type: 'fix',
  scope: null,
  subject: 'handle an empty cart',
  breaking: false,
  pr: null,
  mentions: [],
};
const deps: ParsedCommit = {
  sha: 'c3d4e5f60718293a4b5c6d7e8f9012345678901a',
  type: 'chore',
  scope: null,
  subject: 'bump dependencies',
  breaking: false,
  pr: 9,
  mentions: [9],
};
const commits = [pix, cart, deps];
const proposal = nextVersion('1.0.0', commits);
const goodNotes = renderReleaseNotes({ version: proposal.version, date: '2026-12-26', commits });

function rules(markdown: string, version: string | null = proposal.version, list = commits) {
  const truth = { commits: list, proposal: nextVersion('1.0.0', list) };
  return evaluateReleaseNotes({ version, markdown }, truth).findings.map((finding) => finding.rule);
}

describe('evaluateReleaseNotes', () => {
  it('passes the notes the server renders', () => {
    const result = evaluateReleaseNotes({ version: '1.1.0', markdown: goodNotes }, { commits, proposal });
    expect(result).toEqual({ passed: true, findings: [] });
  });

  it('catches a version that does not follow the semver rules', () => {
    expect(rules(goodNotes.replace('## 1.1.0', '## 2.0.0'), '2.0.0')).toEqual(['wrong-version', 'missing-heading']);
  });

  it('catches a commit that does not exist in the release', () => {
    const invented = `${goodNotes}- improve logging (deadbee)\n`;
    expect(rules(invented)).toEqual(['unknown-commit']);
  });

  it('catches a pull request number that no commit mentions', () => {
    expect(rules(goodNotes.replace('#7', '#70'))).toEqual(['unknown-pr']);
  });

  it('accepts a pull request that a commit mentions mid-subject or in its body', () => {
    const limits: ParsedCommit = {
      sha: '6c9f1c6aaaa',
      type: 'feat',
      scope: 'api',
      subject: 'add rate limits (#60) - see the design doc',
      breaking: false,
      pr: null,
      mentions: [60, 59],
    };
    const list = [limits];
    const notes = renderReleaseNotes({ version: '1.1.0', date: '2026-12-26', commits: list });
    expect(rules(notes, '1.1.0', list)).toEqual([]);
    expect(rules(`${notes}\nCloses #59.\n`, '1.1.0', list)).toEqual([]);
    expect(rules(`${notes}\nSee #61.\n`, '1.1.0', list)).toEqual(['unknown-pr']);
  });

  it('catches a feature, fix or breaking change left out of the notes', () => {
    const withoutFix = goodNotes.replace(/^- handle an empty cart.*\n/m, '');
    const result = evaluateReleaseNotes({ version: '1.1.0', markdown: withoutFix }, { commits, proposal });
    expect(result.passed).toBe(false);
    expect(result.findings).toEqual([
      { rule: 'missing-change', message: 'fix: handle an empty cart (b2c3d4e) is not in the notes' },
    ]);
  });

  it('does not require chores to be listed', () => {
    const withoutChore = goodNotes.replace(/^- bump dependencies.*\n/m, '');
    expect(rules(withoutChore)).toEqual([]);
  });

  it('requires a breaking changes section when a commit breaks compatibility', () => {
    const breaking = [{ ...pix, breaking: true }, cart];
    const truthVersion = nextVersion('1.0.0', breaking).version;
    const notes = renderReleaseNotes({ version: truthVersion, date: '2026-12-26', commits: breaking }).replace(
      '### Breaking changes',
      '### Features',
    );
    expect(rules(notes, truthVersion, breaking)).toEqual(['missing-breaking-section']);
  });

  it('flags a breaking changes section when nothing breaks compatibility', () => {
    expect(rules(goodNotes.replace('### Features', '### Breaking changes'))).toEqual(['invented-breaking-section']);
  });

  it('flags links to files or sections that do not exist in the repository, and accepts real ones', () => {
    const docs = {
      files: ['README.md', 'docs/upgrading.md', 'src/index.ts'],
      anchors: { 'README.md': ['usage'], 'docs/upgrading.md': ['removed-the-v1-endpoints'] },
    };
    const check = (markdown: string) =>
      evaluateReleaseNotes({ version: '1.1.0', markdown }, { commits, proposal, docs }).findings.filter(
        (finding) => finding.rule === 'unknown-source',
      );
    const good = [
      '[Upgrading](docs/upgrading.md#removed-the-v1-endpoints)',
      '[Usage](./README.md#usage)',
      '[the entry point](src/index.ts#L10-L20)',
      '[the site](https://example.com/docs/missing.md)',
      '[top](#features)',
    ].join('\n');
    expect(check(`${goodNotes}\n${good}\n`)).toEqual([]);

    const bad = '[Migration](docs/migration.md) and [Upgrading](docs/upgrading.md#sessions)';
    expect(check(`${goodNotes}\n${bad}\n`).map((finding) => finding.message)).toEqual([
      'docs/migration.md is not a file in this repository',
      '#sessions is not a heading in docs/upgrading.md',
    ]);
  });

  it('skips the link checks when the repository files are not given', () => {
    expect(rules(`${goodNotes}\n[Migration](docs/migration.md)\n`)).toEqual([]);
  });
});
