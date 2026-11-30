import { useEffect, useState } from 'react'
import { reportApi } from '../api'
import type { CustomerSummary } from '../api'
import { formatPrice } from '../lib/image'

/** Checkout: past customers matching what's typed; one tap fills name + phone. */
export function CustomerSuggestions({ name, phone, onPick }: {
  name: string
  phone: string
  onPick: (customer: { name: string; phone: string }) => void
}) {
  const digits = phone.replace(/\D/g, '')
  const q = digits.length >= 3 ? digits : name.trim().length >= 2 ? name.trim() : ''
  const [result, setResult] = useState<{ q: string; list: CustomerSummary[] } | null>(null)

  useEffect(() => {
    if (!q) return
    let current = true
    const timer = setTimeout(() => {
      reportApi.customers(q, 4)
        .then((list) => { if (current) setResult({ q, list }) })
        .catch(() => { if (current) setResult({ q, list: [] }) })
    }, 250)
    return () => { current = false; clearTimeout(timer) }
  }, [q])

  const list = q && result?.q === q ? result.list : []
  // Already filled in from a suggestion: nothing more to suggest.
  const chosen = list.some((c) => c.name === name.trim() && c.phone === phone.trim())
  if (!list.length || chosen) return null

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-stone-500">Returning customer?</p>
      <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl ring-1 ring-stone-200 dark:divide-stone-800 dark:ring-stone-800">
        {list.map((c) => (
          <li key={c.key}>
            <button type="button" onClick={() => onPick({ name: c.name, phone: c.phone })}
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-stone-50 dark:hover:bg-stone-800/50">
              <span className="min-w-0">
                <span className="block truncate font-medium">{c.name || c.phone}</span>
                <span className="block truncate text-xs text-stone-500">
                  {c.name && c.phone ? `${c.phone} · ` : ''}{c.orders} order{c.orders === 1 ? '' : 's'}
                </span>
              </span>
              {c.amount_due > 0
                ? <span className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-400">owes {formatPrice(c.amount_due)}</span>
                : <span className="shrink-0 text-xs font-semibold text-brand-700 dark:text-brand-500">Use</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
