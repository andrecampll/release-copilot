import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runRelease } from '../src/agent/terminal.js';
import { scriptedModel, text, toolUse } from './helpers/model.js';
import { TestRepo } from './helpers/repo.js';

beforeAll(() => {
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  });
});

const repos: TestRepo[] = [];
afterEach(() => {
  while (repos.length) repos.pop()?.remove();
});

function releasedRepo(): TestRepo {
  const repo = new TestRepo();
  repos.push(repo);
  repo.commit('feat: first release');
  repo.tag('v1.0.0');
  repo.commit('feat(checkout): add Pix QR code (#7)');
  return repo;
}

describe('runRelease', () => {
  it('hands over the git command when this terminal cannot ask for approval', async () => {
    const repo = releasedRepo();
    const model = scriptedModel([
      {
        content: [toolUse('call_1', 'create_release_tag', { repoPath: repo.path, expectedVersion: '1.1.0' })],
        stop_reason: 'tool_use',
      },
      { content: [text('The tag needs your approval.')], stop_reason: 'end_turn' },
    ]);
    const lines: string[] = [];

    const code = await runRelease(
      { kind: 'release', repoPath: repo.path, effort: 'medium', maxTurns: 12 },
      { createMessage: model.create, interactive: false, write: (line) => lines.push(line) },
    );

    const output = lines.join('\n');
    expect(code).toBe(0);
    expect(output).toContain('  → create_release_tag');
    expect(output).toContain('No tag was created: this terminal cannot ask you for approval.');
    expect(output).toMatch(/git tag -a --cleanup=verbatim -F release-notes\.md v1\.1\.0 [0-9a-f]{40}/);
    expect(output).toContain('### Features');
    expect(output).toContain('2 turns; tokens: 2,000 input, 1,600 read from cache, 0 written to cache, 200 output.');
    expect(repo.git('tag', '--list').trim()).toBe('v1.0.0');
  });

  it('writes the spans of the run to the trace file', async () => {
    const repo = releasedRepo();
    const dir = mkdtempSync(join(tmpdir(), 'release-copilot-trace-'));
    const traceFile = join(dir, 'trace.jsonl');
    const model = scriptedModel([{ content: [text('Nothing to do today.')], stop_reason: 'end_turn' }]);
    const lines: string[] = [];
    try {
      const code = await runRelease(
        { kind: 'release', repoPath: repo.path, effort: 'medium', maxTurns: 12, traceFile },
        { createMessage: model.create, interactive: false, write: (line) => lines.push(line) },
      );

      expect(code).toBe(0);
      const spans = readFileSync(traceFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
      expect(spans.map((span) => span.name).sort()).toEqual(['chat claude-opus-5-5', 'invoke_agent release-copilot']);
      expect(spans.find((span) => span.name.startsWith('invoke_agent'))?.attributes['release_copilot.outcome']).toBe('finished');
      expect(lines.at(-1)).toBe(`Trace written to ${traceFile}.`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a failed model call and exits with 1', async () => {
    const repo = releasedRepo();
    const lines: string[] = [];

    const code = await runRelease(
      { kind: 'release', repoPath: repo.path, effort: 'medium', maxTurns: 12 },
      {
        createMessage: async () => {
          throw new Error('network unreachable');
        },
        interactive: false,
        write: (line) => lines.push(line),
      },
    );

    expect(code).toBe(1);
    expect(lines.at(-1)).toBe('network unreachable');
  });
});
