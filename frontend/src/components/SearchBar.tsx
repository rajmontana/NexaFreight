'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  X,
  MapPin,
  Navigation,
  Building2,
  Globe2,
  Landmark,
  Anchor,
  Package,
} from 'lucide-react';
import { AnimatedDialog } from '@/components/ui/animate';
import { getPorts, getShipments, type PortFeature } from '@/lib/nexafreight';

export interface SearchResult {
  id: string;
  label: string;
  secondary?: string;
  lat: number;
  lng: number;
  type: string;
  category: string;
  zoomLevel: number;
  shipmentId?: string;
}

export interface SearchBarProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onLocate: (lat: number, lng: number, zoom?: number) => void;
  onSelectShipment?: (shipmentId: string) => void;
}

function getZoomForType(type: string, category: string, boundingbox?: string[]): number {
  if (boundingbox && boundingbox.length === 4) {
    const latDiff = Math.abs(parseFloat(boundingbox[1]) - parseFloat(boundingbox[0]));
    const lngDiff = Math.abs(parseFloat(boundingbox[3]) - parseFloat(boundingbox[2]));
    const maxDiff = Math.max(latDiff, lngDiff);
    if (maxDiff < 0.002) return 16;
    if (maxDiff < 0.01) return 14;
    if (maxDiff < 0.05) return 12;
    if (maxDiff < 0.2) return 10;
    if (maxDiff < 1) return 8;
    if (maxDiff < 5) return 6;
    if (maxDiff < 20) return 4.5;
    return 3.2;
  }
  if (['house', 'building', 'address'].includes(type)) return 15;
  if (['road', 'street', 'highway'].includes(type)) return 14;
  if (['city', 'municipality', 'town'].includes(type)) return 9;
  if (['country'].includes(type)) return 4.5;
  if (category === 'port') return 7;
  return 8;
}

function getResultIcon(type: string, category: string) {
  if (category === 'port') {
    return <Anchor className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-primary)' }} />;
  }
  if (category === 'shipment') {
    return <Package className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-violet)' }} />;
  }
  if (['house', 'building', 'address'].includes(type) || category === 'building') {
    return <Building2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-primary)' }} />;
  }
  if (['road', 'street', 'highway'].includes(type) || category === 'highway') {
    return <Navigation className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--status-jade)' }} />;
  }
  if (['country', 'continent', 'state'].includes(type)) {
    return <Globe2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-primary)' }} />;
  }
  if (['city', 'town', 'village', 'municipality'].includes(type)) {
    return <Landmark className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-ochre)' }} />;
  }
  return <MapPin className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--accent-primary)' }} />;
}

