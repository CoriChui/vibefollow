/**
 * useActiveAssistantName — fetches the active project's assistantName
 * via getProjects + caches into localStorage so the chat dock placeholder
 * lands without a flicker on subsequent mounts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('@/lib/auth-client', async (orig) => {
  const actual = await orig<typeof import('@/lib/auth-client')>();
  return {
    ...actual,
    getProjects: vi.fn(),
  };
});

const { getProjects } = await import('@/lib/auth-client');
const { useActiveAssistantName } = await import('./active-assistant-name');

const ACTIVE_KEY = 'arm.activeProjectId';
const CACHE_KEY = 'arm.assistantName';

// Some other test in this pool stubs globalThis.localStorage with a partial
// object (no `clear()`), so we install a complete in-memory shim here per
// file. Mirrors the pattern in apps/web/src/routes/projects/settings.test.tsx.
const _store: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string): string | null => _store[key] ?? null,
    setItem: (key: string, value: string): void => {
      _store[key] = value;
    },
    removeItem: (key: string): void => {
      delete _store[key];
    },
    clear: (): void => {
      for (const k of Object.keys(_store)) delete _store[k];
    },
  },
  writable: true,
  configurable: true,
});

describe('useActiveAssistantName', () => {
  beforeEach(() => {
    for (const k of Object.keys(_store)) delete _store[k];
    vi.clearAllMocks();
  });

  afterEach(() => {
    for (const k of Object.keys(_store)) delete _store[k];
  });

  it('returns "Reese" default when nothing is cached and no project is active', () => {
    vi.mocked(getProjects).mockResolvedValue([]);
    const { result } = renderHook(() => useActiveAssistantName());
    expect(result.current).toBe('Reese');
  });

  it('returns the localStorage-cached name immediately, then resolves from getProjects', async () => {
    localStorage.setItem(ACTIVE_KEY, 'p1');
    localStorage.setItem(CACHE_KEY, 'Cached');
    vi.mocked(getProjects).mockResolvedValue([
      {
        id: 'p1',
        name: 'Acme',
        timezone: 'UTC',
        status: 'active',
        founderId: 'f1',
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
        homepageUrl: null,
        assistantName: 'Morgan',
      },
    ]);
    const { result } = renderHook(() => useActiveAssistantName());
    expect(result.current).toBe('Cached');
    await waitFor(() => {
      expect(result.current).toBe('Morgan');
    });
    expect(localStorage.getItem(CACHE_KEY)).toBe('Morgan');
  });

  it('does not fetch when there is no active project id', async () => {
    vi.mocked(getProjects).mockResolvedValue([]);
    renderHook(() => useActiveAssistantName());
    // getProjects should not be called because ACTIVE_KEY is empty.
    expect(getProjects).not.toHaveBeenCalled();
  });

  it('falls back to "Reese" when getProjects fails', async () => {
    localStorage.setItem(ACTIVE_KEY, 'p1');
    vi.mocked(getProjects).mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useActiveAssistantName());
    expect(result.current).toBe('Reese');
    // Confirm no exception bubbles up.
    await waitFor(() => {
      expect(getProjects).toHaveBeenCalled();
    });
    expect(result.current).toBe('Reese');
  });

  it('falls back to "Reese" when getProjects returns no matching project', async () => {
    localStorage.setItem(ACTIVE_KEY, 'p1');
    vi.mocked(getProjects).mockResolvedValue([
      {
        id: 'other',
        name: 'Other',
        timezone: 'UTC',
        status: 'active',
        founderId: 'f1',
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
      },
    ]);
    const { result } = renderHook(() => useActiveAssistantName());
    await waitFor(() => {
      expect(getProjects).toHaveBeenCalled();
    });
    expect(result.current).toBe('Reese');
  });
});
