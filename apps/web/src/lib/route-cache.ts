/**
 * route-cache — module-scoped in-memory cache + stale-while-revalidate
 * hook for sidebar pages.
 *
 * Founder pain (2026-05-25): switching tabs on the queue, or navigating
 * away from a page and back, blanks the screen for seconds while the
 * fetch lands. The expected behaviour is:
 *
 *   1. If we've loaded this key before, render the cached value
 *      IMMEDIATELY.
 *   2. Fire the fetch in the background regardless.
 *   3. When the fresh value lands, replace the cached value and
 *      re-render. No screen blank in between.
 *
 * This is the classic stale-while-revalidate pattern. We could pull in
 * SWR or TanStack Query, but the dependency surface and bundle cost is
 * disproportionate to the seven-or-so list pages that need it. A
 * 40-line in-house cache is enough.
 *
 * Scope:
 *   - Module-level Map persists for the LIFETIME OF THE SPA SESSION
 *     (until full reload). That's intentional — refresh = clear, no
 *     stale data across deploys.
 *   - No TTL. Polling pages already drive their own refetch cadence;
 *     navigation-driven refetch is the always-on revalidate.
 *   - No multi-tab sync. localStorage is the wrong tool for blob data
 *     (and we'd be serialising big lists every keystroke).
 *
 * Usage:
 *
 *     const { data, isFetching, error, refetch } = useRouteCache(
 *       `queue:${projectId}:${activeTab}`,
 *       () => listDrafts(projectId, { status: activeTab }),
 *       { initial: { data: [], meta: { pagination: { total: 0 } } } },
 *     );
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** Single cache entry: the last successful value for a key. */
interface CacheEntry<T> {
  value: T;
  /** When the entry was written (epoch ms). Useful for debug + future TTLs. */
  writtenAt: number;
}

// Untyped at the storage layer — each consumer enforces its own T via
// useRouteCache. The Map persists across remounts because it lives in
// module scope.
const cache = new Map<string, CacheEntry<unknown>>();

/** Read the cached value for a key, or null if never written. */
export function readCache<T>(key: string): T | null {
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  return entry ? entry.value : null;
}

/** Write a value into the cache. Subsequent reads see it instantly. */
export function writeCache<T>(key: string, value: T): void {
  cache.set(key, { value, writtenAt: Date.now() });
}

/** Drop a single key (or all keys when `key` is omitted). Test-only. */
export function clearCache(key?: string): void {
  if (key === undefined) {
    cache.clear();
    return;
  }
  cache.delete(key);
}

export interface UseRouteCacheOptions<T> {
  /**
   * Optional seed value used when the cache is empty. Lets the page
   * render its skeleton-free layout immediately on first visit, then
   * fill in with real data when the fetch lands.
   */
  initial?: T;
  /**
   * When `false`, the hook returns the cached value but never fires the
   * fetcher. Useful when the caller is gating on some prerequisite
   * (e.g. `projectId !== null`).
   */
  enabled?: boolean;
}

export interface UseRouteCacheResult<T> {
  /** Latest known value — cached on first paint, replaced when the fresh fetch lands. */
  data: T | null;
  /** True while a background fetch is in flight (even when `data` is already populated). */
  isFetching: boolean;
  /** Last fetch error, cleared on the next successful response. */
  error: string | null;
  /** Trigger a fresh fetch on demand. Skips the cache. */
  refetch: () => Promise<void>;
}

/**
 * Subscribe to a cached value with stale-while-revalidate semantics.
 *
 * On mount and whenever `key` changes:
 *   1. Initialise `data` from the cache (or `options.initial`, or null).
 *   2. Fire the fetcher.
 *   3. When the fetcher resolves, write to the cache + state.
 *
 * The fetcher's identity is NOT in the dep array — only `key` is. The
 * caller is responsible for changing `key` whenever the fetcher's
 * effective query changes (e.g. include the tab name + filter inputs in
 * the key string). This mirrors SWR's `key` contract and avoids
 * accidental re-fetch loops from inline closures.
 */
export function useRouteCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: UseRouteCacheOptions<T> = {},
): UseRouteCacheResult<T> {
  const { initial, enabled = true } = options;
  const [data, setData] = useState<T | null>(() => readCache<T>(key) ?? initial ?? null);
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the latest fetcher reference without including it in deps —
  // see the doc-comment above for the rationale.
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const run = useCallback(async () => {
    setIsFetching(true);
    try {
      const value = await fetcherRef.current();
      writeCache(key, value);
      setData(value);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fetch failed');
    } finally {
      setIsFetching(false);
    }
  }, [key]);

  useEffect(() => {
    if (!enabled) return;
    // Re-seed from cache when the key changes — this is what makes tab
    // switches instant after the first load of each tab.
    const cached = readCache<T>(key);
    if (cached !== null) {
      setData(cached);
    } else if (initial !== undefined) {
      setData(initial);
    } else {
      setData(null);
    }
    void run();
    // run depends only on key; initial/enabled are read at effect-time
    // and don't change after mount in our usage. Including them would
    // re-fire the effect for no purpose.
  }, [key, enabled, run]);

  return { data, isFetching, error, refetch: run };
}
