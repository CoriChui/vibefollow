import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// A controllable matchMedia stub. Each query gets its own MediaQueryList-like
// object so we can flip `matches` and dispatch synthetic change events to
// drive the hooks under test.
interface FakeMql {
  matches: boolean;
  media: string;
  onchange: ((this: MediaQueryList, ev: MediaQueryListEvent) => unknown) | null;
  addEventListener: (event: 'change', cb: (ev: MediaQueryListEvent) => void) => void;
  removeEventListener: (event: 'change', cb: (ev: MediaQueryListEvent) => void) => void;
  addListener: (cb: (ev: MediaQueryListEvent) => void) => void;
  removeListener: (cb: (ev: MediaQueryListEvent) => void) => void;
  dispatchEvent: (ev: Event) => boolean;
  _listeners: Set<(ev: MediaQueryListEvent) => void>;
}

const QUERY_STATE: Record<string, boolean> = {
  '(min-width: 640px)': false,
  '(min-width: 768px)': false,
  '(min-width: 1024px)': false,
  '(min-width: 1280px)': false,
};
const QUERY_MQLS: Record<string, FakeMql> = {};

function getOrCreateMql(query: string): FakeMql {
  if (QUERY_MQLS[query]) return QUERY_MQLS[query];
  const listeners = new Set<(ev: MediaQueryListEvent) => void>();
  const mql: FakeMql = {
    get matches() {
      return QUERY_STATE[query] ?? false;
    },
    set matches(v: boolean) {
      QUERY_STATE[query] = v;
    },
    media: query,
    onchange: null,
    addEventListener: (_event, cb) => {
      listeners.add(cb);
    },
    removeEventListener: (_event, cb) => {
      listeners.delete(cb);
    },
    addListener: (cb) => listeners.add(cb),
    removeListener: (cb) => listeners.delete(cb),
    dispatchEvent: () => false,
    _listeners: listeners,
  };
  QUERY_MQLS[query] = mql;
  return mql;
}

function setBreakpoint(width: number): void {
  QUERY_STATE['(min-width: 640px)'] = width >= 640;
  QUERY_STATE['(min-width: 768px)'] = width >= 768;
  QUERY_STATE['(min-width: 1024px)'] = width >= 1024;
  QUERY_STATE['(min-width: 1280px)'] = width >= 1280;
  // Fire change on each registered MQL so subscribed hooks re-resolve.
  for (const mql of Object.values(QUERY_MQLS)) {
    const ev = { matches: mql.matches, media: mql.media } as MediaQueryListEvent;
    mql._listeners.forEach((cb) => cb(ev));
  }
}

function resetQueryState(): void {
  for (const k of Object.keys(QUERY_STATE)) QUERY_STATE[k] = false;
  for (const k of Object.keys(QUERY_MQLS)) delete QUERY_MQLS[k];
}

Object.defineProperty(globalThis, 'matchMedia', {
  writable: true,
  configurable: true,
  value: (query: string) => getOrCreateMql(query),
});

const { useBreakpoint, useIsBelow, useVisualViewport } = await import('../viewport');

describe('useBreakpoint', () => {
  beforeEach(() => {
    resetQueryState();
  });
  afterEach(() => {
    resetQueryState();
  });

  it('returns "xs" when no min-width query matches (≤639px)', () => {
    setBreakpoint(360);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('xs');
  });

  it('returns "sm" at 640px+', () => {
    setBreakpoint(700);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('sm');
  });

  it('returns "md" at 768px+', () => {
    setBreakpoint(900);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('md');
  });

  it('returns "lg" at 1024px+', () => {
    setBreakpoint(1100);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('lg');
  });

  it('returns "xl" at 1280px+', () => {
    setBreakpoint(1400);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('xl');
  });

  it('re-resolves when the viewport changes (subscribes to matchMedia)', () => {
    setBreakpoint(360);
    const { result } = renderHook(() => useBreakpoint());
    expect(result.current).toBe('xs');
    act(() => {
      setBreakpoint(1100);
    });
    expect(result.current).toBe('lg');
  });

  it('removes listeners on unmount', () => {
    setBreakpoint(360);
    const { unmount } = renderHook(() => useBreakpoint());
    const totalBefore = Object.values(QUERY_MQLS).reduce((n, m) => n + m._listeners.size, 0);
    expect(totalBefore).toBeGreaterThan(0);
    unmount();
    const totalAfter = Object.values(QUERY_MQLS).reduce((n, m) => n + m._listeners.size, 0);
    expect(totalAfter).toBe(0);
  });
});

describe('useIsBelow', () => {
  beforeEach(() => {
    resetQueryState();
  });
  afterEach(() => {
    resetQueryState();
  });

  it('returns true when viewport is below the breakpoint', () => {
    setBreakpoint(360);
    const { result } = renderHook(() => useIsBelow('md'));
    expect(result.current).toBe(true);
  });

  it('returns false when viewport is at or above the breakpoint', () => {
    setBreakpoint(900);
    const { result } = renderHook(() => useIsBelow('md'));
    expect(result.current).toBe(false);
  });

  it('updates when the viewport crosses the breakpoint', () => {
    setBreakpoint(360);
    const { result } = renderHook(() => useIsBelow('md'));
    expect(result.current).toBe(true);
    act(() => {
      setBreakpoint(1100);
    });
    expect(result.current).toBe(false);
  });

  it('detaches its listener on unmount', () => {
    setBreakpoint(360);
    const { unmount } = renderHook(() => useIsBelow('md'));
    const mql = getOrCreateMql('(min-width: 768px)');
    expect(mql._listeners.size).toBeGreaterThan(0);
    unmount();
    expect(mql._listeners.size).toBe(0);
  });
});

describe('useVisualViewport', () => {
  let savedVv: typeof window.visualViewport;
  beforeEach(() => {
    savedVv = window.visualViewport;
  });
  afterEach(() => {
    Object.defineProperty(window, 'visualViewport', {
      value: savedVv,
      writable: true,
      configurable: true,
    });
  });

  it('falls back to window.innerHeight when visualViewport is absent', () => {
    Object.defineProperty(window, 'visualViewport', {
      value: undefined,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: 812,
      writable: true,
      configurable: true,
    });
    const { result } = renderHook(() => useVisualViewport());
    expect(result.current.height).toBe(812);
    expect(result.current.offsetTop).toBe(0);
  });

  it('reads height + offsetTop from visualViewport when present', () => {
    const listeners = new Set<(ev: Event) => void>();
    const vv = {
      height: 600,
      offsetTop: 40,
      addEventListener: (_event: string, cb: (ev: Event) => void) => listeners.add(cb),
      removeEventListener: (_event: string, cb: (ev: Event) => void) => listeners.delete(cb),
    };
    Object.defineProperty(window, 'visualViewport', {
      value: vv,
      writable: true,
      configurable: true,
    });
    const { result } = renderHook(() => useVisualViewport());
    expect(result.current.height).toBe(600);
    expect(result.current.offsetTop).toBe(40);
  });
});
