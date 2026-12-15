import { useState } from 'react'
import type { Point } from './engine'
export function Chart({
  points,
  mini = false,
  unit = '',
}: {
  points: Point[]
  mini?: boolean
  unit?: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  if (points.length < 2) return null
  const width = mini ? 52 : 640,
    height = mini ? 24 : 242
  const prices = points.map((p) => p.price),
    min = Math.min(...prices),
    max = Math.max(...prices)
  const margin = mini ? 2 : 16,
    span = width - 2 * margin
  const x = (i: number) => margin + (i / (prices.length - 1)) * span
  const y = (p: number) =>
    max === min ? height / 2 : margin + ((max - p) / (max - min)) * (height - margin * 2)
  const path = prices.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(p).toFixed(2)).join(' ')
  const index = Math.min(hover ?? prices.length - 1, prices.length - 1)
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n > 9999 ? 0 : 2 })
  if (mini)
    return (
      <svg className="dc-spark" viewBox="0 0 52 24" aria-hidden="true">
        <path
          d={path}
          fill="none"
          stroke={prices.at(-1)! >= prices[0] ? 'var(--up)' : 'var(--down)'}
          strokeWidth="1.6"
        />
      </svg>
    )
  return (
    <div className="dc-plot">
      <div className="dc-axis">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i}>{fmt(max - ((max - min) * i) / 4)}</span>
        ))}
      </div>
      <div className="dc-inner">
        <svg
          role="img"
          aria-label={
            points[0].date +
            ' 到 ' +
            points.at(-1)!.date +
            '，' +
            fmt(prices[0]) +
            ' 到 ' +
            fmt(prices.at(-1)!) +
            ' ' +
            unit
          }
          viewBox="0 0 640 242"
          preserveAspectRatio="none"
          onPointerLeave={() => setHover(null)}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            setHover(
              Math.max(
                0,
                Math.round(
                  ((((event.clientX - box.left) / box.width) * width - margin) / span) * (points.length - 1),
                ),
              ),
            )
          }}
        >
          <defs>
            <linearGradient id="dc-fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--coral)" stopOpacity=".18" />
              <stop offset="1" stopColor="var(--coral)" stopOpacity=".008" />
            </linearGradient>
          </defs>
          {[0, 1, 2, 3, 4].map((i) => (
            <line
              key={i}
              x1="16"
              x2="624"
              y1={margin + (i * (height - 2 * margin)) / 4}
              y2={margin + (i * (height - 2 * margin)) / 4}
              stroke="var(--line)"
              strokeDasharray="3 4"
            />
          ))}
          <path d={path + 'L624 234 L16 234Z'} fill="url(#dc-fade)" />
          <path
            d={path}
            fill="none"
            stroke="var(--coral)"
            strokeWidth="2.3"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
          <line x1="16" x2="624" y1={y(prices[0])} y2={y(prices[0])} stroke="#abb3bb" strokeDasharray="6 5" />
          {hover !== null && (
            <line x1={x(index)} x2={x(index)} y1="5" y2="234" stroke="#687177" strokeDasharray="3 4" />
          )}
        </svg>
        <span
          className="dc-point"
          style={{ left: (x(index) / width) * 100 + '%', top: (y(prices[index]) / height) * 100 + '%' }}
        />
        {hover !== null && (
          <div
            className="dc-tooltip"
            style={{ left: Math.min(78, Math.max(22, (x(index) / width) * 100)) + '%' }}
          >
            {points[index].date} · {fmt(prices[index])}
          </div>
        )}
        <div className="dc-ticks">
          {[...new Set([0, 0.25, 0.5, 0.75, 1].map((n) => Math.round(n * (points.length - 1))))].map((i) => (
            <span key={i}>{points[i].date.replace(/^\d{4}-/, '')}</span>
          ))}
        </div>
      </div>
    </div>
  )
}
