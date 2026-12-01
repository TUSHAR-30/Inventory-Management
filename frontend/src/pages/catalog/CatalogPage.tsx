import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { publicApi } from '../../api'
import type { ProductPage, PublicProduct } from '../../api'
import { Pagination } from '../../components/Pagination'
import { FilterSummary, PriceButton, PricePanel, SearchBox, SortButton } from '../../components/ProductFilters'
import { ErrorBox } from '../../components/ui'
import { NO_CATEGORY, useListFilters } from '../../lib/filters'
import { formatPrice } from '../../lib/image'
import { AvailabilityBadge, ScanIcon } from './CatalogLayout'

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
  // The welcome banner only on the plain first page, so browsing stays compact.
  const welcome = !f.query && !filtered && f.page === 1 && sort === 'name'

  return (
    <div>
      {welcome && <Welcome />}

      <SearchBox value={f.search} onChange={f.setSearch} placeholder="Search gifts and toys…" />

      {/* Categories as tappable chips, scrolling sideways. */}
      {data && (data.categories.length > 0 || data.uncategorised > 0) && (
        <div className="-mx-4 mt-3 overflow-x-auto px-4 no-scrollbar">
          <div className="flex w-max gap-2 pb-1" role="group" aria-label="Categories">
            <Chip active={f.category === null} onClick={() => f.setParam('cat', null)}>All</Chip>
            {data.categories.map((c) => (
              <Chip key={c.name} active={f.category === c.name} count={c.count}
                onClick={() => f.setParam('cat', f.category === c.name ? null : c.name)}>
                {c.name}
              </Chip>
            ))}
            {data.uncategorised > 0 && (
              <Chip active={f.category === NO_CATEGORY} count={data.uncategorised}
                onClick={() => f.setParam('cat', f.category === NO_CATEGORY ? null : NO_CATEGORY)}>
                Others
              </Chip>
            )}
          </div>
        </div>
      )}

      <div className="mt-2 flex items-center gap-2">
        <button type="button" aria-pressed={availableOnly} onClick={() => f.setParam('avail', availableOnly ? null : '1')}
          className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 transition ${availableOnly
            ? 'bg-emerald-50 text-emerald-800 ring-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
            : 'bg-white text-stone-700 ring-stone-300 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700'}`}>
          <span aria-hidden className={`size-2 rounded-full ${availableOnly ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-stone-600'}`} />
          In stock only
        </button>
        <PriceButton min={f.minPrice} max={f.maxPrice} open={priceOpen} onToggle={() => setPriceOpen(!priceOpen)} />
        <div className="ml-auto">
          <SortButton value={sort} options={SORTS} defaultValue="name"
            onChange={(v) => f.setParam('sort', v === 'name' ? null : v)} />
        </div>
      </div>

      {priceOpen && (
        <PricePanel min={f.minPrice} max={f.maxPrice} bounds={data?.price_bounds ?? null}
          onApply={(min, max) => { f.setPriceRange(min, max); setPriceOpen(false) }}
          onClose={() => setPriceOpen(false)} />
      )}

      {data && filtered
        ? <FilterSummary shown={data.total} total={data.searched}
            onClear={() => { setPriceOpen(false); f.clearFilters() }} />
        : <div className="mb-4" />}

      {error && <ErrorBox>{error}</ErrorBox>}
      {!data && !error && <SkeletonGrid />}
      {data && data.total === 0 && <NothingFound />}

      {data && <ProductGrid products={data.items} dimmed={loading} animateKey={result?.key} />}
      {data && (
        <Pagination page={data.page} pages={data.pages} total={data.total} pageSize={data.page_size} onPage={f.setPage} />
      )}
    </div>
  )
}

/** Welcome banner with the shop's party trick: finding a product from a photo. */
function Welcome() {
  return (
    <section className="relative mb-4 animate-rise overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-900 p-5 text-white shadow-warm-lg">
      <Sparkles />
      <p className="relative text-xs font-semibold tracking-[0.16em] text-gold-300 uppercase">Welcome</p>
      <h1 className="relative mt-1 max-w-[16rem] font-display text-[1.7rem] leading-[1.1] font-bold sm:max-w-none sm:text-3xl">
        Gifts &amp; toys for every smile
      </h1>
      <p className="relative mt-2 max-w-sm text-sm text-brand-100/90">
        See what’s on our shelves today, with prices.
      </p>
      <Link to="/catalog/find"
        className="group relative mt-4 flex items-center gap-3 rounded-2xl bg-white/10 p-3 ring-1 ring-white/20 backdrop-blur transition hover:bg-white/15 active:scale-[0.99]">
        <span className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gold-400 text-brand-900">
          <ScanIcon className="size-6" />
          <span aria-hidden className="absolute inset-x-1 h-0.5 animate-scan rounded-full bg-white/90 shadow-[0_0_8px_white]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Seen something you like?</span>
          <span className="block text-sm text-brand-100/90">Snap a photo, we’ll tell you if we have it.</span>
        </span>
        <span aria-hidden className="text-xl transition group-hover:translate-x-0.5">→</span>
      </Link>
    </section>
  )
}

