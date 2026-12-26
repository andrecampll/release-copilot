import { describe, expect, it } from 'vitest';
import type { ParsedCommit } from '../src/core/conventional.js';
import { nextVersion, parseVersion } from '../src/core/semver.js';

function commit(type: string, subject: string, breaking = false): ParsedCommit {
  return { sha: `${type}${subject.length}abcdef`, type, scope: null, subject, breaking, pr: null, mentions: [] };
}

describe('parseVersion', () => {
  it('accepts tags with or without a v prefix', () => {
    expect(parseVersion('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
  });

  it('rejects tags that are not plain semver', () => {
    expect(parseVersion('nightly')).toBeNull();
    expect(parseVersion('v1.2')).toBeNull();
    expect(parseVersion('v1.2.3-rc.1')).toBeNull();
  });
});

describe('nextVersion', () => {
  it('bumps the major version for a breaking change', () => {
    const result = nextVersion('1.4.2', [commit('fix', 'a fix'), commit('feat', 'drop v1', true)]);
    expect(result).toMatchObject({ currentVersion: '1.4.2', version: '2.0.0', bump: 'major' });
  });

  it('bumps the minor version for a feature', () => {
    const result = nextVersion('1.4.2', [commit('fix', 'a fix'), commit('feat', 'add Pix')]);
    expect(result).toMatchObject({ version: '1.5.0', bump: 'minor' });
  });

  it('bumps the patch version for fixes and performance work', () => {
    expect(nextVersion('1.4.2', [commit('perf', 'cache the rules')])).toMatchObject({
      version: '1.4.3',
      bump: 'patch',
    });
  });

  it('treats a breaking change before 1.0.0 as a minor bump', () => {
    expect(nextVersion('0.3.1', [commit('feat', 'new config', true)])).toMatchObject({
      version: '0.4.0',
      bump: 'minor',
    });
  });

  it('proposes no release when nothing releasable changed', () => {
    const result = nextVersion('1.4.2', [commit('docs', 'readme'), commit('chore', 'deps')]);
    expect(result).toMatchObject({ version: null, bump: 'none', reasons: [] });
  });

  it('starts at 0.1.0 when there is no previous version', () => {
    expect(nextVersion(null, [commit('fix', 'first fix')])).toMatchObject({
      currentVersion: null,
      version: '0.1.0',
      bump: 'initial',
    });
  });

  it('names the commits that decided the bump', () => {
    const feature = commit('feat', 'add Pix');
    const result = nextVersion('1.4.2', [commit('fix', 'a fix'), feature]);
    expect(result.reasons).toEqual([`feat: add Pix (${feature.sha.slice(0, 7)})`]);
  });

  it('marks a breaking reason with !', () => {
    const breaking = commit('feat', 'drop v1', true);
    expect(nextVersion('1.4.2', [breaking]).reasons).toEqual([`feat!: drop v1 (${breaking.sha.slice(0, 7)})`]);
  });

  it('rejects a current version that is not semver', () => {
    expect(() => nextVersion('release-7', [commit('feat', 'x')])).toThrow(/not a semver version/);
  });
});
