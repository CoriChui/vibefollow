import { Injectable, Logger } from '@nestjs/common';
import { LRUCache } from 'lru-cache';
import { isPrivateIp } from './private-ip.js';

const TIMEOUT_MS = 1500;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1h
const CACHE_MAX = 1000;

// Sentinel stored in cache to represent a null result (no timezone found).
// LRUCache<K, V> requires V extends {} so null cannot be stored directly.
const NULL_SENTINEL = '__null__';

@Injectable()
export class GeoIpService {
  private readonly logger = new Logger(GeoIpService.name);
  private readonly cache = new LRUCache<string, string>({ max: CACHE_MAX, ttl: CACHE_TTL_MS });

  async resolveTimezone(ip: string): Promise<string | null> {
    if (isPrivateIp(ip)) return null;
    const cached = this.cache.get(ip);
    if (cached !== undefined) return cached === NULL_SENTINEL ? null : cached;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(
          `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=timezone,status`,
          {
            signal: ctrl.signal,
          },
        );
      } finally {
        clearTimeout(t);
      }
      if (!res.ok) {
        this.cache.set(ip, NULL_SENTINEL);
        return null;
      }
      const json = (await res.json()) as { status?: string; timezone?: string };
      if (json.status !== 'success' || typeof json.timezone !== 'string') {
        this.cache.set(ip, NULL_SENTINEL);
        return null;
      }
      this.cache.set(ip, json.timezone);
      return json.timezone;
    } catch {
      this.logger.warn({ ip }, 'GeoIP lookup failed — returning null');
      this.cache.set(ip, NULL_SENTINEL);
      return null;
    }
  }
}
