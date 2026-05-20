process.env.DATABASE_URL = 'postgresql://x:y@localhost:5432/x';
process.env.JWT_SECRET = 'a'.repeat(32);
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ENCRYPTION_KEY = '0'.repeat(64);
process.env.CONFIRMATION_HMAC_SECRET = '0'.repeat(32);

import { VoiceFineTuneService, type VoiceFineTuneProfile } from './voice-fine-tune.service.js';
import type { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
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

const validProfile: VoiceFineTuneProfile = {
  register: 'casual',
  avgSentenceWords: 12,
  openers: ['Hey,', 'Hi there,'],
  signoffs: ['Cheers', '—'],
  idioms: ['ship fast', "if it's stupid but works"],
  punctuation: {
    emDashHabit: 'high',
    exclamationHabit: 'low',
    parentheticalHabit: 'medium',
  },
  dosAndDonts: {
    dos: ['Use em-dashes for asides', 'Keep sentences short'],
    donts: ['Avoid corporate jargon'],
  },
  summary: 'Casual, terse, fond of em-dashes.',
};

describe('VoiceFineTuneService.analyzeCorpus', () => {
  it('throws when corpus is empty', async () => {
    const svc = new VoiceFineTuneService(makeProvider({}));
    await expect(svc.analyzeCorpus([])).rejects.toThrow(/corpus is empty/);
  });

  it('returns a parsed profile for a valid JSON response', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [{ type: 'text', text: JSON.stringify(validProfile) }],
      } as Anthropic.Messages.Message),
    );
    const result = await svc.analyzeCorpus([
      { subject: 'Welcome', body: 'Hey, thanks for signing up.' },
    ]);
    expect(result.register).toBe('casual');
    expect(result.openers).toEqual(['Hey,', 'Hi there,']);
    expect(result.punctuation.emDashHabit).toBe('high');
  });

  it('strips ```json fences before parsing', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [
          {
            type: 'text',
            text: '```json\n' + JSON.stringify(validProfile) + '\n```',
          },
        ],
      } as Anthropic.Messages.Message),
    );
    const result = await svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }]);
    expect(result.register).toBe('casual');
  });

  it('falls back to neutral defaults for missing fields', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [{ type: 'text', text: JSON.stringify({ register: 'invalid' }) }],
      } as Anthropic.Messages.Message),
    );
    const result = await svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }]);
    expect(result.register).toBe('neutral');
    expect(result.avgSentenceWords).toBe(15);
    expect(result.openers).toEqual([]);
    expect(result.punctuation.emDashHabit).toBe('medium');
    expect(result.summary).toMatch(/neutral/i);
  });

  it('clamps avgSentenceWords to 5-30', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ ...validProfile, avgSentenceWords: 99 }),
          },
        ],
      } as Anthropic.Messages.Message),
    );
    const result = await svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }]);
    expect(result.avgSentenceWords).toBe(30);
  });

  it('throws when LLM call fails', async () => {
    const svc = new VoiceFineTuneService(makeProvider(new Error('rate limit')));
    await expect(svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }])).rejects.toThrow(
      /LLM call failed/,
    );
  });

  it('throws on non-text response block', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }],
      } as unknown as Anthropic.Messages.Message),
    );
    await expect(svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }])).rejects.toThrow(
      /non-text/,
    );
  });

  it('throws on malformed JSON', async () => {
    const svc = new VoiceFineTuneService(
      makeProvider({
        content: [{ type: 'text', text: 'not json' }],
      } as Anthropic.Messages.Message),
    );
    await expect(svc.analyzeCorpus([{ subject: 'X', body: 'long body text' }])).rejects.toThrow(
      /invalid JSON/,
    );
  });
});

describe('VoiceFineTuneService.renderForPrompt', () => {
  it('returns empty string when profile is null', () => {
    expect(VoiceFineTuneService.renderForPrompt(null)).toBe('');
  });

  it('renders a multi-line block from a valid profile', () => {
    const rendered = VoiceFineTuneService.renderForPrompt(validProfile);
    expect(rendered).toContain('## Founder voice');
    expect(rendered).toContain('Register: casual');
    expect(rendered).toContain('~12 words');
    expect(rendered).toContain('Hey,');
    expect(rendered).toContain('Cheers');
    expect(rendered).toContain('em-dashes');
    expect(rendered).toContain('Em-dash habit: high');
  });

  it('skips empty lines from missing-array sections', () => {
    const minimal: VoiceFineTuneProfile = {
      ...validProfile,
      idioms: [],
      dosAndDonts: { dos: [], donts: [] },
    };
    const rendered = VoiceFineTuneService.renderForPrompt(minimal);
    expect(rendered).not.toContain('Phrases they use:');
    expect(rendered).not.toContain('DO:');
    expect(rendered).not.toContain("DON'T:");
  });
});
