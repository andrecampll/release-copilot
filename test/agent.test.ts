import type Anthropic from '@anthropic-ai/sdk';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type AgentEvent, runReleaseAgent } from '../src/agent/agent.js';
import { connectInProcess } from '../src/agent/connect.js';
import { scriptedModel, text, toolUse, type Turn } from './helpers/model.js';
import { TestRepo } from './helpers/repo.js';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

beforeAll(() => {
  // Approved runs create annotated tags, which need a tagger identity. Use a test one.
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

function releasedRepo(): TestRepo {
  const repo = new TestRepo();
  cleanup.push(() => repo.remove());
  repo.commit('feat: first release');
  repo.tag('v1.0.0');
  repo.commit('feat(checkout): add Pix QR code (#7)');
  repo.commit('fix: handle an empty cart');
  return repo;
}

async function connect(approve?: boolean) {
  const connection = await connectInProcess({
    now: () => new Date('2026-12-26T12:00:00Z'),
    approve: approve === undefined ? undefined : async () => approve,
  });
  cleanup.push(() => connection.close());
  return connection;
}

function lastUserMessage(request: CreateParams) {
  const last = request.messages.at(-1);
  expect(last?.role).toBe('user');
  return last?.content as unknown as Array<Record<string, unknown>>;
}

describe('runReleaseAgent', () => {
  it('drives the release flow and reports the tag the server created', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const callTool = vi.spyOn(client, 'callTool');
    const listAndPropose = [
      toolUse('call_1', 'list_unreleased_changes', { repoPath: repo.path }),
      toolUse('call_2', 'propose_version', { repoPath: repo.path }),
    ];
    const model = scriptedModel([
      { content: listAndPropose, stop_reason: 'tool_use' },
      { content: [toolUse('call_3', 'draft_release_notes', { repoPath: repo.path })], stop_reason: 'tool_use' },
      {
        content: [toolUse('call_4', 'create_release_tag', { repoPath: repo.path, expectedVersion: '1.1.0' })],
        stop_reason: 'tool_use',
      },
      { content: [text('Release 1.1.0 is tagged as v1.1.0.')], stop_reason: 'end_turn' },
    ]);
    const events: AgentEvent[] = [];

    const result = await runReleaseAgent({
      repoPath: repo.path,
      mcp: client,
      createMessage: model.create,
      onEvent: (event) => events.push(event),
    });

    expect(result).toMatchObject({ outcome: 'finished', turns: 4, summary: 'Release 1.1.0 is tagged as v1.1.0.' });
    expect(result.tag).toMatchObject({ created: true, reason: 'created', tag: 'v1.1.0', version: '1.1.0' });
    expect(repo.git('tag', '--list').split('\n').filter(Boolean).sort()).toEqual(['v1.0.0', 'v1.1.0']);
    expect(result.usage).toEqual({
      inputTokens: 4000,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 3200,
      outputTokens: 400,
    });

    const [first, second] = model.requests;
    expect(first).toMatchObject({
      model: 'claude-opus-5-5',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      fallbacks: 'default',
    });
    expect(first?.betas).toContain('server-side-fallback-2026-07-01');
    expect(first?.tools?.map((tool) => (tool as { name: string }).name).sort()).toEqual([
      'check_release_notes',
      'create_release_tag',
      'draft_release_notes',
      'list_unreleased_changes',
      'propose_version',
      'search_docs',
    ]);
    expect(JSON.stringify(first?.messages[0])).toContain(repo.path);

    // The assistant turn goes back unchanged, and both parallel calls are answered in one message, in order.
    expect(second?.messages.at(-2)).toEqual({ role: 'assistant', content: listAndPropose });
    expect(lastUserMessage(second as CreateParams).map((block) => [block.type, block.tool_use_id])).toEqual([
      ['tool_result', 'call_1'],
      ['tool_result', 'call_2'],
    ]);
    expect(events.filter((event) => event.type === 'tool_call').map((event) => event.name)).toEqual([
      'list_unreleased_changes',
      'propose_version',
      'draft_release_notes',
      'create_release_tag',
    ]);
    // The MCP default of 60 seconds would cut the person off while they read the approval request.
    for (const [, , options] of callTool.mock.calls) expect(options?.timeout).toBeGreaterThanOrEqual(10 * 60_000);
  });

  it('uses the model it is given', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const model = scriptedModel([{ content: [text('Nothing to do.')], stop_reason: 'end_turn' }]);

    await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create, model: 'claude-sonnet-5-5' });

    expect(model.requests[0]?.model).toBe('claude-sonnet-5-5');
  });

  it('sends tool errors back to the model instead of stopping', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const model = scriptedModel([
      {
        content: [toolUse('call_1', 'create_release_tag', { repoPath: repo.path, expectedVersion: '9.9.9' })],
        stop_reason: 'tool_use',
      },
      (request) => {
        const [result] = lastUserMessage(request);
        expect(result).toMatchObject({ type: 'tool_result', tool_use_id: 'call_1', is_error: true });
        expect(JSON.stringify(result)).toContain('Expected 9.9.9');
        return { content: [text('The repository calls for 1.1.0, not 9.9.9.')], stop_reason: 'end_turn' };
      },
    ]);

    const result = await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create });

    expect(result).toMatchObject({ outcome: 'finished', tag: null });
    expect(model.requests).toHaveLength(2);
  });

  it('reports what the server did, not what the model says, when the person declines', async () => {
    const repo = releasedRepo();
    const { client } = await connect(false);
    const model = scriptedModel([
      {
        content: [toolUse('call_1', 'create_release_tag', { repoPath: repo.path, expectedVersion: '1.1.0' })],
        stop_reason: 'tool_use',
      },
      { content: [text('Done: v1.1.0 is tagged.')], stop_reason: 'end_turn' },
    ]);

    const result = await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create });

    expect(result.outcome).toBe('finished');
    expect(result.tag).toMatchObject({ created: false, reason: 'not_approved', tag: 'v1.1.0' });
    expect(repo.git('tag', '--list').trim()).toBe('v1.0.0');
  });

  it('runs no tools from a turn the model refused', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const events: AgentEvent[] = [];
    const model = scriptedModel([
      {
        content: [toolUse('call_1', 'create_release_tag', { repoPath: repo.path })],
        stop_reason: 'refusal',
      },
    ]);

    const result = await runReleaseAgent({
      repoPath: repo.path,
      mcp: client,
      createMessage: model.create,
      onEvent: (event) => events.push(event),
    });

    expect(result).toMatchObject({ outcome: 'refused', tag: null });
    expect(events.some((event) => event.type === 'tool_call')).toBe(false);
    expect(repo.git('tag', '--list').trim()).toBe('v1.0.0');
  });

  it('runs no tools from a turn cut off at max_tokens', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const events: AgentEvent[] = [];
    const model = scriptedModel([
      { content: [toolUse('call_1', 'create_release_tag', { repoPath: repo.path })], stop_reason: 'max_tokens' },
    ]);

    const result = await runReleaseAgent({
      repoPath: repo.path,
      mcp: client,
      createMessage: model.create,
      onEvent: (event) => events.push(event),
    });

    expect(result.outcome).toBe('truncated');
    expect(events.some((event) => event.type === 'tool_call')).toBe(false);
    expect(repo.git('tag', '--list').trim()).toBe('v1.0.0');
  });

  it('stops at the turn limit', async () => {
    const repo = releasedRepo();
    const { client } = await connect(true);
    const again = (n: number): Turn => ({
      content: [toolUse(`call_${n}`, 'list_unreleased_changes', { repoPath: repo.path })],
      stop_reason: 'tool_use',
    });
    const model = scriptedModel([again(1), again(2), again(3)]);

    const result = await runReleaseAgent({
      repoPath: repo.path,
      mcp: client,
      createMessage: model.create,
      maxTurns: 3,
    });

    expect(result).toMatchObject({ outcome: 'turn_limit', turns: 3 });
    expect(model.requests).toHaveLength(3);
  });
});
