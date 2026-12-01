// Shared product-list filters (owner Inventory + customer catalogue).
// Filters and the page number live in the URL, so they survive opening a
// product and coming back. Filtering, sorting and paging happen on the server.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

export const PILL_ACTIVE = 'bg-brand-50 text-brand-800 ring-brand-600 shadow-sm dark:bg-brand-800/30 dark:text-brand-500'
export const PILL_IDLE = 'bg-white text-stone-700 ring-stone-900/10 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'

export const NO_CATEGORY = '__none__' // "Uncategorised" option (same value as the server)

export const PRICE_PRESETS: { label: string; min: number | null; max: number | null }[] = [
  { label: 'Up to ₹250', min: null, max: 250 },
  { label: '₹250–500', min: 250, max: 500 },
  { label: '₹500–1,000', min: 500, max: 1000 },
  { label: '₹1,000+', min: 1000, max: null },
]

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

/** URL/typed text -> price, or null when empty or not a valid number. */
export function toPrice(text: string | null): number | null {
  if (text === null || text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export function priceLabel(min: number | null, max: number | null) {
  if (min !== null && max !== null) return min === max ? rupees(min) : `${rupees(min)}–${max.toLocaleString('en-IN')}`
  if (min !== null) return `${rupees(min)}+`
  return `Up to ${rupees(max ?? 0)}`
}

/** Search text, category, price range, page and any extra keys, kept in the URL.
 *  Changing anything but the page goes back to page 1. */
export function useListFilters(extraKeys: string[] = []) {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const category = params.get('cat') // null = all categories
  const minPrice = toPrice(params.get('min'))
  const maxPrice = toPrice(params.get('max'))
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const [search, setSearch] = useState(query)

  const update = (change: (next: URLSearchParams) => void, keepPage = false) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      change(next)
      if (!keepPage) next.delete('page')
      return next
    }, { replace: !keepPage }) // a new page is a history step, so Back returns to it

  const setParam = (key: string, value: string | null) =>
    update((next) => {
      if (value === null || value === '') next.delete(key)
      else next.set(key, value)
    })

  // Debounce typing into the URL.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search.trim() !== query) setParam('q', search.trim())
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  const setPriceRange = (min: number | null, max: number | null) => {
    if (min !== null && max !== null && min > max) [min, max] = [max, min]
    update((next) => {
      if (min === null) next.delete('min')
      else next.set('min', String(min))
      if (max === null) next.delete('max')
      else next.set('max', String(max))
    })
  }

  const setPage = (n: number) =>
    update((next) => {
      if (n <= 1) next.delete('page')
      else next.set('page', String(n))
    }, true)

  const clearFilters = () =>
    update((next) => {
      for (const key of ['cat', 'min', 'max', ...extraKeys]) next.delete(key)
    })

  return {
    params, query, search, setSearch, category, minPrice, maxPrice, page,
    priceActive: minPrice !== null || maxPrice !== null,
    setParam, setPriceRange, setPage, clearFilters,
  }
}
