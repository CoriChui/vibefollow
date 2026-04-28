/**
 * ClaudeExtractionClient unit tests.
 * Mocks @anthropic-ai/sdk to avoid real API calls.
 * TZ=UTC set by jest.setup.cjs.
 */

// Set env before imports.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

// ── Mock @anthropic-ai/sdk ────────────────────────────────────────────────────

const mockMessagesCreate = jest.fn();

jest.mock('@anthropic-ai/sdk', () => {
  return {
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
      messages: { create: mockMessagesCreate },
    })),
  };
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from '@ai-revenue-manager/shared';
import { ClaudeExtractionClient } from './claude-extraction.client.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeValidToolUseResponse(input: Record<string, unknown>) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [
      {
        type: 'tool_use',
        id: 'tu_01',
        name: 'extract_product_info',
        input,
      },
    ],
    usage: { input_tokens: 100, output_tokens: 200 },
  };
}

const VALID_EXTRACTION = {
  product_name: 'Acme SaaS',
  value_prop: 'The best tool for automating revenue',
  tariffs: [{ name: 'Starter', price: '$9/month', summary: 'Good for small teams' }],
  features: [{ name: 'Automated emails', summary: 'Send lifecycle emails automatically' }],
};

// ── Test suite ────────────────────────────────────────────────────────────────

describe('ClaudeExtractionClient', () => {
  let client: ClaudeExtractionClient;

  beforeEach(async () => {
    mockMessagesCreate.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config: Record<string, unknown>) => parseEnv(config),
        }),
      ],
      providers: [ClaudeExtractionClient],
    }).compile();

    client = module.get(ClaudeExtractionClient);
  });

  it('returns a typed OnboardingImportExtraction on valid Claude response', async () => {
    mockMessagesCreate.mockResolvedValueOnce(makeValidToolUseResponse(VALID_EXTRACTION));

    const result = await client.extract({
      homepageText: 'Acme SaaS - homepage text',
      pricingText: 'Starter plan $9/mo',
    });

    expect(result.product_name).toBe('Acme SaaS');
    expect(result.value_prop).toBe('The best tool for automating revenue');
    expect(result.tariffs).toHaveLength(1);
    expect(result.features).toHaveLength(1);
  });

  it('throws EXTRACTION_FAILED when Claude response contains no tool_use block', async () => {
    mockMessagesCreate.mockResolvedValueOnce({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'I cannot extract that information.' }],
    });

    await expect(client.extract({ homepageText: 'some text' })).rejects.toMatchObject({
      response: { code: 'EXTRACTION_FAILED' },
    });
  });

  it('throws EXTRACTION_FAILED when Claude output fails Zod schema validation', async () => {
    // Missing required field `value_prop`
    const malformed = {
      product_name: 'Acme',
      tariffs: [],
      features: [],
      // value_prop is missing
    };
    mockMessagesCreate.mockResolvedValueOnce(makeValidToolUseResponse(malformed));

    await expect(client.extract({ homepageText: 'some text' })).rejects.toMatchObject({
      response: { code: 'EXTRACTION_FAILED' },
    });
  });

  it('throws EXTRACTION_FAILED when Claude API call throws', async () => {
    mockMessagesCreate.mockRejectedValueOnce(new Error('API rate limit exceeded'));

    await expect(client.extract({ homepageText: 'some text' })).rejects.toMatchObject({
      response: { code: 'EXTRACTION_FAILED' },
    });
  });

  it('passes pricingText in the prompt when provided', async () => {
    mockMessagesCreate.mockResolvedValueOnce(makeValidToolUseResponse(VALID_EXTRACTION));

    await client.extract({
      homepageText: 'homepage',
      pricingText: 'pricing page content',
    });

    const callArgs = mockMessagesCreate.mock.calls[0] as [{ messages: Array<{ content: string }> }];
    const userContent = callArgs[0].messages[0].content;
    expect(userContent).toContain('pricing_page');
    expect(userContent).toContain('pricing page content');
  });

  it('does not include pricing section in prompt when pricingText is absent', async () => {
    mockMessagesCreate.mockResolvedValueOnce(makeValidToolUseResponse(VALID_EXTRACTION));

    await client.extract({ homepageText: 'homepage only' });

    const callArgs = mockMessagesCreate.mock.calls[0] as [{ messages: Array<{ content: string }> }];
    const userContent = callArgs[0].messages[0].content;
    expect(userContent).not.toContain('pricing_page');
  });
});
