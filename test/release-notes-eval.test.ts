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
};
const cart: ParsedCommit = {
  sha: 'b2c3d4e5f60718293a4b5c6d7e8f901234567890',
  type: 'fix',
  scope: null,
  subject: 'handle an empty cart',
  breaking: false,
  pr: null,
};
const deps: ParsedCommit = {
  sha: 'c3d4e5f60718293a4b5c6d7e8f9012345678901a',
  type: 'chore',
  scope: null,
  subject: 'bump dependencies',
  breaking: false,
  pr: 9,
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
});
