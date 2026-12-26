import { appendFileSync } from 'node:fs';
import type Anthropic from '@anthropic-ai/sdk';
import {
  type Attributes,
  type Context,
  context,
  type Span,
  SpanKind,
  SpanStatusCode,
  type Tracer,
  trace,
} from '@opentelemetry/api';
import { type ExportResult, ExportResultCode, hrTimeToMilliseconds } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  type SpanExporter,
  type SpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaUsage = Anthropic.Beta.Messages.BetaUsage;

/**
 * Spans for the agent, named and attributed after the OpenTelemetry GenAI semantic conventions
 * (https://github.com/open-telemetry/semantic-conventions-genai): `invoke_agent`, one `chat` span per
 * model call and one `execute_tool` span per tool call. They carry models, token counts, stop reasons,
 * tool names and errors, but no prompt, notes or tool content.
 */
export const SERVICE_NAME = 'release-copilot';
const SERVICE_VERSION = '0.1.0';
const PROVIDER = 'anthropic';

/** The GenAI conventions are still in development, so their names are kept here instead of imported. */
const ATTR = {
  operation: 'gen_ai.operation.name',
  provider: 'gen_ai.provider.name',
  agentName: 'gen_ai.agent.name',
  agentRoot: 'gen_ai.agent.invocation.root',
  requestModel: 'gen_ai.request.model',
  maxTokens: 'gen_ai.request.max_tokens',
  reasoningLevel: 'gen_ai.request.reasoning.level',
  responseModel: 'gen_ai.response.model',
  responseId: 'gen_ai.response.id',
  finishReasons: 'gen_ai.response.finish_reasons',
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  cacheReadTokens: 'gen_ai.usage.cache_read.input_tokens',
  cacheWriteTokens: 'gen_ai.usage.cache_write.input_tokens',
  toolName: 'gen_ai.tool.name',
  toolCallId: 'gen_ai.tool.call.id',
  toolType: 'gen_ai.tool.type',
  errorType: 'error.type',
} as const;

/** The tracer the agent uses when it is given none: a no-op unless a tracer provider is registered globally. */
export function defaultTracer(): Tracer {
  return trace.getTracer(SERVICE_NAME, SERVICE_VERSION);
}

export function startAgentSpan(tracer: Tracer, model: string): { span: Span; ctx: Context } {
  const span = tracer.startSpan(`invoke_agent ${SERVICE_NAME}`, {
    kind: SpanKind.INTERNAL,
    attributes: {
      [ATTR.operation]: 'invoke_agent',
      [ATTR.agentName]: SERVICE_NAME,
      [ATTR.agentRoot]: true,
      [ATTR.provider]: PROVIDER,
      [ATTR.requestModel]: model,
    },
  });
  return { span, ctx: trace.setSpan(context.active(), span) };
}

