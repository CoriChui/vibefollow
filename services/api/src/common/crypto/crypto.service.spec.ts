import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CryptoService, BadCiphertextError } from './crypto.service.js';

const VALID_HEX_KEY = 'a'.repeat(64); // 32 bytes, all 0xaa

function makeConfigMock(encryptionKey: string = VALID_HEX_KEY) {
  return {
    get: jest.fn((key: string) => {
      if (key === 'ENCRYPTION_KEY') return encryptionKey;
      return undefined;
    }),
  };
}

async function buildService(encryptionKey: string = VALID_HEX_KEY): Promise<CryptoService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [CryptoService, { provide: ConfigService, useValue: makeConfigMock(encryptionKey) }],
  }).compile();
  return module.get<CryptoService>(CryptoService);
}

describe('CryptoService', () => {
  let service: CryptoService;

  beforeEach(async () => {
    service = await buildService();
  });

  // ── Round-trip ─────────────────────────────────────────────────────────────

  it('round-trips ASCII plaintext', () => {
    const plaintext = 'hello world';
    expect(service.decrypt(service.encrypt(plaintext))).toBe(plaintext);
  });

  it('round-trips multi-byte UTF-8 plaintext', () => {
    const plaintext = '日本語テスト';
    expect(service.decrypt(service.encrypt(plaintext))).toBe(plaintext);
  });

  it('round-trips empty string', () => {
    const plaintext = '';
    expect(service.decrypt(service.encrypt(plaintext))).toBe(plaintext);
  });

  // ── Output length ──────────────────────────────────────────────────────────

  it('produces ciphertext of correct length (plaintext.byteLength + 28)', () => {
    const plaintext = 'test-string';
    const plainBytes = Buffer.byteLength(plaintext, 'utf8');
    const result = service.encrypt(plaintext);
    expect(result.length).toBe(plainBytes + 28);
  });

  it('produces ciphertext of correct length for multi-byte UTF-8', () => {
    const plaintext = '日本語'; // 3 chars × 3 bytes = 9 bytes in UTF-8
    const plainBytes = Buffer.byteLength(plaintext, 'utf8');
    const result = service.encrypt(plaintext);
    expect(result.length).toBe(plainBytes + 28);
  });

  // ── Tamper detection ───────────────────────────────────────────────────────

  it('throws BadCiphertextError when a byte in the IV slice (0..11) is flipped', () => {
    const buf = service.encrypt('sensitive data');
    const tampered = Buffer.from(buf);
    tampered[5] ^= 0xff;
    expect(() => service.decrypt(tampered)).toThrow(BadCiphertextError);
  });

  it('throws BadCiphertextError when a byte in the authTag slice (12..27) is flipped', () => {
    const buf = service.encrypt('sensitive data');
    const tampered = Buffer.from(buf);
    tampered[15] ^= 0xff;
    expect(() => service.decrypt(tampered)).toThrow(BadCiphertextError);
  });

  it('throws BadCiphertextError when a byte in the ciphertext slice (28+) is flipped', () => {
    const buf = service.encrypt('sensitive data');
    const tampered = Buffer.from(buf);
    tampered[28] ^= 0xff;
    expect(() => service.decrypt(tampered)).toThrow(BadCiphertextError);
  });

  it('throws BadCiphertextError for input shorter than 28 bytes', () => {
    const short = Buffer.alloc(10);
    expect(() => service.decrypt(short)).toThrow(BadCiphertextError);
  });

  it('throws BadCiphertextError for empty buffer', () => {
    expect(() => service.decrypt(Buffer.alloc(0))).toThrow(BadCiphertextError);
  });

  // ── Key validation ─────────────────────────────────────────────────────────

  it('throws a configuration error when ENCRYPTION_KEY is too short', async () => {
    await expect(buildService('a'.repeat(32))).rejects.toThrow(/ENCRYPTION_KEY/);
  });

  it('throws a configuration error when ENCRYPTION_KEY is empty', async () => {
    await expect(buildService('')).rejects.toThrow(/ENCRYPTION_KEY/);
  });

  it('initialises successfully with a valid 64-hex key', async () => {
    const svc = await buildService(VALID_HEX_KEY);
    expect(svc).toBeDefined();
  });

  // ── No plaintext in logs ───────────────────────────────────────────────────

  it('does not log the plaintext during encrypt', () => {
    const plaintext = 'super-secret-smtp-password-xyz';
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    service.encrypt(plaintext);

    const allCalls = [
      ...consoleSpy.mock.calls,
      ...consoleWarnSpy.mock.calls,
      ...consoleErrorSpy.mock.calls,
    ];
    const combined = allCalls.map((args) => args.join(' ')).join('\n');
    expect(combined).not.toContain(plaintext);

    consoleSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it('does not log the plaintext during decrypt', () => {
    const plaintext = 'super-secret-smtp-password-xyz';
    const encrypted = service.encrypt(plaintext);

    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    service.decrypt(encrypted);

    const allCalls = [
      ...consoleSpy.mock.calls,
      ...consoleWarnSpy.mock.calls,
      ...consoleErrorSpy.mock.calls,
    ];
    const combined = allCalls.map((args) => args.join(' ')).join('\n');
    expect(combined).not.toContain(plaintext);

    consoleSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });
});
