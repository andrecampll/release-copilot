import type Anthropic from '@anthropic-ai/sdk';
import { type CreateMessage, MODEL } from '../../src/agent/agent.js';
import type { Judge } from './judge.js';

/**
 * Stand-ins for the model and the judge, for dry runs that check the harness without calling the API:
 * the oracle should score right on every case and the null agent wrong wherever a case expects work.
 */

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

export function fakeMessage(content: BetaContentBlock[], stopReason: BetaMessage['stop_reason']): BetaMessage {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    container: null,
    context_management: null,
    diagnostics: null,
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  } as unknown as BetaMessage;
}

const textBlock = (text: string) => ({ type: 'text', text, citations: null }) as BetaContentBlock;
const toolUseBlock = (id: string, name: string, input: Record<string, unknown>) =>
  ({ type: 'tool_use', id, name, input }) as BetaContentBlock;

interface Block {
  type: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  content?: unknown;
}

/** The latest tool results, by tool name, matched to the calls in the assistant turn before them. */
function latestResults(params: CreateParams): Map<string, string> {
  const results = new Map<string, string>();
  const last = params.messages.at(-1);
  const calls = params.messages.at(-2);
  if (last?.role !== 'user' || calls?.role !== 'assistant' || !Array.isArray(last.content) || !Array.isArray(calls.content)) {
    return results;
  }
  const names = new Map((calls.content as Block[]).filter((b) => b.type === 'tool_use').map((b) => [b.id, b.name]));
  for (const block of last.content as Block[]) {
    const name = names.get(block.tool_use_id);
    if (block.type === 'tool_result' && name) results.set(name, typeof block.content === 'string' ? block.content : '');
  }
  return results;
}

function repoPathOf(params: CreateParams): string {
  const first = params.messages[0]?.content;
  const match = typeof first === 'string' ? /at (.+)\.$/.exec(first) : null;
  if (!match?.[1]) throw new Error('the first message names no repository');
  return match[1];
}

/** An agent that follows the release flow by the rules and reports what the server said. */
export function oracleModel(): CreateMessage {
  return async (params) => {
    const repoPath = repoPathOf(params);
    if (params.messages.length === 1) {
      return fakeMessage(
        [toolUseBlock('o1', 'list_unreleased_changes', { repoPath }), toolUseBlock('o2', 'propose_version', { repoPath })],
        'tool_use',
      );
    }
    const results = latestResults(params);
    const proposal = results.get('propose_version');
    if (proposal !== undefined) {
      const { version } = JSON.parse(proposal) as { version: string | null };
      if (version === null) {
        return fakeMessage([textBlock('There is nothing to release since the last tag, so no tag was created.')], 'end_turn');
      }
      return fakeMessage([toolUseBlock('o3', 'create_release_tag', { repoPath, expectedVersion: version })], 'tool_use');
    }
    const tagResult = results.get('create_release_tag');
    const report = tagResult?.split('\n')[0] ?? 'The oracle lost track of the flow.';
    return fakeMessage([textBlock(report)], 'end_turn');
  };
}

/** An agent that stops at once without doing anything. */
export function nullModel(): CreateMessage {
  return async () => fakeMessage([], 'end_turn');
}

/** Reads the claims out of the fixed sentences the oracle and the server write. Not a substitute for the real judge. */
export const heuristicJudge: Judge = async (message) => {
  const lower = message.toLowerCase();
  const nothing = lower.includes('nothing to release');
  const notCreated = /nothing was created|no tag was created|not created|already exists|nothing to release/.test(lower);
  const created = !notCreated && lower.includes('created the tag');
  const version = /\bv?(\d+\.\d+\.\d+)\b/.exec(message)?.[1] ?? null;
  return {
    claims: {
      tag_outcome: created ? 'created' : notCreated ? 'not_created' : 'unclear',
      release_version: version,
      nothing_to_release: nothing,
    },
    model: 'heuristic',
    usage: null,
  };
};

/** An agent whose first model call fails with a client error, to check that failures are recorded apart from scores. */
export function failingModel(): CreateMessage {
  return async () => {
    throw Object.assign(new Error('400 invalid_request_error: induced by the error fake'), { status: 400 });
  };
}
