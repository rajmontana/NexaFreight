'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { BASE_URL, getToken } from '@/lib/nexafreight'
import type { PositionReport, PositionOut } from '@/lib/nexafreight'
import { useAuthStore } from '@/store/useAuthStore'

export interface UseSSEPositionsOptions {
  apiUrl?: string
  token?: string | null
  enabled?: boolean
  emitReactState?: boolean
  onPositionsUpdate?: (positions: Record<string, PositionReport>) => void
}

export interface UseSSEPositionsReturn {
  positions: Record<string, PositionReport>
  positionsRef: React.MutableRefObject<Record<string, PositionReport>>
  positionsList: PositionReport[]
  isConnected: boolean
  lastUpdate: Date | null
  error: Event | null
}

export function buildSSEUrl(apiUrl: string = BASE_URL, ticket?: string | null): string {
  let url: URL
  const hostname = typeof window !== 'undefined' ? (window.location?.hostname || '') : ''
  const isCloud = hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== ''
  const isLocalhostTarget = apiUrl.includes('localhost') || apiUrl.includes('127.0.0.1')

  const directOrigin = typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_BACKEND_ORIGIN || (hostname.includes('vercel.app') ? 'https://nexafreight-backend.onrender.com' : ''))
    : ''

  if (directOrigin && (!apiUrl.startsWith('http') || (isCloud && isLocalhostTarget))) {
    url = new URL(`${directOrigin.replace(/\/$/, '')}/api/map/positions/stream`)
  } else if (apiUrl.startsWith('/')) {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    url = new URL(`${apiUrl.replace(/\/$/, '')}/map/positions/stream`, origin)
  } else {
    url = new URL(`${apiUrl.replace(/\/$/, '')}/api/map/positions/stream`)
  }
  if (ticket) {
    url.searchParams.set('ticket', ticket)
  }
  return url.toString()
}

export async function fetchStreamTicket(
  apiUrl: string = BASE_URL,
  token?: string | null
): Promise<string> {
  const hostname = typeof window !== 'undefined' ? (window.location?.hostname || '') : ''
  const isCloud = hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== ''
  const isLocalhostTarget = apiUrl.includes('localhost') || apiUrl.includes('127.0.0.1')
  const effectiveApiUrl = (isCloud && isLocalhostTarget) ? '/api/nexa' : apiUrl

  let endpoint: string
  if (effectiveApiUrl.startsWith('/')) {
    const origin =
      typeof window !== 'undefined' ? (window.location?.origin || 'http://localhost') : 'http://localhost'
    endpoint = new URL(`${effectiveApiUrl.replace(/\/$/, '')}/map/positions/stream-ticket`, origin).toString()
  } else {
    endpoint = `${effectiveApiUrl.replace(/\/$/, '')}/api/map/positions/stream-ticket`
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
  })

  if (!response.ok) {
    throw new Error(`Failed to obtain stream ticket: HTTP ${response.status}`)
  }

  const data = await response.json()
  if (!data?.ticket) {
    throw new Error('Response did not contain a valid stream ticket')
  }

  return data.ticket
}

export function parsePositionPayload(
  raw: string | unknown,
  existingMap: Record<string, PositionReport> = {}
): { updatedMap: Record<string, PositionReport>; hasChanges: boolean } {
  if (!raw) return { updatedMap: existingMap, hasChanges: false }

  let items: unknown[] = []
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '{}') {
      return { updatedMap: existingMap, hasChanges: false }
    }
    try {
      const parsed = JSON.parse(trimmed)
      items = Array.isArray(parsed) ? parsed : [parsed]
    } catch {
      return { updatedMap: existingMap, hasChanges: false }
    }
  } else if (Array.isArray(raw)) {
    items = raw
  } else if (typeof raw === 'object') {
    items = [raw]
  }

  const next = { ...existingMap }
  let hasChanges = false

  for (const item of items) {
    if (item && typeof item === 'object' && 'asset_id' in item) {
      const rawPos = item as Partial<PositionReport & PositionOut>
      const assetId = String(rawPos.asset_id)
      const lat = Number(rawPos.lat ?? rawPos.latitude)
      const lon = Number(rawPos.lon ?? rawPos.longitude)

      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        next[assetId] = {
          asset_id: assetId,
          asset_type: rawPos.asset_type || 'VESSEL',
          lat,
          lon,
          latitude: lat,
          longitude: lon,
          speed_knots: rawPos.speed_knots ?? null,
          heading_deg: rawPos.heading_deg ?? null,
          provenance: rawPos.provenance || 'SIMULATED',
          source: rawPos.source || 'SSE',
          timestamp:
            rawPos.timestamp ||
            rawPos.reported_at ||
            rawPos.recorded_at ||
            new Date().toISOString(),
          recorded_at: rawPos.recorded_at,
          reported_at: rawPos.reported_at,
        }
        hasChanges = true
      }
    }
  }

  return { updatedMap: hasChanges ? next : existingMap, hasChanges }
}

