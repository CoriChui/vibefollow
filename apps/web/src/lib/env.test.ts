import { describe, it, expect } from 'vitest';
import { parseWebEnv, webEnvSchema } from './env';
import { ZodError } from 'zod';

describe('parseWebEnv', () => {
  it('returns WebEnv for valid VITE_API_URL', () => {
    const result = parseWebEnv({
      VITE_API_URL: 'http://localhost:4730/api',
    } as unknown as ImportMetaEnv);
    expect(result.VITE_API_URL).toBe('http://localhost:4730/api');
  });

  it('throws ZodError when VITE_API_URL is missing', () => {
    expect(() => parseWebEnv({} as unknown as ImportMetaEnv)).toThrow(ZodError);
    try {
      parseWebEnv({} as unknown as ImportMetaEnv);
    } catch (err) {
      expect(err).toBeInstanceOf(ZodError);
      const zodErr = err as ZodError;
      const fields = zodErr.errors.map((e) => e.path.join('.'));
      expect(fields).toContain('VITE_API_URL');
    }
  });

  it('throws ZodError for malformed VITE_API_URL', () => {
    expect(() => parseWebEnv({ VITE_API_URL: 'not-a-url' } as unknown as ImportMetaEnv)).toThrow(
      ZodError,
    );
    try {
      parseWebEnv({ VITE_API_URL: 'not-a-url' } as unknown as ImportMetaEnv);
    } catch (err) {
      expect(err).toBeInstanceOf(ZodError);
      const zodErr = err as ZodError;
      const fields = zodErr.errors.map((e) => e.path.join('.'));
      expect(fields).toContain('VITE_API_URL');
    }
  });
});

describe('webEnvSchema', () => {
  it('is exported', () => {
    expect(webEnvSchema).toBeDefined();
  });
});
