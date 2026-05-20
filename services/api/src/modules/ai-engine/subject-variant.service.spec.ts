// parseEnv() is called inside the service; the spec must set required env
// vars before importing so the import doesn't crash on validation.
process.env.DATABASE_URL = 'postgresql://x:y@localhost:5432/x';
process.env.JWT_SECRET = 'a'.repeat(32);
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ENCRYPTION_KEY = '0'.repeat(64);
process.env.CONFIRMATION_HMAC_SECRET = '0'.repeat(32);

import { SubjectVariantService } from './subject-variant.service.js';
import type { AnthropicProvider } from './anthropic.provider.js';
import type Anthropic from '@anthropic-ai/sdk';

function makeProvider(response: Partial<Anthropic.Messages.Message> | Error): AnthropicProvider {
  return {
    getClient: () =>
      ({
        messages: {
          create: () =>
            response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
        },
      }) as unknown as Anthropic,
  } as unknown as AnthropicProvider;
}

describe('SubjectVariantService.generateAlternative', () => {
  it('returns the trimmed alt text from a text block', async () => {
    const svc = new SubjectVariantService(
      makeProvider({
        content: [{ type: 'text', text: '  Try this angle instead  ' }],
      } as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({
        primarySubject: 'Welcome aboard',
        bodyText: 'Hi there',
        triggerRule: 'welcome',
      }),
    ).resolves.toBe('Try this angle instead');
  });

  it('strips wrapping quotes the model sometimes adds', async () => {
    const svc = new SubjectVariantService(
      makeProvider({
        content: [{ type: 'text', text: '"Wrapped in quotes"' }],
      } as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({
        primarySubject: 'X',
        bodyText: null,
        triggerRule: 'welcome',
      }),
    ).resolves.toBe('Wrapped in quotes');
  });

  it('returns null when the model duplicates the primary (case-insensitive)', async () => {
    const svc = new SubjectVariantService(
      makeProvider({
        content: [{ type: 'text', text: 'WELCOME ABOARD' }],
      } as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({
        primarySubject: 'Welcome aboard',
        bodyText: null,
        triggerRule: 'welcome',
      }),
    ).resolves.toBeNull();
  });

  it('returns null when the model returns a non-text block', async () => {
    const svc = new SubjectVariantService(
      makeProvider({
        content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }],
      } as unknown as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({ primarySubject: 'X', bodyText: null, triggerRule: 'welcome' }),
    ).resolves.toBeNull();
  });

  it('returns null when Anthropic call throws', async () => {
    const svc = new SubjectVariantService(makeProvider(new Error('rate limit')));
    await expect(
      svc.generateAlternative({ primarySubject: 'X', bodyText: null, triggerRule: 'welcome' }),
    ).resolves.toBeNull();
  });

  it('returns null on suspiciously long output (>200 chars)', async () => {
    const long = 'a'.repeat(250);
    const svc = new SubjectVariantService(
      makeProvider({ content: [{ type: 'text', text: long }] } as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({ primarySubject: 'X', bodyText: null, triggerRule: 'welcome' }),
    ).resolves.toBeNull();
  });

  it('returns null on empty output', async () => {
    const svc = new SubjectVariantService(
      makeProvider({ content: [{ type: 'text', text: '   ' }] } as Anthropic.Messages.Message),
    );
    await expect(
      svc.generateAlternative({ primarySubject: 'X', bodyText: null, triggerRule: 'welcome' }),
    ).resolves.toBeNull();
  });
});
