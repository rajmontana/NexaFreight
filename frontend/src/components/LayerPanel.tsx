'use client';

import React, { memo, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Ship,
  Anchor,
  AlertTriangle,
  CloudLightning,
  Plane,
  Sun,
  Activity,
  X,
  Filter,
  Tag,
  Compass,
} from 'lucide-react';
import {
  DEFAULT_ACTIVE_LAYERS,
  type LayerToggleKey,
} from '@/types/panels';
import { DRAWER_EASE, SPRING_SNAPPY } from '@/components/ui/animate';
import { useReducedMotionPref } from '@/hooks/useReducedMotionPref';

export interface LayerPanelProps {
  data?: Record<string, unknown[]>;
  counts?: Partial<Record<LayerToggleKey, number>>;
  activeLayers: Record<string, boolean>;
  setActiveLayers: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  isMobile?: boolean;
  onClose?: () => void;
}

interface LayerItem {
  key: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  count?: number;
  defaultOn?: boolean;
}

interface LayerCategory {
  title: string;
  items: LayerItem[];
}

function ToggleSwitch({ active, reduced }: { active: boolean; reduced: boolean }) {
  return (
    <span
      role="presentation"
      className="relative flex-shrink-0 block cursor-pointer"
      style={{ width: 32, height: 18 }}
    >
      <div
        className="absolute inset-0 rounded-full transition-colors duration-200 border"
        style={{
          backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
          borderColor: active ? 'var(--accent-primary)' : 'var(--border-strong)',
        }}
      />
      <motion.div
        className="absolute top-[2px] rounded-full"
        style={{
          width: 12,
          height: 12,
          backgroundColor: active ? '#FFFFFF' : 'var(--ink-muted)',
        }}
        animate={{ left: active ? 16 : 2 }}
        transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
      />
    </span>
  );
}

