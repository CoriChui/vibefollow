/**
 * DemoExtractionService — unit tests
 *
 * Strategy: mock HomepagePricingFetcher (fetchCore) and AnthropicProvider
 * (getClient().messages.create). No network, no DB.
 *
 * TZ=UTC enforced globally by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { TriggerRule } from '@prisma/client';
import { DemoExtractionService } from './demo-extraction.service.js';
import { HomepagePricingFetcher } from '../knowledge-base/onboarding-import/homepage-pricing.fetcher.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';

// ── Fixtures ───────────────────────────────────────────────────────────────────

const VALID_TOOL_INPUT = {
  productName: 'Acme SaaS',
  oneLiner: 'The fastest way to manage your workflow.',
  audience: 'B2B SaaS teams',
  keyActions: ['sign up', 'connect integration', 'invite teammate', 'export report'],
  events: [
    { key: 'user_signed_up', label: 'User Signed Up', triggerRule: 'welcome' },
    {
      key: 'onboarding_stalled',
      label: 'Onboarding Stalled',
      triggerRule: 'onboarding_stall',
    },
    {
      key: 'trial_ending',
      label: 'Trial Ending Soon',
      triggerRule: 'trial_expiring',
    },
    { key: 'inactive', label: 'User Inactive', triggerRule: 'at_risk_winback' },
  ],
};

/** Returns a fake Anthropic SDK message with a tool_use content block. */
function makeFakeAnthropicResponse(toolInput: Record<string, unknown>) {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'tu_fake',
        name: 'extract_product_context',
        input: toolInput,
      },
    ],
    usage: { input_tokens: 120, output_tokens: 80 },
    model: 'claude-haiku-4-5-20251001',
    stop_reason: 'tool_use',
    stop_sequence: null,
  };
}

/** Build the minimal AnthropicProvider mock. */
function makeAnthropicMock(toolInput: Record<string, unknown> = VALID_TOOL_INPUT) {
  const create = jest.fn().mockResolvedValue(makeFakeAnthropicResponse(toolInput));
  return {
    mock: { create },
    provider: {
      getClient: () => ({ messages: { create } }),
    },
  };
}

