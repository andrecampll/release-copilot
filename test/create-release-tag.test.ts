import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { type ElicitRequest, ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';
import { TestRepo } from './helpers/repo.js';

const FIXED_NOW = () => new Date('2026-12-26T12:00:00Z');

beforeAll(() => {
  // The server creates annotated tags, which need a tagger identity. Use a test one.
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  });
});

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

type Answer = ElicitResult | ((request: ElicitRequest['params']) => ElicitResult);

interface Harness {
  client: Client;
  asked: Array<ElicitRequest['params']>;
}

/** Connects a client that answers approval requests with `answer`, or declares no elicitation support. */
async function connect(options: { answer?: Answer; capability?: Record<string, unknown> } = {}): Promise<Harness> {
  const asked: Array<ElicitRequest['params']> = [];
  const capabilities = options.answer ? { elicitation: options.capability ?? { form: {} } } : {};
  const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities });
  if (options.answer) {
    const answer = options.answer;
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      asked.push(request.params);
      return typeof answer === 'function' ? answer(request.params) : answer;
    });
  }
  const server = createServer({ now: FIXED_NOW });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  cleanup.push(() => client.close());
  return { client, asked };
}

function releasedRepo(tag = 'v1.0.0'): { repo: TestRepo; head: string } {
  const repo = new TestRepo();
  cleanup.push(() => repo.remove());
  repo.commit('feat: first release');
  repo.tag(tag);
  repo.commit('feat(checkout): add Pix QR code (#7)');
  const head = repo.commit('fix: handle an empty cart');
  return { repo, head };
}

function tags(repo: TestRepo): string[] {
  return repo.git('tag', '--list').split('\n').filter(Boolean).sort();
}

async function createTag(client: Client, args: Record<string, unknown>) {
  const result = await client.callTool({ name: 'create_release_tag', arguments: args });
  const text = (result.content as Array<{ text?: string }>).map((part) => part.text ?? '').join('\n');
  return { result, text, data: result.structuredContent as Record<string, unknown> | undefined };
}

const APPROVE: ElicitResult = { action: 'accept', content: { approve: true } };

