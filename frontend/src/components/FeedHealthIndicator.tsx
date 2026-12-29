'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { getFeedHealth, type FeedHealthResponse } from '@/lib/nexafreight';
import { Activity, ShieldCheck, AlertCircle } from 'lucide-react';

export interface FeedAdapterStatus {
  key: string;
  name: string;
  shortName: string;
  isHealthy: boolean;
  messagesReceived: number;
  lastSuccessAt: string | null;
  provenance: string;
}

export interface FeedHealthIndicatorProps {
  className?: string;
  intervalMs?: number;
}

export default function FeedHealthIndicator({
  className = '',
  intervalMs = 30000,
}: FeedHealthIndicatorProps) {
  const [adapters, setAdapters] = useState<FeedAdapterStatus[]>([]);
  const [isBackendHealthy, setIsBackendHealthy] = useState<boolean>(true);
  const [lastCheck, setLastCheck] = useState<Date | null>(null);
  const [showTooltip, setShowTooltip] = useState<boolean>(false);

  const checkHealth = useCallback(async () => {
    try {
      const res: FeedHealthResponse = await getFeedHealth();
      const rawList = res?.adapters || [];
      setIsBackendHealthy(true);
      setLastCheck(new Date());

      const aisAdapter = rawList.find((a) =>
        a.adapter_name.toLowerCase().includes('ais')
      );
      const interpolatorAdapter = rawList.find((a) =>
        a.adapter_name.toLowerCase().includes('interpolat') ||
        a.adapter_name.toLowerCase().includes('sim') ||
        a.adapter_name.toLowerCase().includes('truck')
      );
      const flightAdapter = rawList.find((a) =>
        a.adapter_name.toLowerCase().includes('flight')
      );

      const list: FeedAdapterStatus[] = [
        {
          key: 'ais',
          name: 'AIS Vessel Tracking',
          shortName: 'AIS',
          isHealthy: aisAdapter ? Boolean(aisAdapter.is_healthy) : false,
          messagesReceived: aisAdapter?.messages_received ?? 0,
          lastSuccessAt: aisAdapter?.last_success_at ?? null,
          provenance: aisAdapter?.provenance ? String(aisAdapter.provenance) : 'REPLAYED',
        },
        {
          key: 'truck_sim',
          name: 'Road Truck Sim',
          shortName: 'TRUCK',
          isHealthy: interpolatorAdapter ? Boolean(interpolatorAdapter.is_healthy) : false,
          messagesReceived: interpolatorAdapter?.messages_received ?? 0,
          lastSuccessAt: interpolatorAdapter?.last_success_at ?? null,
          provenance: interpolatorAdapter?.provenance ? String(interpolatorAdapter.provenance) : 'SIMULATED',
        },
        {
          key: 'flight_replay',
          name: 'Flight Cargo Replay',
          shortName: 'AIR',
          isHealthy: flightAdapter
            ? Boolean(flightAdapter.is_healthy)
            : interpolatorAdapter
            ? Boolean(interpolatorAdapter.is_healthy)
            : false,
          messagesReceived: flightAdapter?.messages_received ?? interpolatorAdapter?.messages_received ?? 0,
          lastSuccessAt: flightAdapter?.last_success_at ?? interpolatorAdapter?.last_success_at ?? null,
          provenance: flightAdapter?.provenance
            ? String(flightAdapter.provenance)
            : interpolatorAdapter?.provenance
            ? String(interpolatorAdapter.provenance)
            : 'SIMULATED',
        },
      ];

      setAdapters(list);
    } catch {
      setIsBackendHealthy(false);
      setAdapters((prev) =>
        prev.length > 0
          ? prev.map((a) => ({ ...a, isHealthy: false }))
          : [
              { key: 'ais', name: 'AIS Vessel Tracking', shortName: 'AIS', isHealthy: false, messagesReceived: 0, lastSuccessAt: null, provenance: 'REPLAYED' },
              { key: 'truck_sim', name: 'Road Truck Sim', shortName: 'TRUCK', isHealthy: false, messagesReceived: 0, lastSuccessAt: null, provenance: 'SIMULATED' },
              { key: 'flight_replay', name: 'Flight Cargo Replay', shortName: 'AIR', isHealthy: false, messagesReceived: 0, lastSuccessAt: null, provenance: 'SIMULATED' },
            ]
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void checkHealth();
      }
    });
    const interval = setInterval(checkHealth, intervalMs);

    const handleAuthRefresh = () => {
      checkHealth();
    };
    window.addEventListener('nexafreight:auth_success', handleAuthRefresh);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('nexafreight:auth_success', handleAuthRefresh);
    };
  }, [checkHealth, intervalMs]);

  const allHealthy = isBackendHealthy && adapters.every((a) => a.isHealthy);

  return (
    <div
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      <div
        className="pointer-events-auto flex items-center gap-2 text-[11px] font-ui transition-colors cursor-pointer select-none"
        style={{
          color: 'var(--ink-loud)',
        }}
      >
        <div className="flex items-center gap-1 font-medium" style={{ color: 'var(--ink-muted)' }}>
          <Activity className="w-3 h-3" style={{ color: allHealthy ? 'var(--accent-primary)' : 'var(--status-crimson)' }} />
          <span className="hidden sm:inline">Feeds</span>
        </div>

        <div className="flex items-center gap-2">
          {adapters.map((adapter) => {
            const dotBg = adapter.isHealthy ? 'var(--status-jade)' : 'var(--status-crimson)';

            return (
              <div
                key={adapter.key}
                className="flex items-center gap-1"
                title={`${adapter.name}: ${adapter.isHealthy ? 'Healthy' : 'Offline'}`}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: dotBg,
                  }}
                />
                <span
                  className="text-[10.5px] font-medium"
                  style={{ color: adapter.isHealthy ? 'var(--ink-body)' : 'var(--status-crimson)' }}
                >
                  {adapter.shortName}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {showTooltip && (
        <div
          className="absolute top-full mt-2 right-0 z-[1100] w-64 p-3 pointer-events-none rounded-[4px] border"
          style={{
            backgroundColor: 'var(--surface-solid)',
            borderColor: 'var(--border)',
            color: 'var(--ink-loud)',
            boxShadow: 'var(--shadow-editorial)',
          }}
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border)]">
            <div className="flex items-center gap-1.5">
              {allHealthy ? (
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-jade)]" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-[var(--status-crimson)]" />
              )}
              <span className="text-[11px] font-display font-semibold text-[var(--ink-loud)]">
                Telemetry feed health
              </span>
            </div>
            <span
              className="text-[9.5px] font-ui font-semibold px-1.5 py-0.5 rounded-full border"
              style={{
                borderColor: allHealthy ? 'var(--status-jade)' : 'var(--status-crimson)',
                color: allHealthy ? 'var(--status-jade)' : 'var(--status-crimson)',
              }}
            >
              {allHealthy ? 'Healthy' : 'Degraded'}
            </span>
          </div>

          <div className="space-y-1.5">
            {adapters.map((adapter) => (
              <div
                key={adapter.key}
                className="flex items-start justify-between text-[10.5px] font-ui p-1.5 rounded-[5px] border border-[var(--border)] bg-[var(--bg-subtle)]"
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span
                      style={{
                        display: 'inline-block',
                        width: '5px',
                        height: '5px',
                        borderRadius: '50%',
                        backgroundColor: adapter.isHealthy ? 'var(--status-jade)' : 'var(--status-crimson)',
                      }}
                    />
                    <span className="font-semibold text-[var(--ink-loud)]">{adapter.name}</span>
                  </div>
                  <div className="text-[9.5px] mt-0.5 pl-3 text-[var(--ink-muted)]">
                    {adapter.messagesReceived.toLocaleString()} msgs · {adapter.provenance.charAt(0) + adapter.provenance.slice(1).toLowerCase()}
                  </div>
                </div>
                <span
                  className="font-semibold text-[10px]"
                  style={{ color: adapter.isHealthy ? 'var(--status-jade)' : 'var(--status-crimson)' }}
                >
                  {adapter.isHealthy ? 'Online' : 'Offline'}
                </span>
              </div>
            ))}
          </div>

          {lastCheck && (
            <div className="mt-2 pt-1.5 text-[9.5px] font-ui text-right border-t border-[var(--border)] text-[var(--ink-muted)]">
              Updated {lastCheck.toLocaleTimeString()} (every 30s)
            </div>
          )}
        </div>
      )}
    </div>
  );
}
