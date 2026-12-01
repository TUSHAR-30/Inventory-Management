import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { reportApi } from '../api'
import type { SalesReport } from '../api'
import { DailyChart } from '../components/DailyChart'
import { Card, ErrorBox, PageTitle, Spinner, Thumb, inputClass } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'
import { METHOD_LABEL } from '../lib/orders'

type Period = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'last-month' | 'custom'

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'custom', label: 'Custom' },
]

const PAYMENT_LABEL: Record<string, string> = { ...METHOD_LABEL, unpaid: 'Unpaid', credit: 'Exchange credit' }

/** Local day 'YYYY-MM-DD' <-> Date at local midnight. */
const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const midnight = (day: string) => new Date(`${day}T00:00:00`)
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

/** [first day, last day] (inclusive, local) for a period. */
function periodDays(period: Period, from: string | null, to: string | null): [string, string] {
  const today = midnight(toDay(new Date()))
  switch (period) {
    case 'yesterday': return [toDay(addDays(today, -1)), toDay(addDays(today, -1))]
    case '7d': return [toDay(addDays(today, -6)), toDay(today)]
    case '30d': return [toDay(addDays(today, -29)), toDay(today)]
    case 'month': return [toDay(new Date(today.getFullYear(), today.getMonth(), 1)), toDay(today)]
    case 'last-month': {
      const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
      return [toDay(first), toDay(new Date(today.getFullYear(), today.getMonth(), 0))]
    }
    case 'custom': {
      const a = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : toDay(addDays(today, -6))
      const b = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : toDay(today)
      return a <= b ? [a, b] : [b, a]
    }
    default: return [toDay(today), toDay(today)]
  }
}

