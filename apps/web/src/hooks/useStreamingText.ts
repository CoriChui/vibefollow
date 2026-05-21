/**
 * useStreamingText — typewriter-style progressive reveal.
 *
 * Returns a string that gradually catches up to the target `text`,
 * one character every `charDelayMs`. When `text` grows (as it does
 * during SSE-streamed transcription), the reveal continues from
 * wherever it currently sits — so the founder always sees the next
 * character pop in, never the whole transcript at once.
 *
 * Two edge cases the hook handles:
 *   - `text` shrinks or changes prefix (e.g. user re-recorded): snap
 *     `displayed` to the new text so we don't keep typing stale chars.
 *   - `text` becomes empty: reset immediately.
 */

import { useEffect, useRef, useState } from 'react';

export function useStreamingText(text: string, charDelayMs = 18): string {
  const [displayed, setDisplayed] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!text) {
      setDisplayed('');
      return;
    }
    // `text` diverged from the prefix we've been typing — snap.
    if (!text.startsWith(displayed)) {
      setDisplayed(text);
      return;
    }
    if (displayed.length >= text.length) return;
    timerRef.current = setTimeout(() => {
      setDisplayed(text.slice(0, displayed.length + 1));
    }, charDelayMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [text, displayed, charDelayMs]);

  return displayed;
}
