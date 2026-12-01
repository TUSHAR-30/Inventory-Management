import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, api } from '../api'
import type { Match, MultiScanItem, MultiScanResult } from '../api'
import { useCart } from '../lib/cart'
import { formatPrice, shrinkImage, useObjectUrls } from '../lib/image'
import { BoxMarker } from './BoxMarker'
import type { MarkedBox } from './BoxMarker'
import { PhotoInput } from './PhotoInput'
import { ProductPicker } from './ProductPicker'
import { Button, Card, ErrorBox, Spinner, StockBadge, Thumb } from './ui'

interface ProductInfo { id: string; name: string; price: number; quantity: number; thumbnailUrl: string | null }

interface Row {
  key: string
  number: number | null // box number on the photo; null = added by hand
  item: MultiScanItem | null
  product: ProductInfo | null // current choice (a guess when "not sure")
  status: 'matched' | 'ambiguous' | 'unknown' | 'confirmed'
  selected: boolean
}

const info = (m: Match): ProductInfo => ({
  id: m.product_id, name: m.name, price: m.price, quantity: m.quantity, thumbnailUrl: m.thumbnail_url,
})

function rowsFrom(result: MultiScanResult): Row[] {
  return result.items.map((item, i) => {
    const product = item.best_match ? info(item.best_match)
      : item.status === 'ambiguous' && item.matches[0] ? info(item.matches[0]) : null
    return {
      key: item.scan_id, number: i + 1, item, product, status: item.status,
      // ticked only when sure, in front, and in stock
      selected: item.status === 'matched' && !item.background && !!product && product.quantity > 0,
    }
  })
}

type Phase =
  | { name: 'idle' }
  | { name: 'choose'; photo: Blob } // find automatically, or mark by hand?
  | { name: 'marking'; photo: Blob }
  | { name: 'working'; photo: Blob; started: number; label: string; hint: string }
  | { name: 'review'; photo: Blob; result: MultiScanResult; manual: boolean }
  | { name: 'error'; photo: Blob; message: string; retry: () => void }

const MAX_MARKED = 12 // same limit as the server

/**
 * Several products in one photo, two ways:
 * - Find automatically: the AI finds the items (~20-35 s on the shop PC).
 * - Mark by hand: the owner draws a box around each item; the AI only
 *   matches them (~2 s per item).
 * Both end in the same review: tick, change, add to the order.
 */