export default function ReportsPage() {
  const [params, setParams] = useSearchParams()
  const period = (PERIODS.some((p) => p.value === params.get('p')) ? params.get('p') : '7d') as Period
  const [first, last] = periodDays(period, params.get('from'), params.get('to'))
  const range = useMemo(() => ({
    from: midnight(first).toISOString(),
    to: addDays(midnight(last), 1).toISOString(),
  }), [first, last])
  const key = `${range.from}|${range.to}`

  const [result, setResult] = useState<{ key: string; report: SalesReport } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    const [from, to] = key.split('|')
    reportApi.sales({ from, to })
      .then((report) => { if (current) { setResult({ key, report }); setError('') } })
      .catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [key])

  const setPeriod = (p: Period) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    next.set('p', p)
    if (p === 'custom') { next.set('from', first); next.set('to', last) } else { next.delete('from'); next.delete('to') }
    return next
  }, { replace: true })
  const setCustom = (which: 'from' | 'to', value: string) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    if (value) next.set(which, value)
    return next
  }, { replace: true })

  const report = result?.report ?? null
  const loading = result?.key !== key
  const t = report?.totals
  const singleDay = first === last

  return (
    <div className="space-y-4">
      <PageTitle>Reports</PageTitle>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Period">
        {PERIODS.map((p) => (
          <button key={p.value} type="button" role="tab" aria-selected={period === p.value} onClick={() => setPeriod(p.value)}
            className={`h-9 shrink-0 rounded-full px-3.5 text-sm font-semibold ring-1 transition active:scale-95 ${period === p.value
              ? 'bg-brand-700 text-white ring-brand-700'
              : 'bg-white text-stone-700 ring-stone-900/10 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'}`}>
            {p.label}
          </button>
        ))}
      </div>

      {period === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-medium text-stone-500">From
            <input type="date" className={`${inputClass} mt-1`} value={first} max={last} onChange={(e) => setCustom('from', e.target.value)} />
          </label>
          <label className="text-xs font-medium text-stone-500">To
            <input type="date" className={`${inputClass} mt-1`} value={last} min={first} onChange={(e) => setCustom('to', e.target.value)} />
          </label>
        </div>
      )}

      <p className="text-sm text-stone-500">
        {singleDay ? dateLabel(first) : `${dateLabel(first)} – ${dateLabel(last)}`}
        {loading && report && <Spinner className="ml-2 size-3.5 align-middle text-brand-700" />}
      </p>

      {error && <ErrorBox>{error}</ErrorBox>}
      {!report && !error && <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>}

      {report && t && (
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {/* headline numbers */}
          <div className="grid grid-cols-2 gap-3">
            <Tile label="Net sales" value={formatPrice(t.net_sales)}
              sub={t.refunds > 0 ? `${formatPrice(t.gross_sales)} sold − ${formatPrice(t.refunds)} refunded` : `${t.orders} order${t.orders === 1 ? '' : 's'}`} />
            <Tile label={t.profit < 0 ? 'Loss' : 'Profit'}
              value={`${formatPrice(Math.abs(t.profit))}${report.profit_complete ? '' : '*'}`}
              sub={t.margin !== null ? `${t.margin}% margin` : '—'} tone={t.profit < 0 ? 'bad' : 'good'} />
          </div>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <Small label="Orders" value={String(t.orders)} />
            <Small label="Avg order" value={formatPrice(t.avg_order)} />
            <Small label="Items sold" value={String(t.items_sold)} />
            <Small label="Returns" value={t.returns ? `${t.items_returned} · ${formatPrice(t.refunds)}` : '0'} />
            <Small label="Unpaid" value={t.unpaid_amount ? formatPrice(t.unpaid_amount) : '—'} tone={t.unpaid_amount ? 'warn' : undefined} />
            <Small label="Cancelled" value={String(t.cancelled)} />
          </dl>

          {!report.profit_complete && (
            <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
              <p className="font-medium">* Profit is too high: these products were sold without a purchase price.</p>
              <ul className="mt-1 space-y-0.5">
                {report.missing_cost.slice(0, 5).map((m) => (
                  <li key={m.product_id}>
                    <Link to={`/item/${m.product_id}`} className="font-semibold underline">{m.name}</Link>
                    {' '}· {m.units} sold · {formatPrice(m.revenue)}
                  </li>
                ))}
              </ul>
              {report.missing_cost.length > 5 && <p className="mt-1">and {report.missing_cost.length - 5} more.</p>}
              <p className="mt-1 text-xs">Open each product and set its purchase price.</p>
            </div>
          )}
          {report.profit_estimated && (
            <p className="text-xs text-stone-500">Some sales were made before purchase prices were recorded; today’s purchase prices are used for them.</p>
          )}

          {!singleDay && (
            <Section title="Day by day">
              <DailyChart days={report.days} />
            </Section>
          )}

          {report.payments.length > 0 && (
            <Section title="How customers paid">
              <Bars rows={report.payments.map((p) => ({
                key: p.method, label: PAYMENT_LABEL[p.method] ?? p.method, value: p.amount,
                detail: `${p.orders} order${p.orders === 1 ? '' : 's'}`,
              }))} />
            </Section>
          )}

          <TopProducts report={report} />

          {report.categories.length > 1 && (
            <Section title="Sales by category">
              <Bars rows={report.categories.map((c) => ({
                key: c.name || '—', label: c.name || 'Uncategorised', value: c.revenue,
                detail: `${c.units} sold${c.profit !== null ? ` · profit ${formatPrice(c.profit)}` : ''}`,
              }))} />
            </Section>
          )}

          {report.customers.length > 0 && (
            <Section title="Top customers">
              <ul className="divide-y divide-stone-200 text-sm dark:divide-stone-800">
                {report.customers.slice(0, 5).map((c) => (
                  <li key={c.key}>
                    <Link to={`/sales/customers/${encodeURIComponent(c.key)}`} className="flex justify-between gap-3 py-2">
                      <span className="min-w-0 truncate font-medium">{c.name || c.phone}
                        <span className="font-normal text-stone-500"> · {c.orders} order{c.orders === 1 ? '' : 's'}</span></span>
                      <span className="shrink-0 font-semibold tabular-nums">{formatPrice(c.spent)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {report.not_selling.length > 0 && (
            <Section title={`In stock but not sold (${report.not_selling_count})`}
              hint="Products with stock that had no sales in this period. Oldest last sale first.">
              <ul className="divide-y divide-stone-200 text-sm dark:divide-stone-800">
                {report.not_selling.map((p) => (
                  <li key={p.product_id}>
                    <Link to={`/item/${p.product_id}`} className="flex items-center gap-3 py-2">
                      <Thumb url={p.thumbnail_url} alt="" className="size-10 shrink-0 rounded-lg ring-1 ring-stone-200 dark:ring-stone-800" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{p.name}</span>
                        <span className="block text-xs text-stone-500">
                          {p.quantity} in stock · {p.last_sold_at ? `last sold ${formatDateTime(p.last_sold_at)}` : 'never sold'}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-stone-500 tabular-nums">{formatPrice(p.quantity * p.price)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {t.orders === 0 && t.returns === 0 && (
            <p className="py-6 text-center text-stone-500">No sales in this period.</p>
          )}
        </div>
      )}
    </div>
  )
}

type ProductSort = 'revenue' | 'units' | 'profit'

function TopProducts({ report }: { report: SalesReport }) {
  const [sort, setSort] = useState<ProductSort>('revenue')
  const [all, setAll] = useState(false)
  const rows = [...report.products].sort((a, b) =>
    sort === 'units' ? b.units - a.units : sort === 'profit' ? (b.profit ?? -Infinity) - (a.profit ?? -Infinity) : b.revenue - a.revenue)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, 5)
  return (
    <Section title="Top products" action={
      <select aria-label="Sort top products" value={sort} onChange={(e) => setSort(e.target.value as ProductSort)}
        className="rounded-lg bg-transparent py-0.5 text-xs font-semibold text-brand-700 dark:text-brand-500">
        <option value="revenue">By sales</option>
        <option value="units">By units</option>
        <option value="profit">By profit</option>
      </select>
    }>
      <ul className="divide-y divide-stone-200 text-sm dark:divide-stone-800">
        {shown.map((p, i) => (
          <li key={p.product_id}>
            <Link to={`/item/${p.product_id}`} className="flex items-center gap-3 py-2">
              <span className="w-4 shrink-0 text-right text-xs text-stone-400 tabular-nums">{i + 1}</span>
              <Thumb url={p.thumbnail_url} alt="" className="size-10 shrink-0 rounded-lg ring-1 ring-stone-200 dark:ring-stone-800" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block text-xs text-stone-500">{p.units} sold</span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-semibold">{formatPrice(p.revenue)}</span>
                <span className={`block text-xs ${p.profit !== null && p.profit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {p.profit === null ? <span className="text-stone-400">no cost</span> : `${p.profit < 0 ? '−' : '+'}${formatPrice(Math.abs(p.profit))}`}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {rows.length > 5 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-sm font-semibold text-brand-700 dark:text-brand-500">
          {all ? 'Show top 5' : `Show all ${rows.length}`}
        </button>
      )}
    </Section>
  )
}

/** Horizontal bars, one colour, label + value as text (no colour needed to read it). */
function Bars({ rows }: { rows: { key: string; label: string; value: number; detail?: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="mb-1 flex justify-between gap-2">
            <span className="min-w-0 truncate">{r.label}{r.detail && <span className="text-xs text-stone-500"> · {r.detail}</span>}</span>
            <span className="shrink-0 font-semibold tabular-nums">{formatPrice(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-stone-100 dark:bg-stone-800">
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(0, (r.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{title}</p>
          {hint && <p className="text-xs text-stone-500">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'good' | 'bad' }) {
  return (
    <Card className="!p-3">
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <p className={`mt-0.5 font-display text-3xl leading-9 font-bold tabular-nums ${
        tone === 'bad' ? 'text-red-700 dark:text-red-400' : tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
        {value}
      </p>
      <p className="mt-0.5 truncate text-xs text-stone-500">{sub}</p>
    </Card>
  )
}

function Small({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return (
    <div className="rounded-xl bg-white px-2 py-2 ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <dt className="text-[11px] text-stone-500">{label}</dt>
      <dd className={`truncate text-sm font-bold tabular-nums ${tone === 'warn' ? 'text-amber-700 dark:text-amber-400' : ''}`}>{value}</dd>
    </div>
  )
}

const dateLabel = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
