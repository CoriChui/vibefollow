/**
 * language-detect unit tests.
 * TZ=UTC enforced by jest.setup.cjs. The Anthropic client is mocked — no I/O.
 */

import { clampLanguageCode, detectLanguage, DEFAULT_LANGUAGE } from './language-detect.js';
import type { AnthropicProvider } from '../ai-engine/anthropic.provider.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeAnthropicMock(replyText: string | null) {
  const createMock = jest.fn().mockResolvedValue({
    content: replyText === null ? [] : [{ type: 'text', text: replyText }],
    usage: {
      input_tokens: 20,
      output_tokens: 2,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  });
  return {
    provider: {
      getClient: () => ({ messages: { create: createMock } }),
    } as unknown as AnthropicProvider,
    createMock,
  };
}

// ── clampLanguageCode ─────────────────────────────────────────────────────────

describe('clampLanguageCode', () => {
  it('accepts a bare 2-letter code', () => {
    expect(clampLanguageCode('ru')).toBe('ru');
    expect(clampLanguageCode('en')).toBe('en');
  });

  it('lowercases and accepts region subtags', () => {
    expect(clampLanguageCode('PT-BR')).toBe('pt-br');
    expect(clampLanguageCode(' ru ')).toBe('ru');
  });

  it('falls back to en on free text / sentences', () => {
    expect(clampLanguageCode('The language is Russian')).toBe(DEFAULT_LANGUAGE);
    expect(clampLanguageCode('russian')).toBe(DEFAULT_LANGUAGE);
  });

  it('falls back to en on non-string / empty / garbage', () => {
    expect(clampLanguageCode(undefined)).toBe(DEFAULT_LANGUAGE);
    expect(clampLanguageCode('')).toBe(DEFAULT_LANGUAGE);
    expect(clampLanguageCode('zzz')).toBe(DEFAULT_LANGUAGE);
    expect(clampLanguageCode(42)).toBe(DEFAULT_LANGUAGE);
  });
});

// ── detectLanguage ────────────────────────────────────────────────────────────

describe('detectLanguage', () => {
  it('returns ru for a Cyrillic sample (model replies "ru")', async () => {
    const { provider } = makeAnthropicMock('ru');
    const result = await detectLanguage({
      sampleText: 'Запустите рассылку за пять минут. Без кода.',
      anthropic: provider,
    });
    expect(result).toBe('ru');
  });

  it('returns en for an English sample (model replies "en")', async () => {
    const { provider } = makeAnthropicMock('en');
    const result = await detectLanguage({
      sampleText: 'Ship lifecycle email on autopilot. No code required.',
      anthropic: provider,
    });
    expect(result).toBe('en');
  });

  it('clamps a chatty model reply down to en', async () => {
    const { provider } = makeAnthropicMock('The dominant language is English.');
    const result = await detectLanguage({
      sampleText: 'Some marketing copy here.',
      anthropic: provider,
    });
    expect(result).toBe('en');
  });

  it('defaults to en on an empty sample WITHOUT calling the model', async () => {
    const { provider, createMock } = makeAnthropicMock('ru');
    const result = await detectLanguage({ sampleText: '   ', anthropic: provider });
    expect(result).toBe('en');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('defaults to en when the model returns no text block', async () => {
    const { provider } = makeAnthropicMock(null);
    const result = await detectLanguage({ sampleText: 'whatever', anthropic: provider });
    expect(result).toBe('en');
  });

  it('defaults to en when the API call throws', async () => {
    const createMock = jest.fn().mockRejectedValue(new Error('429 rate limited'));
    const provider = {
      getClient: () => ({ messages: { create: createMock } }),
    } as unknown as AnthropicProvider;
    const result = await detectLanguage({ sampleText: 'whatever', anthropic: provider });
    expect(result).toBe('en');
  });
});
