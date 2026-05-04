import { generateIngestKey, generateMcpKey, generateApiKey } from './api-key-generator.js';

const ALPHABET_RE = /^[A-Za-z0-9]+$/;

describe('generateIngestKey', () => {
  it('produces a key starting with sk_', () => {
    expect(generateIngestKey()).toMatch(/^sk_/);
  });

  it('has total length 35 (sk_ prefix + 32 base62 chars)', () => {
    expect(generateIngestKey()).toHaveLength(35);
  });

  it('suffix (32 chars after sk_) contains only base62 alphabet characters', () => {
    const key = generateIngestKey();
    const suffix = key.slice(3); // strip "sk_"
    expect(suffix).toMatch(ALPHABET_RE);
  });

  it('produces different keys on consecutive calls (no modulo bias / constant seed)', () => {
    const keys = new Set(Array.from({ length: 10 }, () => generateIngestKey()));
    expect(keys.size).toBe(10);
  });
});

describe('generateMcpKey', () => {
  it('produces a key starting with AF_MCP_', () => {
    expect(generateMcpKey()).toMatch(/^AF_MCP_/);
  });

  it('has total length 39 (AF_MCP_ prefix + 32 base62 chars)', () => {
    expect(generateMcpKey()).toHaveLength(39);
  });

  it('suffix (32 chars after AF_MCP_) contains only base62 alphabet characters', () => {
    const key = generateMcpKey();
    const suffix = key.slice(7); // strip "AF_MCP_"
    expect(suffix).toMatch(ALPHABET_RE);
  });

  it('produces different keys on consecutive calls', () => {
    const keys = new Set(Array.from({ length: 10 }, () => generateMcpKey()));
    expect(keys.size).toBe(10);
  });
});

describe('prefix discrimination', () => {
  it('ingest keys do not start with AF_MCP_', () => {
    expect(generateIngestKey()).not.toMatch(/^AF_MCP_/);
  });

  it('mcp keys do not start with sk_', () => {
    expect(generateMcpKey()).not.toMatch(/^sk_/);
  });
});

describe('generateApiKey (legacy alias)', () => {
  it('returns same format as generateIngestKey', () => {
    expect(generateApiKey()).toMatch(/^sk_/);
    expect(generateApiKey()).toHaveLength(35);
  });
});
