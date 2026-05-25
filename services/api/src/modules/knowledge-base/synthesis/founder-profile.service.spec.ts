/**
 * Unit tests for FounderProfileSynthesisService.
 *
 * Mocks Anthropic at the SDK level so no network calls fire.
 */

// Set required env vars BEFORE any imports — ConfigService validates on construction.
process.env['JWT_SECRET'] = 'a'.repeat(40);
process.env['DATABASE_URL'] = 'postgresql://x:x@localhost/x';
process.env['ANTHROPIC_API_KEY'] = 'sk-ant-test';
process.env['OPENAI_API_KEY'] = 'sk-openai-test';
process.env['ENCRYPTION_KEY'] = 'a'.repeat(64);
process.env['NODE_ENV'] = 'test';

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from '@ai-revenue-manager/shared';
import { FounderProfileSynthesisService } from './founder-profile.service.js';

// Mock the Anthropic SDK at module scope. The service constructs
// `new Anthropic(...)` in its constructor; we intercept that.
const mockCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => {
  return jest.fn().mockImplementation(() => ({
    messages: { create: mockCreate },
  }));
});

describe('FounderProfileSynthesisService', () => {
  let service: FounderProfileSynthesisService;

  beforeEach(async () => {
    mockCreate.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config: Record<string, unknown>) => parseEnv(config),
        }),
      ],
      providers: [FounderProfileSynthesisService],
    }).compile();
    service = module.get(FounderProfileSynthesisService);
  });

  it('returns null and skips the model call when source material is below the floor', async () => {
    const result = await service.synthesize({
      projectName: 'Acme',
      rawMarkdown: 'too short',
    });
    expect(result).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('returns the synthesized text when the model produces a long response', async () => {
    mockCreate.mockResolvedValue({
      content: [
        {
          type: 'text',
          text: 'A'.repeat(600) + ' (six hundred chars of synthesized profile prose).',
        },
      ],
    });
    const result = await service.synthesize({
      projectName: 'Acme',
      rawMarkdown: 'A'.repeat(2000), // above the 1500-char floor
    });
    expect(result).toContain('synthesized profile prose');
    expect(mockCreate).toHaveBeenCalledTimes(1);
    // The model received the project name + source material
    const calls = mockCreate.mock.calls as Array<[{ messages: Array<{ content: string }> }]>;
    const call = calls[0][0];
    expect(call.messages[0].content).toContain('Acme');
  });

  it('returns null when the model returns too little content', async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'tiny response' }],
    });
    const result = await service.synthesize({
      projectName: 'Acme',
      rawMarkdown: 'A'.repeat(2000),
    });
    expect(result).toBeNull();
  });

  it('returns null on network / SDK errors instead of throwing', async () => {
    mockCreate.mockRejectedValue(new Error('Anthropic 502'));
    const result = await service.synthesize({
      projectName: 'Acme',
      rawMarkdown: 'A'.repeat(2000),
    });
    expect(result).toBeNull();
  });

  it('truncates very large source material to the 60k-char cap', async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'B'.repeat(800) }],
    });
    const huge = 'A'.repeat(120_000);
    await service.synthesize({ projectName: 'Acme', rawMarkdown: huge });
    const calls = mockCreate.mock.calls as Array<[{ messages: Array<{ content: string }> }]>;
    const call = calls[0][0];
    // Source material is in the user message; capped + suffix appended
    expect(call.messages[0].content).toContain('[truncated]');
    expect(call.messages[0].content.length).toBeLessThan(70_000);
  });

  it('joins multiple text blocks from the response', async () => {
    mockCreate.mockResolvedValue({
      content: [
        { type: 'text', text: 'A'.repeat(300) },
        { type: 'text', text: 'B'.repeat(300) },
      ],
    });
    const result = await service.synthesize({
      projectName: 'Acme',
      rawMarkdown: 'A'.repeat(2000),
    });
    expect(result).not.toBeNull();
    expect(result!.length).toBeGreaterThan(500);
  });
});
