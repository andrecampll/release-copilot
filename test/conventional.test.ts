import { describe, expect, it } from 'vitest';
import { parseCommit } from '../src/core/conventional.js';

describe('parseCommit', () => {
  it('reads the type, scope and subject of a conventional commit', () => {
    expect(parseCommit('abc1234', 'feat(checkout): add Pix QR code')).toEqual({
      sha: 'abc1234',
      type: 'feat',
      scope: 'checkout',
      subject: 'add Pix QR code',
      breaking: false,
      pr: null,
      mentions: [],
    });
  });

  it('reads the pull request number from a trailing (#123)', () => {
    expect(parseCommit('a1', 'fix: handle an empty cart (#42)')).toMatchObject({
      type: 'fix',
      subject: 'handle an empty cart',
      pr: 42,
    });
  });

  it('records every pull request the message mentions, not only the trailing one', () => {
    const message = 'feat(api): add rate limits (#60) - see the design doc (#61)\n\nCloses #59.';
    expect(parseCommit('a1', message)).toMatchObject({ pr: 61, mentions: [60, 61, 59] });
    expect(parseCommit('a1', 'feat(api): add rate limits (#60) - more text')).toMatchObject({ pr: null, mentions: [60] });
  });

  it('flags a breaking change marked with !', () => {
    expect(parseCommit('a1', 'feat(api)!: drop the v1 endpoints').breaking).toBe(true);
  });

  it('flags a breaking change declared in a BREAKING CHANGE footer', () => {
    const message = 'refactor: rename config keys\n\nBREAKING CHANGE: SITE_URL is now BASE_URL';
    expect(parseCommit('a1', message)).toMatchObject({ type: 'refactor', breaking: true });
  });

  it('treats the type as case-insensitive', () => {
    expect(parseCommit('a1', 'Fix: correct a typo').type).toBe('fix');
  });

  it('keeps a non-conventional message as type "other"', () => {
    expect(parseCommit('a1', 'Merge branch main into develop')).toEqual({
      sha: 'a1',
      type: 'other',
      scope: null,
      subject: 'Merge branch main into develop',
      breaking: false,
      pr: null,
      mentions: [],
    });
  });

  it('uses only the first line of the message as the subject', () => {
    expect(parseCommit('a1', 'docs: explain the release flow\n\nLonger body.').subject).toBe(
      'explain the release flow',
    );
  });
});
