/**
 * Slice an array into consecutive chunks of at most `size` elements.
 *
 * Pair with `users.identifyBulk()` or `events.bulk()` to backfill more
 * than the per-request cap (1,000 records) in one loop:
 *
 * ```ts
 * import { chunk } from '@vibefollow/sdk';
 *
 * for (const slice of chunk(allUsers, 1000)) {
 *   const result = await vf.users.identifyBulk(slice);
 *   if (result.data.errors.length > 0) {
 *     console.warn('skipped', result.data.errors);
 *   }
 * }
 * ```
 *
 * Returns a generator so the input array isn't materialized twice in
 * memory — useful for very large backfills where the source might be a
 * 5M-row stream.
 */
export function* chunk<T>(input: readonly T[], size: number): Generator<readonly T[]> {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError(`chunk() size must be a positive integer; got ${size}`);
  }
  for (let i = 0; i < input.length; i += size) {
    yield input.slice(i, i + size);
  }
}
