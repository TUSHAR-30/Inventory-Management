import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { orderApi } from '../api'
import type { Order, PaymentMethod } from '../api'
import { OrderBadge, ReturnBadge } from '../components/OrderBadge'
import { ReturnPanel } from '../components/ReturnPanel'
import { ShareReceipt } from '../components/ShareReceipt'
import { Button, Card, ErrorBox, Spinner, Thumb } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'
import { paymentMethodLabel, round2 } from '../lib/orders'

const METHODS: PaymentMethod[] = ['cash', 'upi', 'card', 'other']

export default function OrderPage() {
  const { id = '' } = useParams()
  const navState = useLocation().state as { justCreated?: boolean; notice?: string } | null
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(navState?.notice ?? (navState?.justCreated ? 'Order completed. Stock has been updated.' : ''))
  const [choosingMethod, setChoosingMethod] = useState(false)
  const [returning, setReturning] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    orderApi.get(id).then(setOrder).catch((e) => setError(e.message))
  }, [id])

  const stockNote = (o: Order) => o.stock_not_restored?.length
    ? ` (stock not restored for deleted products: ${o.stock_not_restored.join(', ')})` : ''

  async function run(action: () => Promise<Order>, message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await action()
      setOrder(updated)
      setNotice(message + stockNote(updated))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setChoosingMethod(false)
    }
  }

  function returned(updated: Order) {
    const last = updated.returns[updated.returns.length - 1]
    setOrder(updated)
    setReturning(false)
    setError('')
    setNotice(
      (last.refund_method
        ? `Return recorded. Refund ${formatPrice(last.refund_amount)} by ${paymentMethodLabel(last.refund_method)}.`
        : `Return recorded. Amount due reduced by ${formatPrice(last.refund_amount)}.`) +
      (last.restocked ? ' Items are back in stock.' : ' Items were not put back in stock.') +
      stockNote(updated),
    )
  }

  if (!order) {
    return error ? <ErrorBox>{error}</ErrorBox> : <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>
  }

  const cancelled = order.status === 'cancelled'
  const hasReturns = order.returns.length > 0
  const canReturn = !cancelled && order.return_status !== 'full'
  const owes = !cancelled && order.amount_due > 0
  const credit = order.exchange_from?.credit_applied ?? 0
  const canExchange = canReturn && order.payment.status === 'paid'
  const canCancel = !cancelled && !hasReturns && !order.exchange_from
  const hasMoreActions = canReturn || canExchange || canCancel

  return (
    <div className="space-y-4">
      <Link to="/sales" className="text-sm font-semibold text-brand-700 dark:text-brand-500">← Orders</Link>

      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Order #{order.number}</h1>
          <p className="text-sm text-stone-500">{formatDateTime(order.created_at)}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <OrderBadge order={order} />
          <ReturnBadge order={order} />
        </div>
      </div>

      {notice && <p className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">✓ {notice}</p>}
      {order.exchange_from && (
        <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950/50 dark:text-sky-200">
          Exchange for{' '}
          <Link to={`/sales/${order.exchange_from.order_id}`} className="font-semibold underline">order #{order.exchange_from.number}</Link>
          {' · '}{formatPrice(credit)} credit from returned items
        </p>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}

      <Card className="!p-0">
        <ul className="divide-y divide-stone-200 dark:divide-stone-800">
          {order.items.map((item) => (
            <li key={item.product_id} className="flex items-center gap-3 p-3 text-sm">
              <Thumb url={item.thumbnail_url} alt="" className="size-12 shrink-0 rounded-lg ring-1 ring-stone-200 dark:ring-stone-800" />
              <Link to={`/item/${item.product_id}`} className="min-w-0 flex-1">
                <div className="truncate font-semibold">{item.name}</div>
                <div className="text-stone-500">
                  {item.quantity} × {formatPrice(item.unit_price)}
                  {item.list_price != null && <span className="ml-1 text-xs">(list {formatPrice(item.list_price)})</span>}
                  {item.returned_quantity > 0 && (
                    <span className="ml-1 font-medium text-amber-700 dark:text-amber-400">
                      · {item.returned_quantity === item.quantity ? 'all' : item.returned_quantity} returned
                    </span>
                  )}
                </div>
                {item.stock_taken != null && item.stock_taken < item.quantity && (
                  <div className="text-xs text-amber-700 dark:text-amber-400">
                    {item.quantity - item.stock_taken} sold with the stock count at 0
                  </div>
                )}
              </Link>
              <span className="font-semibold tabular-nums">{formatPrice(item.line_total)}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-1 border-t border-stone-200 p-3 text-sm dark:border-stone-800">
          <Line label="Subtotal" value={formatPrice(order.subtotal)} />
          {order.discount_amount > 0 && (
            <Line label={`Discount${order.discount?.type === 'percent' ? ` (${order.discount.value}%)` : ''}`}
              value={`− ${formatPrice(order.discount_amount)}`} />
          )}
          {hasReturns ? (
            <>
              <Line label="Total" value={formatPrice(order.total)} />
              <Line label="Returned" value={`− ${formatPrice(order.returned_amount)}`} />
              <div className="flex justify-between pt-1 text-lg font-bold">
                <span>Net total</span><span className="tabular-nums">{formatPrice(order.net_total)}</span>
              </div>
            </>
          ) : (
            <div className="flex justify-between pt-1 text-lg font-bold">
              <span>Total</span>
              <span className={`tabular-nums ${cancelled ? 'line-through' : ''}`}>{formatPrice(order.total)}</span>
            </div>
          )}
          {!cancelled && <ProfitLines order={order} />}
        </div>
      </Card>

      <Card className="space-y-2 text-sm">
        {credit > 0 && (
          <div className="flex justify-between">
            <span className="text-stone-500">Exchange credit</span>
            <span className="font-medium tabular-nums">{formatPrice(credit)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-stone-500">{credit > 0 ? 'Balance' : 'Payment'}</span>
          <span className="text-right font-medium">
            {order.payment.status === 'paid'
              ? order.payment.method
                ? `Paid${credit > 0 ? ` ${formatPrice(round2(order.total - credit))}` : ''} · ${paymentMethodLabel(order.payment.method)}${order.payment.paid_at ? ` · ${formatDateTime(order.payment.paid_at)}` : ''}`
                : 'Covered by exchange credit'
              : order.amount_due > 0 ? `Unpaid · ${formatPrice(order.amount_due)} due` : 'Nothing due'}
          </span>
        </div>
        {(order.customer?.name || order.customer?.phone) && (
          <div className="flex justify-between">
            <span className="text-stone-500">Customer</span>
            <span className="text-right font-medium">
              {order.customer?.name}
              {order.customer?.phone && (
                <a href={`tel:${order.customer.phone.replace(/\s/g, '')}`} className="block text-brand-700 dark:text-brand-500">
                  {order.customer.phone}
                </a>
              )}
            </span>
          </div>
        )}
        {order.note && (
          <div className="flex justify-between gap-4"><span className="text-stone-500">Note</span><span className="text-right">{order.note}</span></div>
        )}
        {cancelled && order.cancelled_at && (
          <div className="flex justify-between"><span className="text-stone-500">Cancelled</span><span>{formatDateTime(order.cancelled_at)}</span></div>
        )}
      </Card>

      {hasReturns && (
        <Card>
          <p className="mb-2 font-semibold">Returns ({order.returns.length})</p>
          <ul className="space-y-3">
            {order.returns.map((ret) => (
              <li key={ret.id} className="rounded-xl bg-stone-50 p-3 text-sm dark:bg-stone-800/50">
                <div className="mb-1 flex justify-between gap-2">
                  <span className="text-stone-500">{formatDateTime(ret.created_at)}</span>
                  <span className="font-semibold tabular-nums">− {formatPrice(ret.refund_amount)}</span>
                </div>
                <div>{ret.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</div>
                <div className="mt-1 text-xs text-stone-500">
                  {ret.exchange ? (
                    <>
                      Exchanged for{' '}
                      <Link to={`/sales/${ret.exchange.order_id}`} className="font-semibold text-brand-700 underline dark:text-brand-500">
                        order #{ret.exchange.number}
                      </Link>
                      {`: ${formatPrice(ret.exchange.credit_applied)} as credit`}
                      {ret.exchange.cash_refund > 0 && `, ${formatPrice(ret.exchange.cash_refund)} refunded by ${paymentMethodLabel(ret.refund_method)}`}
                    </>
                  ) : ret.refund_method ? `Refunded by ${paymentMethodLabel(ret.refund_method)}` : 'Deducted from amount due'}
                  {ret.refund_manual && ret.suggested_refund !== null &&
                    ` · entered manually (suggested ${formatPrice(ret.suggested_refund)})`}
                  {' · '}{ret.restocked ? 'Back in stock' : 'Not restocked'}
                  {ret.reason && ` · ${ret.reason}`}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {returning ? (
        <ReturnPanel order={order} onDone={returned} onCancel={() => setReturning(false)} />
      ) : (
        <div className="space-y-2">
          {owes && (
            choosingMethod ? (
              <Card className="space-y-2">
                <p className="text-sm font-semibold">Paid {formatPrice(order.amount_due)} by</p>
                <div className="grid grid-cols-4 gap-2">
                  {METHODS.map((m) => (
                    <Button key={m} variant="secondary" disabled={busy}
                      onClick={() => run(() => orderApi.update(order.id, { payment: { status: 'paid', method: m } }), 'Marked as paid')}>
                      {paymentMethodLabel(m)}
                    </Button>
                  ))}
                </div>
              </Card>
            ) : (
              <Button className="w-full" disabled={busy} onClick={() => setChoosingMethod(true)}>
                Mark as paid · {formatPrice(order.amount_due)}
              </Button>
            )
          )}

          <ShareReceipt order={order} />

          {hasMoreActions && (
            <Button variant="secondary" className="w-full" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              More actions
              <Icon d="m6 9 6 6 6-6" className={`size-4 transition ${moreOpen ? 'rotate-180' : ''}`} />
            </Button>
          )}

          {moreOpen && hasMoreActions && (
            <Card className="divide-y divide-stone-200 !p-0 dark:divide-stone-800">
              {canReturn && (
                <MenuRow disabled={busy} onClick={() => { setReturning(true); setMoreOpen(false); setNotice('') }}
                  title="Return items" hint="Refund and put items back in stock" />
              )}
              {canExchange && (
                <Link to={`/sales/${order.id}/exchange`} className="block px-4 py-3 hover:bg-stone-50 dark:hover:bg-stone-800/50">
                  <span className="block text-sm font-semibold">Exchange items</span>
                  <span className="block text-xs text-stone-500">Swap returned items for other products</span>
                </Link>
              )}
              {canCancel && (
                <MenuRow danger disabled={busy}
                  onClick={() => confirm(`Cancel order #${order.number}? All its items go back into stock.`) &&
                    run(() => orderApi.cancel(order.id), 'Order cancelled. Items are back in stock.')}
                  title="Cancel whole order" hint="All items go back into stock" />
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

function MenuRow({ title, hint, onClick, disabled, danger = false }: {
  title: string
  hint: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="block w-full px-4 py-3 text-left hover:bg-stone-50 disabled:opacity-60 dark:hover:bg-stone-800/50">
      <span className={`block text-sm font-semibold ${danger ? 'text-red-700 dark:text-red-400' : ''}`}>{title}</span>
      <span className="block text-xs text-stone-500">{hint}</span>
    </button>
  )
}

function Icon({ d, className = 'size-5' }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" className={className} aria-hidden>
      <path d={d} />
    </svg>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-stone-500">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}

/** Owner-only: purchase cost and profit of what the customer kept. */
function ProfitLines({ order }: { order: Order }) {
  if (order.cost_missing.length > 0) {
    return (
      <p className="border-t border-dashed border-stone-200 pt-2 text-xs text-stone-500 dark:border-stone-800">
        Profit unknown: no purchase price for {order.cost_missing.join(', ')}.{' '}
        Set it on the product page.
      </p>
    )
  }
  if (order.profit === null || order.cost === null) return null
  const kept = order.net_total
  const margin = kept > 0 ? Math.round((order.profit / kept) * 100) : null
  const loss = order.profit < 0
  return (
    <div className="space-y-1 border-t border-dashed border-stone-200 pt-2 dark:border-stone-800">
      <Line label={`Purchase cost${order.profit_estimated ? '*' : ''}`} value={`− ${formatPrice(order.cost)}`} />
      <div className="flex justify-between font-semibold">
        <span>{loss ? 'Loss' : 'Profit'}</span>
        <span className={`tabular-nums ${loss ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
          {formatPrice(Math.abs(order.profit))}{margin !== null && !loss ? ` · ${margin}%` : ''}
        </span>
      </div>
      {order.profit_estimated && (
        <p className="text-xs text-stone-500">* Sold before purchase prices were recorded: today’s purchase price used.</p>
      )}
    </div>
  )
}
