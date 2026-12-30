import { CHARTROOM } from './freightMarkers'
import { DEFAULT_USD_INR, formatInrCompact } from '@/lib/format/inr'

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const MONO = `'IBM Plex Mono',ui-monospace,monospace`

const PROVENANCE_WEIGHT: Record<string, 'measured' | 'computed' | 'synthetic'> = {
  REAL: 'measured',
  CALIBRATED: 'measured',
  REPLAYED: 'computed',
  DERIVED: 'computed',
  HISTORICAL: 'computed',
  SIMULATED: 'synthetic',
  MOCK: 'synthetic',
}

export function provenanceChip(provenance?: string | null): string {
  const token = String(provenance ?? '').trim().toUpperCase() || 'UNKNOWN'
  const weight = PROVENANCE_WEIGHT[token]

  const border =
    weight === 'measured'
      ? `1px solid ${CHARTROOM.cobalt}`
      : weight === 'synthetic'
        ? `1px dashed ${CHARTROOM.hairline}`
        : `1px solid ${CHARTROOM.hairline}`
  const color = weight === 'measured' ? CHARTROOM.cobalt : CHARTROOM.ink

  return (
    `<span style="display:inline-block;border:${border};color:${color};` +
    `font-family:${MONO};font-size:9px;letter-spacing:0.1em;line-height:1;` +
    `padding:2px 5px;border-radius:2px;white-space:nowrap;">${esc(token)}</span>`
  )
}

export interface WaybillRow {
  label: string
  value: string
  emphasis?: boolean
}

function rowHtml(row: WaybillRow, last: boolean): string {
  const rule = last ? '' : `border-bottom:1px solid ${CHARTROOM.hairline};`
  const valueColor = row.emphasis ? CHARTROOM.cobalt : CHARTROOM.ink
  const weight = row.emphasis ? '600' : '400'
  return (
    `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;` +
    `padding:5px 0;${rule}">` +
    `<span style="font-size:9.5px;letter-spacing:0.08em;color:#69685F;text-transform:uppercase;">${esc(row.label)}</span>` +
    `<span style="font-size:11px;color:${valueColor};font-weight:${weight};text-align:right;">${esc(row.value)}</span>` +
    `</div>`
  )
}

export interface WaybillCardOptions {
  kind: string
  reference: string
  provenance?: string | null
  rows: WaybillRow[]
  footer?: string
  action?: string
  minWidth?: number
}

export function waybillCard(opts: WaybillCardOptions): string {
  const { kind, reference, provenance, rows, footer, action, minWidth = 268 } = opts

  const header =
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;` +
    `padding-bottom:6px;border-bottom:1px solid ${CHARTROOM.ink};margin-bottom:2px;">` +
    `<span style="font-size:9.5px;letter-spacing:0.14em;color:${CHARTROOM.ink};font-weight:700;text-transform:uppercase;">${esc(kind)}</span>` +
    `<span style="font-size:10px;letter-spacing:0.06em;color:#69685F;">${esc(reference)}</span>` +
    `</div>`

  const chip = provenance === undefined ? '' :
    `<div style="display:flex;justify-content:flex-end;padding:6px 0 2px;">${provenanceChip(provenance)}</div>`

  const body = rows.map((r, i) => rowHtml(r, i === rows.length - 1)).join('')

  const foot = footer
    ? `<div style="margin-top:8px;padding-top:6px;border-top:1px solid ${CHARTROOM.hairline};` +
      `font-size:9px;line-height:1.45;color:#69685F;">${esc(footer)}</div>`
    : ''

  const act = action ? `<div style="margin-top:8px;">${action}</div>` : ''

  return (
    `<div data-waybill style="background:${CHARTROOM.paper};color:${CHARTROOM.ink};` +
    `border:1px solid ${CHARTROOM.hairline};border-radius:2px;padding:11px 12px;` +
    `font-family:${MONO};min-width:${minWidth}px;">` +
    header + chip + body + foot + act +
    `</div>`
  )
}

export function waybillAction(label: string, href: string): string {
  return (
    `<a href="${esc(href)}" style="display:inline-block;font-family:${MONO};font-size:9.5px;` +
    `letter-spacing:0.1em;text-transform:uppercase;text-decoration:none;color:${CHARTROOM.paper};` +
    `background:${CHARTROOM.cobalt};padding:5px 10px;border-radius:2px;">${esc(label)}</a>`
  )
}

export function waybillLoading(kind: string, reference: string): string {
  return waybillCard({
    kind,
    reference,
    provenance: undefined,
    rows: [{ label: 'status', value: 'retrieving…' }],
  })
}

export function inrRow(label: string, usd: number | null | undefined, emphasis = false): WaybillRow {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) {
    return { label, value: '—', emphasis }
  }
  return { label, value: formatInrCompact(usd * usdRate()), emphasis }
}

let _rate: number | null = null
export function setWaybillRate(rate: number | null): void {
  _rate = rate
}
function usdRate(): number {
  if (_rate !== null) return _rate
  const raw = process.env.NEXT_PUBLIC_USD_INR
  const n = raw ? Number(raw) : Number.NaN
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_INR
}
