import { describe, it, expect } from 'vitest'
import { INITIAL_SAMPLE_HOLDINGS } from '../lib/initialData'
import { positions, metrics, scenario, inputs, quoteCode } from '../ticker/engine'

describe('Ticker portfolio adapter', () => {
  const leg = (broker:string, valueInBase:number, cash=false, currency="USD") => ({
    ...INITIAL_SAMPLE_HOLDINGS[0], id:broker, ticker:cash?'Cash_'+currency:'AAPL', name:cash?'Cash':'Apple',
    currency, broker, layer:cash?'Cash' as const:'Core' as const, valueInBase,
  })
  const rows = positions([leg('A',30),leg('B',40),leg('C',30,true,'JPY'),leg('微信支付',999,true,'CNY')],{})
  it('aggregates brokers, excludes daily balances and uses the active base', () => {
    expect(rows.map(r=>r.value)).toEqual([70,30])
    expect(metrics(rows,20,10,'JPY').loss).toBeCloseTo(19.6)
    expect(metrics(rows,20,10,'USD').loss).toBeCloseTo(17)
    expect(scenario(rows,20,10,.2,'JPY')).toBeCloseTo(84.32)
  })
  it('submits only rounded ratios and scenario settings', () => {
    expect(inputs(rows,20,10,'JPY','balanced',false)).toEqual({
      invested:70, largest:70, foreign:70, fx:10, drawdown:20, loss:20, base:'JPY', horizon:'balanced', sample:false,
    })
  })
  it('selects correct exchange suffixes', () => {
    expect(quoteCode('7203','JPY')).toBe('7203.T')
    expect(quoteCode('00700','HKD')).toBe('0700.HK')
    expect(quoteCode('BRK.B','USD')).toBe('BRK-B')
  })
})
