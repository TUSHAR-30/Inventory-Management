import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { publicApi } from '../../api'
import type { GalleryPhoto, PublicShop } from '../../api'
import { ErrorBox } from '../../components/ui'
import { useAuth } from '../../lib/auth'
import { mapsUrl, oneLine } from '../../lib/shopLinks'
import { VisitUs } from './CatalogLayout'

/**
 * Customers: photos of the shop. A big cover that slowly drifts, a photo wall
 * that fades in as you scroll, and a full-screen viewer (swipe, arrows, Back
 * closes it). The open photo is in the address (?photo=3), so it can be shared.
 */
export default function GalleryPage() {
  const shop = useOutletContext<PublicShop | null>()
  const auth = useAuth()
  const [photos, setPhotos] = useState<GalleryPhoto[] | null>(null)
  const [error, setError] = useState('')
  const [params, setParams] = useSearchParams()
  const openedHere = useRef(false) // opened by a tap here: Back closes it

  useEffect(() => {
    publicApi.gallery().then(setPhotos).catch((e) => setError(e.message))
  }, [])

  const raw = Number.parseInt(params.get('photo') ?? '', 10)
  const open = photos && Number.isFinite(raw) && raw >= 1 && raw <= photos.length ? raw - 1 : null

  const show = (i: number) => {
    openedHere.current = true
    setParams({ photo: String(i + 1) })
  }
  const close = () => {
    if (openedHere.current) { openedHere.current = false; history.back() }
    else setParams({}, { replace: true })
  }
  const moveTo = (i: number) => setParams({ photo: String(i + 1) }, { replace: true })

  if (error) return <ErrorBox>{error}</ErrorBox>
  if (!photos) return <GallerySkeleton />

  if (photos.length === 0) {
    return (
      <div className="animate-rise rounded-[1.75rem] bg-white px-6 py-12 text-center shadow-warm ring-1 ring-stone-900/5 dark:bg-stone-900 dark:ring-stone-800">
        <div aria-hidden className="text-5xl">📸</div>
        <p className="mt-3 font-display text-2xl font-bold">Photos coming soon</p>
        <p className="mt-1 text-sm text-stone-500">We’re getting the shop ready for its close-up.</p>
        {auth.owner && (
          <Link to="/settings/gallery" className="mt-4 inline-block text-sm font-semibold text-brand-700 dark:text-brand-500">
            Add shop photos →
          </Link>
        )}
      </div>
    )
  }

  const [cover, ...rest] = photos
  const address = shop ? oneLine(shop.address) : ''

  return (
    <div className="space-y-6">
      {/* Cover */}
      <section className="relative animate-rise overflow-hidden rounded-[2rem] bg-stone-900 shadow-warm-lg">
        <button type="button" onClick={() => show(0)} aria-label="Open the cover photo"
          className="block aspect-[4/5] w-full overflow-hidden sm:aspect-[16/9]">
          <img src={cover.url} alt={cover.caption || `${shop?.name ?? 'Our shop'}`}
            className="size-full animate-drift object-cover" />
        </button>
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/10" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-5 text-white sm:p-7">
          <p className="text-xs font-semibold tracking-[0.2em] text-gold-300 uppercase">Step inside</p>
          <h1 className="mt-1 font-display text-4xl leading-[1.05] font-bold drop-shadow sm:text-5xl">
            {shop?.name || 'Our shop'}
          </h1>
          <p className="mt-2 max-w-md text-sm text-white/85">{cover.caption || 'A look around our shop.'}</p>
          <div className="pointer-events-auto mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => show(0)}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-stone-900 transition active:scale-95">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
                <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m21 15-5-5-8 9" />
              </svg>
              {photos.length} photo{photos.length === 1 ? '' : 's'}
            </button>
            {shop && address && (
              <a href={mapsUrl(shop.name, address)} target="_blank" rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-semibold text-white ring-1 ring-white/30 backdrop-blur transition hover:bg-white/25 active:scale-95">
                Directions
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Photo wall */}
      {rest.length > 0 && (
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-2xl font-bold">A look around</h2>
            <span className="text-sm text-stone-500">{photos.length} photos</span>
          </div>
          <div className="columns-2 gap-3 sm:columns-3">
            {rest.map((photo, i) => (
              <Tile key={photo.id} photo={photo} onOpen={() => show(i + 1)} />
            ))}
          </div>
        </section>
      )}

      {shop && (
        <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-900 p-5 text-white shadow-warm-lg">
          <div aria-hidden className="pointer-events-none absolute -top-14 -right-10 size-40 rounded-full bg-gold-400/25 blur-2xl" />
          <p className="relative font-display text-2xl font-bold">Come see it in person</p>
          <p className="relative mt-1 text-sm text-brand-100/90">There’s always more on our shelves than in photos.</p>
          <div className="relative mt-4 rounded-2xl bg-white p-4 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
            <VisitUs shop={shop} compact />
          </div>
        </section>
      )}

      {open !== null && <Viewer photos={photos} index={open} onIndex={moveTo} onClose={close} />}
    </div>
  )
}

/** One photo on the wall; fades up the first time it scrolls into view. */
function Tile({ photo, onOpen }: { photo: GalleryPhoto; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [seen, setSeen] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || !('IntersectionObserver' in window)) { setSeen(true); return }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setSeen(true); io.disconnect() }
    }, { rootMargin: '0px 0px -8% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <button ref={ref} type="button" onClick={onOpen} aria-label={photo.caption || 'Open photo'}
      className={`group relative mb-3 block w-full break-inside-avoid overflow-hidden rounded-2xl bg-cream-100 shadow-warm ring-1 ring-stone-900/5 transition duration-700 ease-out focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none dark:bg-stone-800 dark:ring-stone-800 ${
        seen ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'}`}
      style={{ aspectRatio: `${photo.width} / ${photo.height}` }}>
      <img src={photo.thumb_url} alt={photo.caption} loading="lazy" onLoad={() => setLoaded(true)}
        className={`size-full object-cover transition duration-700 group-hover:scale-105 ${loaded ? 'opacity-100 blur-0' : 'opacity-0 blur-md'}`} />
      {photo.caption && (
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pt-8 pb-2.5 text-left text-xs font-semibold text-white">
          {photo.caption}
        </span>
      )}
    </button>
  )
}

