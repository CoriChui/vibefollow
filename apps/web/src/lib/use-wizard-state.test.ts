import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _store: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _store[key] ?? null,
  setItem: (key: string, value: string): void => {
    _store[key] = value;
  },
  removeItem: (key: string): void => {
    delete _store[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_store)) {
      delete _store[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

const { useWizardState } = await import('./use-wizard-state');

describe('useWizardState', () => {
  beforeEach(() => {
    _localStorageMock.clear();
  });

  afterEach(() => {
    _localStorageMock.clear();
  });

  it('returns default state when no data is stored', () => {
    const { result } = renderHook(() => useWizardState('proj-1'));
    expect(result.current.state.highestStep).toBe(0);
    expect(result.current.state.scratch).toEqual({});
  });

  describe('setStep', () => {
    it('advances highestStep and persists to localStorage', () => {
      const { result } = renderHook(() => useWizardState('proj-1'));

      act(() => {
        result.current.setStep(3);
      });

      expect(result.current.state.highestStep).toBe(3);

      const stored = JSON.parse(_store['arm.onboarding.proj-1'] ?? '{}') as {
        highestStep: number;
      };
      expect(stored.highestStep).toBe(3);
    });

    it('does not lower highestStep when called with a lower step', () => {
      const { result } = renderHook(() => useWizardState('proj-1'));

      act(() => {
        result.current.setStep(5);
      });
      act(() => {
        result.current.setStep(2);
      });

      expect(result.current.state.highestStep).toBe(5);
    });
  });

  describe('patchScratch', () => {
    it('merges new fields into scratch and persists', () => {
      const { result } = renderHook(() => useWizardState('proj-1'));

      act(() => {
        result.current.patchScratch({ projectName: 'MyApp' });
      });

      expect(result.current.state.scratch.projectName).toBe('MyApp');

      act(() => {
        result.current.patchScratch({ homepageUrl: 'https://myapp.com' });
      });

      expect(result.current.state.scratch.projectName).toBe('MyApp');
      expect(result.current.state.scratch.homepageUrl).toBe('https://myapp.com');
    });

    it('persists scratch to localStorage', () => {
      const { result } = renderHook(() => useWizardState('proj-1'));

      act(() => {
        result.current.patchScratch({ projectName: 'Persisted' });
      });

      const stored = JSON.parse(_store['arm.onboarding.proj-1'] ?? '{}') as {
        scratch: { projectName: string };
      };
      expect(stored.scratch.projectName).toBe('Persisted');
    });
  });

  describe('reset', () => {
    it('clears state and removes localStorage entry', () => {
      const { result } = renderHook(() => useWizardState('proj-1'));

      act(() => {
        result.current.setStep(4);
        result.current.patchScratch({ projectName: 'Temp' });
      });

      act(() => {
        result.current.reset();
      });

      expect(result.current.state.highestStep).toBe(0);
      expect(result.current.state.scratch).toEqual({});
      expect(_store['arm.onboarding.proj-1']).toBeUndefined();
    });
  });

  describe('isolation per projectId', () => {
    it('keeps separate state for different project IDs', () => {
      const { result: r1 } = renderHook(() => useWizardState('proj-A'));
      const { result: r2 } = renderHook(() => useWizardState('proj-B'));

      act(() => {
        r1.current.setStep(3);
      });
      act(() => {
        r2.current.setStep(6);
      });

      expect(r1.current.state.highestStep).toBe(3);
      expect(r2.current.state.highestStep).toBe(6);
    });

    it('reads existing data from localStorage on mount', () => {
      _store['arm.onboarding.proj-preload'] = JSON.stringify({
        highestStep: 5,
        scratch: { projectName: 'Preloaded' },
      });

      const { result } = renderHook(() => useWizardState('proj-preload'));
      expect(result.current.state.highestStep).toBe(5);
      expect(result.current.state.scratch.projectName).toBe('Preloaded');
    });

    it('handles corrupted localStorage gracefully', () => {
      _store['arm.onboarding.proj-corrupt'] = 'not-valid-json{{{';

      const { result } = renderHook(() => useWizardState('proj-corrupt'));
      expect(result.current.state.highestStep).toBe(0);
      expect(result.current.state.scratch).toEqual({});
    });
  });
});
