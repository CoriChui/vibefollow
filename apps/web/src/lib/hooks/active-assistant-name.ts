/**
 * useActiveAssistantName — surfaces the active project's `assistantName`
 * so chat-dock and other persona-aware components can render "Tell {Name}
 * what to do" instead of a generic placeholder.
 *
 * Reads from the TanStack Query cache populated by dashboard-layout (which
 * already calls `getProjects()` on mount and writes the active id to
 * localStorage). Falls back to "Reese" when nothing is loaded yet — same
 * server-side default. Returns just a string so consumers don't need to
 * think about loading/error states for what is effectively a label.
 */

import { useEffect, useState } from 'react';
import { getProjects } from '@/lib/auth-client';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const ASSISTANT_NAME_CACHE_KEY = 'arm.assistantName';
const DEFAULT_NAME = 'Reese';

export function useActiveAssistantName(): string {
  // Seed from localStorage so the first render lands with the cached name
  // (avoids the "Reese → Morgan" flicker founders see after rename).
  // Defensive against test envs that stub a partial localStorage object —
  // we don't assume getItem/setItem are functions until we've checked.
  const [name, setName] = useState<string>(() => safeGetCachedName() ?? DEFAULT_NAME);

  useEffect(() => {
    let cancelled = false;
    const projectId = safeGetItem(ACTIVE_PROJECT_KEY);
    if (!projectId) return;
    getProjects()
      .then((rows) => {
        if (cancelled) return;
        const match = rows.find((p) => p.id === projectId);
        const next = match?.assistantName ?? DEFAULT_NAME;
        setName(next);
        safeSetItem(ASSISTANT_NAME_CACHE_KEY, next);
      })
      .catch(() => {
        // Silent — fall back to the cached / default value, which the UI
        // already reflects.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return name;
}

function safeGetCachedName(): string | null {
  return safeGetItem(ASSISTANT_NAME_CACHE_KEY);
}

function safeGetItem(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    if (typeof localStorage.getItem !== 'function') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (typeof localStorage.setItem !== 'function') return;
    localStorage.setItem(key, value);
  } catch {
    /* ignore — best-effort cache */
  }
}
