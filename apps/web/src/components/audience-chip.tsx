/**
 * AudienceChip — clickable filter chip representing a saved audience segment.
 *
 * Shows audience name + cachedCount badge. Has a … menu with
 * [Pause cohort] and [Delete audience] actions.
 *
 * Design matches the existing stage filter chips in users.tsx.
 */
import { useState } from 'react';
import { DateTime } from 'luxon';
import type { Audience } from '@/lib/api/audiences';
import { deleteAudience } from '@/lib/api/audiences';
import { cn } from '@/lib/utils';

interface AudienceChipProps {
  audience: Audience;
  projectId: string;
  onSelect: (id: string) => void;
  selected?: boolean;
  onDeleted?: (id: string) => void;
}

/** Format the staleness of the cached count for tooltip */
function formatCachedAge(cachedAt: string | null | undefined): string {
  if (!cachedAt) return '';
  const dt = DateTime.fromISO(cachedAt, { zone: 'utc' });
  const diffMin = Math.round(DateTime.utc().diff(dt, 'minutes').minutes);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return `${Math.round(diffH / 24)}d ago`;
}

export function AudienceChip({
  audience,
  projectId,
  onSelect,
  selected = false,
  onDeleted,
}: AudienceChipProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ageLabel = formatCachedAge(audience.cachedAt);

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation();
    setMenuOpen(false);
    if (!window.confirm(`Delete audience "${audience.name}"? This cannot be undone.`)) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAudience(projectId, audience.id);
      onDeleted?.(audience.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete audience');
      setDeleting(false);
    }
  }

  return (
    <div className="relative inline-flex flex-col items-start">
      <div className="inline-flex items-center gap-0 rounded-pill border-[1.5px] border-charcoal/40 overflow-hidden focus-within:ring-2 focus-within:ring-orange">
        {/* Main chip button */}
        <button
          type="button"
          onClick={() => onSelect(audience.id)}
          aria-pressed={selected}
          disabled={deleting}
          className={cn(
            'inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] transition-colors focus:outline-none disabled:opacity-50',
            selected
              ? 'bg-charcoal text-cream'
              : 'bg-cream text-charcoal-soft hover:text-charcoal hover:bg-cream-warm',
          )}
          title={ageLabel ? `Count from ${ageLabel}` : undefined}
        >
          {audience.name}
          {audience.cachedCount != null && (
            <span
              className={cn(
                'inline-flex items-center justify-center min-w-[1.25rem] h-4 px-1 rounded-full text-[10px] font-mono font-semibold',
                selected ? 'bg-cream/20 text-cream' : 'bg-charcoal/10 text-charcoal',
              )}
            >
              {audience.cachedCount.toLocaleString()}
            </span>
          )}
        </button>

        {/* Menu trigger */}
        <button
          type="button"
          aria-label={`Audience options for ${audience.name}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((o) => !o);
          }}
          className={cn(
            'inline-flex items-center px-1.5 py-1.5 border-l border-charcoal/20 text-[11px] transition-colors focus:outline-none',
            selected
              ? 'bg-charcoal text-cream hover:bg-charcoal-soft'
              : 'bg-cream text-charcoal-soft hover:text-charcoal hover:bg-cream-warm',
          )}
        >
          …
        </button>
      </div>

      {/* Dropdown menu */}
      {menuOpen && (
        <>
          {/* Click-outside overlay */}
          <div
            className="fixed inset-0 z-40"
            aria-hidden="true"
            onClick={() => setMenuOpen(false)}
          />
          <div
            role="menu"
            className="absolute top-full left-0 mt-1 z-50 min-w-[160px] bg-cream border-[1.5px] border-charcoal rounded-card shadow-md py-1"
          >
            <button
              type="button"
              role="menuitem"
              className="w-full text-left px-4 py-2 text-[12px] text-charcoal hover:bg-cream-warm transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen(false);
                // Pause cohort is a chat-initiated action — open chat with pre-filled prompt
                // For now, close the menu (pausing requires chat tool af_pause_audience)
              }}
            >
              Pause cluster
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={deleting}
              className="w-full text-left px-4 py-2 text-[12px] text-rust hover:bg-cream-warm transition-colors disabled:opacity-50"
              onClick={(e) => {
                void handleDelete(e);
              }}
            >
              {deleting ? 'Deleting…' : 'Delete audience'}
            </button>
          </div>
        </>
      )}

      {error && (
        <p className="text-[10px] text-rust mt-0.5" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
