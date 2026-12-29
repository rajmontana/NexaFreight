'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { setToken, clearToken } from '@/lib/nexafreight/client';
import type { User } from '@/lib/nexafreight/types';

export interface AuthState {
  token: string | null;
  user: User | null;
  isAuthenticated: boolean;
  isHydrated: boolean;
  sessionExpired: boolean;
  setAuth: (token: string, user: User) => void;
  clearAuth: () => void;
}

const _singleton = {
  token: null as string | null,
  user: null as User | null,
  setAuth(token: string, user: User) {
    this.token = token;
    this.user = user;
    setToken(token);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('nexafreight_user', JSON.stringify(user));
      } catch {}
    }
  },
  clearAuth() {
    this.token = null;
    this.user = null;
    clearToken();
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('nexafreight_user');
      } catch {}
    }
  },
};

export const authStore = _singleton;

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [token, setTokenState] = useState<string | null>(_singleton.token);
  const [user, setUserState] = useState<User | null>(_singleton.user);
  const [isHydrated, setIsHydrated] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const hadActiveSessionRef = useRef(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        if (typeof window !== 'undefined') {
          const storedToken = sessionStorage.getItem('nexafreight_token');
          if (storedToken) {
            _singleton.token = storedToken;
            setToken(storedToken);
            setTokenState(storedToken);
            hadActiveSessionRef.current = true;
          }
          const storedUser = localStorage.getItem('nexafreight_user');
          if (storedUser) {
            try {
              const parsed = JSON.parse(storedUser);
              _singleton.user = parsed;
              setUserState(parsed);
            } catch {}
          }
        }
      } catch {}
      setIsHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Listen for 401 / unauthorized events from active sessions (SPEC §3.2)
  useEffect(() => {
    const handleUnauthorized = () => {
      const hadSession = hadActiveSessionRef.current || _singleton.token !== null;
      hadActiveSessionRef.current = false;
      setTokenState(null);
      setUserState(null);
      _singleton.clearAuth();
      setSessionExpired(hadSession);
      if (pathname !== '/login') {
        router.replace(hadSession ? '/login?reason=expired' : '/login');
      }
    };
    window.addEventListener('nexafreight:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('nexafreight:unauthorized', handleUnauthorized);
  }, [pathname, router]);

  const setAuth = useCallback((newToken: string, newUser: User) => {
    hadActiveSessionRef.current = true;
    setSessionExpired(false);
    setTokenState(newToken);
    setUserState(newUser);
    _singleton.setAuth(newToken, newUser);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('nexafreight:auth_success', {
          detail: { token: newToken, user: newUser },
        })
      );
    }
  }, []);

  const clearAuth = useCallback(() => {
    hadActiveSessionRef.current = false;
    setSessionExpired(false);
    setTokenState(null);
    setUserState(null);
    _singleton.clearAuth();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nexafreight:auth_cleared'));
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        isAuthenticated: token !== null,
        isHydrated,
        sessionExpired,
        setAuth,
        clearAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthStore(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error(
      'useAuthStore must be called inside <AuthProvider>. ' +
        'Wrap your layout or page with <AuthProvider>.'
    );
  }
  return ctx;
}
