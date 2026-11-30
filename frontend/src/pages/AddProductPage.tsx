import { useState } from 'react'
import type { FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api'
import { CategoryInput } from '../components/CategoryInput'
import { PendingPhotos } from '../components/PendingPhotos'
import { PhotoInput } from '../components/PhotoInput'
import { ProfitHint } from '../components/ProfitHint'
import { Button, Card, ErrorBox, Field, PageTitle, Spinner, inputClass } from '../components/ui'
import { parseAmount, shrinkImage } from '../lib/image'

const MAX_PHOTOS = 10

export default function AddProductPage() {
  const navigate = useNavigate()
  // A photo can arrive from the Scan screen ("Add as new product").
  const initial = (useLocation().state as { photos?: Blob[] } | null)?.photos ?? []
  const [photos, setPhotos] = useState<Blob[]>(initial)
  const [form, setForm] = useState({ name: '', quantity: '1', price: '', cost: '', description: '', category: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function addPhotos(files: File[]) {
    const shrunk = await Promise.all(files.map(shrinkImage))
    setPhotos((current) => [...current, ...shrunk].slice(0, MAX_PHOTOS))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const quantity = Number(form.quantity || 0)
    const price = Number(form.price || 0)
    if (!form.name.trim()) return setError('Name is required')
    if (!Number.isInteger(quantity) || quantity < 0) return setError('Quantity must be a whole number, 0 or more')
    if (!Number.isFinite(price) || price < 0) return setError('Price must be 0 or more')
    const cost = parseAmount(form.cost)
    if (form.cost.trim() !== '' && cost === null) return setError('Purchase price must be 0 or more')
    if (photos.length === 0) return setError('Add at least one photo')

    setBusy(true)
    setError('')
    try {
      const product = await api.createProduct(
        { name: form.name.trim(), quantity, price, cost, description: form.description.trim(), category: form.category.trim() },
        photos,
      )
      navigate(`/item/${product.id}`, { replace: true })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <PageTitle>Add product</PageTitle>

      <Card>
        <p className="font-semibold">Photos ({photos.length}/{MAX_PHOTOS})</p>
        <p className="mb-3 text-sm text-stone-500">
          4–6 photos give the best recognition: front, back, sides, and one in your shop’s lighting.
          The first photo is shown to customers. Tap the crop button on a photo to rotate or crop it.
        </p>
        <div className="mb-3"><PendingPhotos photos={photos} onChange={setPhotos} disabled={busy} /></div>
        <PhotoInput onFiles={addPhotos} multiple maxPhotos={MAX_PHOTOS - photos.length} disabled={busy || photos.length >= MAX_PHOTOS}
          takeLabel={photos.length ? 'Take another' : 'Take photo'} />
      </Card>

      <Card className="space-y-3">
        <Field label="Name *">
          <input className={inputClass} value={form.name} maxLength={200} autoFocus={initial.length > 0}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity">
            <input className={inputClass} type="number" inputMode="numeric" min="0" step="1" value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          </Field>
          <Field label="Selling price (₹)">
            <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" value={form.price}
              placeholder="0" onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label="Purchase price (₹)">
            <input className={inputClass} type="number" inputMode="decimal" min="0" step="0.01" value={form.cost}
              placeholder="Optional" onChange={(e) => setForm({ ...form, cost: e.target.value })} />
          </Field>
          <div className="pb-2.5">
            <ProfitHint price={parseAmount(form.price || '0')} cost={parseAmount(form.cost)} />
          </div>
        </div>
        <Field label="Category">
          <CategoryInput value={form.category} disabled={busy}
            onChange={(category) => setForm({ ...form, category })} />
        </Field>
        <Field label="Description">
          <textarea className={inputClass} rows={3} maxLength={2000} value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}

      <Button type="submit" disabled={busy} className="w-full min-h-12">
        {busy ? <><Spinner className="size-4" /> Saving… (analysing photos)</> : 'Save product'}
      </Button>
    </form>
  )
}
