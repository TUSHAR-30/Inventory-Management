import type { Order } from '../api'
import { paymentMethodLabel } from '../lib/orders'

export function OrderBadge({ order }: { order: Order }) {
  const [label, style] =
    order.status === 'cancelled'
      ? ['Cancelled', 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300']
      : order.amount_due > 0
        ? ['Unpaid', 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300']
        : order.payment.status === 'unpaid'
          ? ['Nothing due', 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300']
          : [`Paid${order.payment.method ? ` · ${paymentMethodLabel(order.payment.method)}` : order.exchange_from ? ' · Credit' : ''}`,
            'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300']
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>
}

/** "Exchange" (order created by an exchange) and return state badges. */
export function ReturnBadge({ order }: { order: Order }) {
  return (
    <>
      {order.exchange_from && (
        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-950 dark:text-violet-300">
          Exchange
        </span>
      )}
      {order.return_status !== 'none' && (
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-300">
          {order.return_status === 'full' ? 'Returned' : 'Partly returned'}
        </span>
      )}
    </>
  )
}