function parseCoords(s: string): { lat: number; lng: number } | null {
  const m = s.trim().match(/^([+-]?\d+\.?\d*)[,\s]+([+-]?\d+\.?\d*)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return null;
}

export default function SearchBar({
  open: controlledOpen,
  onOpenChange,
  onLocate,
  onSelectShipment,
}: SearchBarProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange]
  );

  const [value, setValue] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(-1);

  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const cachedPortsRef = useRef<SearchResult[]>([]);
  const cachedPortsLoadedRef = useRef(false);

  // Preload local ports once when search opens
  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);

    if (!cachedPortsLoadedRef.current) {
      cachedPortsLoadedRef.current = true;
      getPorts()
        .then((res) => {
          const features: PortFeature[] = Array.isArray(res?.features) ? res.features : [];
          cachedPortsRef.current = features
            .map((f, i) => {
              const p = (f.properties || {}) as Record<string, unknown>;
              const coords = f.geometry?.coordinates || [0, 0];
              const lng = Number(p.lon ?? p.longitude ?? coords[0]);
              const lat = Number(p.lat ?? p.latitude ?? coords[1]);
              if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
              const locode = String(p.un_locode ?? p.locode ?? '');
              const name = String(p.name ?? locode ?? 'Port');
              return {
                id: `port-${locode || i}`,
                label: `${name}${locode ? ` (${locode})` : ''}`,
                secondary: 'UN/LOCODE Maritime Hub',
                lat,
                lng,
                type: 'port',
                category: 'port',
                zoomLevel: 6.5,
              } as SearchResult;
            })
            .filter((x): x is SearchResult => x !== null);
        })
        .catch(() => undefined);
    }

    return () => clearTimeout(focusTimer);
  }, [isOpen]);

  // Global keyboard triggers: Ctrl+F, Cmd+K, S (when not in input)
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const tag = (e.target as Element)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
        return;
      }

      if (!inInput && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onGlobalKey, true);
    return () => window.removeEventListener('keydown', onGlobalKey, true);
  }, [setOpen]);

  // Topmost Escape handling (priority just below KeyboardShortcuts)
  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-escape-layer="shortcuts"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onEsc, { capture: true });
    return () => window.removeEventListener('keydown', onEsc, { capture: true });
  }, [isOpen, setOpen]);

  const handleSearch = useCallback((q: string) => {
    setValue(q);
    setSelectedIdx(-1);

    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();

    const trimmed = q.trim();
    const coords = parseCoords(trimmed);
    if (coords) {
      setResults([
        {
          id: 'coords',
          label: `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`,
          secondary: 'Direct WGS-84 coordinates',
          lat: coords.lat,
          lng: coords.lng,
          type: 'coordinate',
          category: 'coordinate',
          zoomLevel: 10,
        },
      ]);
      setLoading(false);
      return;
    }

    if (trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    const qLower = trimmed.toLowerCase();
    const portMatches = cachedPortsRef.current
      .filter((p) => p.label.toLowerCase().includes(qLower))
      .slice(0, 4);

    setResults(portMatches);

    timerRef.current = setTimeout(async () => {
      setLoading(true);
      const controller = new AbortController();
      abortRef.current = controller;

      const combined: SearchResult[] = [...portMatches];

      try {
        const [shipRes, nomRes] = await Promise.allSettled([
          qLower.startsWith('nf') || trimmed.length >= 3
            ? getShipments({ size: 40 })
            : Promise.resolve(null),
          fetch(
            `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}&format=json&limit=6&addressdetails=1`,
            {
              signal: controller.signal,
              headers: {
                'Accept-Language': 'en',
                'User-Agent': 'NexaFreight-Control-Tower/2.0',
              },
            }
          ).then((r) => (r.ok ? r.json() : [])),
        ]);

        if (controller.signal.aborted) return;

        if (shipRes.status === 'fulfilled' && shipRes.value?.items) {
          for (const s of shipRes.value.items) {
            const ref = `NF-${s.id.slice(0, 8).toUpperCase()}`;
            const lane = `${s.origin || '—'} → ${s.destination || '—'}`;
            if (
              ref.toLowerCase().includes(qLower) ||
              s.id.toLowerCase().includes(qLower) ||
              lane.toLowerCase().includes(qLower)
            ) {
              // Find origin port coords if present in cached ports
              const originPort = s.origin
                ? cachedPortsRef.current.find((p) => p.label.toUpperCase().includes(s.origin!.toUpperCase()))
                : undefined;
              combined.push({
                id: `ship-${s.id}`,
                label: `${ref} · ${lane}`,
                secondary: `${s.mode} · ${s.status}`,
                lat: originPort?.lat ?? 20,
                lng: originPort?.lng ?? 45,
                type: 'waybill',
                category: 'shipment',
                zoomLevel: 4.8,
                shipmentId: s.id,
              });
            }
          }
        }

        if (nomRes.status === 'fulfilled' && Array.isArray(nomRes.value)) {
          for (let i = 0; i < nomRes.value.length; i++) {
            const r = nomRes.value[i] as {
              display_name: string;
              lat: string;
              lon: string;
              type?: string;
              class?: string;
              boundingbox?: string[];
            };
            const lat = parseFloat(r.lat);
            const lng = parseFloat(r.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            const parts = r.display_name.split(',').map((s) => s.trim());
            combined.push({
              id: `nom-${i}-${lat}-${lng}`,
              label: parts.slice(0, 2).join(', '),
              secondary: parts.slice(2, 4).join(', '),
              lat,
              lng,
              type: r.type || 'location',
              category: r.class || 'place',
              zoomLevel: getZoomForType(r.type || '', r.class || '', r.boundingbox),
            });
          }
        }

        setResults(combined.slice(0, 10));
      } catch {
        // Keep local port matches on network/abort
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 300);
  }, []);

  const handleSelect = useCallback(
    (r: SearchResult) => {
      onLocate(r.lat, r.lng, r.zoomLevel);
      if (r.shipmentId) {
        onSelectShipment?.(r.shipmentId);
      }
      setOpen(false);
      setValue('');
      setResults([]);
      setSelectedIdx(-1);
    },
    [onLocate, onSelectShipment, setOpen]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIdx >= 0 && selectedIdx < results.length) {
        handleSelect(results[selectedIdx]);
      } else if (results.length > 0) {
        handleSelect(results[0]);
      }
    }
  };

  return (
    <AnimatedDialog
      open={isOpen}
      onClose={() => setOpen(false)}
      maxWidthClassName="max-w-lg"
      ariaLabel="Global Freight Locate Search"
      zIndexClassName="z-[1095]"
    >
      <div data-escape-layer="search" className="flex flex-col">
        <div
          className="flex items-center gap-2.5 px-3.5 py-3 border-b"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border)',
          }}
        >
          <Search
            className="w-4 h-4 flex-shrink-0"
            style={{ color: 'var(--accent-primary)' }}
          />
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => handleSearch(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search port, UN/LOCODE, waybill NF-…, city, or lat, lng"
            aria-label="Search ports, waybills, cities, or coordinates"
            className="flex-1 bg-transparent text-[12.5px] font-mono outline-none"
            style={{ color: 'var(--ink-loud)' }}
            autoComplete="off"
            spellCheck={false}
          />
          {loading && (
            <div
              className="w-3.5 h-3.5 border-2 rounded-full animate-spin"
              style={{
                borderColor: 'var(--accent-primary)',
                borderTopColor: 'transparent',
              }}
            />
          )}
          <kbd
            className="hidden sm:inline font-mono text-[9.5px] px-1.5 py-0.5 rounded-[3px] border"
            style={{
              backgroundColor: 'var(--surface-solid)',
              borderColor: 'var(--border)',
              color: 'var(--ink-muted)',
            }}
          >
            ESC
          </kbd>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close search"
            className="p-1 rounded-[3px] cursor-pointer hover:bg-black/5"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[340px] overflow-y-auto" style={{ backgroundColor: 'var(--surface-solid)' }}>
          {value.trim().length === 0 ? (
            <div
              className="px-4 py-6 text-center font-mono text-[11px]"
              style={{ color: 'var(--ink-muted)' }}
            >
              Type a port (<span style={{ color: 'var(--ink-loud)' }}>INNSA</span>,{' '}
              <span style={{ color: 'var(--ink-loud)' }}>Rotterdam</span>), waybill (
              <span style={{ color: 'var(--ink-loud)' }}>NF-</span>), or coordinates (
              <span style={{ color: 'var(--ink-loud)' }}>18.95, 72.95</span>)
            </div>
          ) : results.length === 0 && !loading ? (
            <div
              className="px-4 py-6 text-center font-mono text-[11px]"
              style={{ color: 'var(--ink-muted)' }}
            >
              No matching ports, waybills, or coordinates.
            </div>
          ) : (
            results.map((r, i) => {
              const isSelected = i === selectedIdx;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleSelect(r)}
                  onMouseEnter={() => setSelectedIdx(i)}
                  className="w-full text-left px-3.5 py-2.5 border-b last:border-b-0 flex items-start gap-2.5 cursor-pointer transition-colors"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: isSelected
                      ? 'color-mix(in srgb, var(--accent-primary) 10%, var(--surface-solid))'
                      : 'transparent',
                  }}
                >
                  <div className="mt-0.5">{getResultIcon(r.type, r.category)}</div>
                  <div className="flex-1 min-w-0">
                    <div
                      className="text-[12px] font-mono font-medium truncate"
                      style={{ color: 'var(--ink-loud)' }}
                    >
                      {r.label}
                    </div>
                    {r.secondary && (
                      <div
                        className="text-[10px] font-mono truncate mt-0.5"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        {r.secondary}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end flex-shrink-0">
                    <span
                      className="text-[10px] font-ui font-medium"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {r.type}
                    </span>
                    <span
                      className="text-[9px] font-mono tabular-nums"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      Z{r.zoomLevel.toFixed(0)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </AnimatedDialog>
  );
}
