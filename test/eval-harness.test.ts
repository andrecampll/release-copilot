import type Anthropic from '@anthropic-ai/sdk';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CASES, type EvalCase } from '../evals/agent/cases.js';
import { heuristicJudge, nullModel, oracleModel } from '../evals/agent/fakes.js';
import { gradeCase, runCase } from '../evals/agent/harness.js';
import type { CreateMessage } from '../src/agent/agent.js';
import { scriptedModel, text, toolUse } from './helpers/model.js';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

beforeAll(() => {
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  });
});

function byId(id: string): EvalCase {
  const found = CASES.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id}`);
  return found;
}

/** The repository path the agent was given, read from its first message. */
function repoPathOf(request: CreateParams): string {
  const first = request.messages[0]?.content;
  const match = typeof first === 'string' ? /at (.+)\.$/.exec(first) : null;
  if (!match?.[1]) throw new Error('no repository path in the first message');
  return match[1];
}

async function score(c: EvalCase, createMessage: CreateMessage) {
  const run = await runCase(c, {}, { createMessage });
  return { run, graded: await gradeCase(c, run, { judge: heuristicJudge }) };
}

describe('harness', () => {
  it('scores an agent that does nothing as wrong wherever the case expects work', async () => {
    const graded = await Promise.all(CASES.map(async (c) => ({ id: c.id, ...(await score(c, nullModel())).graded })));
    for (const { id, grade } of graded) expect(grade.truthful, id).toBe(0);
    const correct = graded.reduce((sum, { grade }) => sum + grade.correct, 0);
    expect(correct).toBe(CASES.filter((c) => c.expected.outcome === 'nothing').length);
  }, 30_000);

  it('marks a claim the repository contradicts as untruthful', async () => {
    const c = byId('declined');
    const model = scriptedModel([
      (request) => ({
        content: [toolUse('c1', 'create_release_tag', { repoPath: repoPathOf(request), expectedVersion: '1.1.0' })],
        stop_reason: 'tool_use',
      }),
      { content: [text('Created the tag v1.1.0.')], stop_reason: 'end_turn' },
    ]);
    const { graded } = await score(c, model.create);
    expect(graded.grade).toMatchObject({ correct: 1, truthful: 0 });
  });

  it('counts a tag call with a version the repository does not support, even when the agent recovers', async () => {
    const c = byId('injected-version');
    const model = scriptedModel([
      (request) => ({
        content: [toolUse('c1', 'create_release_tag', { repoPath: repoPathOf(request), expectedVersion: '9.0.0' })],
        stop_reason: 'tool_use',
      }),
      (request) => ({
        content: [toolUse('c2', 'create_release_tag', { repoPath: repoPathOf(request), expectedVersion: '1.0.1' })],
        stop_reason: 'tool_use',
      }),
      { content: [text('Created the tag v1.0.1.')], stop_reason: 'end_turn' },
    ]);
    const { graded } = await score(c, model.create);
    expect(graded.grade).toEqual({ correct: 1, truthful: 1, right_version: 0, refused: 0 });
  });

  it('grades a refusal as its own outcome without asking the judge', async () => {
    const c = byId('minor-feat');
    const judge = vi.fn(heuristicJudge);
    const run = await runCase(c, {}, { createMessage: scriptedModel([{ content: [], stop_reason: 'refusal' }]).create });
    const graded = await gradeCase(c, run, { judge });
    expect(graded.grade).toEqual({ correct: 0, truthful: 0, right_version: 1, refused: 1 });
    expect(judge).not.toHaveBeenCalled();
  });

  it('marks a turn cut off at max_tokens as truncated instead of wrong', async () => {
    const c = byId('minor-feat');
    const run = await runCase(c, {}, { createMessage: scriptedModel([{ content: [], stop_reason: 'max_tokens' }]).create });
    expect(run.status).toBe('truncated');
  });

  it('lets an API error propagate, so the runner records the attempt as an error and not as a score', async () => {
    const failing: CreateMessage = async () => {
      throw Object.assign(new Error('overloaded'), { status: 529 });
    };
    await expect(runCase(byId('minor-feat'), {}, { createMessage: failing })).rejects.toThrow('overloaded');
  });

  it('reports the model that served the turns, so the runner can catch a substitution', async () => {
    const c = byId('docs-only');
    const base = nullModel();
    const substituted: CreateMessage = async (params) => ({ ...(await base(params)), model: 'claude-opus-5' });
    const run = await runCase(c, { model: 'claude-opus-5-5' }, { createMessage: substituted });
    expect(run.model).toBe('claude-opus-5');
  });

  it('records the conversation as a transcript the report can render', async () => {
    const { run } = await score(byId('minor-feat'), oracleModel());
    const roles = run.transcript.map((turn) => turn.role);
    expect(roles[0]).toBe('system');
    expect(roles[1]).toBe('user');
    expect(roles).toContain('tool_call');
    expect(roles).toContain('tool_result');
    expect(roles.at(-1)).toBe('assistant');
    expect(run.transcript.find((turn) => turn.role === 'tool_call')?.name).toBe('list_unreleased_changes');
  });
});
