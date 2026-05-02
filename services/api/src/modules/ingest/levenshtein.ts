import { STANDARD_EVENT_NAMES } from '@ai-revenue-manager/shared';

/**
 * Classic iterative DP Levenshtein distance.
 * O(m*n) — fine for short event-name strings (< 100 chars).
 */
export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;

  // Two-row rolling array to keep memory footprint tiny
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1, // deletion
        curr[j - 1] + 1, // insertion
        prev[j - 1] + substitutionCost, // substitution
      );
    }
    // Swap rows
    [prev, curr] = [curr, prev];
  }

  return prev[n];
}

export interface MatchStatusResult {
  matchStatus: 'standard' | 'near-miss' | 'custom';
  nearMissTo?: string;
}

/**
 * Classify an event name against the 8 STANDARD_EVENT_NAMES.
 * - "standard"  — exact case-sensitive match
 * - "near-miss" — Levenshtein distance ≤ 2 to any standard name (not exact)
 * - "custom"    — everything else
 *
 * Exported so the lifecycle engine can also log near-miss arrivals.
 */
export function computeMatchStatus(name: string): MatchStatusResult {
  // Exact match first (fast path)
  if ((STANDARD_EVENT_NAMES as readonly string[]).includes(name)) {
    return { matchStatus: 'standard' };
  }

  // Near-miss scan
  let bestDistance = Infinity;
  let bestName: string | undefined;

  for (const standard of STANDARD_EVENT_NAMES) {
    const dist = levenshtein(name, standard);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestName = standard;
    }
  }

  if (bestDistance <= 2) {
    return { matchStatus: 'near-miss', nearMissTo: bestName };
  }

  return { matchStatus: 'custom' };
}
