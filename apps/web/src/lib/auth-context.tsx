import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as authClient from './auth-client';
import type { ConciergeProjectState, Founder } from './auth-client';

export type { ConciergeProjectState, Founder };

export type AuthStatus = 'loading' | 'guest' | 'authed';

interface AuthContextValue {
  founder: Founder | null;
  isAdmin: boolean;
  status: AuthStatus;
  /**
   * Per-project concierge state hydrated from /api/auth/me. Used by
   * ConciergeBanner + in-chat greeting to choose the right copy and
   * CTA per project. Always a (possibly empty) array — consumers can
   * key by `projectId` to look up the active project.
   */
  concierge: ConciergeProjectState[];
  login: (params: { email: string; password: string }) => Promise<void>;
  register: (params: { email: string; password: string; name?: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /**
   * Flip the founder's `chatFirstUiMode` preference. Optimistically
   * updates local state, persists to the backend, and reverts the
   * local state on failure. Returns the persisted boolean so callers
   * can confirm.
   */
  setChatFirstUiMode: (value: boolean) => Promise<boolean>;
  error: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [founder, setFounder] = useState<Founder | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [concierge, setConcierge] = useState<ConciergeProjectState[]>([]);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const me = await authClient.me();
      if (me) {
        setFounder(me.founder);
        setIsAdmin(me.isAdmin);
        setConcierge(me.concierge ?? []);
        setStatus('authed');
      } else {
        setFounder(null);
        setIsAdmin(false);
        setConcierge([]);
        setStatus('guest');
      }
    } catch (err) {
      setFounder(null);
      setIsAdmin(false);
      setConcierge([]);
      setStatus('guest');
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (params: { email: string; password: string }) => {
      setError(null);
      try {
        await authClient.login(params);
        await refresh();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        throw err;
      }
    },
    [refresh],
  );

  const register = useCallback(
    async (params: { email: string; password: string; name?: string }) => {
      setError(null);
      try {
        await authClient.register(params);
        await refresh();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        throw err;
      }
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    setError(null);
    authClient.logout();
    // Strip per-founder state from localStorage so the next sign-in on
    // this browser doesn't leak the previous founder's project data
    // into the onboarding flow (founder bug 2026-05-26: signing in
    // with a fresh email pre-filled the form with the previous
    // session's project values because `arm.activeProjectId` and the
    // matching `arm.onboarding.{projectId}` scratch survived logout).
    // Keep purely-cosmetic keys (theme, prompts) by enumerating only
    // the founder-scoped prefixes.
    try {
      const keysToDrop: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k) continue;
        if (
          k === 'arm.activeProjectId' ||
          k === 'arm.token' ||
          k.startsWith('arm.onboarding.') ||
          k.startsWith('arm.concierge.') ||
          k.startsWith('arm.firstMoment.') ||
          k.startsWith('arm.insights.')
        ) {
          keysToDrop.push(k);
        }
      }
      for (const k of keysToDrop) {
        localStorage.removeItem(k);
      }
    } catch {
      // Storage unavailable (private-mode, quota) — sign-out still
      // completes; the founder can clear cookies if they hit residual
      // weirdness.
    }
    setFounder(null);
    setIsAdmin(false);
    setConcierge([]);
    setStatus('guest');
  }, []);

  const setChatFirstUiMode = useCallback(
    async (value: boolean): Promise<boolean> => {
      // Optimistic update — flip local state immediately so the UI
      // responds without waiting for the network round-trip.
      const previous = founder;
      if (previous) {
        setFounder({ ...previous, chatFirstUiMode: value });
      }
      try {
        const updated = await authClient.setChatFirstUiMode(value);
        setFounder(updated);
        return updated.chatFirstUiMode;
      } catch (err) {
        // Revert on failure so the toggle stays consistent with the
        // server. Surface the error via context state.
        if (previous) setFounder(previous);
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    [founder],
  );

  return (
    <AuthContext.Provider
      value={{
        founder,
        isAdmin,
        concierge,
        status,
        login,
        register,
        logout,
        refresh,
        setChatFirstUiMode,
        error,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
