/* eslint-disable @typescript-eslint/require-await */
/**
 * anthropic-recorder.test-util.ts
 *
 * A test double for the Anthropic SDK that records every `messages.create` call
 * and returns a configurable canned response.
 *
 * Generic — may be reused by any feature's spec files that need to inspect
 * what arguments were passed to the Anthropic Messages API.
 */

import type Anthropic from '@anthropic-ai/sdk';

export interface RecordedCall {
  model: string;
  system: unknown;
  tools: unknown;
  messages: unknown;
  rawArgs: unknown;
}

const DEFAULT_USAGE = {
  input_tokens: 100,
  output_tokens: 50,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 50,
} as Anthropic.Messages.Usage;

function makeDefaultResponse(usage: Anthropic.Messages.Usage): Anthropic.Messages.Message {
  return {
    id: 'msg-recorder-default',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-4-5-20251022',
    content: [{ type: 'text', text: 'Recorded response.' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage,
  } as unknown as Anthropic.Messages.Message;
}

export function createAnthropicRecorder(opts?: {
  responses?: Array<Partial<Anthropic.Messages.Message>>;
  defaultUsage?: Anthropic.Messages.Usage;
}): {
  client: Pick<Anthropic, 'messages'>;
  calls: RecordedCall[];
  reset: () => void;
} {
  const calls: RecordedCall[] = [];
  const defaultUsage: Anthropic.Messages.Usage = opts?.defaultUsage ?? DEFAULT_USAGE;
  const configuredResponses: Array<Partial<Anthropic.Messages.Message>> = opts?.responses ?? [];
  let callIndex = 0;

  // Wrapped in jest.fn so test specs can swap the implementation per-case
  // via `(recorder.client.messages.create as jest.Mock).mockImplementation(...)`.
  // Without this wrapper, `create` is a plain function and `.mockImplementation`
  // throws `TypeError: ... is not a function`.
  const create = jest.fn(
    (
      args: Anthropic.Messages.MessageCreateParamsNonStreaming,
    ): Promise<Anthropic.Messages.Message> => {
      const recorded: RecordedCall = {
        model: args.model,
        system: args.system,
        tools: args.tools,
        messages: args.messages,
        rawArgs: args,
      };
      calls.push(recorded);

      // Pick the configured response for this call index (if any), otherwise use default
      const override = configuredResponses[callIndex] ?? {};
      callIndex++;

      const baseResponse = makeDefaultResponse(defaultUsage);
      const response = {
        ...baseResponse,
        ...override,
        usage: override.usage ?? defaultUsage,
      } as Anthropic.Messages.Message;

      return Promise.resolve(response);
    },
  );

  const reset = () => {
    calls.length = 0;
    callIndex = 0;
  };

  // The orchestrator now consumes Anthropic via `messages.stream()` rather
  // than `messages.create()`. The stream stub records the same call shape
  // (so existing assertions on `calls[i].system` etc. still work) and
  // exposes both the async iterator interface and `finalMessage()` —
  // mirroring the real SDK's `MessageStream` enough for our orchestrator
  // to drive the for-await loop and then collect the assembled message.
  const stream = (
    args: Anthropic.Messages.MessageCreateParamsNonStreaming,
  ): {
    [Symbol.asyncIterator]: () => AsyncIterator<unknown>;
    finalMessage: () => Promise<Anthropic.Messages.Message>;
  } => {
    const finalPromise = create(args);
    return {
      // eslint-disable-next-line require-yield
      [Symbol.asyncIterator]: async function* () {
        // No streamed events emitted in tests — the assembled finalMessage
        // is what carries the canned response. Tests that assert on
        // streaming deltas would need a richer stub.
        return;
      },
      finalMessage: () => finalPromise,
    };
  };

  // Cast to satisfy the Pick<Anthropic, 'messages'> shape. We expose both
  // create + stream so any spec migrating from one to the other keeps
  // working without forcing a rewrite of every callsite.
  const client = {
    messages: {
      create: create as unknown as Anthropic['messages']['create'],
      stream: stream as unknown as Anthropic['messages']['stream'],
    },
  } as Pick<Anthropic, 'messages'>;

  return { client, calls, reset };
}
