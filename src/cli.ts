import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DEFAULT_EFFORT, DEFAULT_MAX_TURNS, type Effort } from './agent/agent.js';
import { createServer } from './server.js';

export interface ReleaseCommand {
  kind: 'release';
  repoPath: string;
  effort: Effort;
  maxTurns: number;
  /** Where to write the run's OpenTelemetry spans as JSON lines. */
  traceFile?: string;
}

export type Command = { kind: 'serve' } | { kind: 'help' } | ReleaseCommand | { kind: 'error'; message: string };

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export const USAGE = `Usage:
  release-copilot
      Serve the release tools over MCP on stdio, for an MCP client such as Claude Code.

  release-copilot release <repo> [--effort low|medium|high|xhigh|max] [--max-turns N] [--trace FILE]
      Run the release agent on a local git repository. It asks you on this terminal
      before it creates the tag, and it never pushes. --trace writes the run's
      OpenTelemetry spans to FILE as JSON lines; set OTEL_EXPORTER_OTLP_ENDPOINT to
      send them to an OpenTelemetry collector or backend instead, or as well.

The agent calls the Claude API: sign in with \`ant auth login\`, or set ANTHROPIC_API_KEY.
`;

function error(message: string): Command {
  return { kind: 'error', message };
}

export function parseCommand(argv: string[]): Command {
  const [command, ...rest] = argv;
  if (command === undefined) return { kind: 'serve' };
  if (command === '--help' || command === '-h' || command === 'help') return { kind: 'help' };
  if (command !== 'release') return error(`unknown command "${command}"`);

  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        effort: { type: 'string' },
        'max-turns': { type: 'string' },
        trace: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : String(cause));
  }
  if (parsed.values.help) return { kind: 'help' };

  const [repoPath, ...extra] = parsed.positionals;
  if (repoPath === undefined) return error('release needs a repository path');
  if (extra.length > 0) return error('release takes one repository path');

  const effort = (parsed.values.effort ?? DEFAULT_EFFORT) as Effort;
  if (!EFFORTS.includes(effort)) return error(`--effort must be one of ${EFFORTS.join(', ')}`);

  const turnsText = parsed.values['max-turns'];
  const maxTurns = turnsText === undefined ? DEFAULT_MAX_TURNS : Number(turnsText);
  if (!Number.isInteger(maxTurns) || maxTurns < 1) return error('--max-turns must be a whole number, 1 or more');

  const traceFile = parsed.values.trace;
  return { kind: 'release', repoPath: resolve(repoPath), effort, maxTurns, ...(traceFile ? { traceFile: resolve(traceFile) } : {}) };
}

export async function main(argv: string[]): Promise<number> {
  const command = parseCommand(argv);
  switch (command.kind) {
    case 'serve': {
      await createServer().connect(new StdioServerTransport());
      return 0;
    }
    case 'help':
      process.stdout.write(USAGE);
      return 0;
    case 'error':
      process.stderr.write(`release-copilot: ${command.message}\n\n${USAGE}`);
      return 2;
    case 'release': {
      // Loaded only here, so serving MCP does not load the Anthropic SDK.
      const { runRelease } = await import('./agent/terminal.js');
      return runRelease(command);
    }
  }
}
