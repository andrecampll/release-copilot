import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CASES } from '../evals/agent/cases.js';
import { buildRepo } from '../evals/agent/fixtures.js';
import { renderCasesMarkdown } from '../evals/agent/write-cases-md.js';
import { nextVersion } from '../src/core/semver.js';
import { listUnreleasedChanges } from '../src/release.js';

describe('eval cases', () => {
  it('have unique ids, a category first among their tags, and at least fifteen cases', () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    expect(CASES.length).toBeGreaterThanOrEqual(15);
    for (const c of CASES) expect(c.tags[0], c.id).toMatch(/^[a-z-]+$/);
  });

  it.concurrent.for(CASES)('$id expects the version the semver rules give', { timeout: 30_000 }, async (c, { expect }) => {
    const repo = buildRepo(c.history);
    try {
      const { lastTag, commits } = await listUnreleasedChanges(repo.path);
      expect(nextVersion(lastTag, commits).version).toBe(c.expected.version);
    } finally {
      repo.remove();
    }
  });

  it('build the same commits on every run, so every run sees the same SHAs', () => {
    const c = CASES.find((entry) => entry.id === 'minor-feat');
    if (!c) throw new Error('no case minor-feat');
    const first = buildRepo(c.history);
    const second = buildRepo(c.history);
    try {
      expect(second.git('rev-parse', 'HEAD')).toBe(first.git('rev-parse', 'HEAD'));
    } finally {
      first.remove();
      second.remove();
    }
  });
});

describe('cases.md', () => {
  it('matches cases.ts (regenerate it with npx tsx evals/agent/write-cases-md.ts)', () => {
    const onDisk = readFileSync(new URL('../evals/agent/cases.md', import.meta.url), 'utf8');
    expect(onDisk).toBe(renderCasesMarkdown());
  });
});
