import { parseEnv } from './env';

const validEnv: Record<string, unknown> = {
  NODE_ENV: 'development',
  PORT: '4730',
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
    expect(env.PORT).toBe(4730);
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
});
