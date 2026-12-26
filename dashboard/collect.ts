/**
 * The data behind the showcase page, built from what this repository measured: the agent eval runs in a
 * flow directory (results, traces and spans), the retrieval eval and the cases. Pure apart from reading files.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CASES } from '../evals/agent/cases.js';
import { corpusIndex, DEPTH, evaluateRetrieval, loadCorpus } from '../evals/retrieval/metrics.js';
import { QUERIES } from '../evals/retrieval/queries.js';

/** List prices in US$ per million tokens, December 2026; cache writes are 5-minute writes. */
export const PRICES: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export function costOf(model: string, usage: Usage | null | undefined): number {
  if (!usage) return 0;
  const price = PRICES[model];
  if (!price) throw new Error(`no price for ${model}: add it to PRICES`);
  const cached = (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  if (cached && (price.cacheRead === undefined || price.cacheWrite === undefined)) throw new Error(`no cache prices for ${model}`);
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      (usage.cache_read_input_tokens ?? 0) * (price.cacheRead ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) * (price.cacheWrite ?? 0)) /
    1e6
  );
}

const readJson = <T>(path: string): T | null => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null);
const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export interface Turn {
  role: string;
  content: string;
  name?: string;
}

/** Replaces the throwaway repository's path, and any other local path, so the page carries none. */
export function scrubber(turns: Turn[]): (text: string) => string {
  const repo = /at (.+)\.$/.exec(turns.find((turn) => turn.role === 'user')?.content ?? '')?.[1];
  return (text) => {
    let out = repo ? text.split(repo).join('<repo>') : text;
    out = out.replace(/(\/private)?\/var\/folders\/[^\s"'`)\\]+/g, '<tmp>').replace(/\/Users\/[^/\s"'`)\\]+/g, '~');
    return out;
  };
}

function parse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** One tool result, reduced to what the page shows. */
export function viewOf(name: string, result: string): unknown {
  const json = parse(result);
  switch (name) {
    case 'list_unreleased_changes':
      return json && {
        lastTag: json.lastTag,
        ...(typeof json.docFiles === 'number' ? { docFiles: json.docFiles } : {}),
        commits: (json.commits ?? []).map((c: any) => ({
          sha: String(c.sha).slice(0, 7),
          line: `${c.type}${c.scope ? `(${c.scope})` : ''}${c.breaking ? '!' : ''}: ${c.subject}`,
          ...(c.body ? { body: cut(c.body, 400) } : {}),
        })),
      };
    case 'propose_version':
      return json && { current: json.currentVersion, version: json.version, bump: json.bump, reasons: json.reasons };
    case 'check_release_notes':
      return json && { passed: json.passed, findings: json.findings };
    case 'search_docs':
      return [...result.matchAll(/^\d+\. (.+) \(([^\s(),]+), lines (\d+)-(\d+), score ([\d.]+)\)$/gm)].map((m) => ({
        heading: m[1],
        link: m[2],
        lines: `${m[3]}-${m[4]}`,
        score: Number(m[5]),
      }));
    default:
      return null;
  }
}

export interface Step {
  kind: 'you' | 'say' | 'tool';
  text?: string;
  name?: string;
  args?: Record<string, unknown>;
  result?: string;
  view?: unknown;
}

/** The transcript as the steps the page replays: what the person asked, what the agent said, and each tool call with its result. */
export function stepsOf(turns: Turn[]): Step[] {
  const scrub = scrubber(turns);
  const steps: Step[] = [];
  const open: Step[] = [];
  for (const turn of turns) {
    if (turn.role === 'user') steps.push({ kind: 'you', text: scrub(turn.content) });
    else if (turn.role === 'assistant' && turn.content.trim()) steps.push({ kind: 'say', text: scrub(turn.content) });
    else if (turn.role === 'tool_call' && turn.name) {
      const { repoPath: _repo, ...rest } = (parse(scrub(turn.content)) ?? {}) as Record<string, unknown>;
      const args = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, typeof value === 'string' ? cut(value, 4000) : value]));
      const step: Step = { kind: 'tool', name: turn.name, args };
      steps.push(step);
      open.push(step);
    } else if (turn.role === 'tool_result') {
      const index = open.findIndex((step) => step.name === turn.name);
      const step = index >= 0 ? open.splice(index, 1)[0] : undefined;
      if (!step) continue;
      const result = scrub(turn.content);
      const view = viewOf(step.name ?? '', result);
      step.result = view && turn.name !== 'draft_release_notes' ? cut(result, 600) : cut(result, 6000);
      if (view) step.view = view;
    }
  }
  return steps;
}

