import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { publicApi } from '../../api'
import type { Availability, PublicShop } from '../../api'
import { useAuth } from '../../lib/auth'
import { mapsUrl, oneLine, telHref } from '../../lib/shopLinks'
import { useShopName } from '../../lib/shopName'

/** The customer site: no login, read-only. Warm "gift shop" look. */
export default function CatalogLayout() {
  const [shop, setShop] = useState<PublicShop | null>(null)
  const auth = useAuth()
  useShopName() // browser-tab title = shop name

  useEffect(() => {
    publicApi.shop().then(setShop).catch(() => {})
  }, [])

  const address = oneLine(shop?.address ?? '')
  // No empty Gallery for customers; the owner always sees it (to preview).
  const showGallery = !!shop?.gallery_count || auth.owner

  return (
    <div className="relative flex min-h-dvh flex-col bg-cream-50 dark:bg-stone-950">
      {/* Soft gold glow behind the top of the page. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60%_100%_at_50%_0%,rgb(246_189_69/0.22),transparent)] dark:bg-[radial-gradient(60%_100%_at_50%_0%,rgb(20_184_166/0.12),transparent)]" />

      <header className="sticky top-0 z-20 border-b border-cream-200/70 bg-cream-50/85 backdrop-blur-md dark:border-stone-800 dark:bg-stone-950/85">
        <div className="mx-auto flex max-w-3xl items-center gap-2.5 px-4 py-2.5">
          <Link to="/catalog" className="flex min-w-0 flex-1 items-center gap-2.5">
            <GiftMark />
            <span className="min-w-0">
              <span className="block truncate font-display text-xl leading-6 font-bold tracking-tight text-stone-900 dark:text-stone-50">
                {shop?.name || 'Our shop'}
              </span>
              <span className="block text-[11px] font-semibold tracking-[0.14em] text-brand-700 uppercase dark:text-brand-500">
                Gifts &amp; toys
              </span>
            </span>
          </Link>
          {/* The owner sees a way back to the shop app; customers never do. */}
          {auth.owner && (
            <Link to="/" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-600/40 dark:text-brand-500">
              Shop app
            </Link>
          )}
          {shop?.phone && (
            <HeaderIcon href={telHref(shop.phone)} label={`Call ${shop.name} (${shop.phone})`}>
              <PhoneIcon />
            </HeaderIcon>
          )}
          {address && shop && (
            <HeaderIcon href={mapsUrl(shop.name, address)} label={`Directions to ${shop.name}`} external>
              <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
            </HeaderIcon>
          )}
        </div>
      </header>

      <main className="relative mx-auto w-full max-w-3xl flex-1 px-4 pt-4 pb-10">
        <nav aria-label="Shop"
          className={`mb-4 grid ${showGallery ? 'grid-cols-3' : 'grid-cols-2'} gap-1 rounded-full bg-white p-1 shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800`}>
          <Tab to="/catalog" end>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
              <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
            {showGallery ? 'Products' : 'All products'}
          </Tab>
          <Tab to="/catalog/find">
            <ScanIcon className="size-4" />
            Find by photo
          </Tab>
          {showGallery && (
            <Tab to="/catalog/gallery">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
                <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m21 15-5-5-8 9" />
              </svg>
              Gallery
            </Tab>
          )}
        </nav>
        <Outlet context={shop} />
      </main>
    </div>
  )
}

/** The shop's little logo: a gift box (also in the owner app header). */
export function GiftMark() {
  return (
    <span aria-hidden className="relative flex size-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-warm">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5">
        <rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7M12 8v12" />
        <path d="M12 8S10.5 3.5 8 4.5 9 8 12 8zM12 8s1.5-4.5 4-3.5S15 8 12 8z" />
      </svg>
      <span className="absolute -top-1 -right-1 size-3 animate-twinkle rounded-full bg-gold-400 ring-2 ring-cream-50 dark:ring-stone-950" />
    </span>
  )
}

export function PhoneIcon() {
  return <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
}

export function WhatsAppIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.2-.2-.4-.3z" />
    </svg>
  )
}

export function ScanIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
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
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-brand-700 shadow-warm ring-1 ring-stone-900/5 transition hover:-translate-y-0.5 hover:text-brand-800 active:scale-95 dark:bg-stone-900 dark:text-brand-500 dark:ring-stone-800">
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
      className={({ isActive }) => `flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-full px-1 text-[13px] font-semibold whitespace-nowrap transition sm:gap-2 sm:text-sm ${
        isActive
          ? 'bg-brand-700 text-white shadow-sm'
          : 'text-stone-600 hover:bg-cream-100 dark:text-stone-400 dark:hover:bg-stone-800'}`}>
      {children}
    </NavLink>
  )
}

/** Shop name, address, call, WhatsApp and directions. */
export function VisitUs({ shop, compact = false }: { shop: PublicShop; compact?: boolean }) {
  const address = oneLine(shop.address)
  const maps = mapsUrl(shop.name, address)
  const pill = 'inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition active:scale-95'
  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {!compact && <p className="font-display text-lg font-bold">Visit us</p>}
      {address && (
        <p className="flex gap-2 text-sm text-stone-600 dark:text-stone-400">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-0.5 size-4 shrink-0 text-coral-500" aria-hidden>
            <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
          </svg>
          <span>{shop.name}, {address}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {shop.phone && (
          <a href={telHref(shop.phone)} className={`${pill} bg-brand-700 text-white hover:bg-brand-800`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="size-4" aria-hidden><PhoneIcon /></svg>
            Call {shop.phone}
          </a>
        )}
        {address && (
          <a href={maps} target="_blank" rel="noopener noreferrer"
            className={`${pill} bg-white ring-1 ring-stone-300 hover:bg-cream-100 dark:bg-stone-900 dark:ring-stone-700 dark:hover:bg-stone-800`}>
            Directions
          </a>
        )}
      </div>
    </div>
  )
}

const AVAILABILITY: Record<Availability, [label: string, dot: string, text: string]> = {
  in_stock: ['In stock', 'bg-emerald-500', 'text-emerald-800 dark:text-emerald-300'],
  low: ['Only a few left', 'bg-gold-500', 'text-amber-800 dark:text-amber-300'],
  sold_out: ['Sold out', 'bg-stone-400', 'text-stone-600 dark:text-stone-400'],
}

/** Dot + label. `floating`: frosted chip laid over a photo. */
export function AvailabilityBadge({ value, floating = false }: { value: Availability; floating?: boolean }) {
  const [label, dot, text] = AVAILABILITY[value]
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${text} ${
      floating ? 'bg-white/90 shadow-sm backdrop-blur dark:bg-stone-900/85' : 'bg-white ring-1 ring-stone-900/10 dark:bg-stone-900 dark:ring-stone-700'}`}>
      <span aria-hidden className={`size-2 rounded-full ${dot} ${value === 'low' ? 'animate-pulse' : ''}`} />
      {label}
    </span>
  )
}
