import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import type { ProductDetail, ImageSource } from '../api'
import { AddToOrderButton } from '../components/AddToOrderButton'
import { CategoryInput } from '../components/CategoryInput'
import { PendingPhotos } from '../components/PendingPhotos'
import { PhotoEditor } from '../components/PhotoEditor'
import { PhotoInput } from '../components/PhotoInput'
import { ProductSalesCard } from '../components/ProductSalesCard'
import { ProfitHint } from '../components/ProfitHint'
import { Button, Card, ErrorBox, Field, Spinner, StockBadge, Thumb, inputClass } from '../components/ui'
import { parseAmount, shrinkImage } from '../lib/image'

const MAX_NEW_PHOTOS = 10 // per upload (the server's limit)

const sourceLabel: Record<ImageSource, string> = {
  catalog: 'Catalog',
  upload: 'Upload',
  scan: 'From scan',
  legacy: 'No photo',
}

export default function ProductPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [product, setProduct] = useState<ProductDetail | null>(null)
  const [form, setForm] = useState({ name: '', price: '', cost: '', description: '', category: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null) // what is in progress
  const [notice, setNotice] = useState('')
  const [stockText, setStockText] = useState('')
  const [editing, setEditing] = useState<{ id: string; url: string } | null>(null)
  const [pending, setPending] = useState<Blob[]>([]) // picked, not uploaded yet

  const load = useCallback((p: ProductDetail) => {
    setProduct(p)
    setStockText(String(p.quantity))
    setForm({ name: p.name, price: String(p.price), cost: p.cost === null ? '' : String(p.cost), description: p.description, category: p.category })
  }, [])

  useEffect(() => {
    api.getProduct(id).then(load).catch((e) => setError(e.message))
  }, [id, load])

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  if (!product) {
    return error ? <ErrorBox>{error}</ErrorBox> : <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>
  }

  const dirty =
    form.name.trim() !== product.name ||
    Number(form.price) !== product.price ||
    parseAmount(form.cost) !== product.cost ||
    form.description.trim() !== product.description ||
    form.category.trim() !== product.category

  const save = (e: FormEvent) => {
    e.preventDefault()
    const price = Number(form.price)
    if (!form.name.trim()) return setError('Name is required')
    if (!Number.isFinite(price) || price < 0) return setError('Price must be 0 or more')
    const cost = parseAmount(form.cost)
    if (form.cost.trim() !== '' && cost === null) return setError('Purchase price must be 0 or more')
    run('save', async () => {
      load(await api.updateProduct(product.id, {
        name: form.name.trim(), price, cost, description: form.description.trim(), category: form.category.trim(),
      }))
      setNotice('Saved')
    })
  }

  const setQuantity = (quantity: number) =>
    quantity >= 0 && run('stock', async () => load(await api.updateProduct(product.id, { quantity })))

  // Typed stock count: whole numbers 0 or more; saved with Enter or the Set button.
  const typedStock = /^\d+$/.test(stockText.trim()) ? Number(stockText.trim()) : null
  const stockChanged = stockText.trim() !== String(product.quantity)
  const saveTypedStock = (e: FormEvent) => {
    e.preventDefault()
    if (!stockChanged) return
    if (typedStock === null) return setError('Stock must be a whole number, 0 or more')
    setQuantity(typedStock)
  }

  // Picked photos wait in "New photos" so they can be rotated/cropped first.
  const pickPhotos = async (files: File[]) => {
    const shrunk = await Promise.all(files.map(shrinkImage))
    setPending((current) => [...current, ...shrunk].slice(0, MAX_NEW_PHOTOS))
    setNotice('')
  }

  const uploadPending = () =>
    run('photos', async () => {
      await api.addImages(product.id, pending)
      load(await api.getProduct(product.id))
      setNotice(`Added ${pending.length} photo${pending.length > 1 ? 's' : ''} (hidden from customers until you tap the eye)`)
      setPending([])
    })

  const makeMain = (imageId: string) =>
    run('photos', async () => {
      load(await api.setMainImage(product.id, imageId))
      setNotice('Main photo changed')
    })

  const toggleShown = (imageId: string, show: boolean) =>
    run('photos', async () => {
      load(await api.setImagePublic(product.id, imageId, show))
      setNotice(show ? 'Photo is now shown to customers' : 'Photo hidden from customers (still used by the AI)')
    })

  const removePhoto = (imageId: string) => {
    if (!confirm('Delete this reference photo?')) return
    run('photos', async () => {
      await api.deleteImage(product.id, imageId)
      load(await api.getProduct(product.id))
    })
  }

  const removeProduct = () => {
    if (!confirm(`Delete "${product.name}" and all its photos? This cannot be undone.`)) return
    run('delete', async () => {
      await api.deleteProduct(product.id)
      navigate('/inventory', { replace: true })
    })
  }

  return (
    <div className="space-y-4">
      {/* Back to wherever they came from (inventory with its filters and page, a scan, an order...). */}
      <button type="button" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/inventory'))}
        className="text-sm font-semibold text-brand-700 dark:text-brand-500">
        {history.length > 1 ? '← Back' : '← Inventory'}
      </button>

      <div className="flex items-center gap-4">
        <Thumb url={product.thumbnail_url} alt={product.name} className="size-20 shrink-0 rounded-2xl ring-1 ring-stone-200 dark:ring-stone-800" />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{product.name}</h1>
          {product.category && <p className="text-sm text-stone-500">{product.category}</p>}
          <StockBadge quantity={product.quantity} />
        </div>
      </div>

      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">✓ {notice}</p>}

      <Card>
        <p className="mb-2 text-sm font-medium text-stone-600 dark:text-stone-400">Stock</p>
        <form onSubmit={saveTypedStock} className="flex items-center gap-3">
          <Button type="button" variant="secondary" className="w-14 text-lg" disabled={!!busy || product.quantity <= 0}
            onClick={() => setQuantity(product.quantity - 1)} aria-label="Decrease stock">−</Button>
          <div className="w-24 shrink-0">
            <input className={`${inputClass} text-center text-xl font-bold tabular-nums`}
              inputMode="numeric" aria-label="Stock quantity" value={stockText} disabled={!!busy}
              onChange={(e) => setStockText(e.target.value)}
              onFocus={(e) => e.target.select()} />
          </div>
          <Button type="button" variant="secondary" className="w-14 text-lg" disabled={!!busy}
            onClick={() => setQuantity(product.quantity + 1)} aria-label="Increase stock">+</Button>
          {stockChanged && (
            <>
              <Button type="submit" disabled={!!busy}>Set</Button>
              <button type="button" className="text-sm font-semibold text-stone-500"
                onClick={() => setStockText(String(product.quantity))}>Cancel</button>
            </>
          )}
          {busy === 'stock' && <Spinner className="size-4 text-stone-400" />}
        </form>
        <p className="mt-2 text-xs text-stone-500">Type the counted stock and press Set, or use − / + for small corrections. Record sales with “Add to order”.</p>
        <AddToOrderButton className="mt-3" product={{
          id: product.id, name: product.name, price: product.price,
          quantity: product.quantity, thumbnailUrl: product.thumbnail_url,
        }} />
      </Card>

      <Card>
        <form onSubmit={save} className="space-y-3">
          <Field label="Name">
            <input className={inputClass} value={form.name} maxLength={200}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Selling price (₹)">
              <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </Field>
            <Field label="Purchase price (₹)">
              <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" value={form.cost}
                placeholder="Not set" onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </Field>
          </div>
          <ProfitHint price={parseAmount(form.price)} cost={parseAmount(form.cost)} />
          <Field label="Category">
            <CategoryInput value={form.category} disabled={!!busy}
              onChange={(category) => setForm({ ...form, category })} />
          </Field>
          <Field label="Description">
            <textarea className={inputClass} rows={3} maxLength={2000} value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Button type="submit" disabled={!dirty || !!busy} className="w-full">
            {busy === 'save' ? <Spinner className="size-4" /> : 'Save changes'}
          </Button>
        </form>
      </Card>

      <ProductSalesCard productId={product.id} refreshKey={product.updated_at} />

      <Card>
        <div className="mb-1 flex items-center justify-between">
          <p className="font-semibold">
            Reference photos ({product.images.length})
            <span className="font-normal text-stone-500"> · {product.images.filter((i) => i.public).length} shown to customers</span>
          </p>
          {busy === 'photos' && <Spinner className="size-4 text-stone-400" />}
        </div>
        <p className="mb-3 text-sm text-stone-500">
          {product.images.length < 4
            ? 'Add 4–6 photos from different angles for better recognition.'
            : 'The AI uses all of these. Customers only see photos marked with the eye; ★ Main is the product’s picture in your app.'}
        </p>
        {!product.images.some((i) => i.public) && (
          <p className="mb-3 rounded-xl bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
            Customers see no photo of this product. Tap the eye on a good photo to show it.
          </p>
        )}
        <ul className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {product.images.map((image, i) => (
            <li key={image.id}>
              <div className="relative">
              <Thumb url={image.url} alt=""
                className={`aspect-square w-full rounded-xl ${i === 0
                  ? 'ring-2 ring-brand-600'
                  : 'ring-1 ring-stone-200 dark:ring-stone-800'}`} />
              {image.url && (
                <button type="button" onClick={() => toggleShown(image.id, !image.public)} disabled={!!busy}
                  aria-pressed={image.public}
                  aria-label={image.public ? 'Shown to customers: tap to hide' : 'Hidden from customers: tap to show'}
                  title={image.public ? 'Shown to customers' : 'Hidden from customers'}
                  className={`absolute bottom-1 left-1 flex size-7 items-center justify-center rounded-full text-white ${
                    image.public ? 'bg-brand-700' : 'bg-black/60 hover:bg-brand-700'}`}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                    strokeLinejoin="round" className="size-4" aria-hidden>
                    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
                    {!image.public && <path d="M3 3l18 18" />}
                  </svg>
                </button>
              )}
              {i === 0 ? (
                <span className="absolute top-1 left-1 rounded-md bg-brand-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  ★ Main
                </span>
              ) : image.url && (
                <button type="button" onClick={() => makeMain(image.id)} disabled={!!busy}
                  aria-label="Set as main photo" title="Set as main photo"
                  className="absolute top-1 left-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-brand-700">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"
                    className="size-4" aria-hidden>
                    <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />
                  </svg>
                </button>
              )}
              {product.images.length > 1 && (
                <button type="button" onClick={() => removePhoto(image.id)} disabled={!!busy}
                  aria-label="Delete photo"
                  className="absolute top-1 right-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-red-600">
                  ×
                </button>
              )}
              {image.url && (
                <button type="button" onClick={() => setEditing({ id: image.id, url: image.url! })} disabled={!!busy}
                  aria-label="Rotate or crop photo" title="Rotate or crop"
                  className="absolute right-1 bottom-1 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-brand-700">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                    strokeLinejoin="round" className="size-4" aria-hidden>
                    <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />
                  </svg>
                </button>
              )}
              </div>
              <p className="mt-1 truncate text-[11px] text-stone-500">
                {sourceLabel[image.source]} · {image.public
                  ? <span className="font-medium text-brand-700 dark:text-brand-500">Shown</span>
                  : 'Hidden'}
              </p>
            </li>
          ))}
        </ul>
        {pending.length > 0 && (
          <div className="mb-3 rounded-xl bg-brand-50 p-3 ring-1 ring-brand-600/30 dark:bg-brand-800/20">
            <p className="mb-1 text-sm font-semibold">New photos ({pending.length}): not saved yet</p>
            <p className="mb-2 text-xs text-stone-600 dark:text-stone-400">Tap the crop button on a photo to rotate or crop it before saving.</p>
            <PendingPhotos photos={pending} onChange={setPending} disabled={!!busy} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled={!!busy} onClick={() => setPending([])}>Discard</Button>
              <Button disabled={!!busy} onClick={uploadPending}>
                {busy === 'photos' ? <><Spinner className="size-4" /> Analysing…</> : `Save ${pending.length} photo${pending.length > 1 ? 's' : ''}`}
              </Button>
            </div>
          </div>
        )}
        <PhotoInput onFiles={pickPhotos} multiple maxPhotos={MAX_NEW_PHOTOS - pending.length}
          takeLabel={pending.length ? 'Take another' : 'Add photo'} disabled={!!busy || pending.length >= MAX_NEW_PHOTOS} />
      </Card>

      {editing && (
        <PhotoEditor url={editing.url} onClose={() => setEditing(null)}
          onSave={async (edit) => {
            load(await api.editImage(product.id, editing.id, edit))
            setEditing(null)
            setNotice('Photo updated. Recognition now uses the edited version.')
          }} />
      )}

      <Button variant="danger" className="w-full" disabled={!!busy} onClick={removeProduct}>
        Delete product
      </Button>
    </div>
  )
}
