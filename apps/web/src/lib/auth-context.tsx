import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as authClient from './auth-client';
import type { Founder } from './auth-client';

export type { Founder };

export type AuthStatus = 'loading' | 'guest' | 'authed';

interface AuthContextValue {
  founder: Founder | null;
  status: AuthStatus;
  login: (params: { email: string; password: string }) => Promise<void>;
  register: (params: { email: string; password: string; name?: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  error: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [founder, setFounder] = useState<Founder | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const f = await authClient.me();
      if (f) {
        setFounder(f);
        setStatus('authed');
      } else {
        setFounder(null);
        setStatus('guest');
      }
    } catch (err) {
      setFounder(null);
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
    setFounder(null);
    setStatus('guest');
  }, []);

  return (
    <AuthContext.Provider value={{ founder, status, login, register, logout, refresh, error }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
