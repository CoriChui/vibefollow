/**
 * RegenerateTemplatesButton — triggers POST /regenerate and polls for completion.
 *
 * Flow:
 *   1. Click → snapshot the current template ID set → POST /regenerate.
 *   2. Poll GET /templates every 5 s.
 *   3. Stop when at least one template ID differs from the pre-click snapshot
 *      (regenerate deletes-and-recreates, so post-regen IDs are always new).
 *      Counting rows alone breaks now that regen produces the same count.
 *   4. Bail after a hard timeout so the button never sits on "Regenerating…"
 *      indefinitely if something goes wrong server-side.
 *   5. Call onRegenerated() so the parent can refetch the full list.
 *
 * Matches the 5s polling idiom used in BrandProfileSection (no React Query, no zustand).
 */

import { useRef, useState } from 'react';
import { regenerateTemplates, listTemplates } from '@/lib/api/templates';

const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 90_000;

type Props = {
  projectId: string;
  currentCount: number;
  onRegenerated: () => void;
};

export function RegenerateTemplatesButton({
  projectId,
  currentCount: _currentCount,
  onRegenerated,
}: Props) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const snapshotIdsRef = useRef<Set<string>>(new Set());
  const pollStartRef = useRef<number>(0);

  function stopPolling() {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  async function handleClick() {
    setError(null);
    setActive(true);

    // Snapshot existing IDs *before* the POST so the deletion happens between
    // snapshot and first poll. New IDs in the next /templates response prove
    // regen ran.
    try {
      const before = await listTemplates(projectId);
      snapshotIdsRef.current = new Set(before.data.map((t) => t.id));
    } catch {
      snapshotIdsRef.current = new Set();
    }

    try {
      await regenerateTemplates(projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start regeneration');
      setActive(false);
      return;
    }

    pollStartRef.current = Date.now();

    pollRef.current = setInterval(() => {
      if (Date.now() - pollStartRef.current > POLL_TIMEOUT_MS) {
        stopPolling();
        setActive(false);
        setError('Regeneration timed out. Refresh the page to see the latest state.');
        return;
      }
      void listTemplates(projectId)
        .then((res) => {
          const beforeIds = snapshotIdsRef.current;
          const hasNewId = res.data.some((t) => !beforeIds.has(t.id));
          if (hasNewId) {
            stopPolling();
            setActive(false);
            onRegenerated();
          }
        })
        .catch(() => {
          // Tolerate transient poll errors
        });
    }, POLL_INTERVAL_MS);
  }

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        disabled={active}
        className="rounded-pill bg-charcoal px-3 py-1.5 text-xs font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50"
        aria-label="Regenerate templates"
      >
        {active ? 'Regenerating…' : 'Regenerate'}
      </button>
      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
