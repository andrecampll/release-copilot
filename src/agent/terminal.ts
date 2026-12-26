import { createInterface } from 'node:readline/promises';
import Anthropic from '@anthropic-ai/sdk';
import type { ReleaseCommand } from '../cli.js';
import { manualTagCommand } from '../release.js';
import { type AgentEvent, type AgentUsage, type CreateMessage, MODEL, runReleaseAgent, type TagOutcome } from './agent.js';
import { setupTracing } from './tracing.js';
import { type Approver, connectInProcess } from './connect.js';

export interface TerminalOptions {
  /** Defaults to the Messages API through the Anthropic SDK. */
  createMessage?: CreateMessage;
  /** Whether the person can answer the approval request here. Defaults to whether stdin is a terminal. */
  interactive?: boolean;
  write?: (text: string) => void;
}

async function askOnTerminal(message: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(`\n${message}\n\nType "yes" to create the tag, or anything else to cancel: `);
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    prompt.close();
  }
}

function describeEvent(event: AgentEvent): string | null {
  if (event.type === 'tool_call') return `  → ${event.name}`;
  return event.isError ? `    ${event.name} failed; the error went back to the model` : null;
}

/** The tag line comes from the server's result, so it holds whatever the model wrote above it. */
export function describeTag(tag: TagOutcome | null): string {
  if (tag === null) return 'No tag was created.';
  switch (tag.reason) {
    case 'created':
      return `Created the tag ${tag.tag} on ${tag.sha.slice(0, 7)}. It is local only; push it with: git push origin ${tag.tag}`;
    case 'not_approved':
      return `No tag was created: ${tag.tag} was not approved.`;
    case 'approval_unavailable':
      return [
        'No tag was created: this terminal cannot ask you for approval.',
        `To create it yourself, save the notes below as release-notes.md and run:\n  ${manualTagCommand(tag)}`,
        '',
        tag.notes,
      ].join('\n');
  }
}

export function describeUsage(usage: AgentUsage, turns: number): string {
  const n = (value: number) => value.toLocaleString('en-US');
  return (
    `${turns} turn${turns === 1 ? '' : 's'}; tokens: ${n(usage.inputTokens)} input, ` +
    `${n(usage.cacheReadInputTokens)} read from cache, ${n(usage.cacheCreationInputTokens)} written to cache, ` +
    `${n(usage.outputTokens)} output.`
  );
}

function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'The Claude API did not accept the credentials. Sign in with `ant auth login`, or set ANTHROPIC_API_KEY.';
  }
  if (error instanceof Anthropic.RateLimitError) return 'The Claude API is rate limiting this account. Try again shortly.';
  if (error instanceof Anthropic.APIError) return `Claude API error${error.status ? ` ${error.status}` : ''}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

/** Runs the release agent for the terminal and returns the process exit code. */
export async function runRelease(command: ReleaseCommand, options: TerminalOptions = {}): Promise<number> {
  const write = options.write ?? ((text: string) => process.stdout.write(`${text}\n`));
  const interactive = options.interactive ?? process.stdin.isTTY === true;
  const approve: Approver | undefined = interactive ? askOnTerminal : undefined;
  const connection = await connectInProcess({ approve });
  const tracing = setupTracing({ file: command.traceFile });

  write(`Preparing the release of ${command.repoPath} with ${MODEL} (effort ${command.effort}).`);
  try {
    let createMessage = options.createMessage;
    if (!createMessage) {
      const anthropic = new Anthropic();
      createMessage = (params) => anthropic.beta.messages.create(params);
    }
    const result = await runReleaseAgent({
      repoPath: command.repoPath,
      mcp: connection.client,
      createMessage,
      effort: command.effort,
      maxTurns: command.maxTurns,
      tracer: tracing?.tracer,
      onEvent: (event) => {
        const line = describeEvent(event);
        if (line) write(line);
      },
    });
    write(`\n${result.summary}\n`);
    write(describeTag(result.tag));
    write(describeUsage(result.usage, result.turns));
    return result.outcome === 'finished' ? 0 : 1;
  } catch (error) {
    write(describeError(error));
    return 1;
  } finally {
    await connection.close();
    await tracing?.shutdown();
    if (command.traceFile) write(`Trace written to ${command.traceFile}.`);
  }
}
