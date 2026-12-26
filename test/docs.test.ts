import { describe, expect, it } from 'vitest';
import { buildDocsIndex, chunkMarkdown, githubSlug, headingAnchors } from '../src/core/docs.js';

const UPGRADING = `# Upgrading

How to move between major versions.

## From 2.x to 3.0

### Removed the v1 endpoints

Call the /v2 endpoints instead. The v1 paths now return 410.

\`\`\`
# not a heading: GET /v1/items
\`\`\`

### Sessions expire after 12 hours

Sign users in again when a session expires.

## From 1.x to 2.0

### Renamed \`SITE_URL\` to \`BASE_URL\`

Rename the variable in your environment.
`;

describe('githubSlug', () => {
  it('builds the anchor GitHub gives a heading', () => {
    expect(githubSlug('Removed the v1 endpoints')).toBe('removed-the-v1-endpoints');
    expect(githubSlug('Renamed `SITE_URL` to `BASE_URL`')).toBe('renamed-site_url-to-base_url');
    expect(githubSlug('Node.js 18 is required!')).toBe('nodejs-18-is-required');
    expect(githubSlug('See [the guide](docs/guide.md)')).toBe('see-the-guide');
  });
});

describe('headingAnchors', () => {
  it('lists every heading anchor of a file, numbering repeats as GitHub does', () => {
    expect(headingAnchors('# Notes\n## Fixes\n## Fixes\n```\n# code\n```\n')).toEqual(['notes', 'fixes', 'fixes-1']);
  });
});

describe('chunkMarkdown', () => {
  it('splits a file into one chunk per section, with line ranges, breadcrumbs and links', () => {
    const chunks = chunkMarkdown('docs/upgrading.md', UPGRADING);
    expect(chunks.map((chunk) => chunk.heading)).toEqual([
      'Upgrading',
      'Upgrading > From 2.x to 3.0 > Removed the v1 endpoints',
      'Upgrading > From 2.x to 3.0 > Sessions expire after 12 hours',
      'Upgrading > From 1.x to 2.0 > Renamed `SITE_URL` to `BASE_URL`',
    ]);
    const removed = chunks[1];
    expect(removed).toMatchObject({
      path: 'docs/upgrading.md',
      link: 'docs/upgrading.md#removed-the-v1-endpoints',
      startLine: 7,
      endLine: 13,
    });
    expect(removed?.text).toContain('# not a heading: GET /v1/items');
  });

  it('keeps the text before the first heading as its own chunk, linked to the file', () => {
    const [intro] = chunkMarkdown('README.md', 'An intro line.\n\n# Title\n\nBody.\n');
    expect(intro).toMatchObject({ heading: 'README.md', link: 'README.md', startLine: 1, endLine: 1 });
  });
});

describe('buildDocsIndex', () => {
  const index = buildDocsIndex([
    { path: 'docs/upgrading.md', text: UPGRADING },
    { path: 'docs/configuration.md', text: '# Configuration\n\n## Retries\n\nRequests that time out are retried three times.\n' },
  ]);

  it('ranks the section that matches the query first', () => {
    expect(index.search('remove the v1 endpoints', 3)[0]?.link).toBe('docs/upgrading.md#removed-the-v1-endpoints');
    expect(index.search('retry requests that time out', 3)[0]?.link).toBe('docs/configuration.md#retries');
    expect(index.search('session expiry', 3)[0]?.link).toBe('docs/upgrading.md#sessions-expire-after-12-hours');
  });

  it('returns at most the requested number of results, best first, and nothing for unknown words', () => {
    const results = index.search('endpoints sessions retries', 2);
    expect(results).toHaveLength(2);
    expect(results[0]!.score).toBeGreaterThanOrEqual(results[1]!.score);
    expect(index.search('zebra', 5)).toEqual([]);
  });

  it('ranks a guide above a changelog entry that repeats the commit subject', () => {
    const docs = buildDocsIndex([
      { path: 'CHANGELOG.md', text: '# Changelog\n\n## 2.0.0\n\n### Breaking changes\n\n- drop support for Node.js 16 (#64)\n' },
      { path: 'docs/upgrading.md', text: '# Upgrading\n\n### Node.js 18 is required\n\nLumen 2.0 dropped Node.js 16. Upgrade to Node.js 18.\n' },
    ]);
    expect(docs.search('drop support for Node.js 16', 2).map((result) => result.path)).toEqual([
      'docs/upgrading.md',
      'CHANGELOG.md',
    ]);
  });

  it('scales changelog scores by the weight given, so an eval can measure the search without it', () => {
    const files = [
      { path: 'CHANGELOG.md', text: '# Changelog\n\n## 2.0.0\n\n- drop support for Node.js 16 (#64)\n' },
      { path: 'docs/upgrading.md', text: '# Upgrading\n\n## Node.js 18 is required\n\nUpgrade to Node.js 18.\n' },
    ];
    const score = (changelogWeight?: number) =>
      buildDocsIndex(files, changelogWeight === undefined ? undefined : { changelogWeight })
        .search('drop support for Node.js 16', 2)
        .find((result) => result.path === 'CHANGELOG.md')?.score ?? 0;
    expect(score(1)).toBeCloseTo(score() * 2);
  });
});

