import type { Holding, BaseCurrency } from '../types'
import { isDailyMemoAccount } from '../lib/portfolio'

export type Row = { id: string; name: string; value: number; currency: string; cash: boolean; code: string }
export type Point = { date: string; price: number }
export type Quote = { currency: string; points: Point[]; snapshot?: boolean }
export type Review = {
  comparison?: string
  trigger?: string
  uncertainty?: string
  news?: string
  newsStatus?: 'off' | 'quota' | 'unavailable' | 'empty' | 'ready'
  newsModel?: string
  sources?: { date: string; source: string; title: string; link: string; code: string }[]
  stance: 'keep' | 'trim' | 'reserve'
  view: string
  risk: string
  counter: string
  at: string
  model: string
}
export type Mark = {
  time: number
  rows: Row[]
  mode: string
  review?: Review
  layers?: number[]
  withNews?: boolean
  updatedAt?: string | null
  drop: number
  fx: number
  style: string
}
export function quoteCode(symbol: string, currency: string) {
  const ticker = symbol.trim().toUpperCase()
  const [place, number] = ticker.split(':')
  const code = number || ticker
  if (!code || /^CASH/.test(code)) return ''
  if (/^[0-9]+$/.test(code)) {
    if (place === 'TYO' || (currency === 'JPY' && code.length === 4)) return code + '.T'
    if (place === 'HKG' || currency === 'HKD') return code.replace(/^0+/, '').padStart(4, '0') + '.HK'
    if (place === 'SHA' || (currency === 'CNY' && /^[569]/.test(code))) return code + '.SS'
    if (place === 'SHE' || (currency === 'CNY' && /^[023]/.test(code))) return code + '.SZ'
    return ''
  }
  if (number && !['NYSE', 'NASDAQ', 'AMEX', 'TYO'].includes(place)) return ''
  if (place === 'TYO' || (currency === 'JPY' && /^\d{3}[A-Z]$/.test(code))) return code + '.T'
  if (/^(BTC|ETH|SOL)$/.test(code)) return code + '-USD'
  if (!/^[A-Z0-9][A-Z0-9.-]{0,13}$/.test(code)) return ''
  return code.replace(/^(BRK)\.([AB])$/, '$1-$2')
}

export function positions(holdings: Holding[], codes: Record<string, string>): Row[] {
  const combined = new Map<string, Row>()
  for (const h of holdings) {
    if (isDailyMemoAccount(h) || !Number.isFinite(h.valueInBase) || !h.valueInBase) continue
    const cash = h.layer === 'Cash'
    const currency = h.currency.toUpperCase()
    const symbol = cash ? '' : quoteCode(h.ticker, currency)
    const id = JSON.stringify([cash, currency, cash ? 'cash' : symbol || h.ticker || h.id])
    const previous = combined.get(id)
    if (previous) previous.value += h.valueInBase
    else
      combined.set(id, {
        id,
        cash,
        currency,
        name: cash ? currency + ' 现金' : h.name || h.ticker,
        code: cash ? '' : (codes[id] ?? symbol),
        value: h.valueInBase,
      })
  }
  return [...combined.values()].sort((a, b) => b.value - a.value)
}

export const sum = (rows: Row[]) => rows.reduce((a, b) => a + b.value, 0)
export const ratio = (n: number, d: number) => (d > 0 ? n / d : 0)
export function metrics(rows: Row[], drop: number, fx: number, base: BaseCurrency) {
  const total = sum(rows),
    investments = rows.filter((r) => !r.cash),
    invested = sum(investments),
    cash = total - invested
  const exposure = sum(rows.filter((r) => r.currency !== base))
  const largest = Math.max(0, ...investments.map((r) => r.value))
  const loss =
    total -
    rows.reduce(
      (v, r) => v + r.value * (r.cash ? 1 : 1 - drop / 100) * (r.currency === base ? 1 : 1 - fx / 100),
      0,
    )
  return { cash, total, invested, largest, exposure, loss }
}
// A paper transfer sells the same fraction of each investment and holds the proceeds in the base currency.
export function scenario(rows: Row[], drop: number, fx: number, sell: number, base: BaseCurrency) {
  return rows.reduce((v, r) => {
    const currency = r.currency === base ? 1 : 1 - fx / 100
    return v + r.value * (r.cash ? currency : sell + (1 - sell) * (1 - drop / 100) * currency)
  }, 0)
}
export function compare(mark: Mark, rows: Row[]) {
  // User valuations may include deposits and withdrawals. Do not call the difference a return.
  if (
    mark.rows.length !== rows.length ||
    mark.rows.some(
      (a) =>
        !rows.some(
          (b) =>
            b.id === a.id &&
            b.cash === a.cash &&
            b.currency === a.currency &&
            b.code === a.code &&
            b.name === a.name,
        ),
    )
  )
    return null
  const original = sum(mark.rows),
    now = sum(rows)
  return { original, now, diff: now - original }
}
export function inputs(
  rows: Row[],
  drop: number,
  fx: number,
  base: BaseCurrency,
  style: string,
  sample: boolean,
) {
  const m = metrics(rows, drop, fx, base)
  const pct = (v: number) => Math.round(100 * ratio(v, m.total))
  return {
    invested: pct(m.invested),
    largest: pct(m.largest),
    foreign: pct(m.exposure),
    fx,
    drawdown: drop,
    loss: pct(m.loss),
    base,
    horizon: style,
    sample,
  }
}
export function historyReturn(points: Point[]) {
  if (points.length < 2) return null
  return points.at(-1)!.price / points[0].price - 1
}

export function decisionInputs(
  rows: Row[],
  drop: number,
  fx: number,
  base: BaseCurrency,
  style: string,
  layers: number[],
  updatedAt: string | null,
  withNews: boolean,
) {
  const m = metrics(rows, drop, fx, base)
  const pct = (value: number) => Math.min(100, Math.max(0, Math.round(ratio(value, m.total) * 1000) / 10))
  const assets = rows.filter((r) => !r.cash)
  const ageDays = updatedAt ? Math.floor((Date.now() - Date.parse(updatedAt)) / 86400000) : NaN
  return {
    base,
    horizon: style,
    drawdown: drop,
    fx,
    layers,
    invested: pct(m.invested),
    largest: pct(m.largest),
    foreign: pct(m.exposure),
    loss: pct(m.loss),
    priceOnly: pct(metrics(rows, drop, 0, base).loss),
    fxOnly: pct(metrics(rows, 0, fx, base).loss),
    trimLoss: pct(m.total - scenario(rows, drop, fx, 0.1, base)),
    reserveLoss: pct(m.total - scenario(rows, drop, fx, 0.2, base)),
    ageDays: ageDays >= 0 && ageDays <= 36500 ? ageDays : null,
    positions: assets.length,
    top: assets.slice(0, 3).map((r) => ({ code: withNews ? r.code : '', weight: pct(r.value) })),
  }
}
