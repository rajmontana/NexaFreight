import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  setToken,
  clearToken,
  getToken,
  hasToken,
  apiFetch,
  login,
  getShipmentFinancials,
  getShipmentPrediction,
  getDemandForecast,
  approveAlertOption,
  reportDisruption,
} from '@/lib/nexafreight/client';
import { NexaHttpError, NexaNetworkError } from '@/lib/nexafreight/errors';
import { mapPlanError, mapPlanType, mapPlanResponse } from '@/lib/alternatives';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('Auth, Token Storage Isolation & Role Gating Contract', () => {
  const originalFetch = global.fetch;
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;
  const originalCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;

  beforeEach(() => {
    clearToken();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearToken();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = originalDocument;
    }
    if (originalCustomEvent === undefined) {
      delete (globalThis as Record<string, unknown>).CustomEvent;
    } else {
      (globalThis as Record<string, unknown>).CustomEvent = originalCustomEvent;
    }
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('Token Storage Isolation (never cookies or localStorage for JWT)', () => {
    it('stores JWT in module memory + sessionStorage only, never localStorage or cookies', () => {
      const sessionStorage = createMemoryStorage();
      const localStorage = createMemoryStorage();
      const cookieSetter = vi.fn();
      const docMock = {};
      Object.defineProperty(docMock, 'cookie', {
        get: () => '',
        set: cookieSetter,
      });

      (globalThis as Record<string, unknown>).window = {
        sessionStorage,
        localStorage,
        dispatchEvent: vi.fn(),
      };
      (globalThis as Record<string, unknown>).document = docMock;

      setToken('jwt-secret-token-123');

      expect(getToken()).toBe('jwt-secret-token-123');
      expect(hasToken()).toBe(true);
      expect(sessionStorage.getItem('nexafreight_token')).toBe('jwt-secret-token-123');
      expect(localStorage.getItem('nexafreight_token')).toBeNull();
      expect(localStorage.length).toBe(0);
      expect(cookieSetter).not.toHaveBeenCalled();

      clearToken();
      expect(getToken()).toBeNull();
      expect(hasToken()).toBe(false);
      expect(sessionStorage.getItem('nexafreight_token')).toBeNull();
      expect(cookieSetter).not.toHaveBeenCalled();
    });

    it('falls back cleanly to module memory when sessionStorage throws (sandboxed iframe)', () => {
      const throwingStorage: Storage = {
        length: 0,
        clear: () => { throw new Error('SecurityError'); },
        getItem: () => { throw new Error('SecurityError'); },
        key: () => null,
        removeItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('SecurityError'); },
      };

      (globalThis as Record<string, unknown>).window = {
        sessionStorage: throwingStorage,
        localStorage: throwingStorage,
        dispatchEvent: vi.fn(),
      };

      expect(() => setToken('sandbox-jwt-456')).not.toThrow();
      expect(getToken()).toBe('sandbox-jwt-456');
      expect(() => clearToken()).not.toThrow();
      expect(getToken()).toBeNull();
    });
  });

  describe('Fresh Unauth vs 401 Session Expiry Event Contract', () => {
    it('rejects missing-token auth-required calls locally with 401 without dispatching unauthorized event', async () => {
      const dispatchEvent = vi.fn();
      (globalThis as Record<string, unknown>).window = {
        sessionStorage: createMemoryStorage(),
        dispatchEvent,
      };
      global.fetch = vi.fn();

      await expect(apiFetch('/api/shipments')).rejects.toMatchObject({
        name: 'NexaHttpError',
        status: 401,
        isUnauthorized: true,
      });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(dispatchEvent).not.toHaveBeenCalled();
    });

    it('clears token and dispatches nexafreight:unauthorized on HTTP 401 from backend', async () => {
      const dispatchedEvents: Array<{ type: string; detail?: unknown }> = [];
      class MockCustomEvent {
        type: string;
        detail?: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }

      const sessionStorage = createMemoryStorage();
      (globalThis as Record<string, unknown>).CustomEvent = MockCustomEvent;
      (globalThis as Record<string, unknown>).window = {
        sessionStorage,
        dispatchEvent: (ev: { type: string; detail?: unknown }) => {
          dispatchedEvents.push(ev);
          return true;
        },
      };

      setToken('expired-jwt-token');
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({ detail: 'Token expired' }),
      } as Response);

      await expect(apiFetch('/api/auth/me')).rejects.toBeInstanceOf(NexaHttpError);
      expect(getToken()).toBeNull();
      expect(sessionStorage.getItem('nexafreight_token')).toBeNull();
      expect(dispatchedEvents).toHaveLength(1);
      expect(dispatchedEvents[0].type).toBe('nexafreight:unauthorized');
      expect(dispatchedEvents[0].detail).toEqual({ detail: 'Token expired' });
    });

    it('verifies AuthProvider distinguishes initial unauth (/login) from active-session 401 (/login?reason=expired)', () => {
      const authStoreSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/store/useAuthStore.tsx'),
        'utf-8'
      );

      // Must track whether there was an active session prior to 401
      expect(authStoreSrc).toContain('hadActiveSessionRef');
      expect(authStoreSrc).toContain("window.addEventListener('nexafreight:unauthorized'");
      expect(authStoreSrc).toContain("hadSession ? '/login?reason=expired' : '/login'");
      expect(authStoreSrc).toContain("sessionStorage.getItem('nexafreight_token')");
      // JWT must never be stored in localStorage (only user profile JSON)
      expect(authStoreSrc).not.toMatch(/localStorage\.setItem\(['"]nexafreight_token['"]/);
    });

    it('login() calls POST /api/auth/login without prior token and persists returned access_token', async () => {
      const sessionStorage = createMemoryStorage();
      (globalThis as Record<string, unknown>).window = {
        sessionStorage,
        dispatchEvent: vi.fn(),
      };

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'fresh-op-jwt',
          token_type: 'bearer',
          expires_in: 3600,
          user: {
            email: 'operator@nexafreight.local',
            full_name: 'Operations Manager',
            role: 'OPERATOR',
            is_active: true,
          },
        }),
      } as Response);

      const res = await login('operator@nexafreight.local', 'password123');
      expect(res.access_token).toBe('fresh-op-jwt');
      expect(res.user.role).toBe('OPERATOR');
      expect(getToken()).toBe('fresh-op-jwt');
      expect(sessionStorage.getItem('nexafreight_token')).toBe('fresh-op-jwt');

      const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
      expect((init.headers as Record<string, string>)['Authorization']).toBeUndefined();
    });

    it('refuses to send Bearer tokens to loopback URLs when NODE_ENV === production', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      setToken('prod-leak-test');
      global.fetch = vi.fn();

      await expect(apiFetch('/api/shipments')).rejects.toBeInstanceOf(NexaNetworkError);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('VIEWER vs OPERATOR/ADMIN Role Gating & Graceful Degradation', () => {
    it('maps 401/403 route-plan errors to operator role message via mapPlanError', () => {
      expect(mapPlanError(403, 'Forbidden')).toContain('operator role');
      expect(mapPlanError(401, 'Unauthorized')).toContain('operator role');
      expect(mapPlanError(500, 'Internal error')).toBe('Internal error');
      expect(mapPlanType('')).toBeUndefined();
      expect(mapPlanType('RECOVERY')).toBe('RECOVERY');
      expect(mapPlanResponse({ routes: [] })).toEqual([]);
    });

    it('surfaces 403 NexaHttpError (isForbidden=true) on VIEWER restricted endpoints', async () => {
      setToken('viewer-jwt');
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: async () => ({ detail: 'Only ADMIN or OPERATOR roles can approve reroute options' }),
      } as Response);

      await expect(getShipmentFinancials('SHP-001')).rejects.toMatchObject({
        status: 403,
        isForbidden: true,
      });

      await expect(approveAlertOption('ALT-1', 'OPT-FAST')).rejects.toMatchObject({
        status: 403,
        isForbidden: true,
      });

      await expect(
        reportDisruption({ shipment_id: 'SHP-001', disruption_type: 'MANUAL' })
      ).rejects.toMatchObject({
        status: 403,
        isForbidden: true,
      });
    });

    it('returns null gracefully on 404/503 for getShipmentPrediction and 404 for getDemandForecast', async () => {
      setToken('viewer-jwt');

      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ detail: 'No prediction' }),
      } as Response);
      await expect(getShipmentPrediction('SHP-404')).resolves.toBeNull();

      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({ detail: 'Models not loaded' }),
      } as Response);
      await expect(getShipmentPrediction('SHP-503')).resolves.toBeNull();

      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ detail: { error_code: 'UNKNOWN_LANE' } }),
      } as Response);
      await expect(getDemandForecast('TECH', 'LATAM', 30)).resolves.toBeNull();
    });

    it('TacticalNavRail hides on /login and when unauthenticated', () => {
      const navSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/TacticalNavRail.tsx'),
        'utf-8'
      );
      expect(navSrc).toContain("if (pathname === '/login') return null;");
      expect(navSrc).toContain('if (!isHydrated || !isAuthenticated) return null;');
      expect(navSrc).toContain('setInterval(fetchCount, 30000)');
    });
  });
});
