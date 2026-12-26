import { describe, expect, it } from 'vitest';
import type { ParsedCommit } from '../src/core/conventional.js';
import { renderReleaseNotes } from '../src/core/notes.js';

const commits: ParsedCommit[] = [
  { sha: '1111111aaaa', type: 'feat', scope: 'checkout', subject: 'add Pix QR code', breaking: false, pr: 12, mentions: [12] },
  { sha: '2222222bbbb', type: 'fix', scope: null, subject: 'handle an empty cart', breaking: false, pr: null, mentions: [] },
  { sha: '3333333cccc', type: 'feat', scope: 'api', subject: 'drop the v1 endpoints', breaking: true, pr: 15, mentions: [15] },
  { sha: '4444444dddd', type: 'chore', scope: null, subject: 'bump dependencies', breaking: false, pr: null, mentions: [] },
];

describe('renderReleaseNotes', () => {
  const markdown = renderReleaseNotes({ version: '2.0.0', date: '2026-12-26', commits });

  it('starts with the version and the date', () => {
    expect(markdown.split('\n')[0]).toBe('## 2.0.0 (2026-12-26)');
  });

  it('puts breaking changes first, then features, fixes and other changes', () => {
    const headings = ['### Breaking changes', '### Features', '### Fixes', '### Other changes'];
    const positions = headings.map((heading) => markdown.indexOf(heading));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('cites the pull request and the short sha on every line', () => {
    expect(markdown).toContain('- **checkout:** add Pix QR code (#12, 1111111)');
    expect(markdown).toContain('- handle an empty cart (2222222)');
  });

  it('lists a breaking feature only once, under breaking changes', () => {
    expect(markdown.split('drop the v1 endpoints').length - 1).toBe(1);
  });

  it('leaves out sections that have no changes', () => {
    expect(markdown).not.toContain('### Performance');
  });

  it('says so when there is nothing to release', () => {
    const empty = renderReleaseNotes({ version: null, date: '2026-12-26', commits: [] });
    expect(empty).toBe('## Unreleased (2026-12-26)\n\n_No changes since the last release._\n');
  });
});
