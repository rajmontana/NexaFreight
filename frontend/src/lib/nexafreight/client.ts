import { NexaHttpError, NexaNetworkError } from './errors'
import type {
  LoginRequest,
  LoginResponse,
  PaginatedResponse,
  PortFeatureCollection,
  RouteFeatureCollection,
  ShipmentDetail,
  ShipmentListItem,
  User,
  FeedHealthResponse,
  MLPredictionRequest,
  DelayPrediction,
  EtaPrediction,
  DemandForecastResponse,
  PositionOut,
  AcknowledgeRequest,
  Alert,
  AlertDetail,
  AlertsResponse,
  AnalyticsEsgResponse,
  AnalyticsFinancialResponse,
  AnalyticsSlaResponse,
  AnalyticsSummaryResponse,
  ApproveResponse,
  CopilotAskResponse,
  WarehouseFeatureCollection,
  Decision,
  DecisionsResponse,
  Disruption,
  DisruptionCreate,
  DisruptionsResponse,
  RerouteOptionsResponse,
  ShipmentFinancialsResponse,
  ShipmentPredictResponse,
} from './types'

const isBrowser = typeof window !== 'undefined'
const isDev = process.env.NODE_ENV === 'development'
const devDirectOptIn = isDev && process.env.NEXT_PUBLIC_USE_DIRECT_BACKEND === 'true'