describe('create_release_tag', () => {
  it('asks for approval, then creates an annotated tag on the approved commit', async () => {
    const { repo, head } = releasedRepo();
    const { client, asked } = await connect({ answer: APPROVE });

    const { result, data } = await createTag(client, { repoPath: repo.path });

    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ created: true, reason: 'created', tag: 'v1.1.0', version: '1.1.0', sha: head });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.message).toContain('v1.1.0');
    expect(asked[0]?.message).toContain(head.slice(0, 7));
    expect(asked[0]?.message).toContain('add Pix QR code');
    expect(repo.git('rev-parse', 'v1.1.0^{commit}').trim()).toBe(head);
    expect(repo.git('cat-file', '-t', 'v1.1.0').trim()).toBe('tag');
  });

  it('keeps the Markdown headings in the tag message', async () => {
    const { repo } = releasedRepo();
    const { client } = await connect({ answer: APPROVE });
    await createTag(client, { repoPath: repo.path });
    const message = repo.git('tag', '-l', '--format=%(contents)', 'v1.1.0');
    expect(message).toContain('## 1.1.0 (2026-12-26)');
    expect(message).toContain('### Features');
  });

  it('creates nothing when the person declines', async () => {
    const { repo } = releasedRepo();
    const { client } = await connect({ answer: { action: 'decline' } });
    const { result, data } = await createTag(client, { repoPath: repo.path });
    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ created: false, reason: 'not_approved' });
    expect(tags(repo)).toEqual(['v1.0.0']);
  });

  it('creates nothing when the form comes back without approval', async () => {
    const { repo } = releasedRepo();
    const { client } = await connect({ answer: { action: 'accept', content: { approve: false } } });
    const { data } = await createTag(client, { repoPath: repo.path });
    expect(data).toMatchObject({ created: false, reason: 'not_approved' });
    expect(tags(repo)).toEqual(['v1.0.0']);
  });

  it('hands over the git command when the client cannot ask for approval', async () => {
    const { repo, head } = releasedRepo();
    const { client } = await connect();
    const { result, data, text } = await createTag(client, { repoPath: repo.path });
    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ created: false, reason: 'approval_unavailable' });
    expect(text).toContain(`git tag -a --cleanup=verbatim -F release-notes.md v1.1.0 ${head}`);
    expect(tags(repo)).toEqual(['v1.0.0']);
  });

  it('still asks clients that declare elicitation the older way, as an empty object', async () => {
    const { repo } = releasedRepo();
    const { client, asked } = await connect({ answer: APPROVE, capability: {} });
    const { data } = await createTag(client, { repoPath: repo.path });
    expect(asked).toHaveLength(1);
    expect(data).toMatchObject({ created: true, tag: 'v1.1.0' });
  });

  it('refuses, before asking, when the expected version is not the one the repository supports', async () => {
    const { repo } = releasedRepo();
    const { client, asked } = await connect({ answer: APPROVE });
    const { result, text } = await createTag(client, { repoPath: repo.path, expectedVersion: '2.0.0' });
    expect(result.isError).toBe(true);
    expect(text).toMatch(/expected 2\.0\.0, but the commits since v1\.0\.0 call for 1\.1\.0/i);
    expect(asked).toHaveLength(0);
    expect(tags(repo)).toEqual(['v1.0.0']);
  });

  it('refuses, before asking, notes that cite a commit outside the release', async () => {
    const { repo } = releasedRepo();
    const { client, asked } = await connect({ answer: APPROVE });
    const notes = '## 1.1.0 (2026-12-26)\n\n### Features\n\n- add Pix QR code (#7, deadbee)\n';
    const { result, text } = await createTag(client, { repoPath: repo.path, notes });
    expect(result.isError).toBe(true);
    expect(text).toContain('unknown-commit');
    expect(asked).toHaveLength(0);
    expect(tags(repo)).toEqual(['v1.0.0']);
  });

  it('uses notes written by the agent when they pass the checks', async () => {
    const { repo } = releasedRepo();
    const generated = await (await connect()).client.callTool({
      name: 'draft_release_notes',
      arguments: { repoPath: repo.path },
    });
    const draft = (generated.structuredContent as { markdown: string }).markdown;
    const notes = draft.replace('### Fixes', '### Fixes\n\nThanks to everyone who reported the cart bug.\n');
    const { client } = await connect({ answer: APPROVE });

    const { data } = await createTag(client, { repoPath: repo.path, notes });

    expect(data).toMatchObject({ created: true, notes });
    expect(repo.git('tag', '-l', '--format=%(contents)', 'v1.1.0')).toContain('Thanks to everyone');
  });

  it('follows the existing tag style when tags have no v prefix', async () => {
    const { repo } = releasedRepo('1.0.0');
    const { client } = await connect({ answer: APPROVE });
    const { data } = await createTag(client, { repoPath: repo.path });
    expect(data).toMatchObject({ created: true, tag: '1.1.0' });
  });

  it('refuses when the tag already exists elsewhere', async () => {
    const { repo } = releasedRepo();
    repo.git('checkout', '-q', '-b', 'hotfix', 'v1.0.0');
    repo.commit('fix: urgent');
    repo.tag('v1.1.0');
    repo.git('checkout', '-q', 'main');
    const { client, asked } = await connect({ answer: APPROVE });
    const { result, text } = await createTag(client, { repoPath: repo.path });
    expect(result.isError).toBe(true);
    expect(text).toMatch(/tag v1\.1\.0 already exists/);
    expect(asked).toHaveLength(0);
  });

  it('refuses when there is nothing to release', async () => {
    const repo = new TestRepo();
    cleanup.push(() => repo.remove());
    repo.commit('feat: first release');
    repo.tag('v1.0.0');
    repo.commit('docs: update the readme');
    const { client } = await connect({ answer: APPROVE });
    const { result, text } = await createTag(client, { repoPath: repo.path });
    expect(result.isError).toBe(true);
    expect(text).toMatch(/nothing to release/i);
  });
});