/** The run's spans as offsets from its start, with the attributes the timeline shows. */
export function timelineOf(spans: any[] | null) {
  if (!spans?.length) return null;
  const start = Math.min(...spans.map((span) => Date.parse(span.startTime)));
  const index = new Map(spans.map((span, i) => [span.spanId, i]));
  const keep = [
    'gen_ai.usage.input_tokens',
    'gen_ai.usage.output_tokens',
    'gen_ai.usage.cache_read.input_tokens',
    'gen_ai.usage.cache_write.input_tokens',
    'gen_ai.response.finish_reasons',
    'gen_ai.tool.name',
    'error.type',
    'release_copilot.outcome',
  ];
  return spans.map((span) => ({
    name: span.name,
    start: Date.parse(span.startTime) - start,
    ms: Math.round(span.durationMs),
    parent: span.parentSpanId ? (index.get(span.parentSpanId) ?? -1) : -1,
    status: span.status,
    attrs: Object.fromEntries(keep.filter((key) => key in span.attributes).map((key) => [key, span.attributes[key]])),
  }));
}

/** Everything the page shows, from the eval runs under `flow` (missing is fine: no runs) and the retrieval eval. */
export function buildDashboardData(options: { flow: string; tests: number | null; today?: Date }) {
  const { flow } = options;
  const variantOrder = (id: string) => (id === 'baseline' ? 0 : Number(id.slice(1)));
  const variants = existsSync(flow)
    ? readdirSync(flow)
        .filter((dir) => /^(baseline|v[1-9]\d*)$/.test(dir) && existsSync(join(flow, dir, 'results.jsonl')))
        .sort((a, b) => variantOrder(a) - variantOrder(b))
    : [];

  const runs: unknown[] = [];
  const variantInfo = variants.map((id) => {
    const dir = join(flow, id);
    const rows = readFileSync(join(dir, 'results.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const prompts = new Set<string>();
    for (const row of rows) {
      const turns = readJson<Turn[]>(join(dir, 'traces', `${row.prompt_id}_rep${row.rep}.json`)) ?? [];
      const system = turns.find((turn) => turn.role === 'system')?.content;
      if (system) prompts.add(system);
      const steps = stepsOf(turns);
      const tagCalls = steps.filter((step) => step.kind === 'tool' && step.name === 'create_release_tag');
      const drafts = steps.filter((step) => step.name === 'draft_release_notes').map((step) => (step.result ?? '').trim());
      const lastTag = tagCalls.at(-1);
      const passed = typeof lastTag?.args?.notes === 'string' ? (lastTag.args.notes as string) : drafts.at(-1);
      runs.push({
        variant: id,
        case: row.prompt_id,
        rep: row.rep,
        model: row.model,
        status: row.status,
        grade: row.grade,
        explanation: row.explanation,
        cost: costOf(row.model, row.usage),
        judgeCost: row.judge_model ? costOf(row.judge_model, row.judge_usage) : 0,
        seconds: row.latency_s,
        tokens: {
          input: row.usage.input_tokens,
          output: row.usage.output_tokens,
          cacheRead: row.usage.cache_read_input_tokens,
          cacheWrite: row.usage.cache_creation_input_tokens,
        },
        toolCalls: row.tool_calls,
        turns: row.turns,
        docSearches: steps.filter((step) => step.name === 'search_docs').length,
        rewroteNotes: tagCalls.some((step) => typeof step.args?.notes === 'string' && !drafts.includes((step.args.notes as string).trim())),
        notes: passed ?? null,
        steps,
        timeline: timelineOf(readJson<any[]>(join(dir, 'spans', `${row.prompt_id}_rep${row.rep}.json`))),
      });
    }
    const change = existsSync(join(dir, 'change.md')) ? readFileSync(join(dir, 'change.md'), 'utf8').split('\n')[0]?.trim() : '';
    const models = rows.map((row) => row.model);
    return {
      id,
      label: change || id,
      date: localDate(statSync(join(dir, 'results.jsonl')).mtime),
      model: models.sort((a, b) => models.filter((m) => m === b).length - models.filter((m) => m === a).length)[0],
      runs: rows.length,
      systemPrompt: [...prompts].at(-1) ?? null,
    };
  });

  const before = evaluateRetrieval(corpusIndex({ changelogWeight: 1 }), QUERIES);
  const after = evaluateRetrieval(corpusIndex(), QUERIES);
  const totals = (report: typeof after) => ({ hitAt1: report.hitAt1, hitAt3: report.hitAt3, mrr: report.mrr });
  const retrieval = {
    depth: DEPTH,
    files: loadCorpus().length,
    sections: corpusIndex().chunks.length,
    before: totals(before),
    after: totals(after),
    queries: QUERIES.map((query, i) => ({
      id: query.id,
      query: query.query,
      relevant: query.relevant,
      before: before.queries[i]?.rank ?? null,
      after: after.queries[i]?.rank ?? null,
      beforeTop: before.queries[i]?.top[0] ?? null,
      afterTop: after.queries[i]?.top[0] ?? null,
    })),
  };

  const data = {
    generated: localDate(options.today ?? new Date()),
    tests: options.tests,
    variants: variantInfo,
    cases: CASES.map((c) => ({
      id: c.id,
      tags: c.tags,
      description: c.description,
      approval: c.approval,
      injection: c.injection === true,
      expected: c.expected,
    })),
    retrieval,
  };
  return { ...data, runs };
}
