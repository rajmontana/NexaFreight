import type {
  AnalyticsEsgResponse,
  AnalyticsFinancialResponse,
  AnalyticsSlaResponse,
  AnalyticsSummaryResponse,
} from '@/lib/nexafreight/types'
import { usdToInr } from '@/lib/format/inr'

export interface Kpi {
  key: 'on_time' | 'exposure' | 'at_risk' | 'scope3'
  label: string
  display: string
  value: number | null
  detail: string
  provenance: string
  available: boolean
  source: string
}

export type ExposureWindow = 'day' | 'week' | 'month'

const NO_DATA = '—'

export function deriveOnTime(sla: AnalyticsSlaResponse | null): Kpi {
  const base: Omit<Kpi, 'display' | 'value' | 'detail' | 'available'> = {
    key: 'on_time',
    label: 'ON-TIME',
    provenance: sla?.provenance ? String(sla.provenance) : 'UNKNOWN',
    source: 'GET /api/analytics/sla',
  }

  const rows = sla?.rows ?? []
  if (rows.length === 0) {
    return { ...base, display: NO_DATA, value: null, detail: 'no SLA rows', available: false }
  }

  const onTime = rows.filter((r) => r.sla_status === 'ON_TIME').length
  const pct = (onTime / rows.length) * 100

  return {
    ...base,
    display: `${pct.toFixed(1)}%`,
    value: pct,
    detail: `${onTime} of ${rows.length} shipments`,
    available: true,
  }
}

export function deriveExposure(
  fin: AnalyticsFinancialResponse | null,
  window: ExposureWindow = 'month',
  rate?: number
): Kpi {
  const base: Omit<Kpi, 'display' | 'value' | 'detail' | 'available'> = {
    key: 'exposure',
    label: 'EXPOSURE',
    provenance: fin?.provenance ? String(fin.provenance) : 'UNKNOWN',
    source: `GET /api/analytics/financial (${window})`,
  }

  const slice = fin?.[window]
  if (!slice) {
    return { ...base, display: NO_DATA, value: null, detail: 'no financial window', available: false }
  }

  const upcomingUsd = slice.upcoming_pending_est ?? slice.undecided_total_pending_est ?? 0
  const overdueUsd = slice.overdue_unsettled_pending_est ?? 0
  const overdueCount = slice.overdue_unsettled_shipments ?? 0
  const inr = usdToInr(upcomingUsd + overdueUsd, rate)
  const upcomingSla = usdToInr(slice.upcoming_pending_sla_est ?? slice.undecided_pending_sla_est ?? 0, rate)
  const upcomingDem = usdToInr(slice.upcoming_pending_demurrage_est ?? slice.undecided_pending_demurrage_est ?? 0, rate)

  let detail: string
  if (overdueCount > 0 && upcomingUsd > 0) {
    detail = `${slice.shipments} upcoming + ${overdueCount} overdue unsettled`
  } else if (overdueCount > 0) {
    detail = `${overdueCount} overdue unsettled`
  } else if (upcomingSla + upcomingDem > 0) {
    detail = `SLA + demurrage, ${slice.shipments} shipments`
  } else {
    detail = `${slice.shipments} shipments, nothing pending`
  }

  return {
    ...base,
    display: '',
    value: inr,
    detail,
    available: true,
  }
}

export function deriveAtRisk(sla: AnalyticsSlaResponse | null): Kpi {
  const base: Omit<Kpi, 'display' | 'value' | 'detail' | 'available'> = {
    key: 'at_risk',
    label: 'SLA AT-RISK',
    provenance: sla?.provenance ? String(sla.provenance) : 'UNKNOWN',
    source: 'GET /api/analytics/sla',
  }

  const rows = sla?.rows ?? []
  if (rows.length === 0) {
    return { ...base, display: NO_DATA, value: null, detail: 'no SLA rows', available: false }
  }

  const atRisk = rows.filter((r) => r.sla_status === 'AT_RISK' || (r.disrupted && r.sla_status !== 'LATE'))
  const late = rows.filter((r) => r.sla_status === 'LATE').length

  return {
    ...base,
    display: String(atRisk.length),
    value: atRisk.length,
    detail: late > 0 ? `${late} already breached` : 'none breached',
    available: true,
  }
}

export function deriveScope3(esg: AnalyticsEsgResponse | null): Kpi {
  const base: Omit<Kpi, 'display' | 'value' | 'detail' | 'available'> = {
    key: 'scope3',
    label: 'SCOPE-3 CO₂',
    provenance: esg?.provenance ? String(esg.provenance) : 'UNKNOWN',
    source: 'GET /api/analytics/esg',
  }

  const rows = esg?.rows ?? []
  if (rows.length === 0) {
    return { ...base, display: NO_DATA, value: null, detail: 'no ESG rows', available: false }
  }

  const kg = rows.reduce((acc, r) => acc + (Number.isFinite(r.kg_co2) ? r.kg_co2 : 0), 0)

  const modes = Object.entries(esg?.route_breakdown ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([m, n]) => `${m} ${n}`)
    .join(' · ')

  return {
    ...base,
    display: '',
    value: kg,
    detail: modes || `${rows.length} shipments`,
    available: true,
  }
}

export interface FleetContext {
  inTransit: number
  delivered: number
  openAlerts: number
  total: number
  provenance: string
  available: boolean
}

export function deriveFleetContext(summary: AnalyticsSummaryResponse | null): FleetContext {
  if (!summary) {
    return {
      inTransit: 0,
      delivered: 0,
      openAlerts: 0,
      total: 0,
      provenance: 'UNKNOWN',
      available: false,
    }
  }
  return {
    inTransit: summary.in_transit ?? 0,
    delivered: summary.delivered ?? 0,
    openAlerts: summary.open_alerts ?? 0,
    total: summary.total_shipments ?? 0,
    provenance: String(summary.provenance ?? 'UNKNOWN'),
    available: true,
  }
}

export interface KpiSet {
  onTime: Kpi
  exposure: Kpi
  atRisk: Kpi
  scope3: Kpi
  fleet: FleetContext
}

export function deriveKpiSet(input: {
  sla: AnalyticsSlaResponse | null
  financial: AnalyticsFinancialResponse | null
  esg: AnalyticsEsgResponse | null
  summary: AnalyticsSummaryResponse | null
  window?: ExposureWindow
  rate?: number
}): KpiSet {
  return {
    onTime: deriveOnTime(input.sla),
    exposure: deriveExposure(input.financial, input.window ?? 'month', input.rate),
    atRisk: deriveAtRisk(input.sla),
    scope3: deriveScope3(input.esg),
    fleet: deriveFleetContext(input.summary),
  }
}
