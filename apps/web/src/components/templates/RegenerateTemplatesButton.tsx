/**
 * RegenerateTemplatesButton — triggers POST /regenerate and polls for completion.
 *
 * Flow:
 *   1. Click → POST /regenerate → regenJobActive = true.
 *   2. Poll GET /templates every 5 s.
 *   3. Stop when templates.length changes from the snapshot taken at click time.
 *   4. Call onRegenerated() so the parent can refetch the full list.
 *
 * Matches the 5s polling idiom used in BrandProfileSection (no React Query, no zustand).
 */

import { useRef, useState } from 'react';
import { regenerateTemplates, listTemplates } from '@/lib/api/templates';

const POLL_INTERVAL_MS = 5_000;

type Props = {
  projectId: string;
  currentCount: number;
  onRegenerated: () => void;
};

export function RegenerateTemplatesButton({ projectId, currentCount, onRegenerated }: Props) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const snapshotCountRef = useRef<number>(currentCount);

  function stopPolling() {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  async function handleClick() {
    setError(null);
    setActive(true);
    snapshotCountRef.current = currentCount;

    try {
      await regenerateTemplates(projectId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start regeneration');
      setActive(false);
      return;
    }

    // Poll until template count changes (indicates new batch has landed).
    pollRef.current = setInterval(() => {
      void listTemplates(projectId)
        .then((res) => {
          if (res.data.length !== snapshotCountRef.current) {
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
