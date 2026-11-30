import type { Ref } from 'react'
import type { Order, Shop } from '../api'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'
import { paymentMethodLabel } from '../lib/orders'

/** The paper receipt. Used for printing and for the shared receipt image.
 *  Always light: it represents paper. */
export function ReceiptView({ order, shop, className = '', ref }: {
  order: Order
  shop: Shop
  className?: string
  ref?: Ref<HTMLElement>
}) {
  return (
    <article ref={ref} className={`bg-white p-6 font-mono text-sm text-black ${className}`}>
      <header className="mb-4 text-center">
        <h1 className="text-lg font-bold">{shop.name}</h1>
        {shop.address && <p className="whitespace-pre-line">{shop.address}</p>}
        {shop.phone && <p>Ph: {shop.phone}</p>}
      </header>

      <div className="border-y border-dashed border-black py-2">
        <div className="flex justify-between"><span>Receipt #{order.number}</span><span>{formatDateTime(order.created_at)}</span></div>
        {order.customer?.name && <div>Customer: {order.customer.name}</div>}
        {order.customer?.phone && <div>Phone: {order.customer.phone}</div>}
        {order.status === 'cancelled' && <div className="mt-1 text-center font-bold">*** CANCELLED ***</div>}
      </div>

      <table className="my-2 w-full">
        <thead>
          <tr className="border-b border-dashed border-black text-left">
            <th className="py-1 font-semibold">Item</th>
            <th className="py-1 text-right font-semibold">Qty</th>
            <th className="py-1 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.product_id} className="align-top">
              <td className="py-1 pr-2">
                {item.name}
                <div className="text-xs">@ {formatPrice(item.unit_price)}</div>
              </td>
              <td className="py-1 text-right">{item.quantity}</td>
              <td className="py-1 text-right">{formatPrice(item.line_total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-0.5 border-t border-dashed border-black pt-2">
        <div className="flex justify-between"><span>Subtotal</span><span>{formatPrice(order.subtotal)}</span></div>
        {order.discount_amount > 0 && (
          <div className="flex justify-between">
            <span>Discount{order.discount?.type === 'percent' ? ` (${order.discount.value}%)` : ''}</span>
            <span>-{formatPrice(order.discount_amount)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-dashed border-black pt-1 text-base font-bold">
          <span>TOTAL</span><span>{formatPrice(order.total)}</span>
        </div>
        {order.exchange_from && (
          <>
            <div className="flex justify-between">
              <span>Exchange credit (#{order.exchange_from.number})</span>
              <span>-{formatPrice(order.exchange_from.credit_applied)}</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>BALANCE</span>
              <span>{formatPrice(Math.max(0, order.total - order.exchange_from.credit_applied))}</span>
            </div>
          </>
        )}
        <div className="flex justify-between pt-1">
          <span>Payment</span>
          <span>
            {order.payment.status === 'paid'
              ? order.payment.method ? `Paid (${paymentMethodLabel(order.payment.method)})` : 'Covered by credit'
              : order.amount_due > 0 ? `UNPAID (${formatPrice(order.amount_due)})` : 'Nothing due'}
          </span>
        </div>
      </div>

      {order.returns.length > 0 && (
        <div className="mt-3 border-t border-dashed border-black pt-2">
          <div className="mb-1 font-semibold">RETURNS</div>
          {order.returns.map((ret) => (
            <div key={ret.id} className="mb-1">
              <div className="flex justify-between">
                <span>{formatDateTime(ret.created_at)}</span>
                <span>-{formatPrice(ret.refund_amount)}</span>
              </div>
              {ret.items.map((item) => (
                <div key={item.product_id} className="pl-2 text-xs">{item.quantity} x {item.name}</div>
              ))}
              <div className="pl-2 text-xs">
                {ret.exchange
                  ? `Exchanged for #${ret.exchange.number} (credit ${formatPrice(ret.exchange.credit_applied)}` +
                    (ret.exchange.cash_refund > 0 ? `, refunded ${formatPrice(ret.exchange.cash_refund)} ${paymentMethodLabel(ret.refund_method)})` : ')')
                  : ret.refund_method ? `Refunded (${paymentMethodLabel(ret.refund_method)})` : 'Deducted from amount due'}
              </div>
            </div>
          ))}
          <div className="flex justify-between border-t border-dashed border-black pt-1 text-base font-bold">
            <span>NET TOTAL</span><span>{formatPrice(order.net_total)}</span>
          </div>
        </div>
      )}

      {shop.footer && <p className="mt-4 whitespace-pre-line text-center">{shop.footer}</p>}
    </article>
  )
}
