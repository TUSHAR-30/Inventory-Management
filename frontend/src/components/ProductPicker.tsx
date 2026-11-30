import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Match, Product } from '../api'
import { Button, ErrorBox, Spinner, StockBadge, Thumb, inputClass } from './ui'

/** Full-screen sheet to pick the correct product (top suggestions + search). */
export function ProductPicker({
  title,
  suggestions = [],
  onPick,
  onClose,
}: {
  title: string
  suggestions?: Match[]
  onPick: (productId: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<Product[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .listProducts(query.trim() || undefined)
        .then((list) => {
          setProducts(list)
          setError('')
        })
        .catch((e) => setError(e.message))
    }, 200)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-50 dark:bg-stone-950" role="dialog" aria-modal>
      <div className="mx-auto flex w-full max-w-2xl items-center gap-2 border-b border-stone-200 p-4 dark:border-stone-800">
        <h2 className="flex-1 text-lg font-bold">{title}</h2>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>

      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto p-4">
        {suggestions.length > 0 && !query && (
          <>
            <p className="mb-2 text-sm font-medium text-stone-500">Closest matches</p>
            <ul className="mb-5 space-y-2">
              {suggestions.map((m) => (
                <Row key={m.product_id} name={m.name} quantity={m.quantity}
                  thumb={m.thumbnail_url}
                  note={`${Math.round(m.similarity * 100)}% similar`}
                  onClick={() => onPick(m.product_id)} />
              ))}
            </ul>
          </>
        )}

        <input
          autoFocus
          className={inputClass}
          placeholder="Search all products…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div className="mt-3">
          {error && <ErrorBox>{error}</ErrorBox>}
          {!products && !error && <Spinner className="size-6 text-brand-700" />}
          {products?.length === 0 && <p className="text-sm text-stone-500">No products found.</p>}
          <ul className="space-y-2">
            {products?.map((p) => (
              <Row key={p.id} name={p.name} quantity={p.quantity} thumb={p.thumbnail_url}
                onClick={() => onPick(p.id)} />
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function Row({ name, quantity, thumb, note, onClick }: {
  name: string; quantity: number; thumb: string | null | undefined; note?: string; onClick: () => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-3 rounded-xl bg-white p-2 text-left ring-1 ring-stone-200 hover:ring-brand-600 dark:bg-stone-900 dark:ring-stone-800"
      >
        <Thumb url={thumb} alt={name} className="size-14 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{name}</div>
          {note && <div className="text-xs text-stone-500">{note}</div>}
        </div>
        <StockBadge quantity={quantity} />
      </button>
    </li>
  )
}
