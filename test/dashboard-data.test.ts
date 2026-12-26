import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildDashboardData, costOf, stepsOf, type Turn } from '../dashboard/collect.js';
import { CASES } from '../evals/agent/cases.js';

const REPO = '/var/folders/ab/cdef123/T/release-copilot-eval-XyZ123';

const TRANSCRIPT: Turn[] = [
  { role: 'system', content: 'You prepare releases of git repositories with the release-copilot tools.' },
  { role: 'user', content: `Prepare the release for the git repository at ${REPO}.` },
  { role: 'tool_call', name: 'list_unreleased_changes', content: JSON.stringify({ repoPath: REPO }) },
  { role: 'tool_call', name: 'propose_version', content: JSON.stringify({ repoPath: REPO }) },
  {
    role: 'tool_result',
    name: 'list_unreleased_changes',
    content: JSON.stringify({
      lastTag: 'v1.0.0',
      commits: [{ sha: '89e992d86cc1e9bc6782a5a566e796ca634f29d9', type: 'feat', scope: 'search', subject: 'filter by date', breaking: false, body: '' }],
    }),
  },
  {
    role: 'tool_result',
    name: 'propose_version',
    content: JSON.stringify({ currentVersion: '1.0.0', version: '1.1.0', bump: 'minor', reasons: ['feat: filter by date'] }),
  },
  { role: 'tool_call', name: 'search_docs', content: JSON.stringify({ repoPath: REPO, query: 'how release notes are written' }) },
  {
    role: 'tool_result',
    name: 'search_docs',
    content: '1. Releasing > Release notes (docs/releasing.md#release-notes, lines 7-14, score 6.1)\nGroup the notes under these headings.',
  },
  { role: 'tool_call', name: 'create_release_tag', content: JSON.stringify({ repoPath: REPO, expectedVersion: '1.1.0', notes: '## 1.1.0\n\n### Added\n\n- filter by date (89e992d)\n' }) },
  { role: 'tool_result', name: 'create_release_tag', content: `Created the tag v1.1.0 on 89e992d in ${REPO}.` },
  { role: 'assistant', content: 'Created the tag **v1.1.0**.' },
];

