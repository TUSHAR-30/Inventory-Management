import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, orderApi } from '../api'
import type { Match, OrderSummary, RecognizeResult } from '../api'
import { AddToOrderButton } from '../components/AddToOrderButton'
import { MultiScan } from '../components/MultiScan'
import { PhotoInput } from '../components/PhotoInput'
import { ProductPicker } from '../components/ProductPicker'
import { Button, Card, ErrorBox, Spinner, StockBadge, Thumb } from '../components/ui'
import { useCart } from '../lib/cart'
import { dayRange } from '../lib/dates'
import { formatPrice, shrinkImage } from '../lib/image'

interface Identified {
  id: string
  name: string
  quantity: number
  price: number
  photoUrl: string | null
  similarity: number | null // null when the owner picked it by hand
}

type State =
  | { phase: 'idle' }
  | { phase: 'loading'; preview: string }
  | { phase: 'error'; preview: string; message: string }
  | { phase: 'result'; preview: string; photo: Blob; result: RecognizeResult }
  | {
      phase: 'identified'
      preview: string
      photo: Blob
      result: RecognizeResult
      product: Identified
      savedAsReference: boolean
    }

const QUICK_SELL_KEY = 'toystock-quick-sell'
const SCAN_MODE_KEY = 'toystock-scan-mode'

/** Result of quick-sell auto-adding the identified product to the order. */
type AutoAdd = { productId: string; added: boolean; message: string } | null

const fromMatch = (m: Match): Identified => ({
  id: m.product_id,
  name: m.name,
  quantity: m.quantity,
  price: m.price,
  photoUrl: m.thumbnail_url, // the product's main photo
  similarity: m.similarity,
})

