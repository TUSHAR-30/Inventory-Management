import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reportApi } from '../api'
import type { ProductSales } from '../api'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'
import { Card, Spinner } from './ui'

const SHOWN = 5

/** Product page: every sale of this product, with totals. */
export function ProductSalesCard({ productId, refreshKey }: { productId: string; refreshKey?: unknown }) {
  const [data, setData] = useState<ProductSales | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)

  useEffect(() => {
    reportApi.productSales(productId).then(setData).catch((e) => setError(e.message))
  }, [productId, refreshKey])

  if (error) return <Card className="text-sm text-red-700 dark:text-red-400">Sales: {error}</Card>
  if (!data) return <Card><Spinner className="size-5 text-brand-700" /></Card>

  const rows = all ? data.sales : data.sales.slice(0, SHOWN)

  return (
    <Card className="space-y-3 text-sm">
      <p className="font-semibold">Sales</p>
      {data.orders === 0 ? (
        <p className="text-stone-500">Not sold yet.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Sold" value={String(data.units)} />
            <Stat label="Revenue" value={formatPrice(data.revenue)} />
            <Stat label="Profit" value={data.profit === null ? '—' : formatPrice(data.profit)}
              tone={data.profit !== null && data.profit < 0 ? 'bad' : 'good'} />
          </dl>
          {data.profit === null && (
            <p className="text-xs text-stone-500">Profit needs a purchase price for every sale.</p>
          )}
          <ul className="divide-y divide-stone-200 dark:divide-stone-800">
            {rows.map((s) => (
              <li key={s.order_id}>
                <Link to={`/sales/${s.order_id}`} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="font-medium">
                      #{s.number}{s.customer_name ? ` · ${s.customer_name}` : ''}
                    </div>
                    <div className="text-xs text-stone-500">
                      {formatDateTime(s.created_at)} · {s.quantity} × {formatPrice(s.unit_price)}
                      {s.returned_quantity > 0 && <span className="text-amber-700 dark:text-amber-400"> · {s.returned_quantity} returned</span>}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div>{formatPrice(s.revenue)}</div>
                    {s.profit !== null && (
                      <div className={`text-xs ${s.profit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {s.profit < 0 ? '−' : '+'}{formatPrice(Math.abs(s.profit))}{s.cost_estimated ? '*' : ''}
                      </div>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {data.sales.some((s) => s.cost_estimated) && (
            <p className="text-xs text-stone-500">* Sold before purchase prices were recorded: today’s purchase price used.</p>
          )}
          {data.sales.length > SHOWN && (
            <button type="button" onClick={() => setAll(!all)} className="font-semibold text-brand-700 dark:text-brand-500">
              {all ? 'Show fewer' : `Show all ${data.sales.length} sales`}
            </button>
          )}
        </>
      )}
    </Card>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-xl bg-stone-50 px-2 py-2 dark:bg-stone-800/50">
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className={`font-bold tabular-nums ${tone === 'bad' ? 'text-red-700 dark:text-red-400' : tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
        {value}
      </dd>
    </div>
  )
}
