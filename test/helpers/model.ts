import type Anthropic from '@anthropic-ai/sdk';
import { type CreateMessage, MODEL } from '../../src/agent/agent.js';

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

export function toolUse(id: string, name: string, input: Record<string, unknown>): BetaContentBlock {
  return { type: 'tool_use', id, name, input } as BetaContentBlock;
}

export function text(value: string): BetaContentBlock {
  return { type: 'text', text: value, citations: null } as BetaContentBlock;
}

export type Turn = { content: BetaContentBlock[]; stop_reason: BetaMessage['stop_reason'] };

/** A model that answers with the scripted turns, in order, and records each request it received. */
export function scriptedModel(turns: Array<Turn | ((request: CreateParams) => Turn)>) {
  const requests: CreateParams[] = [];
  const create: CreateMessage = async (params) => {
    requests.push(structuredClone(params));
    const next = turns[requests.length - 1];
    if (!next) throw new Error(`the model was called ${requests.length} times, more than scripted`);
    const turn = typeof next === 'function' ? next(params) : next;
    return {
      id: `msg_${requests.length}`,
      type: 'message',
      role: 'assistant',
      model: MODEL,
      content: turn.content,
      stop_reason: turn.stop_reason,
      stop_sequence: null,
      stop_details: null,
      container: null,
      context_management: null,
      diagnostics: null,
      usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 },
    } as unknown as BetaMessage;
  };
  return { create, requests };
}
