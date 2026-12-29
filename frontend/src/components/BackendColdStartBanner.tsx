'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { CheckCircle, RefreshCw, X } from 'lucide-react';

export function resolveHealthUrl(
  hostname: string = typeof window !== 'undefined' ? (window.location?.hostname || '') : '',
  protocol: string = typeof window !== 'undefined' ? (window.location?.protocol || 'http:') : 'http:',
  envOrigin?: string
): string {
  const isCloud = hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '';

  const rawOrigin =
    envOrigin !== undefined
      ? envOrigin
      : (process.env.NEXT_PUBLIC_BACKEND_ORIGIN || process.env.NEXT_PUBLIC_NEXA_API_URL || '');
  const backendOrigin = rawOrigin.replace(/^["']|["']$/g, '').trim().replace(/\/$/, '');
  const isInvalid =
    !backendOrigin || backendOrigin.includes('your-backend') || backendOrigin.includes('example.com');
  const isLocalhostOrigin =
    backendOrigin.includes('localhost') || backendOrigin.includes('127.0.0.1');

  if (isCloud) {
    if (isLocalhostOrigin || isInvalid) {
      return hostname.includes('vercel.app')
        ? 'https://nexafreight-backend.onrender.com/healthz'
        : '/api/nexa/healthz';
    }
    if (protocol === 'https:' && backendOrigin.startsWith('http://')) {
      return '/api/nexa/healthz';
    }
    return `${backendOrigin}/healthz`;
  }

  if (backendOrigin && !isInvalid) {
    return `${backendOrigin}/healthz`;
  }
  return '/api/nexa/healthz';
}

export default function BackendColdStartBanner() {
  const [status, setStatus] = useState<'idle' | 'waking' | 'connected' | 'dismissed'>('idle');
  const [elapsed, setElapsed] = useState(0);

  const isDismissedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const coldStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleDismiss = useCallback(() => {
    isDismissedRef.current = true;
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (coldStartTimerRef.current) {
      clearTimeout(coldStartTimerRef.current);
      coldStartTimerRef.current = null;
    }
    setStatus('dismissed');
  }, []);

  useEffect(() => {
    let cancelled = false;
    const startTime = Date.now();

    coldStartTimerRef.current = setTimeout(() => {
      if (!cancelled && !isDismissedRef.current) {
        setStatus((prev) => (prev === 'connected' ? prev : 'waking'));
      }
    }, 3500);

    timerRef.current = setInterval(() => {
      if (isDismissedRef.current) return;
      setElapsed(Math.round((Date.now() - startTime) / 1000));
    }, 1000);

    const checkBackend = async () => {
      if (cancelled || isDismissedRef.current) return;

      try {
        const healthUrl = resolveHealthUrl();
        const res = await fetch(healthUrl, {
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });

        if (cancelled || isDismissedRef.current) return;

        if (res.ok) {
          if (coldStartTimerRef.current) {
            clearTimeout(coldStartTimerRef.current);
            coldStartTimerRef.current = null;
          }
          if (pollIntervalRef.current) {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
          }
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }

          setStatus((prev) => {
            if (prev === 'waking') {
              setTimeout(() => {
                if (!cancelled) setStatus('dismissed');
              }, 2500);
              return 'connected';
            }
            return 'idle';
          });
        } else if (res.status === 502 || res.status === 503 || res.status === 504) {
          if (!cancelled && !isDismissedRef.current) {
            setStatus('waking');
          }
        }
      } catch {
        if (!cancelled && !isDismissedRef.current && Date.now() - startTime >= 3500) {
          setStatus('waking');
        }
      }
    };

    checkBackend();
    pollIntervalRef.current = setInterval(checkBackend, 4000);

    return () => {
      cancelled = true;
      if (coldStartTimerRef.current) clearTimeout(coldStartTimerRef.current);
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  if (status === 'idle' || status === 'dismissed') {
    return null;
  }

  return (
    <aside
      aria-label="Backend Service Status"
      className="fixed bottom-[116px] sm:bottom-16 right-4 z-[1072] max-w-md p-3.5 rounded-[4px] border transition-colors duration-200 font-mono text-[12px]"
      style={{
        backgroundColor:
          status === 'connected' ? 'var(--status-jade)' : 'var(--surface-solid)',
        borderColor:
          status === 'connected' ? 'var(--status-jade)' : 'var(--accent-primary)',
        color: status === 'connected' ? '#FFFFFF' : 'var(--ink-loud)',
        boxShadow: 'var(--shadow-editorial)',
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {status === 'connected' ? (
            <CheckCircle className="w-4 h-4 text-white shrink-0" />
          ) : (
            <RefreshCw className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent-primary)' }} />
          )}
          <div>
            <div className="font-bold tracking-wide text-[11px] uppercase flex items-center gap-1.5">
              <span>{status === 'connected' ? 'CONTROL TOWER CONNECTED' : 'BACKEND WAKING UP'}</span>
              {status === 'waking' && (
                <span className="text-[10px]" style={{ color: 'var(--accent-primary)' }}>
                  ({elapsed}s)
                </span>
              )}
            </div>
            <p
              className="text-[11px] mt-0.5 leading-snug font-ui"
              style={{ color: status === 'connected' ? 'rgba(255,255,255,0.9)' : 'var(--ink-muted)' }}
            >
              {status === 'connected'
                ? 'Backend operational. Real-time telemetry, routes & ML services active.'
                : 'Backend instance is warming up from standby. Restoring live connection...'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-0.5 rounded transition-colors cursor-pointer"
          style={{ color: status === 'connected' ? 'rgba(255,255,255,0.85)' : 'var(--ink-muted)' }}
          title="Dismiss status banner"
          aria-label="Dismiss status banner"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
