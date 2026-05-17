/**
 * viewport.ts — SSR-safe responsive helpers for the mobile UX layer.
 *
 * Backed by `matchMedia` with Tailwind default breakpoints:
 *   xs: <640px, sm: ≥640, md: ≥768, lg: ≥1024, xl: ≥1280.
 *
 * Defensive against SSR / non-browser environments — every hook gracefully
 * degrades to the desktop assumption (≥md) when `window` is unavailable so
 * the dashboard never crashes in a Node renderer.
 */

import { useEffect, useState } from 'react';

export type Breakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const BREAKPOINT_QUERIES: Record<Exclude<Breakpoint, 'xs'>, string> = {
  sm: '(min-width: 640px)',
  md: '(min-width: 768px)',
  lg: '(min-width: 1024px)',
  xl: '(min-width: 1280px)',
};

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

function computeBreakpoint(): Breakpoint {
  if (!hasMatchMedia()) return 'lg';
  if (window.matchMedia(BREAKPOINT_QUERIES.xl).matches) return 'xl';
  if (window.matchMedia(BREAKPOINT_QUERIES.lg).matches) return 'lg';
  if (window.matchMedia(BREAKPOINT_QUERIES.md).matches) return 'md';
  if (window.matchMedia(BREAKPOINT_QUERIES.sm).matches) return 'sm';
  return 'xs';
}

/**
 * Returns the currently-active Tailwind breakpoint token.
 *
 * Listens on every Tailwind breakpoint media query and re-resolves the
 * active token whenever any of them changes. Subscriptions are torn down
 * on unmount.
 */
export function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>(() => computeBreakpoint());

  useEffect(() => {
    if (!hasMatchMedia()) return;
    const mqls = Object.values(BREAKPOINT_QUERIES).map((q) => window.matchMedia(q));
    function handle() {
      setBp(computeBreakpoint());
    }
    // Re-sync once on mount in case the SSR-time initial value was 'lg'
    // but the real viewport is narrower.
    handle();
    mqls.forEach((mql) => mql.addEventListener('change', handle));
    return () => {
      mqls.forEach((mql) => mql.removeEventListener('change', handle));
    };
  }, []);

  return bp;
}

/**
 * Returns `true` when the viewport is strictly below the given breakpoint.
 * Use this in client components to decide which mobile variant to render.
 *
 * Example: `useIsBelow('md')` returns `true` for viewports <768px.
 */
export function useIsBelow(breakpoint: 'sm' | 'md' | 'lg' | 'xl'): boolean {
  const query = BREAKPOINT_QUERIES[breakpoint];
  const [isBelow, setIsBelow] = useState<boolean>(() => {
    if (!hasMatchMedia()) return false;
    return !window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (!hasMatchMedia()) return;
    const mql = window.matchMedia(query);
    function handle() {
      setIsBelow(!mql.matches);
    }
    handle();
    mql.addEventListener('change', handle);
    return () => mql.removeEventListener('change', handle);
  }, [query]);

  return isBelow;
}

/**
 * Tracks the visual viewport (iOS Safari virtual-keyboard inset). Returns
 * a `{ height, offsetTop }` pair that updates as the keyboard appears or
 * disappears. Falls back to `window.innerHeight` / `0` when the
 * `visualViewport` API is absent (older browsers, Node).
 *
 * Used by composer / sticky-footer surfaces that need to dodge the OS
 * keyboard without being occluded.
 */
export function useVisualViewport(): { height: number; offsetTop: number } {
  const [state, setState] = useState<{ height: number; offsetTop: number }>(() => {
    if (typeof window === 'undefined') return { height: 0, offsetTop: 0 };
    const vv = window.visualViewport;
    if (vv) return { height: vv.height, offsetTop: vv.offsetTop };
    return { height: window.innerHeight, offsetTop: 0 };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) {
      // No visualViewport API — fall back to window resize.
      function onResize() {
        setState({ height: window.innerHeight, offsetTop: 0 });
      }
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    function onChange() {
      const v = window.visualViewport;
      if (!v) return;
      setState({ height: v.height, offsetTop: v.offsetTop });
    }
    onChange();
    vv.addEventListener('resize', onChange);
    vv.addEventListener('scroll', onChange);
    return () => {
      vv.removeEventListener('resize', onChange);
      vv.removeEventListener('scroll', onChange);
    };
  }, []);

  return state;
}
