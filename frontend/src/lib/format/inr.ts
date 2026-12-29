export const DEFAULT_USD_INR = 95.8

export function usdInrRate(): number {
  const raw = process.env.NEXT_PUBLIC_USD_INR
  if (raw) {
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) return n
  }
  return DEFAULT_USD_INR
}

export function usdToInr(usd: number, rate: number = usdInrRate()): number {
  if (!Number.isFinite(usd)) return 0
  return usd * rate
}

export function groupIndian(value: number): string {
  const neg = value < 0
  const whole = Math.abs(Math.trunc(value)).toString()

  let out: string
  if (whole.length <= 3) {
    out = whole
  } else {
    const last3 = whole.slice(-3)
    const rest = whole.slice(0, -3)
    out = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3
  }
  return neg ? '-' + out : out
}

export function formatInrCompact(inr: number): string {
  if (!Number.isFinite(inr)) return '—'
  const abs = Math.abs(inr)
  const sign = inr < 0 ? '-' : ''

  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`
  if (abs >= 1000) return `${sign}₹${groupIndian(abs)}`
  return `${sign}₹${abs.toFixed(0)}`
}

export function formatInr(inr: number): string {
  if (!Number.isFinite(inr)) return '—'
  return `₹${groupIndian(Math.round(inr))}`
}

export function formatUsdAsInr(usd: number, rate: number = usdInrRate()): string {
  return formatInrCompact(usdToInr(usd, rate))
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)}%`
}

export function formatCo2(kg: number): string {
  if (!Number.isFinite(kg)) return '—'
  const abs = Math.abs(kg)
  if (abs >= 1_000_000) return `${(kg / 1_000_000).toFixed(2)} kt`
  if (abs >= 1000) return `${(kg / 1000).toFixed(1)} t`
  return `${kg.toFixed(0)} kg`
}

export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '—'
  return groupIndian(Math.round(n))
}
