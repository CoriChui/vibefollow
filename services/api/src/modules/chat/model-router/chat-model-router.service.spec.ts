import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ChatModelRouterService } from './chat-model-router.service.js';

const HAIKU_MODEL = 'claude-haiku-4-5-20251022';
const SONNET_MODEL = 'claude-sonnet-4-7-20250929';

function makeConfigService(overrides?: Record<string, string>): Record<string, unknown> {
  const defaults: Record<string, string> = {
    ANTHROPIC_CHAT_MODEL: HAIKU_MODEL,
    ANTHROPIC_CHAT_MODEL_SONNET: SONNET_MODEL,
    ...overrides,
  };
  return {
    getOrThrow: (key: string) => {
      if (key in defaults) return defaults[key];
      throw new Error(`Unknown config key: ${key}`);
    },
  };
}

describe('ChatModelRouterService', () => {
  let service: ChatModelRouterService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatModelRouterService,
        {
          provide: ConfigService,
          useValue: makeConfigService(),
        },
      ],
    }).compile();

    service = module.get<ChatModelRouterService>(ChatModelRouterService);
  });

  describe('resolveModel', () => {
    it('returns Haiku when willInvokeWriteTools is false', () => {
      const result = service.resolveModel({ willInvokeWriteTools: false });
      expect(result.model).toBe(HAIKU_MODEL);
      expect(result.switched).toBe(false);
    });

    it('returns Haiku when willInvokeWriteTools is false with explicit currentModel', () => {
      const result = service.resolveModel({
        willInvokeWriteTools: false,
        currentModel: HAIKU_MODEL,
      });
      expect(result.model).toBe(HAIKU_MODEL);
      expect(result.switched).toBe(false);
      expect(result.from).toBeUndefined();
    });

    it('returns Sonnet with switched=true on first promotion from Haiku', () => {
      const result = service.resolveModel({
        willInvokeWriteTools: true,
        currentModel: HAIKU_MODEL,
      });
      expect(result.model).toBe(SONNET_MODEL);
      expect(result.switched).toBe(true);
      expect(result.from).toBe(HAIKU_MODEL);
    });

    it('returns Sonnet with switched=false when already on Sonnet', () => {
      const result = service.resolveModel({
        willInvokeWriteTools: true,
        currentModel: SONNET_MODEL,
      });
      expect(result.model).toBe(SONNET_MODEL);
      expect(result.switched).toBe(false);
      expect(result.from).toBeUndefined();
    });

    it('defaults currentModel to Haiku when not provided', () => {
      // No currentModel => defaults to haiku internally
      const result = service.resolveModel({ willInvokeWriteTools: true });
      expect(result.model).toBe(SONNET_MODEL);
      expect(result.switched).toBe(true);
      expect(result.from).toBe(HAIKU_MODEL);
    });
  });

  describe('isPromoted', () => {
    it('returns true for the Sonnet model', () => {
      expect(service.isPromoted(SONNET_MODEL)).toBe(true);
    });

    it('returns false for the Haiku model', () => {
      expect(service.isPromoted(HAIKU_MODEL)).toBe(false);
    });

    it('returns false for an unknown model string', () => {
      expect(service.isPromoted('claude-opus-4-20250101')).toBe(false);
    });
  });
});