/** Build the minimal HomepagePricingFetcher mock. */
function makeFetcherMock(homepageText = 'Acme — manage workflows faster.') {
  const fetchCore = jest.fn().mockResolvedValue({ homepageText });
  return { mock: { fetchCore }, fetcher: { fetchCore } };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('DemoExtractionService', () => {
  // Helper that wires up a fresh module with the given mocks.
  async function buildModule(
    fetcherOverride: { fetchCore: jest.Mock },
    anthropicOverride: { getClient: () => { messages: { create: jest.Mock } } },
  ): Promise<DemoExtractionService> {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DemoExtractionService,
        { provide: HomepagePricingFetcher, useValue: fetcherOverride },
        { provide: AnthropicProvider, useValue: anthropicOverride },
      ],
    }).compile();
    return module.get<DemoExtractionService>(DemoExtractionService);
  }

  it('1. success: returns full result with domain, productContext, and valid events', async () => {
    const { mock: fetcherMock, fetcher } = makeFetcherMock();
    const { mock: anthropicMock, provider } = makeAnthropicMock();

    const svc = await buildModule(fetcher, provider);
    const result = await svc.analyze('https://acme.io');

    // Must NOT be needsDescription
    expect(result.needsDescription).toBe(false);
    if (result.needsDescription) return; // narrowing

    // Domain must come from the normalized URL
    expect(result.productContext.domain).toContain('acme.io');

    // productContext fields must be present
    expect(result.productContext.productName).toBe('Acme SaaS');
    expect(typeof result.productContext.oneLiner).toBe('string');
    expect(typeof result.productContext.audience).toBe('string');
    expect(Array.isArray(result.productContext.keyActions)).toBe(true);

    // Events: at least 3, all with valid triggerRule
    expect(result.events.length).toBeGreaterThanOrEqual(3);
    const validRules = new Set<string>(Object.values(TriggerRule));
    for (const event of result.events) {
      expect(validRules.has(event.triggerRule)).toBe(true);
    }

    // Each dependency called exactly once
    expect(fetcherMock.fetchCore).toHaveBeenCalledTimes(1);
    expect(anthropicMock.create).toHaveBeenCalledTimes(1);
  });

  it('2. fetch failure: fetcher throws → returns { needsDescription: true }; Anthropic not called', async () => {
    const fetchCore = jest.fn().mockRejectedValue(new Error('network timeout'));
    const { mock: anthropicMock, provider } = makeAnthropicMock();

    const svc = await buildModule({ fetchCore }, provider);
    const result = await svc.analyze('https://acme.io');

    expect(result.needsDescription).toBe(true);
    expect(anthropicMock.create).not.toHaveBeenCalled();
  });

  it('3. cache: second analyze call returns cached result; fetcher + Anthropic each called once total', async () => {
    const { mock: fetcherMock, fetcher } = makeFetcherMock();
    const { mock: anthropicMock, provider } = makeAnthropicMock();

    const svc = await buildModule(fetcher, provider);

    const first = await svc.analyze('https://acme.io');
    const second = await svc.analyze('https://acme.io');

    // Both results must agree
    expect(first.needsDescription).toBe(false);
    expect(second.needsDescription).toBe(false);
    if (first.needsDescription || second.needsDescription) return;
    expect(second.productContext.productName).toBe(first.productContext.productName);

    // Dependencies called exactly once despite two calls
    expect(fetcherMock.fetchCore).toHaveBeenCalledTimes(1);
    expect(anthropicMock.create).toHaveBeenCalledTimes(1);
  });

  it('4. invalid triggerRule dropped: bogus rule excluded, valid ones retained', async () => {
    const toolInputWithBogus = {
      ...VALID_TOOL_INPUT,
      events: [
        { key: 'user_signed_up', label: 'User Signed Up', triggerRule: 'welcome' },
        { key: 'bad_event', label: 'Bad Event', triggerRule: 'bogus_invalid_rule' },
        { key: 'stall', label: 'Stall', triggerRule: 'onboarding_stall' },
      ],
    };

    const { fetcher } = makeFetcherMock();
    const { provider } = makeAnthropicMock(toolInputWithBogus);

    const svc = await buildModule(fetcher, provider);
    const result = await svc.analyze('https://acme.io');

    expect(result.needsDescription).toBe(false);
    if (result.needsDescription) return;

    const validRules = new Set<string>(Object.values(TriggerRule));
    for (const event of result.events) {
      expect(validRules.has(event.triggerRule)).toBe(true);
    }

    // The bogus rule must not appear in the result
    const ruleKeys = result.events.map((e) => e.triggerRule);
    expect(ruleKeys).not.toContain('bogus_invalid_rule');

    // The valid ones must be present
    expect(ruleKeys).toContain('welcome');
    expect(ruleKeys).toContain('onboarding_stall');
  });

  it('5. analyzeFromDescription: returns full result without calling the fetcher', async () => {
    const { mock: fetcherMock, fetcher } = makeFetcherMock();
    const { mock: anthropicMock, provider } = makeAnthropicMock();

    const svc = await buildModule(fetcher, provider);
    const result = await svc.analyzeFromDescription(
      'https://acme.io',
      'We help salons book clients online.',
    );

    expect(result.needsDescription).toBe(false);
    if (result.needsDescription) return;

    expect(result.productContext.productName).toBe('Acme SaaS');
    expect(result.events.length).toBeGreaterThanOrEqual(1);

    // Fetcher must NOT have been called
    expect(fetcherMock.fetchCore).not.toHaveBeenCalled();

    // Anthropic must have been called
    expect(anthropicMock.create).toHaveBeenCalledTimes(1);
  });
});
