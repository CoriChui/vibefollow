/**
 * Small, dependency-free matcher used by the Cmd+K command palette.
 * Returns a score in [0, 100]; callers sort descending and slice.
 *
 * Ranking rules (decreasing priority):
 *   100 — exact case-insensitive match
 *    80 — target starts with input
 *    50 — every input token appears as a substring of target
 *    30 — input is a subsequence of target (in-order char match)
 *     0 — no match
 *
 * Deliberately simple. Avoids importing fuse.js / fuzzysort — for ten-
 * to-twenty page entries the difference in ranking quality is
 * imperceptible and the avoided bundle weight is real.
 */

export function scoreMatch(input: string, target: string): number {
  if (!input) return 0;
  const i = input.trim().toLowerCase();
  const t = target.toLowerCase();
  if (!i) return 0;
  if (i === t) return 100;
  if (t.startsWith(i)) return 80;

  const inputTokens = i.split(/\s+/).filter(Boolean);
  const everyTokenAppears = inputTokens.every((tok) => t.includes(tok));
  if (everyTokenAppears) return 50;

  if (isSubsequence(i, t)) return 30;
  return 0;
}

/** True when `needle`'s chars appear in `haystack` in order (gaps allowed). */
function isSubsequence(needle: string, haystack: string): boolean {
  let h = 0;
  for (let n = 0; n < needle.length; n++) {
    while (h < haystack.length && haystack[h] !== needle[n]) h++;
    if (h === haystack.length) return false;
    h++;
  }
  return true;
}

export interface Rankable<T> {
  item: T;
  /** Primary text to match against — usually `label`. */
  text: string;
  /** Optional secondary text concatenated for matching only. */
  alias?: string;
}

export function rankItems<T>(input: string, items: ReadonlyArray<Rankable<T>>, limit = 8): T[] {
  const scored = items
    .map((entry) => {
      const labelScore = scoreMatch(input, entry.text);
      const aliasScore = entry.alias ? scoreMatch(input, entry.alias) : 0;
      return { item: entry.item, score: Math.max(labelScore, aliasScore) };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((row) => row.item);
}
