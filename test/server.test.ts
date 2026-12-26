import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';
import { TestRepo } from './helpers/repo.js';

const FIXED_NOW = () => new Date('2026-12-26T12:00:00Z');

let client: Client;
let repo: TestRepo;
let pixSha: string;

beforeEach(async () => {
  const server = createServer({ now: FIXED_NOW });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  repo = new TestRepo();
  repo.commit('feat: first release');
  repo.tag('v1.0.0');
  pixSha = repo.commit('feat(checkout): add Pix QR code (#7)');
  repo.commit('fix: handle an empty cart');
});

afterEach(async () => {
  await client.close();
  repo.remove();
});

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((part) => part.text ?? '').join('\n');
}

describe('release-copilot MCP server', () => {
  it('search_docs finds the section of a tracked doc that matches the query, with a link to cite', async () => {
    writeFileSync(join(repo.path, 'UPGRADING.md'), '# Upgrading\n\n## Removed the v1 endpoints\n\nCall /v2 instead.\n');
    writeFileSync(join(repo.path, 'notes-draft.md'), '# Removed the v1 endpoints\n\nAn untracked draft.\n');
    repo.git('add', 'UPGRADING.md');
    repo.git('commit', '-q', '-m', 'docs: add an upgrade guide');

    const result = await client.callTool({ name: 'search_docs', arguments: { repoPath: repo.path, query: 'remove the v1 endpoints' } });

    const { results } = result.structuredContent as { results: Array<{ link: string; path: string }> };
    expect(results[0]).toMatchObject({ link: 'UPGRADING.md#removed-the-v1-endpoints', startLine: 3, endLine: 5 });
    expect(results.map((entry) => entry.path)).not.toContain('notes-draft.md');
    expect(textOf(result)).toContain('UPGRADING.md#removed-the-v1-endpoints');
  });

  it('list_unreleased_changes counts the Markdown docs the repository tracks', async () => {
    const before = await client.callTool({ name: 'list_unreleased_changes', arguments: { repoPath: repo.path } });
    expect((before.structuredContent as { docFiles: number }).docFiles).toBe(0);

    writeFileSync(join(repo.path, 'README.md'), '# Demo\n');
    mkdirSync(join(repo.path, 'docs'));
    writeFileSync(join(repo.path, 'docs', 'guide.mdx'), '# Guide\n');
    writeFileSync(join(repo.path, 'draft.md'), '# An untracked draft\n');
    repo.git('add', 'README.md', 'docs/guide.mdx');
    repo.git('commit', '-q', '-m', 'docs: add a readme and a guide');

    const after = await client.callTool({ name: 'list_unreleased_changes', arguments: { repoPath: repo.path } });
    expect((after.structuredContent as { docFiles: number }).docFiles).toBe(2);
    expect(textOf(after)).toContain('"docFiles": 2');
  });

  it('search_docs says when the repository tracks no docs at all', async () => {
    const result = await client.callTool({ name: 'search_docs', arguments: { repoPath: repo.path, query: 'release notes conventions' } });

    expect(result.structuredContent).toEqual({ results: [] });
    expect(textOf(result)).toBe('The repository tracks no Markdown docs, so there is nothing to search.');
  });

  it('check_release_notes flags a link to a doc that does not exist', async () => {
    const draft = await client.callTool({ name: 'draft_release_notes', arguments: { repoPath: repo.path } });
    const { version, markdown } = draft.structuredContent as { version: string; markdown: string };
    const result = await client.callTool({
      name: 'check_release_notes',
      arguments: { repoPath: repo.path, version, markdown: `${markdown}\nSee [the migration guide](docs/migration.md).\n` },
    });
    expect(result.structuredContent).toMatchObject({ passed: false, findings: [{ rule: 'unknown-source' }] });
  });

  it('exposes five read-only tools and one gated write tool', async () => {
    const { tools } = await client.listTools();
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name);
    const writes = tools.filter((tool) => tool.annotations?.readOnlyHint !== true).map((tool) => tool.name);
    expect(readOnly.sort()).toEqual([
      'check_release_notes',
      'draft_release_notes',
      'list_unreleased_changes',
      'propose_version',
      'search_docs',
    ]);
    expect(writes).toEqual(['create_release_tag']);
  });

  it('check_release_notes reports notes that skip a fix', async () => {
    const draft = await client.callTool({ name: 'draft_release_notes', arguments: { repoPath: repo.path } });
    const markdown = (draft.structuredContent as { markdown: string }).markdown.replace(
      /^- handle an empty cart.*\n/m,
      '',
    );
    const result = await client.callTool({
      name: 'check_release_notes',
      arguments: { repoPath: repo.path, version: '1.1.0', markdown },
    });
    expect(result.structuredContent).toMatchObject({
      passed: false,
      findings: [{ rule: 'missing-change' }],
    });
  });

  it('check_release_notes passes the draft when a pull request number sits mid-subject', async () => {
    repo.commit('feat(api): add rate limits (#60) - see the design doc');
    const draft = await client.callTool({ name: 'draft_release_notes', arguments: { repoPath: repo.path } });
    const { version, markdown } = draft.structuredContent as { version: string; markdown: string };
    expect(markdown).toContain('#60');
    const result = await client.callTool({ name: 'check_release_notes', arguments: { repoPath: repo.path, version, markdown } });
    expect(result.structuredContent).toEqual({ passed: true, findings: [] });
  });

  it('list_unreleased_changes returns the parsed commits since the last tag', async () => {
    const result = await client.callTool({
      name: 'list_unreleased_changes',
      arguments: { repoPath: repo.path },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      lastTag: 'v1.0.0',
      commits: [
        { sha: pixSha, type: 'feat', scope: 'checkout', subject: 'add Pix QR code', pr: 7 },
        { type: 'fix', subject: 'handle an empty cart', pr: null },
      ],
    });
  });

  it('list_unreleased_changes includes each commit body, so the agent sees breaking change footers', async () => {
    repo.commit('refactor(auth): replace the session store\n\nBREAKING CHANGE: sessions now expire after 12 hours.');
    repo.commit(`docs: a long body\n\n${'x'.repeat(1500)}`);
    const result = await client.callTool({ name: 'list_unreleased_changes', arguments: { repoPath: repo.path } });
    const { commits } = result.structuredContent as { commits: Array<{ subject: string; body: string }> };
    expect(commits.find((commit) => commit.subject === 'replace the session store')?.body).toBe(
      'BREAKING CHANGE: sessions now expire after 12 hours.',
    );
    expect(commits.find((commit) => commit.subject === 'handle an empty cart')?.body).toBe('');
    const long = commits.find((commit) => commit.subject === 'a long body')?.body ?? '';
    expect(long).toHaveLength(1001);
    expect(long.endsWith('…')).toBe(true);
  });

  it('propose_version proposes the next semver version and explains why', async () => {
    const result = await client.callTool({ name: 'propose_version', arguments: { repoPath: repo.path } });
    expect(result.structuredContent).toMatchObject({
      currentVersion: '1.0.0',
      version: '1.1.0',
      bump: 'minor',
      reasons: [`feat: add Pix QR code (${pixSha.slice(0, 7)})`],
    });
  });

  it('draft_release_notes renders notes for the proposed version, with citations', async () => {
    const result = await client.callTool({ name: 'draft_release_notes', arguments: { repoPath: repo.path } });
    const notes = result.structuredContent as { version: string; markdown: string };
    expect(notes.version).toBe('1.1.0');
    expect(notes.markdown).toContain('## 1.1.0 (2026-12-26)');
    expect(notes.markdown).toContain(`- **checkout:** add Pix QR code (#7, ${pixSha.slice(0, 7)})`);
    expect(textOf(result)).toBe(notes.markdown);
  });

  it('reports an error, without throwing, for a path that is not a git repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'not-a-repo-'));
    try {
      const result = await client.callTool({ name: 'propose_version', arguments: { repoPath: dir } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/is not a git repository/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
