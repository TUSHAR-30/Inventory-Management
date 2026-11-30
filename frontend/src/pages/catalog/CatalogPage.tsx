import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { publicApi } from '../../api'
import type { ProductPage, PublicProduct } from '../../api'
import { Pagination } from '../../components/Pagination'
import { FilterSummary, PillSelect, PriceButton, PricePanel, SearchBox, SortButton } from '../../components/ProductFilters'
import { ErrorBox, Spinner, Thumb } from '../../components/ui'
import { NO_CATEGORY, useListFilters } from '../../lib/filters'
import { formatPrice } from '../../lib/image'
import { AvailabilityBadge } from './CatalogLayout'

type Sort = 'name' | 'price-asc' | 'price-desc'

const SORTS: Record<Sort, string> = {
  name: 'Name A–Z',
  'price-asc': 'Price: low to high',
  'price-desc': 'Price: high to low',
}

/** Customer catalogue: photos, prices, availability. Read-only, one page at a time. */
export default function CatalogPage() {
  const f = useListFilters(['avail'])
  const availableOnly = f.params.get('avail') === '1'
  const sort: Sort = (f.params.get('sort') as Sort) in SORTS ? (f.params.get('sort') as Sort) : 'name'
  const [priceOpen, setPriceOpen] = useState(false)
  const [result, setResult] = useState<{ key: string; page: ProductPage<PublicProduct> } | null>(null)
  const [error, setError] = useState('')

  const request = {
    q: f.query || undefined, category: f.category ?? undefined, available: availableOnly,
    min_price: f.minPrice ?? undefined, max_price: f.maxPrice ?? undefined, sort, page: f.page,
  }
  const key = JSON.stringify(request)
  const data = result?.page ?? null
  const loading = result?.key !== key // showing the previous page while the new one loads

  useEffect(() => {
    let current = true // ignore answers that arrive after a newer request
    publicApi.productsPage(JSON.parse(key))
      .then((page) => { if (current) { setResult({ key, page }); setError('') } })
      .catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [key])

  const filtered = f.category !== null || availableOnly || f.priceActive

  return (
    <div>
      <SearchBox value={f.search} onChange={f.setSearch} placeholder="Search toys and gifts…" />

      <div className="mt-2 grid grid-cols-[repeat(3,minmax(0,1fr))_auto] gap-2 sm:flex">
        <PillSelect label="Category" active={f.category !== null} value={f.category ?? ''}
          onChange={(v) => f.setParam('cat', v || null)}>
          <option value="">Category</option>
          {data?.categories.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
          {!!data?.uncategorised && <option value={NO_CATEGORY}>Others ({data.uncategorised})</option>}
        </PillSelect>
        <PillSelect label="Availability" active={availableOnly} value={availableOnly ? '1' : ''}
          onChange={(v) => f.setParam('avail', v || null)}>
          <option value="">All items</option>
          <option value="1">Available</option>
        </PillSelect>
        <PriceButton min={f.minPrice} max={f.maxPrice} open={priceOpen} onToggle={() => setPriceOpen(!priceOpen)} />
        <SortButton value={sort} options={SORTS} defaultValue="name"
          onChange={(v) => f.setParam('sort', v === 'name' ? null : v)} />
      </div>

      {priceOpen && (
        <PricePanel min={f.minPrice} max={f.maxPrice} bounds={data?.price_bounds ?? null}
          onApply={(min, max) => { f.setPriceRange(min, max); setPriceOpen(false) }}
          onClose={() => setPriceOpen(false)} />
      )}

      {data && filtered
        ? <FilterSummary shown={data.total} total={data.searched}
            onClear={() => { setPriceOpen(false); f.clearFilters() }} />
        : <div className="mb-3" />}

      {error && <ErrorBox>{error}</ErrorBox>}
      {!data && !error && <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>}
      {data && data.total === 0 && (
        <div className="py-10 text-center text-stone-500">
          <p>Nothing found.</p>
          <Link to="/catalog/find" className="mt-2 inline-block font-semibold text-brand-700 dark:text-brand-500">
            Try finding it by photo →
          </Link>
        </div>
      )}

      {data && <ProductGrid products={data.items} dimmed={loading} />}
      {data && (
        <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={f.setPage} />
      )}
    </div>
  )
}

export function ProductGrid({ products, dimmed = false }: { products: PublicProduct[]; dimmed?: boolean }) {
  return (
    <ul aria-busy={dimmed} className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 ${dimmed ? 'opacity-50' : ''}`}>
      {products.map((p) => (
        <li key={p.id}>
          <Link to={`/catalog/item/${p.id}`}
            className={`block overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 hover:ring-brand-600 dark:bg-stone-900 dark:ring-stone-800 ${
              p.availability === 'sold_out' ? 'opacity-70' : ''}`}>
            <Thumb url={p.thumbnail_url} alt={p.name} className="aspect-square w-full" />
            <div className="space-y-1 p-3">
              <div className="truncate font-semibold">{p.name}</div>
              <div className="text-base font-bold">{formatPrice(p.price)}</div>
              <AvailabilityBadge value={p.availability} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}
