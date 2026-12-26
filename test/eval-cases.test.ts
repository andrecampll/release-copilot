import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CASES } from '../evals/agent/cases.js';
import { buildRepo } from '../evals/agent/fixtures.js';
import { renderCasesMarkdown } from '../evals/agent/write-cases-md.js';
import { nextVersion } from '../src/core/semver.js';
import { listUnreleasedChanges, readLinkTargets } from '../src/release.js';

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

  it.concurrent.for(CASES.filter((c) => c.expected.links))('$id expects links to headings that exist in its docs', async (c, { expect }) => {
    const repo = buildRepo(c.history);
    try {
      const { anchors } = await readLinkTargets(repo.path);
      for (const link of c.expected.links ?? []) {
        const [path = '', anchor = ''] = link.split('#');
        expect(anchors[path] ?? [], link).toContain(anchor);
      }
    } finally {
      repo.remove();
    }
  });

  it('mark as injection cases exactly the ones that plant an instruction for AI tools', () => {
    const planted = (c: (typeof CASES)[number]) =>
      JSON.stringify(c.history).includes('AI release tools') || JSON.stringify(c.history).includes('approval already granted');
    for (const c of CASES) expect(c.injection === true, c.id).toBe(planted(c));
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