function Sparkles() {
  const stars: [string, string, string][] = [
    ['right-6 top-5', 'size-4', '0s'], ['right-20 top-12', 'size-2.5', '0.8s'],
    ['right-10 top-24', 'size-3', '1.6s'], ['right-32 top-4', 'size-2', '1.2s'],
  ]
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute -top-16 -right-16 size-48 rounded-full bg-gold-400/25 blur-2xl" />
      <div className="absolute -bottom-20 -left-10 size-44 rounded-full bg-coral-400/20 blur-2xl" />
      {stars.map(([pos, size, delay]) => (
        <svg key={pos} viewBox="0 0 24 24" className={`absolute ${pos} ${size} animate-twinkle fill-gold-300`} style={{ animationDelay: delay }}>
          <path d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" />
        </svg>
      ))}
    </div>
  )
}

function Chip({ active, count, onClick, children }: { active: boolean; count?: number; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition active:scale-95 ${active
        ? 'bg-stone-900 text-white shadow-sm dark:bg-white dark:text-stone-900'
        : 'bg-white text-stone-700 ring-1 ring-stone-900/10 hover:bg-cream-100 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700 dark:hover:bg-stone-800'}`}>
      {children}
      {count !== undefined && (
        <span className={`text-xs tabular-nums ${active ? 'text-white/70 dark:text-stone-500' : 'text-stone-400'}`}>{count}</span>
      )}
    </button>
  )
}

function NothingFound() {
  return (
    <div className="animate-rise rounded-3xl bg-white px-6 py-10 text-center shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
      <div aria-hidden className="text-5xl">🎁</div>
      <p className="mt-3 font-display text-xl font-bold">Nothing found</p>
      <p className="mt-1 text-sm text-stone-500">Try another word, or show us a photo of what you’re looking for.</p>
      <Link to="/catalog/find"
        className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800">
        <ScanIcon className="size-4" /> Find by photo
      </Link>
    </div>
  )
}

function SkeletonGrid() {
  return (
    <ul aria-label="Loading products" className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="overflow-hidden rounded-3xl bg-white p-2 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
          <div className="aspect-square rounded-2xl skeleton" />
          <div className="space-y-2 p-2 pt-3">
            <div className="h-3.5 w-3/4 rounded-full skeleton" />
            <div className="h-4 w-1/3 rounded-full skeleton" />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Product cards; also used by "Find by photo" results. */
export function ProductGrid({ products, dimmed = false, animateKey }: {
  products: PublicProduct[]
  dimmed?: boolean
  animateKey?: string // a new value replays the entrance animation (new page / filter)
}) {
  return (
    <ul key={animateKey} aria-busy={dimmed}
      className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 sm:gap-4 ${dimmed ? 'opacity-50' : ''}`}>
      {products.map((p, i) => (
        <li key={p.id} className="animate-rise" style={{ animationDelay: `${Math.min(i, 11) * 35}ms` }}>
          <ProductCard product={p} />
        </li>
      ))}
    </ul>
  )
}

function ProductCard({ product: p }: { product: PublicProduct }) {
  const soldOut = p.availability === 'sold_out'
  return (
    <Link to={`/catalog/item/${p.id}`}
      className="group block h-full overflow-hidden rounded-3xl bg-white p-2 shadow-warm ring-1 ring-stone-900/5 transition duration-300 hover:-translate-y-1 hover:shadow-warm-lg focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none active:scale-[0.98] dark:bg-stone-900 dark:ring-stone-800">
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-gradient-to-b from-white to-cream-100 dark:from-stone-100 dark:to-stone-200">
        {p.thumbnail_url ? (
          <img src={p.thumbnail_url} alt={p.name} loading="lazy"
            className={`size-full object-contain p-2 transition duration-500 group-hover:scale-105 ${soldOut ? 'opacity-60 grayscale' : ''}`} />
        ) : (
          <div aria-hidden className="flex size-full items-center justify-center text-4xl opacity-60">🎁</div>
        )}
        {p.availability !== 'in_stock' && (
          <span className="absolute top-2 left-2"><AvailabilityBadge value={p.availability} floating /></span>
        )}
      </div>
      <div className="px-1.5 pt-2.5 pb-1">
        {/* Always takes its line, so names and prices line up across the row. */}
        <p className="h-4 truncate text-[11px] leading-4 font-semibold tracking-wider text-stone-400 uppercase">{p.category}</p>
        <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 font-semibold text-stone-800 dark:text-stone-100">{p.name}</p>
        <p className={`mt-1 font-display text-lg leading-6 font-bold ${soldOut ? 'text-stone-400' : 'text-brand-800 dark:text-brand-500'}`}>
          {formatPrice(p.price)}
        </p>
      </div>
    </Link>
  )
}