const rawBaseUrl = (
  devDirectOptIn
    ? (process.env.NEXT_PUBLIC_NEXA_API_URL || 'http://localhost:8000')
    : isBrowser
      ? '/api/nexa'
      : (process.env.NEXA_BACKEND_URL || process.env.BACKEND_URL || (
          process.env.NODE_ENV === 'production'
            ? (process.env.NEXT_PUBLIC_NEXA_API_URL && !process.env.NEXT_PUBLIC_NEXA_API_URL.includes('localhost') && !process.env.NEXT_PUBLIC_NEXA_API_URL.includes('127.0.0.1')
                ? process.env.NEXT_PUBLIC_NEXA_API_URL
                : 'https://nexafreight-backend.onrender.com')
            : (process.env.NEXT_PUBLIC_NEXA_API_URL || 'http://127.0.0.1:8000')
        ))
)
export const BASE_URL = rawBaseUrl.replace(/^["']|["']$/g, '').trim().replace(/\/$/, '')

export function resolveApiUrl(path: string): string {
  if (BASE_URL.startsWith('/')) {
    const subPath = path.startsWith('/api/') ? path.slice(4) : path.startsWith('/api') ? path.slice(4) : path
    const normalizedSub = subPath.startsWith('/') ? subPath : `/${subPath}`
    return `${BASE_URL}${normalizedSub}`
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${BASE_URL}${normalizedPath}`
}

let _token: string | null = null

export function setToken(token: string): void {
  _token = token
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage?.setItem('nexafreight_token', token)
    }
  } catch {}
}

export function clearToken(): void {
  _token = null
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage?.removeItem('nexafreight_token')
    }
  } catch {}
}

export function getToken(): string | null {
  if (!_token && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      _token = window.sessionStorage.getItem('nexafreight_token') || null
    } catch {}
  }
  return _token
}

export function hasToken(): boolean {
  return getToken() !== null
}

interface FetchOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  auth?: 'required' | 'none'
  params?: Record<string, string | number | boolean | null | undefined>
}

export async function apiFetch<T>(path: string, opts: FetchOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = 'required', params } = opts

  let url = resolveApiUrl(path)
  if (params) {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== null && v !== undefined) qs.set(k, String(v))
    }
    const qsStr = qs.toString()
    if (qsStr) url += `?${qsStr}`
  }

  if (process.env.NODE_ENV === 'production' && auth === 'required') {
    const isLoopback = /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?/i.test(url)
    if (isLoopback) {
      throw new NexaNetworkError(
        new Error('Security violation: Refusing to send Bearer token to localhost in production mode.')
      )
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  }

  if (auth === 'required') {
    if (!_token && typeof window !== 'undefined') {
      try {
        _token = window.sessionStorage?.getItem('nexafreight_token') || null
      } catch {}
    }
    if (!_token) {
      throw new NexaHttpError(
        401,
        'No authentication token — call login() first.'
      )
    }
    headers['Authorization'] = `Bearer ${_token}`
  }

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (err) {
    throw new NexaNetworkError(err)
  }

  if (!response.ok) {
    let detail = response.statusText
    try {
      const errBody = await response.json() as Record<string, unknown>
      if (typeof errBody.error === 'string') detail = errBody.error
      else if (typeof errBody.detail === 'string') detail = errBody.detail
    } catch {
      // Non-JSON error body
    }

    if (response.status === 401) {
      clearToken()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('nexafreight:unauthorized', { detail: { detail } }))
      }
    }
    throw new NexaHttpError(response.status, detail)
  }

  if (response.status === 204) return undefined as T

  try {
    return (await response.json()) as T
  } catch (err) {
    throw new NexaNetworkError(new Error(`Failed to parse JSON response: ${err}`))
  }
}

export async function login(
  email: string,
  password: string
): Promise<LoginResponse> {
  const body: LoginRequest = { email, password }
  const response = await apiFetch<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body,
    auth: 'none',
  })
  setToken(response.access_token)
  return response
}

export async function getCurrentUser(): Promise<User> {
  return apiFetch<User>('/api/auth/me')
}

export interface GetShipmentsParams {
  status?: ShipmentListItem['status']
  mode?: ShipmentListItem['mode']
  alert?: boolean
  page?: number
  size?: number
}

export async function getShipments(
  params: GetShipmentsParams = {}
): Promise<PaginatedResponse<ShipmentListItem>> {
  return apiFetch<PaginatedResponse<ShipmentListItem>>('/api/shipments', {
    params: {
      status: params.status,
      mode: params.mode,
      alert: params.alert,
      page: params.page ?? 1,
      size: params.size ?? 20,
    },
  })
}

export async function getShipmentDetail(id: string): Promise<ShipmentDetail> {
  return apiFetch<ShipmentDetail>(`/api/shipments/${encodeURIComponent(id)}`)
}

export async function getShipmentRoute(id: string): Promise<RouteFeatureCollection> {
  return apiFetch<RouteFeatureCollection>(`/api/shipments/${encodeURIComponent(id)}/route`)
}

export async function getPorts(): Promise<PortFeatureCollection> {
  return apiFetch<PortFeatureCollection>('/api/map/ports')
}

export async function getWarehouses(): Promise<WarehouseFeatureCollection> {
  return apiFetch<WarehouseFeatureCollection>('/api/map/warehouses')
}

export async function getAllRoutes(): Promise<RouteFeatureCollection> {
  return apiFetch<RouteFeatureCollection>('/api/map/routes')
}

export async function getPositionsSnapshot(): Promise<PositionOut[]> {
  return apiFetch<PositionOut[]>('/api/map/positions/snapshot')
}

export async function getFeedHealth(): Promise<FeedHealthResponse> {
  return apiFetch<FeedHealthResponse>('/api/map/feed-health')
}

export async function getDelayPrediction(
  features: MLPredictionRequest
): Promise<DelayPrediction> {
  return apiFetch<DelayPrediction>('/api/predict/delay', {
    method: 'POST',
    body: features,
  })
}

export async function getEtaPrediction(
  features: MLPredictionRequest
): Promise<EtaPrediction> {
  return apiFetch<EtaPrediction>('/api/predict/eta', {
    method: 'POST',
    body: features,
  })
}

export async function getDemandForecast(
  category: string,
  region: string,
  horizonDays: 30 | 60 | 90 = 90
): Promise<DemandForecastResponse | null> {
  try {
    return await apiFetch<DemandForecastResponse>('/api/demand/forecast', {
      params: {
        category,
        region,
        horizon_days: horizonDays,
      },
    })
  } catch (err) {
    if (err instanceof NexaHttpError && err.isNotFound) {
      return null
    }
    throw err
  }
}

export interface ValidationMatrixResponse {
  generated_at: string
  all_ok: boolean
  pass_count: number
  total_count: number
  static: import('@/lib/nexafreight/validation').ValidationCheck[]
  artifact: import('@/lib/nexafreight/validation').ValidationCheck[]
  skips: string[]
}

export async function getValidationMatrix(): Promise<ValidationMatrixResponse> {
  return apiFetch<ValidationMatrixResponse>('/api/health/validation', {
    method: 'GET',
    auth: 'none',
  })
}

export async function getAlerts(params?: {
  severity?: string
  status?: string
  limit?: number
}): Promise<AlertsResponse> {
  const qs = new URLSearchParams()
  if (params?.severity) qs.set('severity', params.severity)
  if (params?.status) qs.set('status', params.status)
  if (params?.limit != null) qs.set('limit', String(params.limit))
  const suffix = qs.size ? `?${qs}` : ''
  return apiFetch<AlertsResponse>(`/api/alerts${suffix}`, { method: 'GET' })
}

export async function getAlert(id: string): Promise<AlertDetail> {
  return apiFetch<AlertDetail>(`/api/alerts/${encodeURIComponent(id)}`, { method: 'GET' })
}

export async function acknowledgeAlert(
  id: string,
  req: AcknowledgeRequest = { user_id: 1 },
): Promise<Alert> {
  return apiFetch<Alert>(`/api/alerts/${encodeURIComponent(id)}/acknowledge`, {
    method: 'PATCH',
    body: req,
  })
}

export async function getAlertOptions(id: string): Promise<RerouteOptionsResponse> {
  return apiFetch<RerouteOptionsResponse>(
    `/api/alerts/${encodeURIComponent(id)}/options`,
    { method: 'GET' },
  )
}

export async function approveAlertOption(
  id: string,
  optionKey: string,
): Promise<ApproveResponse> {
  return apiFetch<ApproveResponse>(`/api/alerts/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: { option_key: optionKey },
  })
}

export async function getDisruptions(params?: {
  status?: string
  disruption_type?: string
}): Promise<DisruptionsResponse> {
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.disruption_type) qs.set('disruption_type', params.disruption_type)
  const suffix = qs.size ? `?${qs}` : ''
  return apiFetch<DisruptionsResponse>(`/api/disruptions${suffix}`, { method: 'GET' })
}

