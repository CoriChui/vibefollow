import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from '@ai-revenue-manager/shared';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MIN_CIPHERTEXT_BYTES = IV_BYTES + AUTH_TAG_BYTES; // 28

export class BadCiphertextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadCiphertextError';
  }
}

@Injectable()
export class CryptoService {
  private readonly key: Buffer;

  constructor(private readonly config: ConfigService<Env, true>) {
    const hex = this.config.get('ENCRYPTION_KEY', { infer: true });
    const keyBuf = Buffer.from(hex, 'hex');
    if (keyBuf.length !== 32) {
      throw new Error(
        `CryptoService: ENCRYPTION_KEY must decode to 32 bytes (64 hex chars), got ${keyBuf.length} bytes`,
      );
    }
    this.key = keyBuf;
  }

  encrypt(plaintext: string): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    // Layout: [IV(12) | authTag(16) | ciphertext(N)]
    return Buffer.concat([iv, authTag, encrypted]);
  }

  decrypt(ciphertext: Buffer): string {
    if (ciphertext.length < MIN_CIPHERTEXT_BYTES) {
      throw new BadCiphertextError(
        `Ciphertext too short: expected at least ${MIN_CIPHERTEXT_BYTES} bytes, got ${ciphertext.length}`,
      );
    }
    const iv = ciphertext.subarray(0, IV_BYTES);
    const authTag = ciphertext.subarray(IV_BYTES, MIN_CIPHERTEXT_BYTES);
    const encrypted = ciphertext.subarray(MIN_CIPHERTEXT_BYTES);

    const decipher = createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(authTag);

    try {
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      throw new BadCiphertextError('Authentication tag verification failed — ciphertext tampered');
    }
  }
}
