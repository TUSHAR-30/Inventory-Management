import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reportApi } from '../api'
import type { CustomerSummary } from '../api'
import { SearchBox } from '../components/ProductFilters'
import { SalesTabs } from '../components/SalesTabs'
import { ErrorBox, PageTitle, Spinner } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { formatPrice } from '../lib/image'

/** Everyone who gave a name or phone number on an order. */
export default function CustomersPage() {
  const [search, setSearch] = useState('')
  const [result, setResult] = useState<{ q: string; list: CustomerSummary[] } | null>(null)
  const [error, setError] = useState('')
  const q = search.trim()

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      reportApi.customers(q || undefined)
        .then((list) => { if (current) { setResult({ q, list }); setError('') } })
        .catch((e) => { if (current) setError(e.message) })
    }, 200)
    return () => { current = false; clearTimeout(timer) }
  }, [q])

  const list = result?.list ?? null
  const owing = list?.filter((c) => c.amount_due > 0) ?? []

  return (
    <div>
      <SalesTabs />
      <PageTitle>Customers {list && !q && <span className="text-base font-normal text-stone-500">({list.length})</span>}</PageTitle>
      <SearchBox value={search} onChange={setSearch} placeholder="Search name or phone…" />

      {!q && owing.length > 0 && (
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          {owing.length} customer{owing.length === 1 ? ' owes' : 's owe'} you{' '}
          <strong>{formatPrice(owing.reduce((sum, c) => sum + c.amount_due, 0))}</strong>
        </p>
      )}

      {error && <div className="mt-3"><ErrorBox>{error}</ErrorBox></div>}
      {!list && !error && <div className="py-10 text-center text-brand-700"><Spinner className="size-8" /></div>}
      {list && list.length === 0 && (
        <p className="py-10 text-center text-stone-500">
          {q ? 'No customer matches.' : 'Customers appear here when you add a name or phone number to an order.'}
        </p>
      )}

      <ul className={`mt-3 divide-y divide-stone-200 overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200 dark:divide-stone-800 dark:bg-stone-900 dark:ring-stone-800 ${
        !list?.length ? 'hidden' : ''} ${result && result.q !== q ? 'opacity-60' : ''}`}>
        {list?.map((c) => (
          <li key={c.key}>
            <Link to={`/sales/customers/${encodeURIComponent(c.key)}`} className="flex items-center gap-3 p-3 hover:bg-stone-50 dark:hover:bg-stone-800/50">
              <Initials name={c.name || c.phone} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{c.name || c.phone}</div>
                <div className="truncate text-xs text-stone-500">
                  {c.name && c.phone ? `${c.phone} · ` : ''}{c.orders} order{c.orders === 1 ? '' : 's'} · last {formatDateTime(c.last_order_at)}
                </div>
              </div>
              <div className="shrink-0 text-right text-sm tabular-nums">
                <div className="font-semibold">{formatPrice(c.spent)}</div>
                {c.amount_due > 0 && <div className="text-xs font-medium text-amber-700 dark:text-amber-400">owes {formatPrice(c.amount_due)}</div>}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Initials({ name, large = false }: { name: string; large?: boolean }) {
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w[0].toUpperCase()).join('') || '#'
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-bold text-brand-800 dark:bg-brand-800/30 dark:text-brand-500 ${
      large ? 'size-14 text-lg' : 'size-10 text-sm'}`}>
      {letters}
    </span>
  )
}
