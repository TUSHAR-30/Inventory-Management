/** Page numbers with the current page in the middle: 1 … 4 5 6 … 12 */
function pageList(page: number, pages: number): (number | '…')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1)
  const around = [page - 1, page, page + 1].filter((n) => n > 1 && n < pages)
  const list: (number | '…')[] = [1]
  if (around[0] > 2) list.push('…')
  list.push(...around)
  if (around[around.length - 1] < pages - 1) list.push('…')
  list.push(pages)
  return list
}

/** "Showing 25–48 of 130" and page buttons. Hidden when everything fits on one page. */
export function Pagination({ page, pages, total, pageSize, onPage }: {
  page: number
  pages: number
  total: number
  pageSize: number
  onPage: (page: number) => void
}) {
  if (pages <= 1) return null
  const first = (page - 1) * pageSize + 1
  const last = Math.min(total, page * pageSize)

  const go = (n: number) => {
    onPage(n)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const button = 'flex size-9 items-center justify-center rounded-full text-sm font-semibold tabular-nums'
  const arrow = `${button} ring-1 ring-stone-300 bg-white text-stone-700 disabled:opacity-35 dark:bg-stone-900 dark:text-stone-300 dark:ring-stone-700`

  return (
    <nav aria-label="Pages" className="mt-6 flex flex-col items-center gap-2">
      <div className="flex items-center gap-1">
        <button type="button" className={arrow} disabled={page <= 1} onClick={() => go(page - 1)} aria-label="Previous page">
          <Arrow d="m15 18-6-6 6-6" />
        </button>
        {pageList(page, pages).map((n, i) =>
          n === '…' ? (
            <span key={`gap-${i}`} aria-hidden className="w-5 text-center text-stone-400">…</span>
          ) : (
            <button key={n} type="button" onClick={() => go(n)} aria-label={`Page ${n}`}
              aria-current={n === page ? 'page' : undefined}
              className={`${button} ${n === page
                ? 'bg-brand-700 text-white'
                : 'text-stone-700 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800'}`}>
              {n}
            </button>
          ))}
        <button type="button" className={arrow} disabled={page >= pages} onClick={() => go(page + 1)} aria-label="Next page">
          <Arrow d="m9 18 6-6-6-6" />
        </button>
      </div>
      <p className="text-xs text-stone-500">Showing {first}–{last} of {total}</p>
    </nav>
  )
}

function Arrow({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
      strokeLinejoin="round" className="size-4" aria-hidden>
      <path d={d} />
    </svg>
  )
}