export async function getDisruption(id: string): Promise<Disruption> {
  return apiFetch<Disruption>(`/api/disruptions/${encodeURIComponent(id)}`, { method: 'GET' })
}

export async function reportDisruption(
  req: DisruptionCreate,
): Promise<{ disruption_id: string; severity: string | null; alert_id: string | null; provenance: string }> {
  return apiFetch(`/api/disruptions`, {
    method: 'POST',
    body: req,
  })
}

export async function getDecisions(): Promise<DecisionsResponse> {
  return apiFetch<DecisionsResponse>(`/api/decisions`, { method: 'GET' })
}

export async function getDecision(id: string): Promise<Decision> {
  return apiFetch<Decision>(`/api/decisions/${encodeURIComponent(id)}`, { method: 'GET' })
}

export async function getAnalyticsSummary(): Promise<AnalyticsSummaryResponse> {
  return apiFetch<AnalyticsSummaryResponse>(`/api/analytics/summary`, { method: 'GET' })
}

export async function getAnalyticsScorecard(): Promise<AnalyticsFinancialResponse> {
  return apiFetch<AnalyticsFinancialResponse>(`/api/analytics/scorecard`, { method: 'GET' })
}

export async function getAnalyticsSla(): Promise<AnalyticsSlaResponse> {
  return apiFetch<AnalyticsSlaResponse>(`/api/analytics/sla`, { method: 'GET' })
}

export async function getAnalyticsEsg(): Promise<AnalyticsEsgResponse> {
  return apiFetch<AnalyticsEsgResponse>(`/api/analytics/esg`, { method: 'GET' })
}

export async function askCopilot(
  shipmentId: string | null | undefined,
  question: string,
): Promise<CopilotAskResponse> {
  return apiFetch<CopilotAskResponse>(`/api/copilot/ask`, {
    method: 'POST',
    body: { shipment_id: shipmentId || undefined, question },
  })
}

export async function getShipmentPrediction(id: string): Promise<ShipmentPredictResponse | null> {
  try {
    return await apiFetch<ShipmentPredictResponse>(
      `/api/shipments/${encodeURIComponent(id)}/predict`,
      { method: 'GET' },
    )
  } catch (err) {
    if (err instanceof NexaHttpError && (err.status === 404 || err.status === 503)) {
      return null
    }
    throw err
  }
}

export async function getShipmentFinancials(id: string): Promise<ShipmentFinancialsResponse> {
  return apiFetch<ShipmentFinancialsResponse>(
    `/api/shipments/${encodeURIComponent(id)}/financials`,
    { method: 'GET' },
  )
}

export const nexaClient = {
  setToken,
  clearToken,
  hasToken,
  login,
  getCurrentUser,
  getShipments,
  getShipmentDetail,
  getShipmentRoute,
  getPorts,
  getWarehouses,
  getAllRoutes,
  getPositionsSnapshot,
  getFeedHealth,
  getDelayPrediction,
  getEtaPrediction,
  getDemandForecast,
  getAlerts,
  getAlert,
  acknowledgeAlert,
  getAlertOptions,
  approveAlertOption,
  getDisruptions,
  getDisruption,
  reportDisruption,
  getDecisions,
  getDecision,
  getAnalyticsSummary,
  getAnalyticsScorecard,
  getAnalyticsSla,
  getAnalyticsEsg,
  askCopilot,
  getShipmentPrediction,
  getShipmentFinancials,
  getValidationMatrix,
} as const
