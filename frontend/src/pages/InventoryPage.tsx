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
          <Link to="/add" className="inline-flex h-10 items-center gap-1 rounded-full bg-gradient-to-b from-brand-600 to-brand-700 px-4 text-sm font-semibold text-white shadow-warm transition active:scale-95">
            <span aria-hidden className="text-lg leading-none">+</span> Add
          </Link>
        }
      >
        Inventory {data && <span className="ml-1 align-middle rounded-full bg-white px-2.5 py-0.5 font-sans text-sm font-semibold text-stone-500 ring-1 ring-stone-900/10 dark:bg-stone-900 dark:ring-stone-700">{data.searched}</span>}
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
      {data && data.total === 0 && (
        <div className="animate-rise rounded-3xl bg-white px-6 py-10 text-center shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
          <div aria-hidden className="text-4xl">📦</div>
          <p className="mt-2 font-display text-xl font-bold">No products here</p>
          <p className="mt-1 text-sm text-stone-500">Try another search or clear the filters.</p>
        </div>
      )}

      <ul aria-busy={loading}
        key={result?.key} className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 md:grid-cols-3 ${loading && data ? 'opacity-50' : ''}`}>
        {data?.items.map((p, i) => (
          <li key={p.id} className="animate-rise" style={{ animationDelay: `${Math.min(i, 11) * 30}ms` }}>
            <Link to={`/item/${p.id}`}
              className="group block h-full overflow-hidden rounded-3xl bg-white p-2 shadow-warm ring-1 ring-stone-900/5 transition duration-300 hover:-translate-y-0.5 hover:shadow-warm-lg focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none active:scale-[0.98] dark:bg-stone-900 dark:ring-stone-800">
              <div className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-white to-cream-100 dark:from-stone-100 dark:to-stone-200">
                <Thumb url={p.thumbnail_url} alt={p.name}
                  className={`aspect-square w-full !bg-transparent p-1.5 transition duration-500 group-hover:scale-105 ${p.quantity <= 0 ? 'opacity-60 grayscale' : ''}`} />
                <span className="absolute top-2 left-2"><StockBadge quantity={p.quantity} floating /></span>
              </div>
              <div className="px-1.5 pt-2.5 pb-1">
                <p className="h-4 truncate text-[11px] leading-4 font-semibold tracking-wider text-stone-400 uppercase">{p.category}</p>
                <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 font-semibold">{p.name}</p>
                <p className="mt-1 font-display text-lg leading-6 font-bold text-brand-800 dark:text-brand-500">{formatPrice(p.price)}</p>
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
