import { parseEnv } from './env';

const validEnv: Record<string, unknown> = {
  NODE_ENV: 'development',
  PORT: '54676',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_SECRET: 'a-very-long-secret-that-is-at-least-32-chars-long',
  ANTHROPIC_API_KEY: 'sk-ant-test',
  OPENAI_API_KEY: 'sk-openai-test',
  ENCRYPTION_KEY: 'a'.repeat(64),
};

describe('parseEnv', () => {
  it('happy path: parses a full valid environment', () => {
    const env = parseEnv(validEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(54676);
    expect(env.DATABASE_URL).toBe('postgresql://user:pass@localhost:5432/db');
  });

  it('fails when DATABASE_URL is missing', () => {
    const raw = { ...validEnv };
    delete raw.DATABASE_URL;
    expect(() => parseEnv(raw)).toThrow(/DATABASE_URL/);
  });

  it('fails when REDIS_URL is malformed — uses DATABASE_URL malformed as proxy', () => {
    const raw = { ...validEnv, DATABASE_URL: 'not-a-url' };
    expect(() => parseEnv(raw)).toThrow(/DATABASE_URL/);
  });

  it('fails when ENCRYPTION_KEY is wrong length (32 chars not 64)', () => {
    const raw = { ...validEnv, ENCRYPTION_KEY: 'a'.repeat(32) };
    expect(() => parseEnv(raw)).toThrow(/ENCRYPTION_KEY/);
  });

  it('fails when JWT_SECRET is shorter than 32 chars', () => {
    const raw = { ...validEnv, JWT_SECRET: 'short' };
    expect(() => parseEnv(raw)).toThrow(/JWT_SECRET/);
  });

  it('fails when NODE_ENV is invalid (e.g., "stage")', () => {
    const raw = { ...validEnv, NODE_ENV: 'stage' };
    expect(() => parseEnv(raw)).toThrow(/NODE_ENV/);
  });

  describe('POSTMARK_INBOUND_USER / POSTMARK_INBOUND_PASS', () => {
    const prodBase: Record<string, unknown> = {
      ...validEnv,
      NODE_ENV: 'production',
      POSTMARK_SERVER_TOKEN: 'pm-token',
      POSTMARK_WEBHOOK_USER: 'webhook-user',
      POSTMARK_WEBHOOK_PASS: 'webhook-pass-secure',
      POSTMARK_INBOUND_USER: 'inbound-user',
      POSTMARK_INBOUND_PASS: 'inbound-pass-secure',
      EMAIL_FROM_FALLBACK: 'noreply@example.com',
      UNSUBSCRIBE_HMAC_SECRET: 'a-very-long-hmac-secret-min-32-chars-long',
      UNSUBSCRIBE_PUBLIC_URL_BASE: 'https://example.com',
    };

    it('passes in production when both POSTMARK_INBOUND_USER and POSTMARK_INBOUND_PASS are set', () => {
      const env = parseEnv(prodBase);
      expect(env.POSTMARK_INBOUND_USER).toBe('inbound-user');
      expect(env.POSTMARK_INBOUND_PASS).toBe('inbound-pass-secure');
    });

    it('fails in production when POSTMARK_INBOUND_USER is missing', () => {
      const raw = { ...prodBase };
      delete raw.POSTMARK_INBOUND_USER;
      expect(() => parseEnv(raw)).toThrow(/POSTMARK_INBOUND_USER/);
    });

    it('fails in production when POSTMARK_INBOUND_PASS is missing', () => {
      const raw = { ...prodBase };
      delete raw.POSTMARK_INBOUND_PASS;
      expect(() => parseEnv(raw)).toThrow(/POSTMARK_INBOUND_PASS/);
    });

    it('is optional in development (no error when both are absent)', () => {
      const env = parseEnv({ ...validEnv, NODE_ENV: 'development' });
      expect(env.POSTMARK_INBOUND_USER).toBeUndefined();
      expect(env.POSTMARK_INBOUND_PASS).toBeUndefined();
    });

    it('is optional in test environment (no error when both are absent)', () => {
      const env = parseEnv({ ...validEnv, NODE_ENV: 'test' });
      expect(env.POSTMARK_INBOUND_USER).toBeUndefined();
      expect(env.POSTMARK_INBOUND_PASS).toBeUndefined();
    });
  });

  describe('knowledge-base env vars', () => {
    it('applies correct defaults for all KB vars when absent', () => {
      const env = parseEnv(validEnv);
      expect(env.EMBEDDING_MODEL).toBe('text-embedding-ada-002');
      expect(env.KB_CHUNK_MIN_TOKENS).toBe(500);
      expect(env.KB_CHUNK_MAX_TOKENS).toBe(1000);
      expect(env.KB_FETCH_TIMEOUT_MS).toBe(10000);
      expect(env.KB_FETCH_MAX_BYTES).toBe(5000000);
      expect(env.KB_RAG_TOP_K).toBe(5);
      expect(env.ANTHROPIC_EXTRACTION_MODEL).toBe('claude-sonnet-4-5-20250929');
    });

    it('accepts explicitly supplied KB vars', () => {
      const env = parseEnv({
        ...validEnv,
        EMBEDDING_MODEL: 'text-embedding-3-small',
        KB_CHUNK_MIN_TOKENS: '200',
        KB_CHUNK_MAX_TOKENS: '800',
        KB_FETCH_TIMEOUT_MS: '5000',
        KB_FETCH_MAX_BYTES: '1000000',
        KB_RAG_TOP_K: '10',
        ANTHROPIC_EXTRACTION_MODEL: 'claude-3-5-haiku-20241022',
      });
      expect(env.EMBEDDING_MODEL).toBe('text-embedding-3-small');
      expect(env.KB_CHUNK_MIN_TOKENS).toBe(200);
      expect(env.KB_CHUNK_MAX_TOKENS).toBe(800);
      expect(env.KB_FETCH_TIMEOUT_MS).toBe(5000);
      expect(env.KB_FETCH_MAX_BYTES).toBe(1000000);
      expect(env.KB_RAG_TOP_K).toBe(10);
      expect(env.ANTHROPIC_EXTRACTION_MODEL).toBe('claude-3-5-haiku-20241022');
    });

    it('rejects KB_CHUNK_MIN_TOKENS=-1 (below min(1))', () => {
      const raw = { ...validEnv, KB_CHUNK_MIN_TOKENS: '-1' };
      expect(() => parseEnv(raw)).toThrow(/KB_CHUNK_MIN_TOKENS/);
    });

    it('rejects KB_RAG_TOP_K=0 (below min(1))', () => {
      const raw = { ...validEnv, KB_RAG_TOP_K: '0' };
      expect(() => parseEnv(raw)).toThrow(/KB_RAG_TOP_K/);
    });
  });

  describe('markitdown sidecar env vars', () => {
    it('applies default MARKITDOWN_URL (http://localhost:51080) when omitted', () => {
      const env = parseEnv(validEnv);
      expect(env.MARKITDOWN_URL).toBe('http://localhost:51080');
    });

    it('accepts a valid MARKITDOWN_URL', () => {
      const env = parseEnv({ ...validEnv, MARKITDOWN_URL: 'http://markitdown:8080' });
      expect(env.MARKITDOWN_URL).toBe('http://markitdown:8080');
    });

    it('rejects a non-URL string for MARKITDOWN_URL', () => {
      const raw = { ...validEnv, MARKITDOWN_URL: 'not-a-url' };
      expect(() => parseEnv(raw)).toThrow(/MARKITDOWN_URL/);
    });

    it('applies default MARKITDOWN_TIMEOUT_MS (30000) when omitted', () => {
      const env = parseEnv(validEnv);
      expect(env.MARKITDOWN_TIMEOUT_MS).toBe(30000);
    });

    it('coerces MARKITDOWN_TIMEOUT_MS from string to integer', () => {
      const env = parseEnv({ ...validEnv, MARKITDOWN_TIMEOUT_MS: '15000' });
      expect(env.MARKITDOWN_TIMEOUT_MS).toBe(15000);
    });

    it('rejects MARKITDOWN_TIMEOUT_MS=0 (below min(1))', () => {
      const raw = { ...validEnv, MARKITDOWN_TIMEOUT_MS: '0' };
      expect(() => parseEnv(raw)).toThrow(/MARKITDOWN_TIMEOUT_MS/);
    });

    it('rejects negative MARKITDOWN_TIMEOUT_MS', () => {
      const raw = { ...validEnv, MARKITDOWN_TIMEOUT_MS: '-1' };
      expect(() => parseEnv(raw)).toThrow(/MARKITDOWN_TIMEOUT_MS/);
    });
  });
});
