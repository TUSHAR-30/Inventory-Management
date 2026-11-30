import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { reportApi } from '../api'
import type { CustomerDetail } from '../api'
import { OrderBadge, ReturnBadge } from '../components/OrderBadge'
import { Card, ErrorBox, Spinner, Thumb } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'
import { Initials } from './CustomersPage'

/** One customer: totals, what they buy, every order. */
export default function CustomerPage() {
  const { key = '' } = useParams()
  const [customer, setCustomer] = useState<CustomerDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    reportApi.customer(key).then(setCustomer).catch((e) => setError(e.message))
  }, [key])

  if (error) return <ErrorBox>{error}</ErrorBox>
  if (!customer) return <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>

  const phone = customer.phone.replace(/[^\d+]/g, '')
  const waNumber = phone.replace(/\D/g, '').replace(/^0/, '').replace(/^(\d{10})$/, '91$1')

  return (
    <div className="space-y-4">
      <Link to="/sales/customers" className="text-sm font-semibold text-brand-700 dark:text-brand-500">← Customers</Link>

      <div className="flex items-center gap-4">
        <Initials name={customer.name || customer.phone} large />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{customer.name || customer.phone}</h1>
          <p className="text-sm text-stone-500">Customer since {formatDateTime(customer.first_order_at)}</p>
        </div>
      </div>

      {customer.phone && (
        <div className="grid grid-cols-2 gap-2">
          <a href={`tel:${phone}`} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold ring-1 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700">
            📞 Call {customer.phone}
          </a>
          <a href={`https://wa.me/${waNumber}`} target="_blank" rel="noopener noreferrer"
            className="flex min-h-11 items-center justify-center rounded-xl bg-white text-sm font-semibold ring-1 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700">
            WhatsApp
          </a>
        </div>
      )}

      <dl className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Orders" value={String(customer.orders)} />
        <Stat label="Spent" value={formatPrice(customer.spent)} />
        <Stat label="Profit" value={customer.profit === null ? '—' : formatPrice(customer.profit)} />
      </dl>

      {customer.amount_due > 0 && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          Owes {formatPrice(customer.amount_due)} on unpaid orders.
        </p>
      )}

      {customer.products.length > 0 && (
        <Card>
          <p className="mb-2 text-sm font-semibold">Buys</p>
          <ul className="flex gap-3 overflow-x-auto pb-1">
            {customer.products.map((p) => (
              <li key={p.product_id} className="w-20 shrink-0">
                <Link to={`/item/${p.product_id}`} className="block">
                  <Thumb url={p.thumbnail_url} alt="" className="aspect-square w-full rounded-xl ring-1 ring-stone-200 dark:ring-stone-800" />
                  <div className="mt-1 truncate text-xs font-medium">{p.name}</div>
                  <div className="text-xs text-stone-500">× {p.units}</div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div>
        <p className="mb-2 text-sm font-semibold">Orders</p>
        <ul className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 dark:divide-stone-800 dark:bg-stone-900 dark:ring-stone-800">
          {customer.history.map((o) => (
            <li key={o.id}>
              <Link to={`/sales/${o.id}`} className="flex items-center justify-between gap-3 p-3 hover:bg-stone-50 dark:hover:bg-stone-800/50">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">#{o.number}</span>
                    <OrderBadge order={o} />
                    <ReturnBadge order={o} />
                  </div>
                  <div className="truncate text-xs text-stone-500">
                    {formatDateTime(o.created_at)} · {o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </div>
                </div>
                <div className="shrink-0 text-right text-sm tabular-nums">
                  <div className={`font-semibold ${o.status === 'cancelled' ? 'line-through opacity-60' : ''}`}>{formatPrice(o.net_total)}</div>
                  {o.profit !== null && (
                    <div className={`text-xs ${o.profit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {o.profit < 0 ? '−' : '+'}{formatPrice(Math.abs(o.profit))}
                    </div>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white px-2 py-2 ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="font-bold tabular-nums">{value}</dd>
    </div>
  )
}
