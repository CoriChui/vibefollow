/**
 * SmtpTransportBuilder — builds per-project Nodemailer transports from encrypted SMTP credentials.
 *
 * Credentials are stored AES-256-GCM encrypted in Setting.smtpCredentialsEncrypted (Bytes).
 * This class decrypts them via CryptoService, validates the JSON shape with Zod, and
 * creates a Nodemailer transport. Results are cached per projectId keyed by Setting.updatedAt
 * to avoid expensive decryption on every send.
 *
 * Cache strategy:
 *   - Key: `${projectId}:${updatedAt.getTime()}`
 *   - Max 100 entries; when the cap is exceeded, the oldest-first entry is evicted.
 *   - No LRU needed for v0 — eviction order matches insertion order for simplicity.
 *
 * Security invariants:
 *   - The decrypted JSON plaintext NEVER leaves this method (not logged, not stored).
 *   - Only the opaque EmailSender instance (which wraps the transport internally) is cached.
 */

import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { z } from 'zod';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.port.js';

// ---------------------------------------------------------------------------
// Encrypted credential shape
// ---------------------------------------------------------------------------

const SmtpCredentialsSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: z.string().min(1),
  password: z.string(),
});

type SmtpCredentials = z.infer<typeof SmtpCredentialsSchema>;

// ---------------------------------------------------------------------------
// Inline EmailSender implementation wrapping a Nodemailer transport
// ---------------------------------------------------------------------------

class NodemailerEmailSender implements EmailSender {
  constructor(private readonly transport: nodemailer.Transporter<SMTPTransport.SentMessageInfo>) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    // Merge explicit headers with metadata
    const allHeaders: Record<string, string> = { ...msg.headers };
    if (msg.metadata) {
      for (const [key, value] of Object.entries(msg.metadata)) {
        allHeaders[`X-PM-Metadata-${key}`] = value;
      }
    }

    const info: SMTPTransport.SentMessageInfo = await this.transport.sendMail({
      from: msg.from,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      headers: allHeaders,
    });

    const messageId: string = info.messageId;

    return { messageId };
  }
}

// ---------------------------------------------------------------------------
// Cache entry
// ---------------------------------------------------------------------------

interface CacheEntry {
  sender: EmailSender;
  updatedAt: Date;
  insertedAt: number; // Date.now() for eviction ordering
}

const CACHE_MAX = 100;

// ---------------------------------------------------------------------------
// SmtpTransportBuilder
// ---------------------------------------------------------------------------

@Injectable()
export class SmtpTransportBuilder {
  private readonly logger = new Logger(SmtpTransportBuilder.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly crypto: CryptoService) {}

  /**
   * Builds (or returns a cached) EmailSender for the given project Setting.
   *
   * @param setting - must have smtpCredentialsEncrypted set (non-null).
   *   Prisma 6 types Bytes as Uint8Array; we convert to Buffer internally.
   */
  build(setting: {
    projectId: string;
    smtpCredentialsEncrypted: Uint8Array;
    updatedAt: Date;
  }): EmailSender {
    const cacheKey = `${setting.projectId}:${setting.updatedAt.getTime()}`;

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached.sender;
    }

    // Convert Uint8Array (Prisma 6 Bytes type) to Buffer for CryptoService.
    // NEVER logged — kept strictly on the stack.
    const credBuf = Buffer.isBuffer(setting.smtpCredentialsEncrypted)
      ? setting.smtpCredentialsEncrypted
      : Buffer.from(setting.smtpCredentialsEncrypted);
    const plaintext = this.crypto.decrypt(credBuf);
    let rawCreds: unknown;
    try {
      rawCreds = JSON.parse(plaintext);
    } catch {
      throw new Error(
        `SmtpTransportBuilder: failed to parse decrypted SMTP credentials JSON for project ${setting.projectId}`,
      );
    }

    const parseResult = SmtpCredentialsSchema.safeParse(rawCreds);
    if (!parseResult.success) {
      const issues = parseResult.error.errors
        .map((e) => `${e.path.join('.')}: ${e.message}`)
        .join('; ');
      throw new Error(
        `SmtpTransportBuilder: invalid SMTP credentials shape for project ${setting.projectId}: ${issues}`,
      );
    }

    const creds: SmtpCredentials = parseResult.data;

    const transport = nodemailer.createTransport({
      host: creds.host,
      port: creds.port,
      secure: creds.secure,
      auth: {
        user: creds.username,
        pass: creds.password,
      },
    });

    const sender = new NodemailerEmailSender(transport);

    // Evict oldest entry if at cap.
    if (this.cache.size >= CACHE_MAX) {
      let oldestKey: string | undefined;
      let oldestTime = Infinity;
      for (const [k, v] of this.cache.entries()) {
        if (v.insertedAt < oldestTime) {
          oldestTime = v.insertedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        this.cache.delete(oldestKey);
        this.logger.debug({ evictedKey: oldestKey }, 'SMTP transport cache eviction');
      }
    }

    this.cache.set(cacheKey, { sender, updatedAt: setting.updatedAt, insertedAt: Date.now() });
    this.logger.debug({ projectId: setting.projectId }, 'SMTP transport built and cached');

    return sender;
  }
}
