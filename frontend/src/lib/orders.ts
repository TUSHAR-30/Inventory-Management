import type { Order, PaymentMethod } from '../api'

export const METHOD_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other' }

export const paymentMethodLabel = (method: PaymentMethod | null) => (method ? METHOD_LABEL[method] : '')

export const round2 = (n: number) => Math.round(n * 100) / 100

/** Items of an order that can still be returned, with how many are left. */
export function returnableItems(order: Order) {
  return order.items
    .map((item) => ({ ...item, left: item.quantity - item.returned_quantity }))
    .filter((item) => item.left > 0)
}

/**
 * Suggested refund for returning `qty` (product_id -> quantity) from an order.
 * Mirrors the server: the order discount is shared proportionally; the final
 * return absorbs rounding paise; never more than is still refundable.
 */
export function suggestRefund(order: Order, qty: Record<string, number>) {
  const items = returnableItems(order)
  // Each item's share of what the order finally cost (discount shared proportionally).
  const share = (unitPrice: number, quantity: number) =>
    order.subtotal ? (unitPrice * quantity * order.total) / order.subtotal : 0
  const refundable = round2(order.total - order.returned_amount)
  const everythingBack = items.every((item) => (qty[item.product_id] ?? 0) >= item.left)
  const proportional = round2(items.reduce(
    (sum, item) => sum + round2(share(item.unit_price, qty[item.product_id] ?? 0)), 0))
  const suggested = everythingBack && Math.abs(refundable - proportional) < 1
    ? refundable
    : Math.min(proportional, refundable)
  return { suggested, refundable }
}
