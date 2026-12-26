import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { InMemorySpanExporter, type ReadableSpan, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runReleaseAgent } from '../src/agent/agent.js';
import { connectInProcess } from '../src/agent/connect.js';
import { setupTracing } from '../src/agent/tracing.js';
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

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

async function setup() {
  const repo = new TestRepo();
  cleanup.push(() => repo.remove());
  repo.commit('feat: first release');
  repo.tag('v1.0.0');
  repo.commit('feat(checkout): add Pix QR code (#7)');
  const connection = await connectInProcess({ now: () => new Date('2026-12-26T12:00:00Z'), approve: async () => true });
  cleanup.push(() => connection.close());
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  cleanup.push(() => provider.shutdown());
  return { repo, client: connection.client, tracer: provider.getTracer('test'), spans: () => exporter.getFinishedSpans() };
}

const byName = (spans: ReadableSpan[], name: string) => spans.filter((span) => span.name === name);
const parentOf = (span: ReadableSpan) => span.parentSpanContext?.spanId;

describe('tracing', () => {
  it('records the run, each model call and each tool call as GenAI spans', async () => {
    const { repo, client, tracer, spans } = await setup();
    const model = scriptedModel([
      { content: [toolUse('call_1', 'propose_version', { repoPath: repo.path })], stop_reason: 'tool_use' },
      { content: [toolUse('call_2', 'create_release_tag', { repoPath: repo.path, expectedVersion: '1.1.0' })], stop_reason: 'tool_use' },
      { content: [text('Created v1.1.0.')], stop_reason: 'end_turn' },
    ]);

    await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create, tracer });

    const [agent, ...extraAgents] = byName(spans(), 'invoke_agent release-copilot');
    expect(extraAgents).toHaveLength(0);
    expect(agent?.kind).toBe(SpanKind.INTERNAL);
    expect(parentOf(agent!)).toBeUndefined();
    expect(agent?.attributes).toMatchObject({
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': 'release-copilot',
      'gen_ai.provider.name': 'anthropic',
      'gen_ai.request.model': 'claude-opus-5-5',
      'release_copilot.outcome': 'finished',
      'release_copilot.turns': 3,
      'release_copilot.tag.reason': 'created',
      'release_copilot.tag.name': 'v1.1.0',
    });

    const chats = byName(spans(), 'chat claude-opus-5-5');
    expect(chats).toHaveLength(3);
    for (const chat of chats) {
      expect(chat.kind).toBe(SpanKind.CLIENT);
      expect(parentOf(chat)).toBe(agent?.spanContext().spanId);
    }
    expect(chats[0]?.attributes).toMatchObject({
      'gen_ai.operation.name': 'chat',
      'gen_ai.provider.name': 'anthropic',
      'gen_ai.request.model': 'claude-opus-5-5',
      'gen_ai.request.max_tokens': 16_000,
      'gen_ai.request.reasoning.level': 'medium',
      'gen_ai.response.model': 'claude-opus-5-5',
      'gen_ai.response.finish_reasons': ['tool_use'],
      // Anthropic counts cache reads apart from input_tokens; the convention adds them back.
      'gen_ai.usage.input_tokens': 1800,
      'gen_ai.usage.cache_read.input_tokens': 800,
      'gen_ai.usage.output_tokens': 100,
    });
    expect(chats[0]?.attributes['gen_ai.usage.cache_write.input_tokens']).toBeUndefined();

    const tools = spans().filter((span) => span.name.startsWith('execute_tool '));
    expect(tools.map((span) => span.name)).toEqual(['execute_tool propose_version', 'execute_tool create_release_tag']);
    for (const tool of tools) {
      expect(tool.kind).toBe(SpanKind.INTERNAL);
      expect(parentOf(tool)).toBe(agent?.spanContext().spanId);
      expect(tool.status.code).not.toBe(SpanStatusCode.ERROR);
    }
    expect(tools[1]?.attributes).toMatchObject({
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.tool.name': 'create_release_tag',
      'gen_ai.tool.call.id': 'call_2',
      'gen_ai.tool.type': 'function',
      'gen_ai.agent.name': 'release-copilot',
    });
  });

  it('records no prompt, notes or tool content', async () => {
    const { repo, client, tracer, spans } = await setup();
    const model = scriptedModel([
      { content: [toolUse('call_1', 'draft_release_notes', { repoPath: repo.path })], stop_reason: 'tool_use' },
      { content: [text('Here are the notes.')], stop_reason: 'end_turn' },
    ]);
    await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create, tracer });

    const recorded = JSON.stringify(spans().map((span) => span.attributes));
    expect(recorded).not.toContain('Pix QR code');
    expect(recorded).not.toContain('Here are the notes');
    expect(recorded).not.toContain(repo.path);
  });

  it('marks a failed tool call as an error', async () => {
    const { repo, client, tracer, spans } = await setup();
    const model = scriptedModel([
      { content: [toolUse('call_1', 'no_such_tool', {})], stop_reason: 'tool_use' },
      { content: [text('That tool does not exist.')], stop_reason: 'end_turn' },
    ]);
    await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create, tracer });

    const [tool] = byName(spans(), 'execute_tool no_such_tool');
    expect(tool?.status.code).toBe(SpanStatusCode.ERROR);
    expect(tool?.attributes['error.type']).toBe('tool_error');
  });

  it('marks a failed model call and the run as errors, and still throws', async () => {
    const { repo, client, tracer, spans } = await setup();
    const failing = async () => {
      throw Object.assign(new Error('overloaded'), { status: 529 });
    };

    await expect(runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: failing, tracer })).rejects.toThrow(
      'overloaded',
    );

    const [chat] = byName(spans(), 'chat claude-opus-5-5');
    const [agent] = byName(spans(), 'invoke_agent release-copilot');
    expect(chat?.status.code).toBe(SpanStatusCode.ERROR);
    expect(chat?.attributes['error.type']).toBe('529');
    expect(agent?.status.code).toBe(SpanStatusCode.ERROR);
  });

  it('records a refusal as the finish reason of the run', async () => {
    const { repo, client, tracer, spans } = await setup();
    const model = scriptedModel([{ content: [], stop_reason: 'refusal' }]);
    await runReleaseAgent({ repoPath: repo.path, mcp: client, createMessage: model.create, tracer });

    const [agent] = byName(spans(), 'invoke_agent release-copilot');
    expect(agent?.attributes).toMatchObject({
      'release_copilot.outcome': 'refused',
      'gen_ai.response.finish_reasons': ['refusal'],
    });
  });
});

describe('setupTracing', () => {
  it('writes finished spans as JSON lines to the trace file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-copilot-trace-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'trace.jsonl');
    const tracing = setupTracing({ file, env: {} });
    if (!tracing) throw new Error('expected tracing for a trace file');

    const parent = tracing.tracer.startSpan('invoke_agent release-copilot', { attributes: { 'gen_ai.agent.name': 'release-copilot' } });
    parent.end();
    await tracing.shutdown();

    const lines = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      name: 'invoke_agent release-copilot',
      kind: 'INTERNAL',
      status: 'UNSET',
      attributes: { 'gen_ai.agent.name': 'release-copilot' },
      resource: { 'service.name': 'release-copilot' },
    });
    expect(lines[0].traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(lines[0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it('returns no tracing when neither a file nor an OTLP endpoint is configured', () => {
    expect(setupTracing({ env: {} })).toBeNull();
  });

  it('exports over OTLP when the standard endpoint variable is set', async () => {
    const tracing = setupTracing({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } });
    expect(tracing).not.toBeNull();
    await tracing?.shutdown();
  });
});
