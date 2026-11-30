import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, api, orderApi } from '../api'
import type { Order, PaymentMethod } from '../api'
import { ProductPicker } from '../components/ProductPicker'
import { Button, Card, ErrorBox, Spinner, Thumb, inputClass } from '../components/ui'
import { formatPrice } from '../lib/image'
import { METHOD_LABEL, returnableItems, round2, suggestRefund } from '../lib/orders'

interface NewLine {
  productId: string
  name: string
  price: number
  thumbnailUrl: string | null
  inStock: number
  quantity: number
  priceText: string | null // hand-set price for this exchange; null = stored price
}

/** Exchange: some items come back, others go out, the difference is settled. */
export default function ExchangePage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [order, setOrder] = useState<Order | null>(null)
  const [loadError, setLoadError] = useState('')

  const [back, setBack] = useState<Record<string, number>>({})
  const [restock, setRestock] = useState(true)
  const [reason, setReason] = useState('')
  const [customCredit, setCustomCredit] = useState<string | null>(null)
  const [lines, setLines] = useState<NewLine[]>([])
  const [picker, setPicker] = useState(false)
  const [payLater, setPayLater] = useState(false)
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    orderApi.get(id).then((o) => {
      setOrder(o)
      setRefundMethod(o.payment.method ?? 'cash')
    }).catch((e) => setLoadError(e.message))
  }, [id])

  if (loadError) return <ErrorBox>{loadError}</ErrorBox>
  if (!order) return <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>

  const returnable = returnableItems(order)
  const blocked =
    order.status === 'cancelled' ? 'This order is cancelled.'
      : order.payment.status !== 'paid' ? 'Exchanges need a paid order. Mark it as paid first, or record a return and then a new order.'
        : returnable.length === 0 ? 'Everything from this order has already been returned.' : ''
  if (blocked) {
    return (
      <div className="space-y-4">
        <Link to={`/sales/${order.id}`} className="text-sm font-semibold text-brand-700 dark:text-brand-500">← Order #{order.number}</Link>
        <ErrorBox>{blocked}</ErrorBox>
      </div>
    )
  }

  // ---- credit for what comes back
  const backCount = returnable.reduce((n, item) => n + (back[item.product_id] ?? 0), 0)
  const { suggested, refundable } = suggestRefund(order, back)
  const creditText = customCredit ?? (backCount ? String(suggested) : '')
  const credit = Number(creditText)
  const creditValid = creditText.trim() !== '' && Number.isFinite(credit) && credit >= 0 && credit <= refundable

  // ---- what goes out. Returned units are back in stock first (if restocked).
  const available = (line: NewLine) => line.inStock + (restock ? back[line.productId] ?? 0 : 0)
  const priceOf = (line: NewLine) => (line.priceText === null ? line.price : Number(line.priceText))
  const priceValid = (line: NewLine) =>
    line.priceText === null || (line.priceText.trim() !== '' && Number.isFinite(Number(line.priceText)) && Number(line.priceText) >= 0)
  const badPrices = lines.filter((l) => !priceValid(l))
  const newCount = lines.reduce((n, l) => n + l.quantity, 0)
  const newTotal = round2(lines.reduce((sum, l) => sum + (priceValid(l) ? priceOf(l) : 0) * l.quantity, 0))
  const overStock = lines.filter((l) => l.quantity > available(l))

  const difference = round2(newTotal - (creditValid ? credit : 0)) // >0 customer pays, <0 refund

  async function addProduct(productId: string) {
    setPicker(false)
    setError('')
    try {
      const p = await api.getProduct(productId)
      setLines((current) => {
        const existing = current.find((l) => l.productId === p.id)
        if (existing) return current.map((l) => (l.productId === p.id ? { ...l, inStock: p.quantity, quantity: l.quantity + 1 } : l))
        return [...current, { productId: p.id, name: p.name, price: p.price, thumbnailUrl: p.thumbnail_url, inStock: p.quantity, quantity: 1, priceText: null }]
      })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const setLineQty = (productId: string, quantity: number) =>
    setLines((current) => quantity <= 0
      ? current.filter((l) => l.productId !== productId)
      : current.map((l) => (l.productId === productId ? { ...l, quantity } : l)))

  async function submit() {
    if (!order) return
    setBusy(true)
    setError('')
    try {
      const result = await orderApi.exchange(order.id, {
        return_items: returnable.filter((i) => (back[i.product_id] ?? 0) > 0)
          .map((i) => ({ product_id: i.product_id, quantity: back[i.product_id] })),
        new_items: lines.map((l) => ({
          product_id: l.productId,
          quantity: l.quantity,
          unit_price: l.priceText === null || round2(priceOf(l)) === l.price ? null : round2(priceOf(l)),
        })),
        restock,
        reason: reason.trim(),
        refund_amount: customCredit === null ? null : round2(credit),
        payment: payLater ? { status: 'unpaid' } : { status: 'paid', method: payMethod },
        refund_method: refundMethod,
      })
      navigate(`/sales/${result.new_order.id}`, {
        replace: true,
        state: {
          notice: `Exchange done for order #${order.number}.` +
            (result.cash_refund > 0 ? ` Refund ${formatPrice(result.cash_refund)} to the customer.` : '') +
            (result.amount_due > 0 ? ` ${formatPrice(result.amount_due)} still to be paid.` : '') +
            (result.stock_not_restored.length ? ` Not restocked (product deleted): ${result.stock_not_restored.join(', ')}.` : ''),
        },
      })
    } catch (e) {
      if (e instanceof ApiError && e.details?.shortages) {
        const shortages = e.details.shortages
        setLines((current) => current.map((l) => {
          const s = shortages.find((x) => x.product_id === l.productId)
          return s ? { ...l, inStock: s.in_stock } : l
        }))
      }
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const canSubmit = backCount > 0 && newCount > 0 && creditValid && overStock.length === 0 && badPrices.length === 0 && !busy
  const setLinePrice = (productId: string, priceText: string | null) =>
    setLines((current) => current.map((l) => (l.productId === productId ? { ...l, priceText } : l)))

  return (
    <div className="space-y-4">
      <Link to={`/sales/${order.id}`} className="text-sm font-semibold text-brand-700 dark:text-brand-500">← Order #{order.number}</Link>
      <h1 className="text-xl font-bold">Exchange items</h1>

      {/* 1. Coming back */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="font-semibold">1 · Coming back</p>
          <button type="button" className="text-sm font-semibold text-brand-700 dark:text-brand-500"
            onClick={() => setBack(Object.fromEntries(returnable.map((i) => [i.product_id, i.left])))}>
            Select all
          </button>
        </div>
        <ul className="divide-y divide-stone-200 dark:divide-stone-800">
          {returnable.map((item) => {
            const n = back[item.product_id] ?? 0
            const set = (v: number) => setBack({ ...back, [item.product_id]: Math.max(0, Math.min(item.left, v)) })
            return (
              <li key={item.product_id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{item.name}</div>
                  <div className="text-xs text-stone-500">{item.left} can be returned · {formatPrice(item.unit_price)} each</div>
                </div>
                <Stepper value={n} min={0} max={item.left} onChange={set} label={item.name} />
              </li>
            )
          })}
        </ul>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} className="mt-0.5 size-5 accent-brand-700" />
          <span><span className="font-medium">Put back in stock</span>
            <span className="block text-stone-500">Turn off for faulty or damaged items.</span></span>
        </label>
        <input className={inputClass} maxLength={300} placeholder="Reason (optional), e.g. wrong size, faulty"
          value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Exchange reason" />
        <label className="flex items-center justify-between gap-3 rounded-xl bg-stone-100 p-3 text-sm dark:bg-stone-800">
          <span>
            <span className="font-semibold">Credit for returned items (₹)</span>
            {backCount > 0 && <span className="block text-xs text-stone-500">Suggested {formatPrice(suggested)} · max {formatPrice(refundable)}</span>}
          </span>
          <span className="flex flex-col items-end gap-1">
            <input type="number" inputMode="decimal" min="0" max={refundable} step="0.01" disabled={backCount === 0}
              value={creditText} onChange={(e) => setCustomCredit(e.target.value)} aria-invalid={backCount > 0 && !creditValid}
              className={`w-28 rounded-lg border-0 bg-white px-2 py-2 text-right font-semibold tabular-nums ring-1 focus:ring-2 focus:outline-none dark:bg-stone-900 ${
                backCount > 0 && !creditValid ? 'ring-red-500' : 'ring-stone-300 focus:ring-brand-600 dark:ring-stone-700'}`} />
            {customCredit !== null && (
              <button type="button" onClick={() => setCustomCredit(null)} className="text-xs font-semibold text-brand-700 dark:text-brand-500">
                Use suggested
              </button>
            )}
          </span>
        </label>
      </Card>

      {/* 2. Going out */}
      <Card className="space-y-2">
        <p className="font-semibold">2 · Taking instead</p>
        {lines.length === 0 && <p className="text-sm text-stone-500">No items yet.</p>}
        <ul className="divide-y divide-stone-200 dark:divide-stone-800">
          {lines.map((line) => (
            <li key={line.productId} className="flex items-center gap-3 py-2">
              <Thumb url={line.thumbnailUrl} alt={line.name} className="size-12 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{line.name}</div>
                <label className="mt-1 flex items-center gap-1 text-xs text-stone-500">
                  ₹
                  <input type="number" inputMode="decimal" min="0" step="0.01"
                    value={line.priceText ?? String(line.price)}
                    onChange={(e) => setLinePrice(line.productId, e.target.value)}
                    aria-label={`Price for ${line.name}`} aria-invalid={!priceValid(line)}
                    className={`w-24 rounded-md border-0 bg-white px-2 py-1 text-sm font-semibold text-stone-900 tabular-nums ring-1 focus:ring-2 focus:outline-none dark:bg-stone-900 dark:text-stone-100 ${
                      priceValid(line) ? 'ring-stone-300 focus:ring-brand-600 dark:ring-stone-700' : 'ring-red-500'}`} />
                  each
                  {line.priceText !== null && priceValid(line) && round2(priceOf(line)) !== line.price && (
                    <>
                      <span className="line-through">{formatPrice(line.price)}</span>
                      <button type="button" onClick={() => setLinePrice(line.productId, null)}
                        className="font-semibold text-brand-700 dark:text-brand-500">Reset</button>
                    </>
                  )}
                </label>
                {line.quantity > available(line) && (
                  <div className="text-xs font-medium text-red-700 dark:text-red-400">Only {available(line)} in stock</div>
                )}
              </div>
              <Stepper value={line.quantity} min={0} max={available(line)} onChange={(v) => setLineQty(line.productId, v)} label={line.name} />
            </li>
          ))}
        </ul>
        <Button variant="ghost" className="w-full" onClick={() => setPicker(true)}>+ Add item</Button>
      </Card>

      {/* 3. Settle */}
      <Card className="space-y-3 text-sm">
        <p className="font-semibold">3 · Settle up</p>
        <Row label="New items" value={formatPrice(newTotal)} />
        <Row label="Credit for returned items" value={`− ${formatPrice(creditValid ? credit : 0)}`} />
        <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold dark:border-stone-800">
          <span>{difference > 0 ? 'Customer pays' : difference < 0 ? 'Refund to customer' : 'Even exchange'}</span>
          <span className="tabular-nums">{difference === 0 ? formatPrice(0) : formatPrice(Math.abs(difference))}</span>
        </div>

        {difference > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2" role="radiogroup">
              {[false, true].map((later) => (
                <button key={String(later)} type="button" role="radio" aria-checked={payLater === later} onClick={() => setPayLater(later)}
                  className={`min-h-11 rounded-xl font-semibold ring-1 ${payLater === later
                    ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-stone-300 dark:bg-stone-900 dark:ring-stone-700'}`}>
                  {later ? 'Pay later' : 'Paid now'}
                </button>
              ))}
            </div>
            {!payLater && <MethodPicker value={payMethod} onChange={setPayMethod} />}
          </>
        )}
        {difference < 0 && (
          <div>
            <p className="mb-1 text-stone-500">Refund by</p>
            <MethodPicker value={refundMethod} onChange={setRefundMethod} />
          </div>
        )}
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}

      <Button className="min-h-12 w-full text-base" disabled={!canSubmit} onClick={submit}>
        {busy ? <><Spinner className="size-4" /> Saving…</> : 'Complete exchange'}
      </Button>
      {!canSubmit && !busy && (
        <p className="text-center text-xs text-stone-500">
          {backCount === 0 ? 'Choose what is coming back. '
            : newCount === 0 ? 'Add what the customer takes instead. '
              : !creditValid ? `Credit must be between ${formatPrice(0)} and ${formatPrice(refundable)}. `
                : overStock.length ? 'Reduce quantities marked in red. '
                  : badPrices.length ? 'Enter a valid price (0 or more) for each new item. ' : ''}
        </p>
      )}

      {picker && <ProductPicker title="Take instead" onPick={addProduct} onClose={() => setPicker(false)} />}
    </div>
  )
}

function Stepper({ value, min, max, onChange, label }: {
  value: number; min: number; max: number; onChange: (v: number) => void; label: string
}) {
  return (
    <div className="flex items-center gap-1">
      <Button variant="secondary" className="!min-h-9 w-9 !px-0" disabled={value <= min}
        aria-label={`Fewer ${label}`} onClick={() => onChange(value - 1)}>−</Button>
      <span className="w-7 text-center font-semibold tabular-nums">{value}</span>
      <Button variant="secondary" className="!min-h-9 w-9 !px-0" disabled={value >= max}
        aria-label={`More ${label}`} onClick={() => onChange(value + 1)}>+</Button>
    </div>
  )
}

function MethodPicker({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2" role="radiogroup">
      {(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} onClick={() => onChange(m)}
          className={`min-h-10 rounded-xl font-medium ring-1 ${value === m
            ? 'bg-brand-50 text-brand-800 ring-brand-600 dark:bg-brand-800/30 dark:text-brand-500'
            : 'bg-white ring-stone-300 dark:bg-stone-900 dark:ring-stone-700'}`}>
          {METHOD_LABEL[m]}
        </button>
      ))}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-stone-500">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
