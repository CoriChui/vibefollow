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

import { useEffect, useRef, useState } from 'react';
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

  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function handleSelect(value: string) {
    setActive(value);
    if (hashSync && typeof window !== 'undefined') {
      // Use replaceState so tab switches don't pile up in history.
      const url = `${window.location.pathname}${window.location.search}#${value}`;
      window.history.replaceState(null, '', url);
    }
    // Bring the newly-active tab into view on narrow viewports — the
    // horizontal scroll-snap strip may have scrolled the active tab off
    // screen during a previous interaction or deep-link selection.
    const el = tabRefs.current[value];
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      } catch {
        // JSDOM throws on options-bearing scrollIntoView; safe to ignore.
        el.scrollIntoView();
      }
    }
  }

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label="Settings sections"
        className={cn(
          // Wrap freely at md+ (current behaviour preserved).
          'md:flex md:flex-wrap md:gap-x-6 md:gap-y-1',
          // At <md: single-row horizontal scroll-snap strip. No wrap; each
          // trigger snaps to start. `scroll-smooth` is added inline so the
          // programmatic `scrollIntoView` call above animates as expected.
          'flex gap-x-5 overflow-x-auto scroll-smooth [scroll-snap-type:x_mandatory] [-webkit-overflow-scrolling:touch]',
          // Hide scrollbar on the strip (keeps the chrome clean on mobile).
          '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          'border-b-[1.5px] border-line',
        )}
      >
        {tabs.map((tab) => {
          const isActive = tab.value === active;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              id={`tab-${tab.value}`}
              ref={(el) => {
                tabRefs.current[tab.value] = el;
              }}
              aria-selected={isActive}
              aria-controls={`tabpanel-${tab.value}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => handleSelect(tab.value)}
              className={cn(
                'relative font-mono text-[11px] uppercase tracking-[0.22em] py-3 transition-colors',
                // Each tab snaps to the start of the scroll strip on <md.
                'shrink-0 [scroll-snap-align:start]',
                isActive
                  ? 'text-charcoal'
                  : 'text-charcoal-soft hover:text-charcoal/80 focus-visible:text-charcoal',
              )}
            >
              {tab.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  // Fade-in the active underline on select so the indicator
                  // doesn't "flash" appear at the new tab — a sub-150ms
                  // opacity ramp reads as the indicator gliding rather than
                  // teleporting between triggers.
                  className="absolute left-0 right-0 -bottom-[1.5px] h-[2px] bg-rust animate-in fade-in-0 duration-150"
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