function LayerPanel({
  data,
  counts,
  activeLayers,
  setActiveLayers,
  isMobile = false,
  onClose,
}: LayerPanelProps) {
  const reduced = useReducedMotionPref();

  // Topmost Escape handling (below shortcuts, search, reroute, copilot, alerts)
  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        e.defaultPrevented ||
        document.querySelector('[data-escape-layer="shortcuts"]') ||
        document.querySelector('[data-escape-layer="search"]') ||
        document.querySelector('[data-escape-layer="reroute"]') ||
        document.querySelector('[data-escape-layer="copilot"]') ||
        document.querySelector('[data-escape-layer="alerts"]')
      ) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [onClose]);

  const toggle = (key: string, defaultOn = false) => {
    setActiveLayers((prev) => {
      const current = prev[key] === undefined ? defaultOn : Boolean(prev[key]);
      return { ...prev, [key]: !current };
    });
  };

  const getEntityCount = (key: LayerToggleKey): number | undefined => {
    if (counts && counts[key] !== undefined) return counts[key];
    switch (key) {
      case 'maritime':
        return data?.maritime_ships?.length;
      case 'routes':
        return data?.routes?.length;
      case 'ports':
        return data?.maritime_ports?.length;
      case 'active_ports_only':
        return counts?.active_ports_only;
      case 'disruptions':
        return data?.disruptions?.length;
      case 'weather':
        return data?.weather_events?.length ?? 0;
      case 'flights':
        return data?.commercial_flights?.length;
      default:
        return undefined;
    }
  };

  const categories: LayerCategory[] = [
    {
      title: 'FLEET & MARITIME',
      items: [
        {
          key: 'maritime',
          label: 'Active Vessels & AIS',
          description: 'Live cargo container ships & tankers',
          icon: Ship,
          count: getEntityCount('maritime'),
        },
        {
          key: 'routes',
          label: 'Multimodal Corridors',
          description: 'Active ocean, rail & highway corridors',
          icon: Activity,
          count: getEntityCount('routes'),
        },
        {
          key: 'ports',
          label: 'Global Ports & Depots',
          description: 'UN/LOCODE container hubs & inland terminals',
          icon: Anchor,
          count: getEntityCount('ports'),
        },
        {
          key: 'active_ports_only',
          label: 'In-Transit Ports Only',
          description: 'Filter to corridor endpoints & congested hubs',
          icon: Filter,
          count: getEntityCount('active_ports_only'),
        },
      ],
    },
    {
      title: 'DISRUPTIONS & RISK TELEMETRY',
      items: [
        {
          key: 'disruptions',
          label: 'Disruption Sonar Rings',
          description: 'Active route & chokepoint alerts',
          icon: AlertTriangle,
          count: getEntityCount('disruptions'),
        },
        {
          key: 'weather',
          label: 'Marine Weather & Cyclones',
          description: 'Standby meteorological telemetry feed',
          icon: CloudLightning,
          count: getEntityCount('weather'),
        },
      ],
    },
    {
      title: 'AUXILIARY & MULTIMODAL',
      items: [
        {
          key: 'flights',
          label: 'Air Freight Corridors',
          description: 'Cargo aircraft arcs & airport gateways',
          icon: Plane,
          count: getEntityCount('flights'),
        },
        {
          key: 'day_night',
          label: 'Solar Terminator',
          description: 'Real-time daylight & night hemisphere boundary',
          icon: Sun,
        },
        {
          key: 'chokepoints',
          label: 'Maritime Chokepoints',
          description: 'Suez, Hormuz, Malacca, Panama & strategic straits',
          icon: Compass,
          defaultOn: true,
        },
        {
          key: 'labels',
          label: 'Map & Hub Labels',
          description: 'City, country, port LOCODE & chokepoint labels',
          icon: Tag,
          defaultOn: true,
        },
      ],
    },
  ];

  return (
    <motion.div
      data-escape-layer="layers"
      role="dialog"
      aria-label="Map Telemetry Layers"
      initial={reduced ? { opacity: 1 } : { opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
      transition={reduced ? { duration: 0 } : DRAWER_EASE}
      className={`w-80 max-w-[calc(100vw-32px)] flex flex-col pointer-events-auto select-none rounded-[4px] border ${
        isMobile ? 'p-3' : 'p-3.5'
      }`}
      style={{
        backgroundColor: 'var(--surface-solid)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-editorial)',
        color: 'var(--ink-loud)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between pb-2.5 mb-2.5 border-b"
        style={{ borderColor: 'var(--border)' }}
      >
        <div>
          <span
            className="text-[12.5px] font-semibold font-display"
            style={{ color: 'var(--ink-loud)' }}
          >
            Map telemetry layers
          </span>
          <p className="text-[11px] font-ui m-0" style={{ color: 'var(--ink-muted)' }}>
            Control Tower overlay feeds
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded-[4px] transition-colors cursor-pointer hover:bg-[var(--bg-subtle)]"
            style={{ color: 'var(--ink-muted)' }}
            aria-label="Close layers"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Layer Groups */}
      <div className="flex flex-col gap-2.5 max-h-[72vh] overflow-y-auto pr-0.5">
        {categories.map((category) => (
          <div key={category.title} className="flex flex-col gap-1.5">
            <span
              className="text-[10.5px] font-ui font-semibold"
              style={{ color: 'var(--ink-muted)' }}
            >
              {category.title.charAt(0) + category.title.slice(1).toLowerCase()}
            </span>

            <div className="flex flex-col gap-1">
              {category.items.map((item) => {
                const isActive =
                  activeLayers[item.key] === undefined
                    ? Boolean(item.defaultOn)
                    : Boolean(activeLayers[item.key]);
                const Icon = item.icon;

                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    onClick={() => toggle(item.key, item.defaultOn)}
                    className="w-full flex items-center justify-between px-2 py-1.5 rounded-[4px] border text-left transition-colors cursor-pointer"
                    style={{
                      backgroundColor: isActive
                        ? 'color-mix(in srgb, var(--accent-primary) 7%, var(--surface-solid))'
                        : 'transparent',
                      borderColor: isActive ? 'var(--accent-primary)' : 'var(--border)',
                    }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 pr-2">
                      <Icon
                        className="w-4 h-4 flex-shrink-0 transition-colors"
                        style={{
                          color: isActive ? 'var(--accent-primary)' : 'var(--ink-muted)',
                        }}
                      />
                      <div className="flex flex-col min-w-0">
                        <span
                          className="text-[11.5px] font-ui font-semibold tracking-tight truncate"
                          style={{
                            color: isActive ? 'var(--ink-loud)' : 'var(--ink-muted)',
                          }}
                        >
                          {item.label}
                        </span>
                        <span
                          className="text-[10.5px] font-ui truncate"
                          style={{ color: 'var(--ink-muted)' }}
                        >
                          {item.description}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {item.count !== undefined && (
                        <span
                          className="text-[9.5px] font-mono tabular-nums px-1.5 py-0.5 rounded-[3px] border"
                          style={{
                            backgroundColor: isActive
                              ? 'color-mix(in srgb, var(--accent-primary) 12%, transparent)'
                              : 'var(--bg-subtle)',
                            borderColor: isActive ? 'var(--accent-primary)' : 'var(--border)',
                            color: isActive ? 'var(--accent-primary)' : 'var(--ink-muted)',
                          }}
                        >
                          {item.count}
                        </span>
                      )}
                      <ToggleSwitch active={isActive} reduced={reduced} />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Footer shortcut helper */}
      <div
        className="mt-3 pt-2.5 border-t flex items-center justify-between text-[11px] font-ui"
        style={{
          borderColor: 'var(--border)',
          color: 'var(--ink-muted)',
        }}
      >
        <span>
          Press{' '}
          <kbd
            className="px-1 py-0.5 rounded-[3px] border font-mono text-[10px]"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--ink-loud)',
            }}
          >
            L
          </kbd>{' '}
          to toggle
        </span>
        <button
          type="button"
          onClick={() => setActiveLayers({ ...DEFAULT_ACTIVE_LAYERS })}
          className="text-[11px] font-medium underline cursor-pointer hover:opacity-80"
          style={{ color: 'var(--accent-primary)' }}
        >
          Reset default
        </button>
      </div>
    </motion.div>
  );
}

export default memo(LayerPanel);
