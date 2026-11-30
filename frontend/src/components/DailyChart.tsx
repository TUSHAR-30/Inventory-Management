import { useMemo, useState } from 'react'
import { formatPrice } from '../lib/image'

export interface DayPoint {
  date: string // YYYY-MM-DD (local day)
  net_sales: number
  profit: number
  orders: number
}

type Metric = 'net_sales' | 'profit'
const METRICS: Record<Metric, string> = { net_sales: 'Net sales', profit: 'Profit' }

/** ₹950, ₹12.4k, ₹3.2L, ₹1.1Cr - short labels for the axis. */
function compactRupees(n: number) {
  const sign = n < 0 ? '−' : ''
  const a = Math.abs(n)
  const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ''))
  if (a < 1000) return `${sign}₹${Math.round(a)}`
  if (a < 100000) return `${sign}₹${fmt(a / 1000)}k`
  if (a < 10000000) return `${sign}₹${fmt(a / 100000)}L`
  return `${sign}₹${fmt(a / 10000000)}Cr`
}

const dayLabel = (date: string, month = false) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, month
    ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })

/** Long periods read better by month than as hundreds of hair-thin bars. */
function byMonth(days: DayPoint[]): DayPoint[] {
  const months = new Map<string, DayPoint>()
  for (const d of days) {
    const key = `${d.date.slice(0, 7)}-01`
    const m = months.get(key) ?? { date: key, net_sales: 0, profit: 0, orders: 0 }
    m.net_sales += d.net_sales
    m.profit += d.profit
    m.orders += d.orders
    months.set(key, m)
  }
  return [...months.values()]
}

/**
 * Single-series bar chart (net sales OR profit - never two scales on one
 * chart). Bars grow from a zero baseline; losses go below it. Hover, focus or
 * tap a day for its exact numbers; "Table" shows every value.
 */
export function DailyChart({ days }: { days: DayPoint[] }) {
  const [metric, setMetric] = useState<Metric>('net_sales')
  const [active, setActive] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const monthly = days.length > 62
  const points = useMemo(() => (monthly ? byMonth(days) : days), [days, monthly])

  const values = points.map((p) => p[metric])
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  const span = max - min || 1
  const zeroFromTop = (max / span) * 100 // % from the top where 0 sits
  // Label the top, the zero baseline, and the bottom when there are losses.
  const ticks = (min < 0 ? [max, 0, min] : [max, max / 2, 0]).filter((v, i, all) => all.indexOf(v) === i)

  const shown = active ?? null
  const point = shown !== null ? points[shown] : null

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex rounded-lg bg-stone-200/70 p-0.5 text-xs font-semibold dark:bg-stone-800" role="tablist" aria-label="Measure">
          {(Object.keys(METRICS) as Metric[]).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={metric === m} onClick={() => setMetric(m)}
              className={`rounded-md px-2.5 py-1 ${metric === m ? 'bg-white shadow-sm dark:bg-stone-700' : 'text-stone-500'}`}>
              {METRICS[m]}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setTable(!table)} className="text-xs font-semibold text-brand-700 dark:text-brand-500">
          {table ? 'Chart' : 'Table'}
        </button>
      </div>

      {table ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-left text-xs text-stone-500 dark:bg-stone-900">
              <tr><th className="py-1 font-medium">{monthly ? 'Month' : 'Day'}</th><th className="py-1 text-right font-medium">Orders</th>
                <th className="py-1 text-right font-medium">Net sales</th><th className="py-1 text-right font-medium">Profit</th></tr>
            </thead>
            <tbody className="tabular-nums">
              {points.map((p) => (
                <tr key={p.date} className="border-t border-stone-100 dark:border-stone-800">
                  <td className="py-1">{dayLabel(p.date, monthly)}</td>
                  <td className="py-1 text-right">{p.orders}</td>
                  <td className="py-1 text-right">{formatPrice(p.net_sales)}</td>
                  <td className="py-1 text-right">{formatPrice(p.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          {/* tooltip */}
          <div aria-live="polite" className="mb-2 h-10 text-sm">
            {point ? (
              <>
                <span className="font-semibold">{dayLabel(point.date, monthly)}</span>
                <span className="text-stone-500"> · {point.orders} order{point.orders === 1 ? '' : 's'}</span>
                <div className="tabular-nums">
                  {METRICS[metric]}: <strong>{formatPrice(point[metric])}</strong>
                </div>
              </>
            ) : (
              <span className="text-xs text-stone-500">Tap or hover a {monthly ? 'month' : 'day'} for details</span>
            )}
          </div>

          <div className="flex h-44 gap-2">
            {/* y axis */}
            <div className="relative w-12 shrink-0 text-right text-[11px] text-stone-500 tabular-nums">
              {ticks.map((v) => (
                <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${((max - v) / span) * 100}%` }}>
                  {compactRupees(v)}
                </span>
              ))}
            </div>
            {/* plot */}
            <div className="relative flex-1" onMouseLeave={() => setActive(null)}>
              {ticks.map((v) => (
                <div key={v} aria-hidden className={`absolute inset-x-0 border-t ${v === 0
                  ? 'border-stone-400 dark:border-stone-500' : 'border-dashed border-stone-200 dark:border-stone-800'}`}
                  style={{ top: `${((max - v) / span) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex gap-[2px]">
                {points.map((p, i) => {
                  const v = p[metric]
                  const h = (Math.abs(v) / span) * 100
                  return (
                    <button key={p.date} type="button"
                      aria-label={`${dayLabel(p.date, monthly)}: ${METRICS[metric]} ${formatPrice(v)}, ${p.orders} orders`}
                      onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}
                      onClick={() => setActive(active === i ? null : i)}
                      className="group relative h-full min-w-0 flex-1 cursor-pointer focus:outline-none">
                      <span aria-hidden className={`absolute inset-y-0 left-0 right-0 rounded-sm ${active === i ? 'bg-stone-200/60 dark:bg-stone-700/40' : ''}`} />
                      {v !== 0 && (
                        <span aria-hidden
                          className={`absolute left-1/2 w-full max-w-6 -translate-x-1/2 bg-brand-600 transition-opacity ${
                            v > 0 ? 'rounded-t' : 'rounded-b'} ${active !== null && active !== i ? 'opacity-50' : ''}`}
                          style={v > 0
                            ? { bottom: `${100 - zeroFromTop}%`, height: `${h}%` }
                            : { top: `${zeroFromTop}%`, height: `${h}%` }} />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
          {/* x axis: first, middle, last */}
          <div className="ml-14 mt-1 flex justify-between text-[11px] text-stone-500">
            <span>{points[0] && dayLabel(points[0].date, monthly)}</span>
            {points.length > 2 && <span>{dayLabel(points[Math.floor(points.length / 2)].date, monthly)}</span>}
            <span>{points.length > 1 && dayLabel(points[points.length - 1].date, monthly)}</span>
          </div>
        </div>
      )}
    </div>
  )
}
