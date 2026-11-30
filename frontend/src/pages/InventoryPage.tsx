import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import type { Product, ProductPage } from '../api'
import { Pagination } from '../components/Pagination'
import { FilterSummary, PillSelect, PriceButton, PricePanel, SearchBox, SortButton } from '../components/ProductFilters'
import { ErrorBox, PageTitle, Spinner, StockBadge, Thumb } from '../components/ui'
import { NO_CATEGORY, useListFilters } from '../lib/filters'
import { formatPrice } from '../lib/image'

type Filter = 'all' | 'low' | 'out'
type Sort = 'name' | 'stock' | 'price-asc' | 'price-desc' | 'newest'

// The sort button is icon-only, so these are only seen in its list.
const SORTS: Record<Sort, string> = {
  name: 'Name A–Z',
  stock: 'Stock: lowest first',
  'price-asc': 'Price: low to high',
  'price-desc': 'Price: high to low',
  newest: 'Newest first',
}

export default function InventoryPage() {
  const f = useListFilters(['stock'])
  const stockParam = f.params.get('stock')
  const filter: Filter = stockParam === 'low' || stockParam === 'out' ? stockParam : 'all'
  const sort: Sort = (f.params.get('sort') as Sort) in SORTS ? (f.params.get('sort') as Sort) : 'name'
  const [priceOpen, setPriceOpen] = useState(false)
  const [result, setResult] = useState<{ key: string; page: ProductPage<Product> } | null>(null)
  const [error, setError] = useState('')

  const request = {
    q: f.query || undefined, category: f.category ?? undefined, stock: filter,
    min_price: f.minPrice ?? undefined, max_price: f.maxPrice ?? undefined, sort, page: f.page,
  }
  const key = JSON.stringify(request)
  const data = result?.page ?? null
  const loading = result?.key !== key // showing the previous page while the new one loads

  useEffect(() => {
    let current = true // ignore answers that arrive after a newer request
    api.productsPage(JSON.parse(key))
      .then((page) => { if (current) { setResult({ key, page }); setError('') } })
      .catch((e) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [key])

  const filtered = f.category !== null || filter !== 'all' || f.priceActive

  return (
    <div>
      <PageTitle
        action={
          <Link to="/add" className="rounded-xl bg-brand-700 px-3 py-2 text-sm font-semibold text-white">
            + Add
          </Link>
        }
      >
        Inventory {data && <span className="text-base font-normal text-stone-500">({data.searched})</span>}
      </PageTitle>

      <SearchBox value={f.search} onChange={f.setSearch} />

      <div className="mt-2 grid grid-cols-[repeat(3,minmax(0,1fr))_auto] gap-2 sm:flex">
        <PillSelect label="Category" active={f.category !== null} value={f.category ?? ''}
          onChange={(v) => f.setParam('cat', v || null)}>
          <option value="">Category</option>
          {data?.categories.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
          {!!data?.uncategorised && <option value={NO_CATEGORY}>Uncategorised ({data.uncategorised})</option>}
        </PillSelect>
        <PillSelect label="Stock" active={filter !== 'all'} value={filter}
          onChange={(v) => f.setParam('stock', v === 'all' ? null : v)}>
          <option value="all">Stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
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
      {data && data.total === 0 && <p className="py-10 text-center text-stone-500">No products here.</p>}

      <ul aria-busy={loading}
        className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 md:grid-cols-4 ${loading && data ? 'opacity-50' : ''}`}>
        {data?.items.map((p) => (
          <li key={p.id}>
            <Link to={`/item/${p.id}`}
              className="block overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 hover:ring-brand-600 dark:bg-stone-900 dark:ring-stone-800">
              <Thumb url={p.thumbnail_url} alt={p.name} className="aspect-square w-full" />
              <div className="space-y-1 p-3">
                <div className="truncate font-semibold">{p.name}</div>
                {p.category && <div className="truncate text-xs text-stone-500">{p.category}</div>}
                <div className="flex items-center justify-between gap-1">
                  <span className="text-sm">{formatPrice(p.price)}</span>
                  <StockBadge quantity={p.quantity} />
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {data && (
        <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={f.setPage} />
      )}
    </div>
  )
}
