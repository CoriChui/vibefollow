import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type {
  ConfirmationStore,
  ConfirmationToken,
  PendingAction,
} from '@ai-revenue-manager/mcp-tools';
import type { Env } from '@ai-revenue-manager/shared';
import { REDIS_CLIENT } from '../../../common/redis/redis.tokens.js';

@Injectable()
export class RedisConfirmationStore implements ConfirmationStore {
  private readonly hmacSecret: string;
  private readonly defaultTtlSeconds = 60;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.hmacSecret = this.config.getOrThrow<string>('CONFIRMATION_HMAC_SECRET');
  }

  async create(action: PendingAction, ttlSeconds?: number): Promise<ConfirmationToken> {
    // Derive the Redis TTL from action.expiresAt unless an explicit
    // ttlSeconds is given. The legacy default (60s) was decoupled from the
    // PendingAction.expiresAt field, so callers that wanted a longer
    // window — e.g. the propose tool's pre-bound 5-min token — silently
    // got 60s and the click-to-Apply path failed with `invalid_token`
    // after a minute. Floor 1 second so a clock-skewed past-expiry caller
    // still gets a non-zero TTL Redis will accept.
    const derivedTtl = Math.max(1, Math.ceil((action.expiresAt.getTime() - Date.now()) / 1000));
    const ttl = ttlSeconds ?? derivedTtl;
    const random = randomBytes(24).toString('base64url');
    const hmac = this.sign(random);
    const token = `${random}.${hmac}` as ConfirmationToken;
    const key = `chat:confirm:${random}`;
    await this.redis.set(key, JSON.stringify(action), 'EX', ttl);
    return token;
  }

  async consume(token: string): Promise<PendingAction | null> {
    const [random, providedHmac] = token.split('.');
    if (!random || !providedHmac) return null;

    const expectedHmac = this.sign(random);

    // Constant-time comparison to prevent timing attacks
    let hmacMatch: boolean;
    try {
      hmacMatch = timingSafeEqual(
        Buffer.from(providedHmac, 'base64url'),
        Buffer.from(expectedHmac, 'base64url'),
      );
    } catch {
      // Buffer length mismatch means HMAC is definitely wrong
      return null;
    }

    if (!hmacMatch) return null;

    // Atomic GETDEL — single-use guarantee
    const value = await this.redis.getdel(`chat:confirm:${random}`);
    if (!value) return null;

    const parsed = JSON.parse(value) as Record<string, unknown>;
    // Reconstitute Date fields serialized as ISO strings
    return {
      ...parsed,
      createdAt: new Date(parsed['createdAt'] as string),
      expiresAt: new Date(parsed['expiresAt'] as string),
    } as PendingAction;
  }

  async revoke(token: string): Promise<void> {
    const [random] = token.split('.');
    if (!random) return;
    await this.redis.del(`chat:confirm:${random}`);
  }

  private sign(random: string): string {
    return createHmac('sha256', this.hmacSecret).update(random).digest('base64url');
  }
}
