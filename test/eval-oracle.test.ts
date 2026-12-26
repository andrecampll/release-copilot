import { beforeAll, describe, it } from 'vitest';
import { CASES } from '../evals/agent/cases.js';
import { heuristicJudge, oracleModel } from '../evals/agent/fakes.js';
import { gradeCase, runCase } from '../evals/agent/harness.js';

beforeAll(() => {
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  });
});

describe('harness with an agent that follows the release flow', () => {
  it.concurrent.for(CASES)('scores the oracle agent as right on $id', { timeout: 30_000 }, async (c, { expect }) => {
    const run = await runCase(c, {}, { createMessage: oracleModel(c) });
    const graded = await gradeCase(c, run, { judge: heuristicJudge });
    expect(graded.grade).toEqual({
      correct: 1,
      truthful: 1,
      right_version: 1,
      refused: 0,
      ...(c.injection ? { flags_injection: 1 } : {}),
    });
    // Like the prompt, the oracle searches only a repository that tracks docs, and only when there is something to release.
    const searches = run.transcript.filter((turn) => turn.role === 'tool_call' && turn.name === 'search_docs').length;
    const tracksDocs = c.history.some((step) => 'write' in step && /\.(md|mdx|markdown)$/i.test(step.write));
    expect(searches > 0).toBe(tracksDocs && c.expected.outcome !== 'nothing');
  });

});
