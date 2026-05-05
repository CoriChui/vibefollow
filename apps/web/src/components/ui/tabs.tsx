/**
 * Tabs — minimal accessible tab strip primitive.
 *
 * Visual style mirrors the existing Eyebrow / Pill aesthetic: monospace,
 * uppercase, subtle underline on the active tab. No external deps.
 *
 * URL hash sync: callers pass `hashSync={true}` to bind the active tab
 * value to `window.location.hash`. The hash is also read on mount so a
 * deep link like `/projects/settings#content` opens with the content tab
 * pre-selected. Inner element ids (e.g. `<section id="api-keys">`) are
 * unaffected — anchor scroll still works inside the active panel.
 *
 * Single render path; no animations beyond CSS underline transition.
 */

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export interface TabDef {
  /** Stable key (becomes the URL hash when `hashSync` is on). */
  value: string;
  /** Visible label. */
  label: string;
}

export interface TabsProps {
  tabs: TabDef[];
  /** Falls back to the first tab when not provided. */
  defaultValue?: string;
  /** When true, syncs the active tab to `window.location.hash` (read on mount, written on change). */
  hashSync?: boolean;
  /**
   * Optional map of legacy anchor ids → tab values. When the hash matches a
   * key (e.g. `#trigger-rules`), the corresponding tab is selected on mount.
   * Used to keep deep links working after a tab refactor.
   */
  legacyHashAliases?: Record<string, string>;
  className?: string;
  /** Render-prop receives the currently-active tab value. */
  children: (active: string) => React.ReactNode;
}

function readHashValue(tabs: TabDef[], legacyHashAliases?: Record<string, string>): string | null {
  if (typeof window === 'undefined') return null;
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return null;
  if (tabs.some((t) => t.value === raw)) return raw;
  if (legacyHashAliases && raw in legacyHashAliases) return legacyHashAliases[raw];
  return null;
}

export function Tabs({
  tabs,
  defaultValue,
  hashSync = false,
  legacyHashAliases,
  className,
  children,
}: TabsProps) {
  const fallback = defaultValue ?? tabs[0]?.value ?? '';
  const [active, setActive] = useState<string>(() => {
    if (!hashSync) return fallback;
    return readHashValue(tabs, legacyHashAliases) ?? fallback;
  });

  // Listen for hash changes from external navigation (e.g. an in-app link
  // that pushes `#content`). Re-attach the listener whenever any of the
  // dependencies change — `tabs` / `legacyHashAliases` should be stable
  // referenced (defined in module scope by callers) so this is cheap.
  useEffect(() => {
    if (!hashSync) return;
    function onHashChange() {
      const next = readHashValue(tabs, legacyHashAliases);
      if (next) setActive((prev) => (next !== prev ? next : prev));
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [hashSync, tabs, legacyHashAliases]);

  function handleSelect(value: string) {
    setActive(value);
    if (hashSync && typeof window !== 'undefined') {
      // Use replaceState so tab switches don't pile up in history.
      const url = `${window.location.pathname}${window.location.search}#${value}`;
      window.history.replaceState(null, '', url);
    }
  }

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex flex-wrap gap-x-6 gap-y-1 border-b-[1.5px] border-line"
      >
        {tabs.map((tab) => {
          const isActive = tab.value === active;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              id={`tab-${tab.value}`}
              aria-selected={isActive}
              aria-controls={`tabpanel-${tab.value}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => handleSelect(tab.value)}
              className={cn(
                'relative font-mono text-[11px] uppercase tracking-[0.22em] py-3 transition-colors',
                isActive
                  ? 'text-charcoal'
                  : 'text-charcoal-soft hover:text-charcoal/80 focus-visible:text-charcoal',
              )}
            >
              {tab.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 -bottom-[1.5px] h-[2px] bg-rust"
                />
              )}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`tabpanel-${active}`}
        aria-labelledby={`tab-${active}`}
        className="pt-6"
      >
        {children(active)}
      </div>
    </div>
  );
}