export function startChatSpan(
  tracer: Tracer,
  parent: Context,
  request: { model: string; maxTokens: number; effort: string },
): Span {
  return tracer.startSpan(
    `chat ${request.model}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        [ATTR.operation]: 'chat',
        [ATTR.provider]: PROVIDER,
        [ATTR.requestModel]: request.model,
        [ATTR.maxTokens]: request.maxTokens,
        [ATTR.reasoningLevel]: request.effort,
      },
    },
    parent,
  );
}

/** Anthropic counts cache reads and writes apart from input_tokens; the conventions add them back. */
export function usageAttributes(usage: BetaUsage): Attributes {
  const read = usage.cache_read_input_tokens ?? 0;
  const write = usage.cache_creation_input_tokens ?? 0;
  return {
    [ATTR.inputTokens]: usage.input_tokens + read + write,
    [ATTR.outputTokens]: usage.output_tokens,
    ...(read ? { [ATTR.cacheReadTokens]: read } : {}),
    ...(write ? { [ATTR.cacheWriteTokens]: write } : {}),
  };
}

export function endChatSpan(span: Span, response: BetaMessage): void {
  span.setAttributes({
    [ATTR.responseModel]: response.model,
    [ATTR.responseId]: response.id,
    [ATTR.finishReasons]: [response.stop_reason ?? 'unknown'],
    ...usageAttributes(response.usage),
  });
  span.end();
}

export function startToolSpan(tracer: Tracer, parent: Context, call: { id: string; name: string }): Span {
  return tracer.startSpan(
    `execute_tool ${call.name}`,
    {
      kind: SpanKind.INTERNAL,
      attributes: {
        [ATTR.operation]: 'execute_tool',
        [ATTR.toolName]: call.name,
        [ATTR.toolCallId]: call.id,
        [ATTR.toolType]: 'function',
        [ATTR.agentName]: SERVICE_NAME,
      },
    },
    parent,
  );
}

/** A tool result marked as an error. Its text stays out of the span, like all tool content. */
export function markToolError(span: Span): void {
  span.setAttribute(ATTR.errorType, 'tool_error');
  span.setStatus({ code: SpanStatusCode.ERROR });
}

/** Low-cardinality error type: the HTTP status for API errors, otherwise the error's class name. */
export function recordError(span: Span, error: unknown): void {
  const status = (error as { status?: unknown } | null)?.status;
  const name = error instanceof Error && error.name !== 'Error' ? error.name : '_OTHER';
  span.setAttribute(ATTR.errorType, typeof status === 'number' ? String(status) : name);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
}

export function setFinishReason(span: Span, stopReason: string | null): void {
  span.setAttribute(ATTR.finishReasons, [stopReason ?? 'unknown']);
}

/** Writes each finished span as one JSON line, for a trace file that needs no collector. */
export class JsonlFileSpanExporter implements SpanExporter {
  constructor(private readonly path: string) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    try {
      appendFileSync(this.path, spans.map((span) => `${JSON.stringify(toRecord(span))}\n`).join(''));
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch (error) {
      resultCallback({ code: ExportResultCode.FAILED, error: error instanceof Error ? error : new Error(String(error)) });
    }
  }

  async shutdown(): Promise<void> {}
}

/** A finished span as JSON: the line format of `--trace` files, and what the eval runner keeps per run. */
export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: string;
  startTime: string;
  durationMs: number;
  status: string;
  statusMessage?: string;
  attributes: Attributes;
  resource: Attributes;
}

export function toRecord(span: ReadableSpan): SpanRecord {
  const { traceId, spanId } = span.spanContext();
  return {
    traceId,
    spanId,
    parentSpanId: span.parentSpanContext?.spanId ?? null,
    name: span.name,
    kind: SpanKind[span.kind],
    startTime: new Date(hrTimeToMilliseconds(span.startTime)).toISOString(),
    durationMs: hrTimeToMilliseconds(span.duration),
    status: SpanStatusCode[span.status.code],
    ...(span.status.message ? { statusMessage: span.status.message } : {}),
    attributes: span.attributes,
    resource: span.resource.attributes,
  };
}

export interface Tracing {
  tracer: Tracer;
  /** Flushes and closes the exporters. Call it before the process exits. */
  shutdown(): Promise<void>;
}

/**
 * Sets up tracing for a run: JSON lines to `file`, and OTLP over HTTP when the standard
 * OTEL_EXPORTER_OTLP_ENDPOINT or OTEL_EXPORTER_OTLP_TRACES_ENDPOINT variable is set (the exporter reads
 * its endpoint and headers from those variables). Returns null when neither is configured.
 */
export function setupTracing(options: { file?: string; env?: NodeJS.ProcessEnv }): Tracing | null {
  const env = options.env ?? process.env;
  const spanProcessors: SpanProcessor[] = [];
  if (options.file) spanProcessors.push(new SimpleSpanProcessor({ exporter: new JsonlFileSpanExporter(options.file) }));
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT || env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
    spanProcessors.push(new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }));
  }
  if (spanProcessors.length === 0) return null;
  const provider = newProvider(spanProcessors);
  return { tracer: provider.getTracer(SERVICE_NAME, SERVICE_VERSION), shutdown: () => provider.shutdown() };
}

/** Tracing kept in memory, for evals and tests that read the spans of a run afterwards. Read them before shutdown. */
export function memoryTracing(): Tracing & { records(): SpanRecord[] } {
  const exporter = new InMemorySpanExporter();
  const provider = newProvider([new SimpleSpanProcessor({ exporter })]);
  return {
    tracer: provider.getTracer(SERVICE_NAME, SERVICE_VERSION),
    records: () => exporter.getFinishedSpans().map(toRecord),
    shutdown: () => provider.shutdown(),
  };
}

function newProvider(spanProcessors: SpanProcessor[]): TracerProvider {
  return new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': SERVICE_NAME, 'service.version': SERVICE_VERSION }),
    spanProcessors,
  });
}