export function MultiScan() {
  const cart = useCart()
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>({ name: 'idle' })
  const [rows, setRows] = useState<Row[]>([])
  const [picking, setPicking] = useState<Row | 'new' | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [marks, setMarks] = useState<MarkedBox[]>([])
  const photos = useMemo(() => (phase.name === 'idle' ? [] : [phase.photo]), [phase])
  const [photoUrl] = useObjectUrls(photos)

  // Seconds counter while the shop PC works.
  useEffect(() => {
    if (phase.name !== 'working') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [phase.name])

  async function takePhoto(files: File[]) {
    const photo = await shrinkImage(files[0])
    setError('')
    setMarks([])
    setPhase({ name: 'choose', photo })
  }

  async function run(photo: Blob, label: string, hint: string, manual: boolean,
    call: () => Promise<MultiScanResult>, retry: () => void) {
    setError('')
    setNow(Date.now())
    setPhase({ name: 'working', photo, started: Date.now(), label, hint })
    try {
      const result = await call()
      setRows(rowsFrom(result))
      setPhase({ name: 'review', photo, result, manual })
    } catch (e) {
      const message = e instanceof ApiError && e.status === 0
        ? 'Couldn’t reach the shop PC. Is the app running?' : (e as Error).message
      setPhase({ name: 'error', photo, message, retry })
    }
  }

  const findAutomatically = (photo: Blob) =>
    run(photo, 'Finding the items…', 'Usually 20–35 seconds', false,
      () => api.recognizeMulti(photo), () => findAutomatically(photo))

  const matchMarked = (photo: Blob, boxes: MarkedBox[]) =>
    run(photo, `Matching ${boxes.length} item${boxes.length === 1 ? '' : 's'}…`, `About ${boxes.length * 2 + 3} seconds`, true,
      () => api.recognizeBoxes(photo, boxes), () => matchMarked(photo, boxes))

  const update = (key: string, change: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)))

  /** Owner picked the right product for a box (or added a missed item). */
  async function pick(productId: string) {
    const target = picking
    setPicking(null)
    setError('')
    try {
      const fromMatches = target !== 'new' && target?.item?.matches.find((m) => m.product_id === productId)
      let product: ProductInfo
      if (fromMatches) {
        product = info(fromMatches)
      } else {
        const p = await api.getProduct(productId)
        product = { id: p.id, name: p.name, price: p.price, quantity: p.quantity, thumbnailUrl: p.thumbnail_url }
      }
      if (target === 'new') {
        setRows((current) => [...current, {
          key: `manual-${Date.now()}`, number: null, item: null, product, status: 'confirmed', selected: product.quantity > 0,
        }])
        return
      }
      if (!target) return
      update(target.key, { product, status: 'confirmed', selected: product.quantity > 0 })
      // Teach the AI: this cut-out is that product (saved as a hidden reference photo).
      if (target.item && target.item.best_match?.product_id !== productId) {
        api.confirmScan(target.item.scan_id, productId).catch(() => { /* teaching is a bonus */ })
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Selected rows grouped by product: the same toy twice = quantity 2.
  const lines = useMemo(() => {
    const byProduct = new Map<string, { product: ProductInfo; quantity: number }>()
    for (const r of rows) {
      if (!r.selected || !r.product) continue
      const line = byProduct.get(r.product.id) ?? { product: r.product, quantity: 0 }
      line.quantity += 1
      byProduct.set(r.product.id, line)
    }
    return [...byProduct.values()]
  }, [rows])
  const count = lines.reduce((n, l) => n + l.quantity, 0)
  const total = lines.reduce((sum, l) => sum + l.product.price * l.quantity, 0)
  const short = lines.filter((l) => l.quantity + cart.quantityOf(l.product.id) > l.product.quantity)

  function addAll() {
    const failed: string[] = []
    for (const { product, quantity } of lines) {
      const ok = cart.add({ id: product.id, name: product.name, price: product.price, quantity: product.quantity,
        thumbnailUrl: product.thumbnailUrl }, quantity)
      if (!ok) failed.push(product.name)
    }
    if (failed.length) {
      setError(`Not enough stock for ${failed.join(', ')}; the rest were added.`)
      return
    }
    navigate('/cart')
  }

  const reset = () => { setPhase({ name: 'idle' }); setRows([]); setError('') }

  if (phase.name === 'idle') {
    return (
      <div className="space-y-4 text-center">
        <div>
          <h1 className="mb-1 text-2xl font-bold">Scan many items</h1>
          <p className="mx-auto max-w-xs text-sm text-stone-500">
            Put the items on the counter, a little apart, and take one photo from above or in front.
          </p>
        </div>
        <div className="mx-auto w-full max-w-xs"><PhotoInput onFiles={takePhoto} big takeLabel="Take photo" /></div>
        <p className="text-xs text-stone-400">Then mark the items yourself (fast), or let the AI find them (about 30 s).</p>
      </div>
    )
  }

  if (phase.name === 'choose') {
    return (
      <div className="space-y-4">
        {photoUrl && <img src={photoUrl} alt="Your photo" className="block w-full rounded-2xl bg-stone-900" />}
        <p className="text-center text-sm font-semibold">How should the items be found?</p>
        <div className="grid gap-2">
          <button type="button" onClick={() => setPhase({ name: 'marking', photo: phase.photo })}
            className="rounded-2xl bg-brand-700 p-4 text-left text-white">
            <span className="block font-semibold">✏️ I’ll mark the items</span>
            <span className="block text-sm text-white/85">Draw a box around each one. Matching takes a few seconds.</span>
          </button>
          <button type="button" onClick={() => findAutomatically(phase.photo)}
            className="rounded-2xl bg-white p-4 text-left ring-1 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700">
            <span className="block font-semibold">✨ Find them automatically</span>
            <span className="block text-sm text-stone-500">The AI looks for the items. Takes about 20–35 seconds.</span>
          </button>
        </div>
        <button type="button" onClick={reset} className="block w-full text-center text-sm text-stone-500 underline">
          Take another photo
        </button>
      </div>
    )
  }

  if (phase.name === 'marking') {
    return (
      <div className="space-y-3 pb-28">
        <p className="text-sm text-stone-600 dark:text-stone-400">
          <strong>Drag across each item</strong> to draw a box. Drag a box to move it, its bottom corners to resize, × to remove.
        </p>
        {photoUrl && <BoxMarker url={photoUrl} boxes={marks} onChange={setMarks} max={MAX_MARKED} />}
        <p className="text-xs text-stone-500">
          {marks.length === 0 ? 'No items marked yet.' : `${marks.length} item${marks.length === 1 ? '' : 's'} marked`}
          {marks.length >= MAX_MARKED && ` (the most for one photo)`}
        </p>
        <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-2xl px-4">
          <Card className="grid grid-cols-[auto_1fr] gap-2 !p-3 shadow-lg">
            <Button variant="secondary" onClick={() => setPhase({ name: 'choose', photo: phase.photo })}>Back</Button>
            <Button disabled={marks.length === 0} onClick={() => matchMarked(phase.photo, marks)}>
              {marks.length === 0 ? 'Mark at least one item' : `Match ${marks.length} item${marks.length === 1 ? '' : 's'}`}
            </Button>
          </Card>
        </div>
      </div>
    )
  }

  const foreground = rows.filter((r) => !r.item?.background)
  const background = rows.filter((r) => r.item?.background)

  return (
    <div className="space-y-4 pb-28">
      {/* the photo with numbered boxes */}
      <div className="relative overflow-hidden rounded-2xl bg-stone-900">
        {photoUrl && <img src={photoUrl} alt="Your photo" className={`block w-full ${phase.name === 'working' ? 'opacity-50' : ''}`} />}
        {phase.name === 'review' && rows.filter((r) => r.item).map((r) => {
          const b = r.item!.box
          return (
            <button key={r.key} type="button" aria-label={`Item ${r.number}: ${r.selected ? 'untick' : 'tick'}`}
              onClick={() => r.product && update(r.key, { selected: !r.selected })}
              className={`absolute rounded-md ${r.selected ? 'border-[3px] border-brand-500' : 'border-2 border-dashed border-white/80'}`}
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}>
              <span className={`absolute -top-px -left-px flex size-6 items-center justify-center rounded-br-md text-xs font-bold ${
                r.selected ? 'bg-brand-500 text-white' : 'bg-white/90 text-stone-800'}`}>{r.number}</span>
            </button>
          )
        })}
        {phase.name === 'working' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white" role="status">
            <Spinner className="size-8" />
            <p className="font-semibold">{phase.label} {Math.round((now - phase.started) / 1000)} s</p>
            <p className="text-xs text-white/80">{phase.hint}</p>
          </div>
        )}
      </div>

      {phase.name === 'error' && (
        <div className="space-y-3">
          <ErrorBox>{phase.message}</ErrorBox>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={reset}>New photo</Button>
            <Button onClick={phase.retry}>Try again</Button>
          </div>
        </div>
      )}

      {phase.name === 'review' && (
        <>
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm text-stone-500">
              {foreground.length
                ? `${phase.manual ? 'Matched' : 'Found'} ${foreground.length} item${foreground.length === 1 ? '' : 's'}. Tick what the customer is buying.`
                : 'No items found on the counter. Add them below, or try another photo.'}
            </p>
            {phase.manual && (
              <button type="button" onClick={() => setPhase({ name: 'marking', photo: phase.photo })}
                className="shrink-0 text-sm font-semibold text-brand-700 dark:text-brand-500">Edit boxes</button>
            )}
          </div>
          {error && <ErrorBox>{error}</ErrorBox>}

          <ul className="space-y-2">
            {foreground.map((r) => <RowView key={r.key} row={r} onToggle={() => update(r.key, { selected: !r.selected })}
              onChange={() => setPicking(r)} />)}
          </ul>

          <button type="button" onClick={() => setPicking('new')}
            className="w-full rounded-xl border-2 border-dashed border-stone-300 py-3 text-sm font-semibold text-brand-700 dark:border-stone-700 dark:text-brand-500">
            + Add a missed item
          </button>

          {background.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold text-stone-500">Also seen in the background (not ticked)</p>
              <ul className="space-y-2">
                {background.map((r) => <RowView key={r.key} row={r} onToggle={() => update(r.key, { selected: !r.selected })}
                  onChange={() => setPicking(r)} />)}
              </ul>
            </div>
          )}

          {/* sticky summary */}
          <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-2xl px-4">
            <Card className="space-y-2 !p-3 shadow-lg">
              {short.length > 0 && (
                <p className="text-xs font-medium text-red-700 dark:text-red-400">
                  Not enough stock: {short.map((l) => `${l.product.name} (${l.product.quantity} left)`).join(', ')}
                </p>
              )}
              <div className="grid grid-cols-[auto_1fr] gap-2">
                <Button variant="secondary" onClick={reset}>New photo</Button>
                <Button disabled={count === 0 || short.length > 0} onClick={addAll}>
                  {count === 0 ? 'Tick items to add' : `Add ${count} item${count === 1 ? '' : 's'} · ${formatPrice(total)}`}
                </Button>
              </div>
            </Card>
          </div>
        </>
      )}

      {picking && (
        <ProductPicker
          title={picking === 'new' ? 'Add a missed item' : `Which product is item ${picking.number}?`}
          suggestions={picking === 'new' ? [] : picking.item?.matches ?? []}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  )
}

function RowView({ row, onToggle, onChange }: { row: Row; onToggle: () => void; onChange: () => void }) {
  const p = row.product
  const label = row.status === 'ambiguous' ? 'Not sure: check it'
    : row.status === 'unknown' ? 'Not found in your products'
    : row.status === 'confirmed' ? 'Chosen by you' : null
  return (
    <li className={`flex items-center gap-3 rounded-2xl bg-white p-2.5 ring-1 dark:bg-stone-900 ${
      row.selected ? 'ring-2 ring-brand-600' : 'ring-stone-200 dark:ring-stone-800'}`}>
      <input type="checkbox" checked={row.selected} disabled={!p || p.quantity <= 0} onChange={onToggle}
        aria-label={`Add ${p?.name ?? 'item'} to the order`} className="size-5 shrink-0 accent-brand-700" />
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
        row.number === null ? 'bg-stone-100 text-stone-500 dark:bg-stone-800' : 'bg-brand-100 text-brand-800 dark:bg-brand-800/30 dark:text-brand-500'}`}>
        {row.number ?? '+'}
      </span>
      <Thumb url={p?.thumbnailUrl} alt="" className="size-12 shrink-0 rounded-lg ring-1 ring-stone-200 dark:ring-stone-800" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{p ? p.name : 'Unknown item'}</div>
        {p && (
          <div className="flex items-center gap-2 text-sm">
            <span>{formatPrice(p.price)}</span>
            <StockBadge quantity={p.quantity} />
          </div>
        )}
        {label && (
          <div className={`text-xs font-medium ${row.status === 'confirmed' ? 'text-stone-500' : 'text-amber-700 dark:text-amber-400'}`}>{label}</div>
        )}
      </div>
      <button type="button" onClick={onChange}
        className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-600/40 dark:text-brand-500">
        {p ? 'Change' : 'Choose'}
      </button>
    </li>
  )
}
