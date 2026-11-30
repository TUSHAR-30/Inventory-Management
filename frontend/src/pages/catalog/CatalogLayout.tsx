import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { publicApi } from '../../api'
import type { Availability, PublicShop } from '../../api'
import { useAuth } from '../../lib/auth'
import { useShopName } from '../../lib/shopName'

/** The customer site: no login, read-only. */
export default function CatalogLayout() {
  const [shop, setShop] = useState<PublicShop | null>(null)
  const auth = useAuth()
  useShopName() // browser-tab title = shop name

  useEffect(() => {
    publicApi.shop().then(setShop).catch(() => {})
  }, [])

  const address = shop?.address.replace(/\s*\n\s*/g, ', ') ?? ''

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50/90 backdrop-blur dark:border-stone-800 dark:bg-stone-950/90">
        <div className="mx-auto max-w-3xl px-4 pt-3">
          <div className="flex items-center gap-2">
            <Link to="/catalog" className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight">
              {shop?.name || 'Our shop'}
            </Link>
            {/* The owner sees a way back to the shop app; customers never do. */}
            {auth.owner && (
              <Link to="/" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-600/40 dark:text-brand-500">
                Shop app
              </Link>
            )}
            {shop?.phone && (
              <HeaderIcon href={`tel:${shop.phone.replace(/\s/g, '')}`} label={`Call ${shop.name} (${shop.phone})`}>
                <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
              </HeaderIcon>
            )}
            {address && shop && (
              <HeaderIcon href={mapsUrl(shop.name, address)} label={`Directions to ${shop.name}`} external>
                <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
              </HeaderIcon>
            )}
          </div>
          <nav className="mt-2 flex gap-5 text-sm font-semibold" aria-label="Shop">
            <Tab to="/catalog" end>All products</Tab>
            <Tab to="/catalog/find">📷 Find by photo</Tab>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-5">
        <Outlet context={shop} />
      </main>
    </div>
  )
}

function mapsUrl(name: string, address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}`)}`
}

/** Round icon button in the header (call, directions). */
function HeaderIcon({ href, label, external = false, children }: {
  href: string
  label: string
  external?: boolean
  children: ReactNode
}) {
  return (
    <a href={href} aria-label={label} title={label}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white shadow-sm hover:bg-brand-800">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" className="size-5" aria-hidden>
        {children}
      </svg>
    </a>
  )
}

function Tab({ to, end = false, children }: { to: string; end?: boolean; children: ReactNode }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => `-mb-px border-b-2 pb-2 ${
        isActive ? 'border-brand-700 text-brand-700 dark:border-brand-500 dark:text-brand-500' : 'border-transparent text-stone-500'}`}>
      {children}
    </NavLink>
  )
}

/** Shop name, address, call and directions. */
export function VisitUs({ shop, compact = false }: { shop: PublicShop; compact?: boolean }) {
  const address = shop.address.replace(/\s*\n\s*/g, ', ')
  const maps = mapsUrl(shop.name, address)
  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      {!compact && <p className="font-semibold">Visit us</p>}
      {address && <p className="text-stone-600 dark:text-stone-400">📍 {shop.name}, {address}</p>}
      <div className="flex flex-wrap gap-2">
        {shop.phone && (
          <a href={`tel:${shop.phone.replace(/\s/g, '')}`}
            className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white">
            📞 Call {shop.phone}
          </a>
        )}
        {address && (
          <a href={maps} target="_blank" rel="noopener noreferrer"
            className="rounded-xl bg-white px-4 py-2 text-sm font-semibold ring-1 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700">
            Directions
          </a>
        )}
      </div>
    </div>
  )
}

const AVAILABILITY: Record<Availability, [string, string]> = {
  in_stock: ['In stock', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'],
  low: ['Only a few left', 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'],
  sold_out: ['Sold out', 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'],
}

export function AvailabilityBadge({ value }: { value: Availability }) {
  const [label, style] = AVAILABILITY[value]
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${style}`}>{label}</span>
}
