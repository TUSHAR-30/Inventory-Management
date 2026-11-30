import { useState } from 'react'
import { orderApi } from '../api'
import type { Order, PaymentMethod } from '../api'
import { formatPrice } from '../lib/image'
import { METHOD_LABEL, returnableItems, round2, suggestRefund } from '../lib/orders'
import { Button, Card, ErrorBox, Spinner, inputClass } from './ui'

/** Pick which items (and how many) the customer is bringing back. */
export function ReturnPanel({ order, onDone, onCancel }: {
  order: Order
  onDone: (updated: Order) => void
  onCancel: () => void
}) {
  const returnable = returnableItems(order)
  const [qty, setQty] = useState<Record<string, number>>({})
  const [restock, setRestock] = useState(true)
  const [reason, setReason] = useState('')
  const paid = order.payment.status === 'paid'
  const [method, setMethod] = useState<PaymentMethod>(order.payment.method ?? 'cash')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const chosen = returnable.filter((item) => (qty[item.product_id] ?? 0) > 0)
  const count = chosen.reduce((n, item) => n + qty[item.product_id], 0)

  const { suggested, refundable } = suggestRefund(order, qty)

  // Owner-entered amount; null = follow the suggestion as items are picked.
  const [customAmount, setCustomAmount] = useState<string | null>(null)
  const amountText = customAmount ?? (count ? String(suggested) : '')
  const amount = Number(amountText)
  const amountValid = amountText.trim() !== '' && Number.isFinite(amount) && amount >= 0 && amount <= refundable
  const manual = customAmount !== null && round2(amount) !== suggested

  const set = (productId: string, value: number, max: number) =>
    setQty({ ...qty, [productId]: Math.max(0, Math.min(max, value)) })

  async function submit() {
    if (!amountValid) {
      return setError(`Enter a refund between ${formatPrice(0)} and ${formatPrice(refundable)}`)
    }
    setBusy(true)
    setError('')
    try {
      const updated = await orderApi.createReturn(order.id, {
        items: chosen.map((item) => ({ product_id: item.product_id, quantity: qty[item.product_id] })),
        restock,
        reason: reason.trim(),
        refund_method: paid ? method : null,
        refund_amount: customAmount === null ? null : round2(amount),
      })
      onDone(updated)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-4 ring-2 !ring-brand-600">
      <div className="flex items-center justify-between">
        <p className="font-semibold">Return items</p>
        <button type="button" onClick={() => setQty(Object.fromEntries(returnable.map((i) => [i.product_id, i.left])))}
          className="text-sm font-semibold text-brand-700 dark:text-brand-500">
          Select all
        </button>
      </div>

      <ul className="divide-y divide-stone-200 dark:divide-stone-800">
        {returnable.map((item) => {
          const n = qty[item.product_id] ?? 0
          return (
            <li key={item.product_id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{item.name}</div>
                <div className="text-xs text-stone-500">
                  {item.left} of {item.quantity} can be returned · {formatPrice(item.unit_price)} each
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button variant="secondary" className="!min-h-9 w-9 !px-0" disabled={n === 0}
                  aria-label={`Return fewer ${item.name}`} onClick={() => set(item.product_id, n - 1, item.left)}>−</Button>
                <span className="w-7 text-center font-semibold tabular-nums">{n}</span>
                <Button variant="secondary" className="!min-h-9 w-9 !px-0" disabled={n >= item.left}
                  aria-label={`Return more ${item.name}`} onClick={() => set(item.product_id, n + 1, item.left)}>+</Button>
              </div>
            </li>
          )
        })}
      </ul>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)}
          className="mt-0.5 size-5 accent-brand-700" />
        <span>
          <span className="font-medium">Put back in stock</span>
          <span className="block text-stone-500">Turn off for damaged items that can’t be sold again.</span>
        </span>
      </label>

      <input className={inputClass} maxLength={300} placeholder="Reason (optional), e.g. wrong size, damaged"
        value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Return reason" />

      {paid && (
        <div>
          <p className="mb-1 text-sm font-medium text-stone-600 dark:text-stone-400">Refund by</p>
          <div className="grid grid-cols-4 gap-2" role="radiogroup">
            {(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
                className={`min-h-10 rounded-xl text-sm font-medium ring-1 ${method === m
                  ? 'bg-brand-50 text-brand-800 ring-brand-600 dark:bg-brand-800/30 dark:text-brand-500'
                  : 'bg-white ring-stone-300 dark:bg-stone-900 dark:ring-stone-700'}`}>
                {METHOD_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
        <label className="flex items-center justify-between gap-3">
          <span className="font-semibold">{paid ? 'Refund to customer (₹)' : 'Reduce amount due by (₹)'}</span>
          <input
            type="number" inputMode="decimal" min="0" max={refundable} step="0.01"
            disabled={count === 0}
            value={amountText}
            onChange={(e) => setCustomAmount(e.target.value)}
            aria-invalid={count > 0 && !amountValid}
            className={`w-32 rounded-lg border-0 bg-white px-2 py-2 text-right text-base font-semibold tabular-nums ring-1 focus:ring-2 focus:outline-none dark:bg-stone-900 ${
              count > 0 && !amountValid ? 'ring-red-500 focus:ring-red-500' : 'ring-stone-300 focus:ring-brand-600 dark:ring-stone-700'}`}
          />
        </label>
        {count > 0 && (
          <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
            <span>
              Suggested {formatPrice(suggested)}
              {order.discount_amount > 0 && ' (includes this order’s discount)'}
              {' · '}max {formatPrice(refundable)}
            </span>
            {manual && (
              <button type="button" onClick={() => setCustomAmount(null)}
                className="shrink-0 font-semibold text-brand-700 dark:text-brand-500">
                Use suggested
              </button>
            )}
          </div>
        )}
        {count > 0 && !amountValid && (
          <p className="text-xs font-medium text-red-700 dark:text-red-400">
            Enter an amount between {formatPrice(0)} and {formatPrice(refundable)}.
          </p>
        )}
      </div>

      {error && <ErrorBox>{error}</ErrorBox>}

      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Back</Button>
        <Button disabled={busy || count === 0 || !amountValid} onClick={submit}>
          {busy ? <Spinner className="size-4" /> : `Return ${count || ''} item${count === 1 ? '' : 's'}`}
        </Button>
      </div>
    </Card>
  )
}
