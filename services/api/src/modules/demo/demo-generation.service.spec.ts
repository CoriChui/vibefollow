/**
 * DemoGenerationService — unit tests
 *
 * Strategy: mock AnthropicProvider (getClient().messages.create).
 * No network, no DB.
 *
 * TZ=UTC enforced globally by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerRule } from '@prisma/client';
import { DemoGenerationService } from './demo-generation.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import type { DemoProductContext, DemoEvent } from './demo-extraction.service.js';

// ── Fixtures ───────────────────────────────────────────────────────────────────

const PRODUCT_CONTEXT: DemoProductContext = {
  productName: 'Acme SaaS',
  oneLiner: 'The fastest way to manage your workflow.',
  audience: 'B2B SaaS founders',
  keyActions: ['sign up', 'connect integration', 'invite teammate'],
  domain: 'acme.io',
};

const EVENT: DemoEvent = {
  key: 'user_signed_up',
  label: 'User Signed Up',
  triggerRule: TriggerRule.welcome,
};

/** Returns a fake Anthropic SDK message with a tool_use content block. */
function makeFakeAnthropicResponse(
  toolInput: Record<string, unknown>,
  toolName = 'generate_lifecycle_email',
) {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'tu_fake',
        name: toolName,
        input: toolInput,
      },
    ],
    usage: { input_tokens: 100, output_tokens: 60 },
    model: 'claude-haiku-4-5-20251001',
    stop_reason: 'tool_use',
    stop_sequence: null,
  };
}

/** Returns a fake Anthropic SDK message with NO tool_use block. */
function makeFakeAnthropicResponseNoTool() {
  return {
    id: 'msg_fake_text',
    type: 'message',
    role: 'assistant',
    content: [
      {
        type: 'text',
        text: 'I cannot generate the email.',
      },
    ],
    usage: { input_tokens: 50, output_tokens: 10 },
    model: 'claude-haiku-4-5-20251001',
    stop_reason: 'end_turn',
    stop_sequence: null,
  };
}

/** Build the minimal AnthropicProvider mock. */
function makeAnthropicMock(toolInput: Record<string, unknown>) {
  const create = jest.fn().mockResolvedValue(makeFakeAnthropicResponse(toolInput));
  return {
    mock: { create },
    provider: {
      getClient: () => ({ messages: { create } }),
    },
  };
}