export default function ScanPage() {
  const [state, setState] = useState<State>({ phase: 'idle' })
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const navigate = useNavigate()
  const cart = useCart()
  // scan() awaits the server; read the cart as it is *then*, not at the click.
  const cartRef = useRef(cart)
  useEffect(() => { cartRef.current = cart }, [cart])
  const [quickSell, setQuickSell] = useState(() => localStorage.getItem(QUICK_SELL_KEY) === '1')
  const [many, setMany] = useState(() => localStorage.getItem(SCAN_MODE_KEY) === 'many')
  const setMode = (next: boolean) => {
    setMany(next)
    try { localStorage.setItem(SCAN_MODE_KEY, next ? 'many' : 'one') } catch { /* private mode */ }
  }
  const [autoAdd, setAutoAdd] = useState<AutoAdd>(null)

  const toggleQuickSell = () => {
    const next = !quickSell
    setQuickSell(next)
    try { localStorage.setItem(QUICK_SELL_KEY, next ? '1' : '0') } catch { /* private mode */ }
  }

  /** Quick sell: put one unit of the identified product into the order. */
  function addToOrder(product: Identified) {
    const c = cartRef.current
    const already = c.quantityOf(product.id)
    const added = c.add({ id: product.id, name: product.name, price: product.price,
      quantity: product.quantity, thumbnailUrl: product.photoUrl })
    setAutoAdd({
      productId: product.id,
      added,
      message: added
        ? `Added to order${already ? ` (${already + 1} in order)` : ''}`
        : product.quantity <= 0
          ? 'Out of stock: not added. Update the stock count first.'
          : `Not added: all ${product.quantity} in stock are already in the order.`,
    })
  }

  function undoAdd() {
    if (!autoAdd?.added) return
    cart.setQuantity(autoAdd.productId, cart.quantityOf(autoAdd.productId) - 1)
    setAutoAdd(null)
  }

  const preview = state.phase === 'idle' ? null : state.preview
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  async function scan(files: File[]) {
    const photo = await shrinkImage(files[0])
    const url = URL.createObjectURL(photo)
    setActionError('')
    setAutoAdd(null)
    setState({ phase: 'loading', preview: url })
    try {
      const result = await api.recognize(photo)
      if (result.status === 'matched' && result.best_match) {
        const product = fromMatch(result.best_match)
        setState({ phase: 'identified', preview: url, photo, result, product, savedAsReference: false })
        if (quickSell) addToOrder(product)
      } else {
        setState({ phase: 'result', preview: url, photo, result })
      }
    } catch (e) {
      setState({ phase: 'error', preview: url, message: (e as Error).message })
    }
  }

  /** Owner says "this scan is product X": store the photo as a reference. */
  async function confirm(productId: string) {
    if (state.phase !== 'result' && state.phase !== 'identified') return
    setPicker(false)
    setBusy(true)
    setActionError('')
    try {
      await api.confirmScan(state.result.scan_id, productId)
      const match = state.result.matches.find((m) => m.product_id === productId)
      let product: Identified
      if (match) {
        product = { ...fromMatch(match), similarity: null }
      } else {
        const p = await api.getProduct(productId)
        product = { id: p.id, name: p.name, quantity: p.quantity, price: p.price,
          photoUrl: p.thumbnail_url, similarity: null }
      }
      // "Wrong product?" after a quick-sell add: swap the wrong item out.
      if (autoAdd?.added && autoAdd.productId !== product.id) undoAdd()
      setState({ phase: 'identified', preview: state.preview, photo: state.photo,
        result: state.result, product, savedAsReference: true })
      if (quickSell && autoAdd?.productId !== product.id) addToOrder(product)
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function changeStock(delta: number) {
    if (state.phase !== 'identified') return
    const next = state.product.quantity + delta
    if (next < 0) return
    setBusy(true)
    setActionError('')
    try {
      const updated = await api.updateProduct(state.product.id, { quantity: next })
      setState({ ...state, product: { ...state.product, quantity: updated.quantity } })
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const reset = () => { setState({ phase: 'idle' }); setAutoAdd(null) }

  const quickSellToggle = (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-3xl bg-white p-3.5 text-left shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-gold-300/40 text-lg">⚡</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Quick sell</span>
        <span className="block text-xs text-stone-500">Recognised items go straight into the order</span>
      </span>
      <input type="checkbox" role="switch" checked={quickSell} onChange={toggleQuickSell}
        className="peer sr-only" />
      <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full bg-stone-300 transition peer-checked:bg-brand-700 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-600 after:absolute after:top-1 after:left-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5 dark:bg-stone-700" />
    </label>
  )

  const scanNext = state.phase !== 'loading' && (
    <div>
      <PhotoInput onFiles={scan} takeLabel="Scan next" disabled={busy} big={quickSell} />
      <div className="mt-3 flex items-center justify-between">
        <button type="button" onClick={reset} className="text-sm text-stone-500 underline">Done</button>
        {quickSell && cart.count > 0 && (
          <Link to="/cart" className="text-sm font-semibold text-brand-700 dark:text-brand-500">
            Finish order ({cart.count}) →
          </Link>
        )}
      </div>
    </div>
  )

  const modeSwitch = (
    <div className="mx-auto mb-5 grid w-full max-w-sm grid-cols-2 gap-1 rounded-full bg-white p-1 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800" role="tablist" aria-label="Scan mode">
      {([['One item', false], ['Many items', true]] as const).map(([label, value]) => (
        <button key={label} type="button" role="tab" aria-selected={many === value} onClick={() => setMode(value)}
          className={`h-9 rounded-full text-sm font-semibold transition ${many === value
            ? 'bg-brand-700 text-white shadow-sm' : 'text-stone-600 hover:bg-cream-100 dark:text-stone-400 dark:hover:bg-stone-800'}`}>
          {label}
        </button>
      ))}
    </div>
  )

  if (many) {
    return (
      <div className="pt-2">
        {modeSwitch}
        <MultiScan />
      </div>
    )
  }

  if (state.phase === 'idle') {
    return (
      <div className="space-y-5">
        <TodayCard />
        {modeSwitch}
        <Viewfinder />
        <div className="mx-auto w-full max-w-sm space-y-3">
          <PhotoInput onFiles={scan} big />
          {quickSellToggle}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="relative size-24 shrink-0 overflow-hidden rounded-2xl bg-white shadow-warm ring-1 ring-stone-900/5 dark:ring-stone-800">
          <img src={state.preview} alt="Your scan" className="size-full object-cover" />
          {state.phase === 'loading' && (
            <span aria-hidden className="absolute inset-x-0 h-0.5 animate-scan bg-brand-100 shadow-[0_0_10px_2px_rgb(45_212_191/0.8)]" />
          )}
        </div>
        <div className="flex-1 pt-1">
          {state.phase === 'loading' && (
            <p className="flex items-center gap-2 font-medium text-brand-700 dark:text-brand-500">
              <Spinner /> Identifying…
            </p>
          )}
          {state.phase === 'error' && <ErrorBox>{state.message}</ErrorBox>}
          {state.phase === 'identified' && (
            <p className="font-semibold text-emerald-700 dark:text-emerald-400">
              {state.savedAsReference ? '✓ Confirmed' : '✓ Product identified'}
            </p>
          )}
          {state.phase === 'result' && state.result.status === 'ambiguous' && (
            <p className="font-semibold text-amber-700 dark:text-amber-400">Not sure — which one is it?</p>
          )}
          {state.phase === 'result' && state.result.status === 'unknown' && (
            <p className="font-semibold text-stone-700 dark:text-stone-300">Not found in inventory</p>
          )}
        </div>
      </div>

      {actionError && <ErrorBox>{actionError}</ErrorBox>}

      {state.phase === 'identified' && autoAdd?.productId === state.product.id && (
        <div className={`flex items-center justify-between gap-3 rounded-xl p-3 text-sm font-medium ${
          autoAdd.added
            ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900'
            : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900'
        }`} role="status">
          <span>{autoAdd.added ? '🛒 ' : ''}{autoAdd.message}</span>
          {autoAdd.added && (
            <button type="button" onClick={undoAdd} className="shrink-0 font-semibold underline">Undo</button>
          )}
        </div>
      )}

      {/* Quick sell: the next scan is the main action, so put it first. */}
      {quickSell && state.phase === 'identified' && scanNext}

      {state.phase === 'identified' && (
        <Card className="space-y-4">
          <div className="flex gap-4">
            <Thumb url={state.product.photoUrl} alt={state.product.name} className="size-28 shrink-0 rounded-2xl ring-1 ring-stone-900/5 dark:ring-stone-800" />
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="line-clamp-2 font-display text-xl leading-6 font-bold">{state.product.name}</h2>
              <p className="font-display text-2xl font-bold text-brand-800 dark:text-brand-500">{formatPrice(state.product.price)}</p>
              <StockBadge quantity={state.product.quantity} />
              {state.product.similarity !== null && (
                <p className="text-xs text-stone-500">{Math.round(state.product.similarity * 100)}% similar</p>
              )}
            </div>
          </div>

          {state.savedAsReference && (
            <p className="rounded-lg bg-brand-50 p-2 text-sm text-brand-800 dark:bg-brand-800/20 dark:text-brand-500">
              Saved this photo as a reference for {state.product.name}, so it will be recognised better next time.
            </p>
          )}

          {/* Selling goes through orders so every sale is recorded. */}
          <AddToOrderButton product={{
            id: state.product.id, name: state.product.name, price: state.product.price,
            quantity: state.product.quantity, thumbnailUrl: state.product.photoUrl,
          }} />
          <Button variant="secondary" className="w-full" disabled={busy} onClick={() => changeStock(1)}>
            +1 Restock
          </Button>
          <Link to={`/item/${state.product.id}`} className="block text-center text-sm font-semibold text-brand-700 dark:text-brand-500">
            Open product details →
          </Link>
          {!state.savedAsReference && (
            <button type="button" onClick={() => setPicker(true)} className="w-full text-center text-sm text-stone-500 underline">
              Wrong product?
            </button>
          )}
        </Card>
      )}

      {state.phase === 'result' && state.result.status === 'ambiguous' && (
        <div className="space-y-2">
          {state.result.matches.map((m) => (
            <Card key={m.product_id} className="flex items-center gap-3 !p-3">
              <Thumb url={m.thumbnail_url} alt={m.name} className="size-16 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{m.name}</div>
                <div className="text-xs text-stone-500">
                  {Math.round(m.similarity * 100)}% similar · {formatPrice(m.price)}
                </div>
              </div>
              <Button disabled={busy} onClick={() => confirm(m.product_id)}>This one</Button>
            </Card>
          ))}
          <div className="grid grid-cols-2 gap-2 pt-2">
            <Button variant="secondary" disabled={busy} onClick={() => setPicker(true)}>None of these</Button>
            <Button variant="secondary" disabled={busy}
              onClick={() => navigate('/add', { state: { photos: [state.photo] } })}>
              Add as new
            </Button>
          </div>
        </div>
      )}

      {state.phase === 'result' && state.result.status === 'unknown' && (
        <Card className="space-y-3">
          <p className="text-sm text-stone-500">
            This product doesn’t look like anything in your inventory yet.
          </p>
          <Button className="w-full" disabled={busy}
            onClick={() => navigate('/add', { state: { photos: [state.photo] } })}>
            Add as new product
          </Button>
          <Button variant="secondary" className="w-full" disabled={busy} onClick={() => setPicker(true)}>
            It’s actually an existing product…
          </Button>
        </Card>
      )}

      {busy && <p className="flex items-center gap-2 text-sm text-stone-500"><Spinner className="size-4" /> Saving…</p>}

      {!(quickSell && state.phase === 'identified') && <div className="pt-2">{scanNext}</div>}

      {state.phase !== 'loading' && <div className="pt-2">{quickSellToggle}</div>}

      {picker && (state.phase === 'result' || state.phase === 'identified') && (
        <ProductPicker
          title="Which product is it?"
          suggestions={state.result.matches}
          onPick={confirm}
          onClose={() => setPicker(false)}
        />
      )}
    </div>
  )
}

/** Today at a glance: sales, orders, money still to collect. */
function TodayCard() {
  const [today, setToday] = useState<OrderSummary | null>(null)
  useEffect(() => {
    orderApi.summary(dayRange(0)).then(setToday).catch(() => {})
  }, [])
  return (
    <Link to="/sales" className="relative block animate-rise overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-900 p-5 text-white shadow-warm-lg transition active:scale-[0.99]">
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-12 size-44 rounded-full bg-gold-400/25 blur-2xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-20 -left-10 size-40 rounded-full bg-coral-400/15 blur-2xl" />
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.16em] text-gold-300 uppercase">Today’s sales</p>
          <p className="mt-1 font-display text-4xl leading-none font-bold tabular-nums">
            {today ? formatPrice(today.revenue) : <span className="inline-block h-9 w-28 animate-pulse rounded-xl bg-white/15 align-middle" />}
          </p>
        </div>
        <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold ring-1 ring-white/20">Orders →</span>
      </div>
      <div className="relative mt-4 flex flex-wrap gap-2 text-sm">
        <span className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/15">
          <b className="tabular-nums">{today?.orders ?? '–'}</b> order{today?.orders === 1 ? '' : 's'}
        </span>
        <span className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/15">
          <b className="tabular-nums">{today?.items_sold ?? '–'}</b> item{today?.items_sold === 1 ? '' : 's'} sold
        </span>
        {!!today?.unpaid_orders && (
          <span className="rounded-full bg-gold-400 px-3 py-1 font-semibold text-brand-900">
            {formatPrice(today.unpaid_amount)} to collect
          </span>
        )}
      </div>
    </Link>
  )
}

/** Camera-style frame with a sweeping scan line and the page title. */
function Viewfinder() {
  return (
    <div className="relative mx-auto aspect-[2/1] w-full max-w-sm overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-stone-800 to-stone-950 text-white shadow-warm-lg">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgb(20_184_166/0.25),transparent_60%)]" />
      {['top-4 left-4 border-t-[3px] border-l-[3px] rounded-tl-xl', 'top-4 right-4 border-t-[3px] border-r-[3px] rounded-tr-xl',
        'bottom-4 left-4 border-b-[3px] border-l-[3px] rounded-bl-xl', 'bottom-4 right-4 border-b-[3px] border-r-[3px] rounded-br-xl'].map((c) => (
        <span aria-hidden key={c} className={`absolute size-8 border-gold-400 ${c}`} />
      ))}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
        <span aria-hidden className="text-4xl drop-shadow-lg">🎁</span>
        <h1 className="mt-1 font-display text-2xl leading-tight font-bold">Scan a product</h1>
        <p className="text-xs text-white/70">Fill the frame with one product, plain background</p>
      </div>
      <span aria-hidden className="absolute inset-x-8 h-0.5 animate-scan rounded-full bg-brand-100 shadow-[0_0_14px_3px_rgb(45_212_191/0.75)]" />
    </div>
  )
}