/** Full-screen viewer: swipe or arrows, thumbnails, Esc / Back / × closes. */
function Viewer({ photos, index, onIndex, onClose }: {
  photos: GalleryPhoto[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const settling = useRef(false)

  // Jump to the photo without animation when opening.
  useLayoutEffect(() => {
    const el = track.current
    if (el) el.scrollLeft = index * el.clientWidth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // No page scrolling behind the viewer.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = before }
  }, [])

  const go = (i: number) => {
    const el = track.current
    if (!el || i < 0 || i >= photos.length) return
    settling.current = true
    el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' })
    onIndex(i)
    setTimeout(() => { settling.current = false }, 450)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(index + 1)
      else if (e.key === 'ArrowLeft') go(index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Keep the current thumbnail in view.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>(`[data-i="${index}"]`)
      ?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  }, [index])

  const onScroll = () => {
    const el = track.current
    if (!el || settling.current) return
    const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
    if (i !== index && i >= 0 && i < photos.length) onIndex(i)
  }

  const photo = photos[index]
  const arrow = 'absolute top-1/2 z-10 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/20 backdrop-blur transition hover:bg-white/20 disabled:opacity-0 md:flex'

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Shop photos" className="fixed inset-0 z-50 flex animate-pop flex-col bg-black text-white">
      {/* Soft colour glow from the current photo. */}
      <img key={photo.id} src={photo.thumb_url} alt="" aria-hidden
        className="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-35 blur-3xl transition-opacity" />

      <div className="relative z-10 flex items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
        <span className="rounded-full bg-white/10 px-3 py-1 text-sm font-semibold tabular-nums backdrop-blur">
          {index + 1} / {photos.length}
        </span>
        <button type="button" onClick={onClose} aria-label="Close"
          className="flex size-11 items-center justify-center rounded-full bg-white/10 backdrop-blur transition hover:bg-white/20 active:scale-95">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-5" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={track} onScroll={onScroll} className="flex h-full snap-x snap-mandatory overflow-x-auto no-scrollbar">
          {photos.map((p, i) => (
            <div key={p.id} className="flex h-full w-full shrink-0 snap-center items-center justify-center px-2">
              {Math.abs(i - index) <= 2 && (
                <img src={p.url} alt={p.caption || `Photo ${i + 1}`} className="max-h-full max-w-full rounded-lg object-contain shadow-2xl" />
              )}
            </div>
          ))}
        </div>
        <button type="button" className={`${arrow} left-4`} onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous photo">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <button type="button" className={`${arrow} right-4`} onClick={() => go(index + 1)} disabled={index === photos.length - 1} aria-label="Next photo">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden><path d="m9 18 6-6-6-6" /></svg>
        </button>
      </div>

      <div className="relative z-10 space-y-3 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <p className="min-h-5 text-center text-sm font-medium text-white/90">{photo.caption}</p>
        {photos.length > 1 && (
          <div ref={strip} className="flex justify-start gap-2 overflow-x-auto no-scrollbar sm:justify-center">
            {photos.map((p, i) => (
              <button key={p.id} data-i={i} type="button" onClick={() => go(i)} aria-label={`Photo ${i + 1}`} aria-current={i === index}
                className={`size-14 shrink-0 overflow-hidden rounded-xl transition ${i === index
                  ? 'opacity-100 ring-2 ring-gold-400 ring-offset-2 ring-offset-black'
                  : 'opacity-45 hover:opacity-80'}`}>
                <img src={p.thumb_url} alt="" loading="lazy" className="size-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

function GallerySkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading photos">
      <div className="aspect-[4/5] rounded-[2rem] skeleton sm:aspect-[16/9]" />
      <div className="columns-2 gap-3 sm:columns-3">
        {[180, 240, 200, 150, 220, 170].map((h, i) => (
          <div key={i} className="mb-3 break-inside-avoid rounded-2xl skeleton" style={{ height: h }} />
        ))}
      </div>
    </div>
  )
}
