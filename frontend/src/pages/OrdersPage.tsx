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
        <Link to="/cart" className="inline-flex h-10 items-center gap-1 rounded-full bg-gradient-to-b from-brand-600 to-brand-700 px-4 text-sm font-semibold text-white shadow-warm transition active:scale-95">
          {cart.count ? `Order in progress (${cart.count})` : <><span aria-hidden className="text-lg leading-none">+</span> New order</>}
        </Link>
      }>
        Orders
      </PageTitle>

      <div className="grid grid-cols-4 gap-1 rounded-full bg-white p-1 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800" role="tablist">
        {PERIODS.map((p) => (
          <button key={p.value} type="button" role="tab" aria-selected={period === p.value}
            onClick={() => setPeriod(p.value)}
            className={`h-9 rounded-full text-sm font-semibold whitespace-nowrap transition ${period === p.value
              ? 'bg-brand-700 text-white shadow-sm'
              : 'text-stone-600 hover:bg-cream-100 dark:text-stone-400 dark:hover:bg-stone-800'}`}>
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
            className={`h-9 rounded-full px-3.5 text-sm font-semibold transition active:scale-95 ${show === s
              ? 'bg-stone-900 text-white shadow-sm dark:bg-white dark:text-stone-900'
              : 'bg-white text-stone-700 ring-1 ring-stone-900/10 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'}`}>
            {{ all: 'All', unpaid: 'Unpaid', cancelled: 'Cancelled' }[s]}
          </button>
        ))}
      </div>

      {error && <ErrorBox>{error}</ErrorBox>}
      {!orders && !error && <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>}
      {orders?.length === 0 && (
        <div className="animate-rise rounded-3xl bg-white px-6 py-10 text-center shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
          <div aria-hidden className="text-4xl">🧾</div>
          <p className="mt-2 font-display text-xl font-bold">No orders here</p>
          <p className="mt-1 text-sm text-stone-500">
            {query ? 'Nothing matches that search.' : 'Sales appear here as soon as you make them.'}
          </p>
        </div>
      )}

      <ul className="space-y-2">
        {orders?.map((o, i) => (
          <li key={o.id} className="animate-rise" style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}>
            <Link to={`/sales/${o.id}`}
              className="flex items-center gap-3 rounded-3xl bg-white p-3 shadow-warm ring-1 ring-stone-900/5 transition hover:ring-brand-600 active:scale-[0.99] dark:bg-stone-900 dark:ring-stone-800">
              <span aria-hidden className={`flex h-11 min-w-11 shrink-0 items-center justify-center rounded-2xl px-2 font-display text-xs font-bold tabular-nums ${
                o.status === 'cancelled' ? 'bg-stone-100 text-stone-400 dark:bg-stone-800'
                  : o.payment.status === 'unpaid' ? 'bg-gold-300/40 text-amber-800 dark:text-amber-300'
                  : 'bg-brand-50 text-brand-800 dark:bg-brand-800/30 dark:text-brand-500'}`}>
                #{o.number}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold">{o.customer?.name || `Order #${o.number}`}</span>
                  <OrderBadge order={o} />
                  <ReturnBadge order={o} />
                </div>
                <div className="truncate text-sm text-stone-500">
                  {period === 'today' || period === 'yesterday' ? formatTime(o.created_at) : formatDateTime(o.created_at)}
                  {' · '}{itemCount(o)} item{itemCount(o) === 1 ? '' : 's'}
                </div>
              </div>
              <span className="text-right">
                <span className={`block font-display text-lg font-bold tabular-nums ${o.status === 'cancelled' ? 'text-stone-400 line-through' : ''}`}>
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
      <div className="text-[11px] font-semibold tracking-wider text-stone-500 uppercase">{label}</div>
      <div className={`truncate font-display text-xl font-bold tabular-nums ${warn ? 'text-amber-700 dark:text-amber-400' : ''}`}>{value}</div>
      {hint && <div className="text-xs text-stone-500">{hint}</div>}
    </Card>
  )
}

const itemCount = (o: Order) => o.items.reduce((n, item) => n + item.quantity, 0)
