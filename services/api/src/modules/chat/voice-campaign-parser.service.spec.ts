/**
 * Unit tests for VoiceCampaignParserService.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * We mock the AnthropicProvider so the suite never hits the real API.
 * The interesting code paths are:
 *   1. happy path with matchExisting audience
 *   2. happy path with newCriteria audience
 *   3. Claude returns a non-tool-use block (refuses to call the tool)
 *   4. Claude's tool-use payload is structurally malformed
 *   5. Confidence parses through verbatim — caller threshold logic
 *      lives on the consumer, not in the parser
 */

import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import {
  VoiceCampaignParserService,
  type VoiceCampaignProposal,
  type ParseContext,
} from './voice-campaign-parser.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';

const CTX: ParseContext = {
  projectId: 'p-1',
  projectName: 'Acme',
  existingAudiences: [
    {
      id: 'aud-dormant-trial',
      name: 'Dormant Trial Users',
      filterExpression: 'event:trial_signup AND last_active < -14d',
    },
  ],
};

/** Typed Anthropic.messages.create mock so callers can read positional
 *  args without tripping the `unsafe-member-access` lint rule. */
type CreateArgs = Anthropic.MessageCreateParamsNonStreaming;
type CreateMock = jest.Mock<Promise<Partial<Anthropic.Message>>, [CreateArgs]>;

function firstCall(create: CreateMock): CreateArgs {
  const calls = create.mock.calls;
  if (calls.length === 0) {
    throw new Error('expected at least one create() call');
  }
  return calls[0][0];
}

function makeAnthropicMock(content: Anthropic.ContentBlock[]): {
  provider: AnthropicProvider;
  create: CreateMock;
} {
  const create = jest.fn<Promise<Partial<Anthropic.Message>>, [CreateArgs]>().mockResolvedValue({
    content,
    stop_reason: 'tool_use',
  });
  const provider = {
    getClient: () => ({ messages: { create } }),
  } as unknown as AnthropicProvider;
  return { provider, create };
}

function toolUseBlock(input: unknown): Anthropic.ToolUseBlock {
  return {
    type: 'tool_use',
    id: 'toolu_1',
    name: 'propose_voice_campaign',
    input,
  };
}

function validProposal(overrides: Partial<VoiceCampaignProposal> = {}): VoiceCampaignProposal {
  return {
    audience: {
      matchExisting: { audienceId: 'aud-dormant-trial', name: 'Dormant Trial Users' },
      estimatedSize: 47,
    },
    sequence: {
      name: 'Re-engagement (voice)',
      steps: [
        {
          stepNumber: 1,
          delayHours: 0,
          subject: 'We miss you',
          body: "Hey, it's been a while — come back?",
        },
      ],
    },
    oneShotInferred: true,
    confidence: 0.87,
    reasoning:
      'Founder said "send a re-engagement" which is one-shot language; matched Dormant Trial Users by name.',
    ...overrides,
  };
}

const fakeConfig = {
  get: (key: string) => (key === 'ANTHROPIC_CHAT_MODEL_SONNET' ? 'claude-sonnet-4-6' : undefined),
} as unknown as ConfigService;

describe('VoiceCampaignParserService', () => {
  it('returns the structured proposal on the matchExisting happy path', async () => {
    const proposal = validProposal();
    const { provider, create } = makeAnthropicMock([toolUseBlock(proposal)]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    const result = await service.parse('Send a re-engagement to dormant trial users.', CTX);

    expect(result).toEqual(proposal);
    // The mock was called once with tool_choice forcing the tool.
    expect(create).toHaveBeenCalledTimes(1);
    const args = firstCall(create);
    expect(args.tool_choice).toEqual({ type: 'tool', name: 'propose_voice_campaign' });
    expect(args.tools?.[0]?.name).toBe('propose_voice_campaign');
  });

  it('returns the proposal on the newCriteria happy path', async () => {
    const proposal = validProposal({
      audience: {
        newCriteria: {
          name: 'Cold trial users',
          filterExpression: 'event:trial_signup AND last_active < -30d',
        },
        estimatedSize: 12,
      },
      oneShotInferred: false,
      reasoning:
        'Founder said "auto-send to all trial users who go cold for 30+ days" — recurring intent, no audience match.',
    });
    const { provider } = makeAnthropicMock([toolUseBlock(proposal)]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    const result = await service.parse(
      'Auto-send to all trial users who go cold for thirty plus days.',
      CTX,
    );

    expect(result.audience.newCriteria?.name).toBe('Cold trial users');
    expect(result.oneShotInferred).toBe(false);
  });

  it('throws when Claude returns no tool_use block', async () => {
    const { provider } = makeAnthropicMock([
      { type: 'text', text: 'I cannot parse that.' } as Anthropic.TextBlock,
    ]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    await expect(service.parse('garbled', CTX)).rejects.toThrow('Parser response did not include');
  });

  it('throws when the tool_use payload is structurally malformed', async () => {
    const { provider } = makeAnthropicMock([
      toolUseBlock({ audience: { estimatedSize: 0 }, sequence: { name: 'X', steps: [] } }),
    ]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    await expect(service.parse('whatever', CTX)).rejects.toThrow(/confidence|reasoning|steps/);
  });

  it('round-trips the confidence verbatim — the threshold lives on the consumer', async () => {
    const proposal = validProposal({ confidence: 0.32 });
    const { provider } = makeAnthropicMock([toolUseBlock(proposal)]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    const result = await service.parse('low-signal audio', CTX);
    expect(result.confidence).toBe(0.32);
  });

  it('throws when the transcript is empty after trimming', async () => {
    const { provider } = makeAnthropicMock([toolUseBlock(validProposal())]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);

    await expect(service.parse('   ', CTX)).rejects.toThrow('empty after trim');
  });

  it('biases the system prompt toward matchExisting when audiences exist', async () => {
    const { provider, create } = makeAnthropicMock([toolUseBlock(validProposal())]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);
    await service.parse('Re-engage cold trials.', CTX);

    const args = firstCall(create);
    expect(args.system).toContain('Dormant Trial Users');
    expect(args.system).toContain('matchExisting');
  });

  it('switches the system prompt copy when no audiences exist', async () => {
    const { provider, create } = makeAnthropicMock([toolUseBlock(validProposal())]);
    const service = new VoiceCampaignParserService(provider, fakeConfig as never);
    await service.parse('Hello.', { ...CTX, existingAudiences: [] });

    const args = firstCall(create);
    expect(args.system).toContain('none yet');
  });
});
