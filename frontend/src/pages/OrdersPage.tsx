import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { orderApi } from '../api'
import type { Order, OrderFilters, OrderSummary } from '../api'
import { OrderBadge, ReturnBadge } from '../components/OrderBadge'
import { SalesTabs } from '../components/SalesTabs'
import { Card, ErrorBox, PageTitle, Spinner, inputClass } from '../components/ui'
import { useCart } from '../lib/cart'
import { dayRange, formatDateTime, formatTime } from '../lib/dates'
import { formatPrice } from '../lib/image'

type Period = 'today' | 'yesterday' | 'week' | 'all'
type Show = 'all' | 'unpaid' | 'cancelled'

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: '7 days' },
  { value: 'all', label: 'All time' },
]

function periodRange(period: Period): { from?: string; to?: string } {
  if (period === 'today') return dayRange(0)
  if (period === 'yesterday') return dayRange(1)
  if (period === 'week') return { from: dayRange(6).from, to: dayRange(0).to }
  return {}
}

export default function OrdersPage() {
  const cart = useCart()
  const [period, setPeriod] = useState<Period>('today')
  const [show, setShow] = useState<Show>('all')
  const [query, setQuery] = useState('')
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [summary, setSummary] = useState<OrderSummary | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const range = periodRange(period)
    const filters: OrderFilters = {
      ...range,
      q: query.trim() || undefined,
      status: show === 'cancelled' ? 'cancelled' : undefined,
      payment: show === 'unpaid' ? 'unpaid' : undefined,
    }
    const timer = setTimeout(() => {
      Promise.all([orderApi.list(filters), orderApi.summary(range)])
        .then(([list, totals]) => {
          setOrders(list)
          setSummary(totals)
          setError('')
        })
        .catch((e) => setError(e.message))
    }, 150)
    return () => clearTimeout(timer)
  }, [period, show, query])

  return (
    <div className="space-y-4">
      <SalesTabs />
      <PageTitle action={
        <Link to="/cart" className="rounded-xl bg-brand-700 px-3 py-2 text-sm font-semibold text-white">
          {cart.count ? `Order in progress (${cart.count})` : '+ New order'}
        </Link>
      }>
        Orders
      </PageTitle>

      <div className="flex gap-1 overflow-x-auto" role="tablist">
        {PERIODS.map((p) => (
          <button key={p.value} type="button" role="tab" aria-selected={period === p.value}
            onClick={() => setPeriod(p.value)}
            className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ring-1 ${period === p.value
              ? 'bg-brand-700 text-white ring-brand-700'
              : 'bg-white text-stone-700 ring-stone-300 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'}`}>
            {p.label}
          </button>
        ))}
      </div>

      {summary && (
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Net sales" value={formatPrice(summary.revenue)}
            hint={summary.returns
              ? `${formatPrice(summary.gross_sales)} sold · −${formatPrice(summary.returns_amount)} returned`
              : undefined} />
          <Stat label="Orders" value={String(summary.orders)}
            hint={`${summary.items_sold} sold${summary.items_returned ? ` · ${summary.items_returned} back` : ''}`} />
          <Stat label="Unpaid" value={formatPrice(summary.unpaid_amount)}
            hint={summary.unpaid_orders ? `${summary.unpaid_orders} order${summary.unpaid_orders > 1 ? 's' : ''}` : undefined}
            warn={summary.unpaid_orders > 0} />
        </div>
      )}

      <input className={inputClass} placeholder="Search order #, customer name or phone…" value={query}
        onChange={(e) => setQuery(e.target.value)} />

      <div className="flex gap-2" role="tablist">
        {(['all', 'unpaid', 'cancelled'] as Show[]).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={show === s} onClick={() => setShow(s)}
            className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${show === s
              ? 'bg-stone-800 text-white ring-stone-800 dark:bg-stone-200 dark:text-stone-900'
              : 'bg-white text-stone-700 ring-stone-300 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'}`}>
            {{ all: 'All', unpaid: 'Unpaid', cancelled: 'Cancelled' }[s]}
          </button>
        ))}
      </div>

      {error && <ErrorBox>{error}</ErrorBox>}
      {!orders && !error && <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>}
      {orders?.length === 0 && <p className="py-10 text-center text-stone-500">No orders here.</p>}

      <ul className="space-y-2">
        {orders?.map((o) => (
          <li key={o.id}>
            <Link to={`/sales/${o.id}`}
              className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200 hover:ring-brand-600 dark:bg-stone-900 dark:ring-stone-800">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold">#{o.number}</span>
                  <OrderBadge order={o} />
                  <ReturnBadge order={o} />
                </div>
                <div className="truncate text-sm text-stone-500">
                  {period === 'today' || period === 'yesterday' ? formatTime(o.created_at) : formatDateTime(o.created_at)}
                  {' · '}{o.items.reduce((n, i) => n + i.quantity, 0)} items
                  {o.customer?.name ? ` · ${o.customer.name}` : ''}
                </div>
              </div>
              <span className="text-right">
                <span className={`block font-semibold tabular-nums ${o.status === 'cancelled' ? 'text-stone-400 line-through' : ''}`}>
                  {formatPrice(o.status === 'cancelled' ? o.total : o.net_total)}
                </span>
                {o.returned_amount > 0 && (
                  <span className="block text-xs text-stone-400 line-through tabular-nums">{formatPrice(o.total)}</span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Stat({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <Card className="!p-3">
      <div className="text-xs text-stone-500">{label}</div>
      <div className={`truncate text-lg font-bold tabular-nums ${warn ? 'text-amber-700 dark:text-amber-400' : ''}`}>{value}</div>
      {hint && <div className="text-xs text-stone-500">{hint}</div>}
    </Card>
  )
}