async function buildModule(anthropicOverride: {
  getClient: () => { messages: { create: jest.Mock } };
}): Promise<DemoGenerationService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [DemoGenerationService, { provide: AnthropicProvider, useValue: anthropicOverride }],
  }).compile();
  return module.get<DemoGenerationService>(DemoGenerationService);
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('DemoGenerationService', () => {
  it('1. returns a DemoEmail with non-empty subject/bodyText/bodyHtml/ctaLabel/reasoning', async () => {
    const { provider } = makeAnthropicMock({
      subject: 'Welcome to Acme SaaS',
      bodyText: 'Hi there!\n\nWelcome aboard. Get started today.',
      ctaLabel: 'Get started',
      reasoning: 'A warm welcome email capitalizes on the activation moment.',
    });

    const svc = await buildModule(provider);
    const email = await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT });

    expect(typeof email.subject).toBe('string');
    expect(email.subject.length).toBeGreaterThan(0);

    expect(typeof email.bodyText).toBe('string');
    expect(email.bodyText.length).toBeGreaterThan(0);

    expect(typeof email.bodyHtml).toBe('string');
    expect(email.bodyHtml.length).toBeGreaterThan(0);

    expect(typeof email.ctaLabel).toBe('string');
    expect(email.ctaLabel.length).toBeGreaterThan(0);

    expect(typeof email.ctaUrl).toBe('string');
    expect(email.ctaUrl.length).toBeGreaterThan(0);

    expect(typeof email.reasoning).toBe('string');
    expect(email.reasoning.length).toBeGreaterThan(0);
  });

  it('2. ctaUrl is the domain root even when model returns a deep or off-domain url', async () => {
    const { provider } = makeAnthropicMock({
      subject: 'Get started with Acme',
      bodyText: 'Click the link below.',
      ctaLabel: 'Start onboarding',
      ctaUrl: 'https://acme.io/onboarding/step-1?utm=welcome',
      reasoning: 'Deep link test.',
    });

    const svc = await buildModule(provider);
    const email = await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT });

    // path discarded — must be origin root of the ground-truth domain
    expect(email.ctaUrl).toBe('https://acme.io/');
  });

  it('2b. ctaUrl is rooted even when the model returns an off-domain url', async () => {
    const { provider } = makeAnthropicMock({
      subject: 'Get started with Acme',
      bodyText: 'Click the link below.',
      ctaLabel: 'Start onboarding',
      ctaUrl: 'https://completely-different-domain.com/path',
      reasoning: 'Off-domain test.',
    });

    const svc = await buildModule(provider);
    const email = await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT });

    // ground-truth domain wins — the model URL is discarded
    expect(email.ctaUrl).toBe('https://acme.io/');
  });

  it('3. bodyHtml derived from bodyText when model omits bodyHtml', async () => {
    const { provider } = makeAnthropicMock({
      subject: 'Welcome!',
      bodyText: 'First paragraph.\n\nSecond paragraph.',
      ctaLabel: 'Try it now',
      reasoning: 'HTML derivation test.',
      // no bodyHtml
    });

    const svc = await buildModule(provider);
    const email = await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT });

    // must contain <p> wrapping
    expect(email.bodyHtml).toContain('<p>');
    // must contain the CTA anchor with the rooted url
    expect(email.bodyHtml).toContain('href="https://acme.io/"');
    expect(email.bodyHtml).toContain('Try it now');
  });

  it('5. prompt sent to messages.create includes event.label, recipient name "John", and "Reeze" signature instruction when senderName is omitted', async () => {
    const { mock, provider } = makeAnthropicMock({
      subject: 'Following up on your first project',
      bodyText:
        "Hey John,\n\nI noticed you set up your first project but haven't published it yet.\n\nRegards,\nReeze",
      ctaLabel: 'Publish your project',
      reasoning: 'Activation nudge for incomplete onboarding.',
    });

    const customEvent: DemoEvent = {
      key: 'project_not_published',
      label: 'Described first project, not published',
      triggerRule: TriggerRule.welcome,
    };

    const svc = await buildModule(provider);
    await svc.generate({ productContext: PRODUCT_CONTEXT, event: customEvent });

    // Inspect the actual prompt passed to messages.create
    type CreateCallArg = { messages: Array<{ role: string; content: string }> };
    const callArg = (mock.create.mock.calls as CreateCallArg[][])[0][0];
    const promptText = callArg.messages[0].content;

    expect(promptText).toContain(customEvent.label);
    expect(promptText).toContain('John');
    expect(promptText).toContain('Reeze');

    // The prompt must ask for a multi-sentence behavioral-journey + persona rationale,
    // not a single-sentence behavioral hook.
    expect(promptText).toMatch(/2[–-]3 sentence/i);
    expect(promptText).toMatch(/behavioral journey/i);
    expect(promptText).toMatch(/persona/i);
  });

  it('5d. reasoning tool-schema description asks for a multi-sentence journey + persona rationale', async () => {
    const { mock, provider } = makeAnthropicMock({
      subject: 'Welcome',
      bodyText: 'Hey John,\n\nRegards,\nReeze',
      ctaLabel: 'Get started',
      reasoning: 'Schema description test.',
    });

    const svc = await buildModule(provider);
    await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT });

    type CreateCallArg = {
      tools: Array<{
        input_schema: { properties: { reasoning: { description: string } } };
      }>;
    };
    const callArg = (mock.create.mock.calls as CreateCallArg[][])[0][0];
    const reasoningDesc = callArg.tools[0].input_schema.properties.reasoning.description;

    // No longer a single-sentence behavioral hook — must request 2–3 sentences
    // covering both a behavioral journey and the recipient persona.
    expect(reasoningDesc).toMatch(/2[–-]3 sentence/i);
    expect(reasoningDesc).toMatch(/behavioral journey/i);
    expect(reasoningDesc).toMatch(/persona/i);
    expect(reasoningDesc).not.toMatch(/one sentence/i);
  });

  it('5b. prompt instructs signing as the founder name when senderName is provided', async () => {
    const { mock, provider } = makeAnthropicMock({
      subject: 'Following up',
      bodyText: 'Hey John,\n\nLet me know.\n\nRegards,\nKonstantin',
      ctaLabel: 'Get started',
      reasoning: 'Founder-signed email test.',
    });

    const svc = await buildModule(provider);
    await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT, senderName: 'Konstantin' });

    type CreateCallArg = { messages: Array<{ role: string; content: string }> };
    const callArg = (mock.create.mock.calls as CreateCallArg[][])[0][0];
    const promptText = callArg.messages[0].content;

    // The prompt must refer to Konstantin as the sender/signer, not Reeze.
    expect(promptText).toContain('Konstantin');
    expect(promptText).not.toContain('Reeze');
  });

  it('5c. prompt falls back to "Reeze" when senderName is an empty string', async () => {
    const { mock, provider } = makeAnthropicMock({
      subject: 'Following up',
      bodyText: 'Hey John,\n\nRegards,\nReeze',
      ctaLabel: 'Get started',
      reasoning: 'Fallback test.',
    });

    const svc = await buildModule(provider);
    await svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT, senderName: '' });

    type CreateCallArg = { messages: Array<{ role: string; content: string }> };
    const callArg = (mock.create.mock.calls as CreateCallArg[][])[0][0];
    const promptText = callArg.messages[0].content;

    expect(promptText).toContain('Reeze');
  });

  it('4. missing tool_use block → generate rejects with a clear error', async () => {
    const create = jest.fn().mockResolvedValue(makeFakeAnthropicResponseNoTool());
    const provider = { getClient: () => ({ messages: { create } }) };

    const svc = await buildModule(provider);

    await expect(svc.generate({ productContext: PRODUCT_CONTEXT, event: EVENT })).rejects.toThrow(
      'demo-generation: model returned no email',
    );
  });
});