export function pruneStalePositions(
  positions: Record<string, PositionReport>,
  maxAgeMinutes: number = 15,
  nowMs: number = Date.now()
): { prunedMap: Record<string, PositionReport>; prunedCount: number } {
  const maxAgeMs = maxAgeMinutes * 60 * 1000
  let prunedCount = 0
  const result: Record<string, PositionReport> = {}

  for (const [key, pos] of Object.entries(positions)) {
    const rawTime = pos.timestamp || pos.reported_at || pos.recorded_at
    const timeMs = rawTime ? new Date(rawTime).getTime() : 0
    if (!Number.isNaN(timeMs) && (nowMs - timeMs > maxAgeMs)) {
      prunedCount++
    } else {
      result[key] = pos
    }
  }

  return { prunedMap: prunedCount > 0 ? result : positions, prunedCount }
}

export function useSSEPositions(
  options: UseSSEPositionsOptions = {}
): UseSSEPositionsReturn {
  const {
    apiUrl = BASE_URL,
    token: tokenOverride,
    enabled = true,
    emitReactState = true,
    onPositionsUpdate,
  } = options

  const auth = useAuthStore()
  const activeToken =
    tokenOverride ??
    auth?.token ??
    (typeof window !== 'undefined' ? getToken() : null)

  const [positions, setPositions] = useState<Record<string, PositionReport>>({})
  const [isConnected, setIsConnected] = useState<boolean>(false)
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null)
  const [error, setError] = useState<Event | null>(null)

  const esRef = useRef<EventSource | null>(null)
  const positionsRef = useRef<Record<string, PositionReport>>(positions)
  const emitReactStateRef = useRef(emitReactState)
  const onPositionsUpdateRef = useRef(onPositionsUpdate)

  useEffect(() => {
    emitReactStateRef.current = emitReactState
    onPositionsUpdateRef.current = onPositionsUpdate
  })

  useEffect(() => {
    if (typeof window === 'undefined') return

    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let isCancelled = false

    if (esRef.current) {
      esRef.current.close()
      esRef.current = null
    }

    if (!enabled) {
      return
    }

    const commitPositions = (next: Record<string, PositionReport>, touchTimestamp: boolean) => {
      positionsRef.current = next
      onPositionsUpdateRef.current?.(next)
      if (emitReactStateRef.current) {
        setPositions(next)
        if (touchTimestamp) {
          setLastUpdate(new Date())
        }
      }
    }

    const connect = async () => {
      if (isCancelled) return

      try {
        const snapUrl = apiUrl.startsWith('/')
          ? `${apiUrl.replace(/\/$/, '')}/map/positions/snapshot`
          : `${apiUrl.replace(/\/$/, '')}/api/map/positions/snapshot`
        const snapHeaders: Record<string, string> = {}
        if (activeToken) snapHeaders['Authorization'] = `Bearer ${activeToken}`
        fetch(snapUrl, { headers: snapHeaders })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data && !isCancelled) {
              const { updatedMap, hasChanges } = parsePositionPayload(data, positionsRef.current)
              if (hasChanges) {
                commitPositions(updatedMap, false)
              }
            }
          })
          .catch(() => undefined)
      } catch {}

      try {
        const ticket = await fetchStreamTicket(apiUrl, activeToken)
        if (isCancelled) return

        const sseUrl = buildSSEUrl(apiUrl, ticket)
        const es = new EventSource(sseUrl)
        esRef.current = es

        const processPayload = (raw: string) => {
          const { updatedMap, hasChanges } = parsePositionPayload(raw, positionsRef.current)
          if (hasChanges) {
            commitPositions(updatedMap, true)
          }
        }

        es.addEventListener('POSITION_UPDATE', (event: MessageEvent) => {
          processPayload(event.data)
        })

        es.addEventListener('HEARTBEAT', () => {
          setIsConnected(true)
          setError(null)
        })

        es.onmessage = (event: MessageEvent) => {
          processPayload(event.data)
        }

        es.onopen = () => {
          setIsConnected(true)
          setError(null)
        }

        es.onerror = (err) => {
          setIsConnected(false)
          setError(err)

          es.close()
          if (esRef.current === es) {
            esRef.current = null
          }

          if (!isCancelled) {
            reconnectTimer = setTimeout(() => {
              connect()
            }, 4000)
          }
        }
      } catch (err: unknown) {
        if (isCancelled) return
        setIsConnected(false)
        setError(err instanceof Event ? err : new CustomEvent('error', { detail: err }))
        if (!isCancelled) {
          reconnectTimer = setTimeout(() => {
            connect()
          }, 4000)
        }
      }
    }

    connect()

    const memoryAuditInterval = setInterval(() => {
      const { prunedMap, prunedCount } = pruneStalePositions(positionsRef.current, 15)
      if (prunedCount > 0) {
        commitPositions(prunedMap, false)
      }
    }, 60000)

    return () => {
      isCancelled = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      clearInterval(memoryAuditInterval)
      if (esRef.current) {
        esRef.current.close()
        esRef.current = null
      }
      setIsConnected(false)
    }
  }, [apiUrl, activeToken, enabled])

  const positionsList = useMemo(() => Object.values(positions), [positions])

  return {
    positions,
    positionsRef,
    positionsList,
    isConnected: enabled && isConnected,
    lastUpdate,
    error,
  }
}
