import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, api, orderApi } from '../api'
import type { PaymentMethod } from '../api'
import { ProductPicker } from '../components/ProductPicker'
import { Button, Card, ErrorBox, Field, PageTitle, Spinner, Thumb, inputClass } from '../components/ui'
import { CustomerSuggestions } from '../components/CustomerSuggestions'
import { useCart } from '../lib/cart'
import { linePrice, linePriceValid } from '../lib/cartPrice'
import { formatPrice } from '../lib/image'

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
]

const round2 = (n: number) => Math.round(n * 100) / 100

export default function CartPage() {
  const cart = useCart()
  const navigate = useNavigate()
  const [discountType, setDiscountType] = useState<'flat' | 'percent'>('flat')
  const [discountValue, setDiscountValue] = useState('')
  const [customer, setCustomer] = useState({ name: '', phone: '' })
  const [paid, setPaid] = useState(true)
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [note, setNote] = useState('')
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Refresh stock for everything in the cart (it may have changed since adding).
  const ids = cart.lines.map((l) => l.productId).join(',')
  useEffect(() => {
    for (const productId of ids.split(',').filter(Boolean)) {
      api.getProduct(productId)
        .then((p) => cart.updateStock(p.id, p.quantity))
        .catch((e) => {
          if (e instanceof ApiError && e.status === 404) cart.remove(productId) // product deleted
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])

  const value = Number(discountValue || 0)
  const discountAmount = round2(
    discountType === 'percent' ? (cart.subtotal * Math.min(value, 100)) / 100 : Math.min(value, cart.subtotal),
  )
  const total = round2(cart.subtotal - discountAmount)
  const overStock = cart.lines.filter((l) => l.quantity > l.inStock)
  const badPrices = cart.lines.filter((l) => !linePriceValid(l))

  async function addFromPicker(productId: string) {
    setPicker(false)
    setError('')
    try {
      const p = await api.getProduct(productId)
      const ok = cart.add({ id: p.id, name: p.name, price: p.price, quantity: p.quantity, thumbnailUrl: p.thumbnail_url })
      if (!ok) setError(p.quantity <= 0 ? `${p.name} is out of stock.` : `Only ${p.quantity} of ${p.name} in stock.`)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function complete() {
    setError('')
    if (value < 0) return setError('Discount cannot be negative')
    if (discountType === 'percent' && value > 100) return setError('Discount cannot be more than 100%')
    if (badPrices.length) return setError('Enter a valid price (0 or more) for each item')
    if (discountType === 'flat' && value > cart.subtotal) return setError('Discount cannot be more than the subtotal')
    setBusy(true)
    try {
      const order = await orderApi.create({
        items: cart.lines.map((l) => ({
          product_id: l.productId,
          quantity: l.quantity,
          unit_price: round2(linePrice(l)) !== l.price ? round2(linePrice(l)) : null,
        })),
        discount: value > 0 ? { type: discountType, value } : null,
        customer: customer.name.trim() || customer.phone.trim()
          ? { name: customer.name.trim(), phone: customer.phone.trim() } : null,
        payment: paid ? { status: 'paid', method } : { status: 'unpaid' },
        note: note.trim(),
      })
      cart.clear()
      navigate(`/sales/${order.id}`, { replace: true, state: { justCreated: true } })
    } catch (e) {
      if (e instanceof ApiError && e.details?.shortages) {
        e.details.shortages.forEach((s) => cart.updateStock(s.product_id, s.in_stock))
      }
      setError((e as Error).message)
      setBusy(false)
    }
  }

  if (cart.lines.length === 0) {
    return (
      <div className="py-16 text-center">
        <PageTitle>New order</PageTitle>
        <p className="mb-6 text-stone-500">The order is empty. Scan a product or pick one from the inventory.</p>
        <div className="mx-auto flex max-w-xs flex-col gap-2">
          <Link to="/" className="rounded-xl bg-brand-700 px-4 py-3 font-semibold text-white">Scan a product</Link>
          <Button variant="secondary" onClick={() => setPicker(true)}>Pick from inventory</Button>
        </div>
        {error && <div className="mt-4"><ErrorBox>{error}</ErrorBox></div>}
        {picker && <ProductPicker title="Add to order" onPick={addFromPicker} onClose={() => setPicker(false)} />}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageTitle action={
        <button type="button" className="text-sm text-stone-500 underline"
          onClick={() => confirm('Remove all items from this order?') && cart.clear()}>
          Clear
        </button>
      }>
        New order
      </PageTitle>

      <Card className="!p-2">
        <ul className="divide-y divide-stone-200 dark:divide-stone-800">
          {cart.lines.map((line) => (
            <li key={line.productId} className="flex items-center gap-3 p-2">
              <Thumb url={line.thumbnailUrl} alt={line.name} className="size-14 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{line.name}</div>
                <label className="mt-1 flex flex-wrap items-center gap-1 text-xs text-stone-500">
                  ₹
                  <input type="number" inputMode="decimal" min="0" step="0.01"
                    value={line.priceText ?? String(line.price)}
                    onChange={(e) => cart.setPrice(line.productId, e.target.value)}
                    aria-label={`Price for ${line.name}`} aria-invalid={!linePriceValid(line)}
                    className={`w-24 rounded-md border-0 bg-white px-2 py-1 text-sm font-semibold text-stone-900 tabular-nums ring-1 focus:ring-2 focus:outline-none dark:bg-stone-900 dark:text-stone-100 ${
                      linePriceValid(line) ? 'ring-stone-300 focus:ring-brand-600 dark:ring-stone-700' : 'ring-red-500'}`} />
                  each
                  {linePriceValid(line) && round2(linePrice(line)) !== line.price && (
                    <>
                      <span className="line-through">{formatPrice(line.price)}</span>
                      <button type="button" onClick={() => cart.setPrice(line.productId, null)}
                        className="font-semibold text-brand-700 dark:text-brand-500">Reset</button>
                    </>
                  )}
                </label>
                {line.quantity > line.inStock && (
                  <div className="text-xs font-medium text-red-700 dark:text-red-400">
                    Only {line.inStock} in stock
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-1">
                  <Button variant="secondary" className="!min-h-9 w-9 !px-0" aria-label={`Fewer ${line.name}`}
                    onClick={() => cart.setQuantity(line.productId, line.quantity - 1)}>
                    {line.quantity === 1 ? '🗑' : '−'}
                  </Button>
                  <span className="w-7 text-center font-semibold tabular-nums">{line.quantity}</span>
                  <Button variant="secondary" className="!min-h-9 w-9 !px-0" aria-label={`More ${line.name}`}
                    disabled={line.quantity >= line.inStock}
                    onClick={() => cart.setQuantity(line.productId, line.quantity + 1)}>
                    +
                  </Button>
                </div>
                <span className="text-sm font-semibold tabular-nums">{formatPrice(round2(linePrice(line) * line.quantity))}</span>
              </div>
            </li>
          ))}
        </ul>
        <Button variant="ghost" className="w-full" onClick={() => setPicker(true)}>+ Add item</Button>
      </Card>

      <Card className="space-y-3">
        <p className="font-semibold">Discount</p>
        <div className="flex gap-2">
          <div className="flex overflow-hidden rounded-xl ring-1 ring-stone-300 dark:ring-stone-700" role="radiogroup">
            {(['flat', 'percent'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={discountType === t}
                onClick={() => setDiscountType(t)}
                className={`w-12 text-sm font-semibold ${discountType === t ? 'bg-brand-700 text-white' : 'bg-white dark:bg-stone-900'}`}>
                {t === 'flat' ? '₹' : '%'}
              </button>
            ))}
          </div>
          <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01"
            placeholder="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)}
            aria-label="Discount amount" />
        </div>
      </Card>

      <Card className="space-y-3">
        <p className="font-semibold">Customer <span className="font-normal text-stone-500">(optional)</span></p>
        <div className="grid grid-cols-2 gap-2">
          <input className={inputClass} placeholder="Name" maxLength={100} value={customer.name}
            onChange={(e) => setCustomer({ ...customer, name: e.target.value })} aria-label="Customer name" />
          <input className={inputClass} placeholder="Phone" type="tel" inputMode="tel" maxLength={20}
            value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
            aria-label="Customer phone" />
        </div>
        <CustomerSuggestions name={customer.name} phone={customer.phone} onPick={setCustomer} />
      </Card>

      <Card className="space-y-3">
        <p className="font-semibold">Payment</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {[true, false].map((isPaid) => (
            <button key={String(isPaid)} type="button" role="radio" aria-checked={paid === isPaid}
              onClick={() => setPaid(isPaid)}
              className={`min-h-11 rounded-xl text-sm font-semibold ring-1 ${paid === isPaid
                ? 'bg-brand-700 text-white ring-brand-700'
                : 'bg-white ring-stone-300 dark:bg-stone-900 dark:ring-stone-700'}`}>
              {isPaid ? 'Paid now' : 'Pay later'}
            </button>
          ))}
        </div>
        {paid && (
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Payment method">
            {METHODS.map((m) => (
              <button key={m.value} type="button" role="radio" aria-checked={method === m.value}
                onClick={() => setMethod(m.value)}
                className={`min-h-10 rounded-xl text-sm font-medium ring-1 ${method === m.value
                  ? 'bg-brand-50 text-brand-800 ring-brand-600 dark:bg-brand-800/30 dark:text-brand-500'
                  : 'bg-white ring-stone-300 dark:bg-stone-900 dark:ring-stone-700'}`}>
                {m.label}
              </button>
            ))}
          </div>
        )}
        <Field label="Note">
          <input className={inputClass} maxLength={500} value={note} placeholder="Optional"
            onChange={(e) => setNote(e.target.value)} />
        </Field>
      </Card>

      <Card className="space-y-1 text-sm">
        <Row label={`Subtotal (${cart.count} item${cart.count === 1 ? '' : 's'})`} value={formatPrice(cart.subtotal)} />
        {discountAmount > 0 && (
          <Row label={`Discount${discountType === 'percent' ? ` (${value}%)` : ''}`} value={`− ${formatPrice(discountAmount)}`} />
        )}
        <div className="flex justify-between border-t border-stone-200 pt-2 text-lg font-bold dark:border-stone-800">
          <span>Total</span>
          <span className="tabular-nums">{formatPrice(total)}</span>
        </div>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}

      <Button className="min-h-12 w-full text-base" disabled={busy || overStock.length > 0 || badPrices.length > 0} onClick={complete}>
        {busy ? <><Spinner className="size-4" /> Saving…</> : `Complete order · ${formatPrice(total)}`}
      </Button>
      {overStock.length > 0 && (
        <p className="text-center text-sm text-red-700 dark:text-red-400">
          Reduce the quantities marked in red to complete the order.
        </p>
      )}

      {picker && <ProductPicker title="Add to order" onPick={addFromPicker} onClose={() => setPicker(false)} />}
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