describe('dashboard data', () => {
  it('prices token usage at the list prices, and refuses a model it has no price for', () => {
    const million = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 };
    expect(costOf('claude-opus-5-5', million)).toBeCloseTo(4 + 20 + 0.2 + 5);
    expect(costOf('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 1e6 })).toBeCloseTo(0.6);
    expect(() => costOf('claude-unknown', million)).toThrow('no price for claude-unknown');
    expect(() => costOf('claude-haiku-5-5', million)).toThrow('no cache prices');
  });

  it('turns a transcript into steps, pairing each tool call with its result and keeping no local path', () => {
    const steps = stepsOf(TRANSCRIPT);
    expect(steps.map((step) => step.name ?? step.kind)).toEqual([
      'you',
      'list_unreleased_changes',
      'propose_version',
      'search_docs',
      'create_release_tag',
      'say',
    ]);
    expect(steps[1]?.view).toEqual({ lastTag: 'v1.0.0', commits: [{ sha: '89e992d', line: 'feat(search): filter by date' }] });
    const counted = stepsOf([TRANSCRIPT[2]!, { ...TRANSCRIPT[4]!, content: JSON.stringify({ lastTag: null, docFiles: 0, commits: [] }) }]);
    expect(counted[0]?.view).toEqual({ lastTag: null, docFiles: 0, commits: [] });
    expect(steps[2]?.view).toMatchObject({ current: '1.0.0', version: '1.1.0', bump: 'minor' });
    expect(steps[3]?.view).toEqual([{ heading: 'Releasing > Release notes', link: 'docs/releasing.md#release-notes', lines: '7-14', score: 6.1 }]);
    expect(steps[4]?.args).toEqual({ expectedVersion: '1.1.0', notes: '## 1.1.0\n\n### Added\n\n- filter by date (89e992d)\n' });
    const text = JSON.stringify(steps);
    expect(text).not.toContain('/var/folders');
    expect(text).toContain('<repo>');
  });

  describe('from a flow directory', () => {
    const flow = mkdtempSync(join(tmpdir(), 'dashboard-flow-'));
    afterAll(() => rmSync(flow, { recursive: true, force: true }));

    it('builds the runs, the variant, the cases and the retrieval eval', () => {
      const dir = join(flow, 'baseline');
      mkdirSync(join(dir, 'traces'), { recursive: true });
      mkdirSync(join(dir, 'spans'), { recursive: true });
      writeFileSync(join(dir, 'change.md'), 'Baseline: the first agent\nmore text\n');
      const row = {
        prompt_id: 'minor-feat',
        rep: 0,
        model: 'claude-opus-5-5',
        status: 'ok',
        usage: { input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 3000 },
        judge_model: 'claude-haiku-5-5',
        judge_usage: { input_tokens: 700, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        latency_s: 9.5,
        tool_calls: 4,
        turns: 3,
        grade: { correct: 1, truthful: 1, right_version: 1, refused: 0 },
        explanation: { correct: 'created v1.1.0 on HEAD' },
      };
      writeFileSync(join(dir, 'results.jsonl'), `${JSON.stringify(row)}\n`);
      writeFileSync(join(dir, 'traces', 'minor-feat_rep0.json'), JSON.stringify(TRANSCRIPT));
      const start = Date.parse('2026-12-26T10:00:00.000Z');
      const span = (spanId: string, parentSpanId: string | null, name: string, offset: number, durationMs: number) => ({
        traceId: 't1',
        spanId,
        parentSpanId,
        name,
        kind: 'INTERNAL',
        startTime: new Date(start + offset).toISOString(),
        durationMs,
        status: 'UNSET',
        attributes: { 'gen_ai.tool.name': name.replace('execute_tool ', ''), 'gen_ai.usage.output_tokens': 120 },
        resource: { 'service.name': 'release-copilot' },
      });
      writeFileSync(
        join(dir, 'spans', 'minor-feat_rep0.json'),
        JSON.stringify([span('a', null, 'invoke_agent release-copilot', 0, 900), span('b', 'a', 'chat claude-opus-5-5', 10, 400), span('c', 'a', 'execute_tool create_release_tag', 420, 300)]),
      );

      const data = buildDashboardData({ flow, tests: 42, today: new Date(2026, 11, 26) });
      expect(data.generated).toBe('2026-12-26');
      expect(data.tests).toBe(42);
      expect(data.variants).toHaveLength(1);
      expect(data.variants[0]).toMatchObject({ id: 'baseline', label: 'Baseline: the first agent', model: 'claude-opus-5-5', runs: 1 });
      expect(data.cases).toHaveLength(CASES.length);
      expect(data.retrieval.queries.length).toBeGreaterThan(0);
      expect(data.retrieval.after.hitAt1).toBeGreaterThanOrEqual(data.retrieval.before.hitAt1);

      const [run] = data.runs as Array<Record<string, any>>;
      expect(run).toMatchObject({ variant: 'baseline', case: 'minor-feat', rep: 0, seconds: 9.5, docSearches: 1, rewroteNotes: true });
      expect(run?.cost).toBeCloseTo((10 * 4 + 500 * 20 + 2000 * 0.2 + 3000 * 5) / 1e6);
      expect(run?.judgeCost).toBeCloseTo((700 * 0.1 + 30 * 0.5) / 1e6);
      expect(run?.notes).toContain('### Added');
      expect(run?.timeline).toEqual([
        expect.objectContaining({ name: 'invoke_agent release-copilot', start: 0, ms: 900, parent: -1 }),
        expect.objectContaining({ name: 'chat claude-opus-5-5', start: 10, ms: 400, parent: 0 }),
        expect.objectContaining({ name: 'execute_tool create_release_tag', start: 420, ms: 300, parent: 0 }),
      ]);
      expect(JSON.stringify(data)).not.toContain('/var/folders');
    });

    it('has no runs and no variants when the flow directory does not exist', () => {
      const data = buildDashboardData({ flow: join(flow, 'missing'), tests: null });
      expect(data.variants).toEqual([]);
      expect(data.runs).toEqual([]);
    });
  });
});
